"use client";

import { useEffect, type RefObject } from "react";

/**
 * Shelf-aware scrolling for the home feed.
 *
 * One wheel notch / PageDown moves just far enough to reveal the shelf that was
 * cut off at the bottom edge, never further: the next shelf stays hidden below
 * the fold until the user asks for more. Shelves taller than the visible band
 * are left to scroll freely, and paging resumes once their bottom edge is
 * reached.
 *
 * Input that arrives while a page is still easing is queued instead of being
 * dropped, so quick successive notches and held arrow keys keep the feed
 * moving. Kinetic trackpad streams still count as one gesture, so momentum
 * cannot skip several shelves.
 */

const SECTION_SELECTOR = "[data-home-shelf]";
/** Breathing room left under a shelf once it is fully revealed. */
const END_PAD = 24;
/** A wheel delta this large is a discrete notch, not trackpad momentum. */
const DISCRETE_DELTA = 40;
/** Silence needed before a trackpad gesture counts as a new request. */
const QUIET_MS = 120;
/** Pages we are willing to queue behind the one currently easing. */
const MAX_QUEUED_PAGES = 2;
const MIN_PAGE_MS = 220;
const MAX_PAGE_MS = 520;

type Metrics = {
  container: HTMLElement;
  /** Offset of the visible content top from the scrollport top (fixed header). */
  topInset: number;
  /** Scrollport bottom that sits above the fixed player bar. */
  usable: number;
  /** Height of the band that is neither under the header nor the player bar. */
  band: number;
  maxScroll: number;
};

type Section = {
  top: number;
  bottom: number;
  height: number;
};

function findScrollContainer(start: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = start.parentElement;
  while (el) {
    const style = window.getComputedStyle(el);
    const overflow = style.overflowY;
    if (
      (overflow === "auto" || overflow === "scroll" || overflow === "overlay") &&
      el.scrollHeight > el.clientHeight + 1
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

/**
 * Height of fixed UI (the player bar) that paints over the bottom of the
 * scrollport. Padding alone cannot tell us: the shell reserves bottom padding
 * even when no bar is mounted, and padding is visible scrollable space.
 */
function bottomOverlay(): number {
  const bar = document.querySelector<HTMLElement>("[data-player-bar]");
  if (!bar) return 0;
  const rect = bar.getBoundingClientRect();
  return rect.height > 0 ? rect.height : 0;
}

function measure(root: HTMLElement): Metrics | null {
  const container = findScrollContainer(root);
  if (!container) return null;
  const style = window.getComputedStyle(container);
  const padTop = parseFloat(style.paddingTop) || 0;
  const usable = container.clientHeight - bottomOverlay();
  const band = usable - padTop;
  if (usable < 160 || band < 120) return null;
  return {
    container,
    topInset: padTop,
    usable,
    band,
    maxScroll: Math.max(0, container.scrollHeight - container.clientHeight),
  };
}

function readSections(root: HTMLElement, container: HTMLElement): Section[] {
  const containerRect = container.getBoundingClientRect();
  const scrollTop = container.scrollTop;
  return Array.from(root.querySelectorAll<HTMLElement>(SECTION_SELECTOR)).map((el) => {
    const rect = el.getBoundingClientRect();
    const top = scrollTop + rect.top - containerRect.top;
    const bottom = scrollTop + rect.bottom - containerRect.top;
    return { top, bottom, height: bottom - top };
  });
}

function fitsInBand(section: Section, metrics: Metrics): boolean {
  return section.height <= metrics.band - END_PAD;
}

/**
 * The first shelf cut by the edge the content is moving towards. Scrolling down
 * that is the first shelf whose bottom sits past the fold; scrolling up it is
 * the last shelf whose top sits above the visible band.
 */
function crossingSection(
  metrics: Metrics,
  sections: Section[],
  dir: 1 | -1
): Section | null {
  const position = metrics.container.scrollTop;
  if (dir > 0) {
    const viewBottom = position + metrics.usable;
    return sections.find((section) => section.bottom > viewBottom + 2) ?? null;
  }
  const viewTop = position + metrics.topInset;
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    if (sections[i].top < viewTop - 2) return sections[i];
  }
  return null;
}

/** Scroll position that leaves `crossing` fully revealed and the next shelf hidden. */
function targetFor(metrics: Metrics, crossing: Section | null, dir: 1 | -1): number {
  if (!crossing) return dir > 0 ? metrics.maxScroll : 0;
  const raw =
    dir > 0
      ? crossing.bottom + END_PAD - metrics.usable
      : crossing.top - END_PAD - metrics.topInset;
  return Math.round(Math.min(metrics.maxScroll, Math.max(0, raw)));
}

function currentRoot(rootRef: RefObject<HTMLElement | null>): HTMLElement | null {
  const root = rootRef.current;
  return root && root.isConnected ? root : null;
}

/**
 * Keyboard paging should only run when the feed is actually the thing on
 * screen. Probe several points in the scrollport: a sheet, dialog or modal
 * backdrop covers all of them, while a small toast only covers one. Empty
 * space below the last shelf still belongs to the feed viewport.
 */
function feedIsVisible(container: HTMLElement): boolean {
  if (document.visibilityState === "hidden") return false;
  const rect = container.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  const x = Math.min(window.innerWidth - 2, Math.max(2, rect.left + rect.width / 2));
  let hits = 0;
  for (const ratio of [0.3, 0.5, 0.7]) {
    const y = Math.min(
      window.innerHeight - 2,
      Math.max(2, rect.top + rect.height * ratio)
    );
    const topmost = document.elementFromPoint(x, y);
    if (topmost && container.contains(topmost)) hits += 1;
  }
  return hits >= 2;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  const role = el.getAttribute("role");
  return role === "textbox" || role === "searchbox";
}

export function useHomeSectionPaging(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let frame: number | null = null;
    let animating = false;
    /** Direction of the page currently easing. */
    let activeDir: 1 | -1 | 0 = 0;
    /** Direction and depth of pages requested while one is already easing. */
    let pendingDir: 1 | -1 | 0 = 0;
    let pendingSteps = 0;
    let animContainer: HTMLElement | null = null;
    let animSign = 1;
    let expectedTop = 0;
    let lastWheelAt = 0;
    let burstPaged = false;

    const reduceMotion = () =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const cancelAnimation = () => {
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
      animating = false;
    };

    let onSettled: () => void = () => {};

    /** Starts an eased jump. Returns false when there was nowhere to go. */
    const animateTo = (metrics: Metrics, target: number, duration: number): boolean => {
      const { container } = metrics;
      const start = container.scrollTop;
      const limit = Math.max(0, container.scrollHeight - container.clientHeight);
      const end = Math.min(limit, Math.max(0, target));
      const distance = end - start;
      cancelAnimation();
      if (Math.abs(distance) < 1) return false;

      animContainer = container;
      if (reduceMotion()) {
        container.scrollTop = end;
        expectedTop = container.scrollTop;
        onSettled();
        return true;
      }

      animating = true;
      animSign = Math.sign(distance);
      const startedAt = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        container.scrollTop = start + distance * eased;
        expectedTop = container.scrollTop;
        if (t < 1) {
          frame = requestAnimationFrame(step);
        } else {
          frame = null;
          animating = false;
          onSettled();
        }
      };
      frame = requestAnimationFrame(step);
      return true;
    };

    const durationFor = (from: number, to: number) => {
      const distance = Math.abs(to - from);
      return Math.round(
        Math.min(MAX_PAGE_MS, Math.max(MIN_PAGE_MS, MIN_PAGE_MS + distance * 0.2))
      );
    };

    const page = (dir: 1 | -1): boolean => {
      const root = currentRoot(rootRef);
      if (!root) return false;
      const metrics = measure(root);
      if (!metrics) return false;
      const sections = readSections(root, metrics.container);
      if (!sections.length) return false;
      const crossing = crossingSection(metrics, sections, dir);
      let started: boolean;
      if (crossing && !fitsInBand(crossing, metrics)) {
        // Oversized shelf: move about a band and let the next gesture continue.
        const from = metrics.container.scrollTop;
        started = animateTo(metrics, from + dir * metrics.band * 0.85, 300);
      } else {
        const from = metrics.container.scrollTop;
        const to = targetFor(metrics, crossing, dir);
        started = animateTo(metrics, to, durationFor(from, to));
      }
      if (started && animating) activeDir = dir;
      return started;
    };

    onSettled = () => {
      activeDir = 0;
      if (!pendingDir || pendingSteps < 1) return;
      const dir = pendingDir;
      pendingSteps -= 1;
      if (pendingSteps < 1) pendingDir = 0;
      if (!page(dir)) {
        pendingDir = 0;
        pendingSteps = 0;
      }
    };

    const requestPage = (dir: 1 | -1) => {
      if (!animating) {
        page(dir);
        return;
      }
      // Reversing mid-flight means "I went too far": stop and go back now
      // instead of finishing the page and then reversing.
      if (activeDir && dir !== activeDir) {
        pendingDir = 0;
        pendingSteps = 0;
        cancelAnimation();
        activeDir = 0;
        page(dir);
        return;
      }
      if (dir !== pendingDir) {
        pendingDir = dir;
        pendingSteps = 1;
      } else {
        pendingSteps = Math.min(MAX_QUEUED_PAGES, pendingSteps + 1);
      }
    };

    // A native scroll against the direction we are easing means the user took
    // over (touch drag): stop writing scrollTop from under them. Drift in the
    // same direction (e.g. Chrome's own smooth wheel animation) is harmless.
    const onScroll = (event: Event) => {
      if (!animating || !animContainer) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || target !== animContainer) return;
      const drift = target.scrollTop - expectedTop;
      if (drift * animSign < -3) {
        pendingDir = 0;
        pendingSteps = 0;
        cancelAnimation();
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey) return; // pinch zoom
      if (event.shiftKey) return; // native horizontal scrolling
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const root = currentRoot(rootRef);
      if (!root) return;
      const metrics = measure(root);
      if (!metrics) return;
      const target = event.target;
      // Only act on wheels aimed at the feed's own viewport (not the sidebar,
      // player bar or an overlay).
      if (!(target instanceof Node) || !metrics.container.contains(target)) return;

      const sections = readSections(root, metrics.container);
      if (!sections.length) return;

      const delta =
        event.deltaY *
        (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? metrics.band : 1);
      if (!delta) return;
      const dir: 1 | -1 = delta > 0 ? 1 : -1;
      const now = performance.now();

      // Inside a shelf taller than the band native scrolling does the right
      // thing, but only while no page animation is running.
      if (!animating) {
        const crossing = crossingSection(metrics, sections, dir);
        if (crossing && !fitsInBand(crossing, metrics)) {
          lastWheelAt = now;
          return;
        }
      }

      event.preventDefault();

      const discrete = event.deltaMode !== 0 || Math.abs(delta) >= DISCRETE_DELTA;
      const fresh = now - lastWheelAt > QUIET_MS;
      if (fresh) burstPaged = false;
      lastWheelAt = now;

      // Discrete notches are deliberate and always count. Trackpad/kinetic
      // streams page once per gesture so momentum cannot skip several shelves.
      if (discrete || !burstPaged) {
        if (!discrete) burstPaged = true;
        requestPage(dir);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (isTypingTarget(event.target)) return;
      const dir: 1 | -1 | 0 =
        event.key === "PageDown" || event.key === "ArrowDown"
          ? 1
          : event.key === "PageUp" || event.key === "ArrowUp"
            ? -1
            : 0;
      if (!dir) return;
      const root = currentRoot(rootRef);
      if (!root) return;
      const container = findScrollContainer(root);
      if (!container || !feedIsVisible(container)) return;
      event.preventDefault();
      requestPage(dir);
    };

    // Listen on the window so the handler keeps working when the loading
    // placeholder is swapped for the real feed, and when shelves stream in and
    // make the page scrollable after mount.
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      pendingDir = 0;
      pendingSteps = 0;
      cancelAnimation();
    };
  }, [rootRef]);
}
