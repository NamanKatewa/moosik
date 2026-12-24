"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Loader2, Minus, Plus } from "lucide-react";
import {
  LyricWordPart,
  PlayerLyricsResponse,
  SyncedLyricLine,
  translatePlayerLyrics,
} from "@/lib/api";

interface BetterLyricsViewProps {
  videoId: string;
  syncMode: "song" | "video";
  syncTargetId: string;
  lyrics: PlayerLyricsResponse | null;
  loading: boolean;
  isPlaying: boolean;
  active: boolean;
  seekNonce: number;
  getPlaybackTimeSec: () => number;
  onSeek: (seconds: number) => void;
  onSwitchSource: (sourceKey: string) => Promise<void>;
  singleLineBottom?: boolean;
}

interface PreparedSyncedLine {
  line: SyncedLyricLine;
  index: number;
  isSecondaryAgent: boolean;
  romText: string;
  trText: string;
  showRom: boolean;
  showTr: boolean;
}

const WORD_FILL_DONE = "linear-gradient(90deg, #FFFFFF 0%, #FFFFFF 100%)";
const WORD_FILL_IDLE =
  "linear-gradient(90deg, rgba(255,255,255,0.30) 0%, rgba(255,255,255,0.30) 100%)";
// Slider bound only; saveSyncOffset no longer clamps saved offsets.
const SYNC_OFFSET_MAX_MS = 20000;

function formatSyncOffset(offsetMs: number): string {
  if (offsetMs === 0) return "0.0 s";
  return `${offsetMs > 0 ? "+" : "−"}${(Math.abs(offsetMs) / 1000).toFixed(1)} s`;
}

function parseSyncOffsetDraft(draft: string): number | null {
  const trimmed = draft.trim();
  if (!trimmed) return null;
  const match = /([+-]?\d+(?:\.\d+)?)\s*s/.exec(trimmed);
  if (match) {
    const value = Number(match[1]);
    return Number.isFinite(value) ? value * 1000 : null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value * 1000 : null;
}

function isNonLatinCharCode(code: number): boolean {
  return (
    code > 0x024f &&
    !(code >= 0x1e00 && code <= 0x1eff) &&
    !(code >= 0x2000 && code <= 0x206f)
  );
}

function hasNonLatinChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isNonLatinCharCode(text.charCodeAt(i))) return true;
  }
  return false;
}

function findActiveWordIndex(parts: LyricWordPart[], timeMs: number): number {
  let active = -1;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p.text.trim()) continue;
    const start = typeof p.start_ms === "number" ? p.start_ms : 0;
    if (timeMs >= start - 40) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s`~!@#$%^&*()\-_=+[\]{}\\|;:'",.<>/?¡¿…—–“”‘’。、！？「」『』（）]+/g, "")
    .trim();
}

function hasNonLatinScript(lines: string[]): boolean {
  return lines.some((line) => hasNonLatinChars(line));
}

function findActiveLineIndex(
  lines: SyncedLyricLine[],
  timeMs: number,
  hintIdx: number,
  isMonotonic: boolean
): number {
  const n = lines.length;
  if (n === 0) return -1;

  if (isMonotonic) {
    // Fast O(1) check on current / next line during sequential playback
    if (hintIdx >= 0 && hintIdx < n) {
      const curStart = lines[hintIdx].start_ms;
      if (typeof curStart === "number" && timeMs >= curStart - 60) {
        if (hintIdx + 1 >= n) return hintIdx;
        const nextStart = lines[hintIdx + 1].start_ms;
        if (typeof nextStart === "number" && timeMs < nextStart - 60) {
          return hintIdx;
        }
        if (hintIdx + 2 >= n) {
          if (typeof nextStart === "number" && timeMs >= nextStart - 60) return hintIdx + 1;
        } else {
          const next2Start = lines[hintIdx + 2].start_ms;
          if (
            typeof nextStart === "number" &&
            typeof next2Start === "number" &&
            timeMs >= nextStart - 60 &&
            timeMs < next2Start - 60
          ) {
            return hintIdx + 1;
          }
        }
      }
    }

    // Binary search for monotonic numeric timestamps
    let lo = 0;
    let hi = n - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const start = lines[mid].start_ms;
      if (typeof start === "number" && timeMs >= start - 60) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  let idx = -1;
  for (let i = 0; i < n; i++) {
    const start = lines[i].start_ms;
    if (typeof start === "number" && timeMs >= start - 60) {
      idx = i;
    }
  }
  return idx;
}

function updateWordSpansImperative(
  parts: LyricWordPart[],
  spanRefs: Array<HTMLSpanElement | null>,
  stateCache: number[],
  timeMs: number,
  reducedMotion: boolean
): void {
  for (let i = 0; i < parts.length; i++) {
    const el = spanRefs[i];
    if (!el) continue;
    const part = parts[i];
    const dur = Math.max(1, part.end_ms - part.start_ms);
    const ratio = clamp((timeMs - part.start_ms) / dur, 0, 1);

    if (ratio >= 1) {
      if (stateCache[i] === 2) continue;
      stateCache[i] = 2;
      el.style.backgroundImage = WORD_FILL_DONE;
      el.style.transform = "";
      el.style.textShadow = "";
    } else if (ratio <= 0) {
      if (stateCache[i] === -1) continue;
      stateCache[i] = -1;
      el.style.backgroundImage = WORD_FILL_IDLE;
      el.style.transform = "";
      el.style.textShadow = "";
    } else {
      const quantized = Math.round(ratio * 200) / 200;
      if (stateCache[i] === quantized) continue;
      stateCache[i] = quantized;
      const head = Math.round(ratio * 124 * 10) / 10;
      const solid = Math.max(0, Math.round((head - 24) * 10) / 10);
      const lift = !reducedMotion ? Math.sin(ratio * Math.PI) * -2.2 : 0;
      el.style.backgroundImage = `linear-gradient(90deg, #FFFFFF ${solid}%, rgba(255,255,255,0.30) ${Math.min(100, head)}%)`;
      el.style.transform = lift ? `translateY(${lift.toFixed(2)}px)` : "";
      el.style.textShadow = "0 0 20px rgba(255,255,255,0.32)";
    }
  }
}

type LyricsDisplayMode = "all" | "sing" | "meaning" | "original";

interface LyricLineRowProps {
  prepared: PreparedSyncedLine;
  displayMode: LyricsDisplayMode;
  isActive: boolean;
  isPast: boolean;
  distance: number;
  hasActiveLine: boolean;
  hasTimestamps: boolean;
  wordSpanRefs?: React.MutableRefObject<Array<HTMLSpanElement | null>>;
  registerLineRef: (index: number, el: HTMLButtonElement | null) => void;
  onLineClick: (startMs?: number | null) => void;
}

const LyricLineRow = React.memo(function LyricLineRow({
  prepared,
  displayMode,
  isActive,
  isPast,
  distance,
  hasActiveLine,
  hasTimestamps,
  wordSpanRefs,
  registerLineRef,
  onLineClick,
}: LyricLineRowProps) {
  const { line, index, isSecondaryAgent, romText, trText, showRom, showTr } = prepared;

  let distanceTone = "opacity-100 blur-0";
  if (!isActive) {
    if (!hasActiveLine) {
      distanceTone =
        index === 0
          ? "opacity-70 blur-0"
          : index <= 2
          ? "opacity-[0.46] blur-[0.2px]"
          : "opacity-[0.28] blur-[0.65px]";
    } else if (distance <= 1) {
      distanceTone = `${isPast ? "opacity-[0.46]" : "opacity-[0.42]"} blur-[0.25px]`;
    } else if (distance === 2) {
      distanceTone = "opacity-[0.30] blur-[0.65px]";
    } else {
      distanceTone = "opacity-[0.20] blur-[1.05px]";
    }
  }

  const showPronunciationBelow = displayMode === "all" && showRom;
  // In "Sing" mode for foreign lyrics we want the singable line + English meaning only (no translation line).
  const showMeaningBelow =
    (displayMode === "all" || displayMode === "meaning") && showTr;
  const useSingLead = displayMode === "sing" && showRom;

  return (
    <button
      ref={(el) => registerLineRef(index, el)}
      onClick={() => onLineClick(line.start_ms)}
      className={`group block w-full rounded-2xl px-3 py-2.5 transition-colors duration-200 ${
        isSecondaryAgent ? "text-right" : "text-left"
      } ${typeof line.start_ms === "number" ? "cursor-pointer hover:bg-white/[0.04]" : "cursor-default"}`}
    >
      <div
        className={`text-[24px] sm:text-[30px] lg:text-[34px] leading-[1.22] font-bold tracking-[-0.025em] text-white transition-[transform,opacity,filter] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:opacity-95 group-hover:blur-0 ${distanceTone} ${
          isActive
            ? "scale-100"
            : "scale-[0.84] group-hover:scale-[0.88]"
        }`}
        style={{
          transformOrigin: isSecondaryAgent ? "right center" : "left center",
        }}
      >
        {line.is_instrumental ? (
          <span
            className={`inline-flex items-center gap-2 tracking-[0.35em] ${
              isActive ? "animate-pulse text-white" : "text-white/45"
            }`}
            aria-label="Instrumental break"
          >
            •••
          </span>
        ) : useSingLead ? (
          <span
            style={
              isActive && hasTimestamps
                ? { textShadow: "0 0 24px rgba(255,255,255,0.24)" }
                : undefined
            }
          >
            {romText}
          </span>
        ) : line.parts && line.parts.length > 0 && isActive ? (
          <span className="whitespace-pre-wrap">
            {line.parts.map((part, pIdx) => (
              <span
                key={pIdx}
                ref={(el) => {
                  if (wordSpanRefs) wordSpanRefs.current[pIdx] = el;
                }}
                className={`inline-block whitespace-pre-wrap ${
                  part.is_background ? "text-[0.82em] opacity-85" : ""
                }`}
                style={{
                  backgroundImage: WORD_FILL_IDLE,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                }}
              >
                {part.text}
              </span>
            ))}
          </span>
        ) : (
          <span
            style={
              isActive && hasTimestamps
                ? { textShadow: "0 0 24px rgba(255,255,255,0.24)" }
                : undefined
            }
          >
            {line.text}
          </span>
        )}
      </div>

      {showPronunciationBelow && (
        <p
          className={`mt-1.5 text-[12.5px] sm:text-[13px] leading-snug tracking-[0.01em] transition-colors duration-300 ${
            isActive
              ? "font-medium text-white/70"
              : "font-normal text-white/[0.38] group-hover:text-white/65"
          }`}
        >
          {romText}
        </p>
      )}

      {showMeaningBelow && (
        <p
          className={`mt-1.5 text-[13.5px] sm:text-[14.5px] leading-snug transition-colors duration-300 ${
            isActive
              ? "font-medium text-white/90"
              : "font-normal text-white/[0.45] group-hover:text-white/80"
          }`}
        >
          {trText}
        </p>
      )}
    </button>
  );
});

export default function BetterLyricsView({
  videoId,
  syncMode,
  syncTargetId,
  lyrics: lyricsProp,
  loading,
  isPlaying,
  active,
  seekNonce,
  getPlaybackTimeSec,
  onSeek,
  onSwitchSource,
  singleLineBottom = false,
}: BetterLyricsViewProps) {
  const lyrics =
    lyricsProp && (lyricsProp.video_id === syncTargetId || lyricsProp.video_id === videoId)
      ? lyricsProp
      : null;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wordSpanRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const wordStateCacheRef = useRef<number[]>([]);
  const isProgrammaticScrollRef = useRef(false);
  const scrollAnimRafRef = useRef<number>(0);
  const lastAutoScrollIdxRef = useRef<number>(-1);
  const didInitialAutoScrollRef = useRef(false);
  const activeIdxRef = useRef<number>(-1);
  const activeWordIdxRef = useRef<number>(-1);
  const userPickedDisplayModeRef = useRef(false);
  const modeTabListRef = useRef<HTMLDivElement | null>(null);
  const modeTabBtnRefs = useRef<Partial<Record<LyricsDisplayMode, HTMLButtonElement | null>>>({});
  const modePillMeasuredRef = useRef(false);
  const [modePill, setModePill] = useState<{
    left: number;
    width: number;
    ready: boolean;
    animate: boolean;
  }>({ left: 0, width: 0, ready: false, animate: false });

  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [manualScrollLock, setManualScrollLock] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(460);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  );
  const [activeLineIndex, setActiveLineIndex] = useState<number>(-1);
  const [activeWordIndex, setActiveWordIndex] = useState<number>(-1);
  const [lyricsViewStyle, setLyricsViewStyle] = useState<"word" | "line" | "poster" | "hide">(() => {
    if (typeof window === "undefined") return "poster";
    try {
      const saved = localStorage.getItem("moosik_lyrics_view_style");
      if (saved === "word" || saved === "line" || saved === "poster" || saved === "hide") return saved;
    } catch {}
    return "poster";
  });
  const userPickedStyleForTrackRef = useRef(false);
  useEffect(() => {
    userPickedStyleForTrackRef.current = false;
  }, [videoId]);
  const updateLyricsViewStyle = useCallback((next: "word" | "line" | "poster" | "hide", fromUser = true) => {
    if (fromUser) {
      userPickedStyleForTrackRef.current = true;
    }
    setLyricsViewStyle(next);
    try {
      localStorage.setItem("moosik_lyrics_view_style", next);
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("moosik:lyrics-style", { detail: next }));
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStyleSync = (e: Event) => {
      const next = (e as CustomEvent).detail;
      if (next === "word" || next === "line" || next === "poster" || next === "hide") {
        userPickedStyleForTrackRef.current = true;
        setLyricsViewStyle(next);
      }
    };
    window.addEventListener("moosik:lyrics-style", onStyleSync);
    return () => window.removeEventListener("moosik:lyrics-style", onStyleSync);
  }, []);

  const prevAutoSyncStatusRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const prev = prevAutoSyncStatusRef.current;
    const curr = lyrics?.auto_sync_status;
    prevAutoSyncStatusRef.current = curr;
    const hasWord = Boolean(
      lyrics && (lyrics.sync_type === "richsync" || lyrics.has_word_sync)
    );
    if (
      prev === "syncing" &&
      curr !== "syncing" &&
      hasWord &&
      lyricsViewStyle === "line" &&
      !userPickedStyleForTrackRef.current
    ) {
      updateLyricsViewStyle("word", false);
    }
  }, [lyrics?.auto_sync_status, lyrics?.sync_type, lyrics?.has_word_sync, lyricsViewStyle, updateLyricsViewStyle]);

  const [translating, setTranslating] = useState(false);
  const [translations, setTranslations] = useState<string[]>([]);
  const [romanizations, setRomanizations] = useState<string[]>([]);
  const [displayMode, setDisplayMode] = useState<LyricsDisplayMode>("all");
  const [syncOffsetMs, setSyncOffsetMs] = useState(0);
  const [showSyncPanel, setShowSyncPanel] = useState(false);
  const [syncOffsetInput, setSyncOffsetInput] = useState("0");
  const syncStorageKey = syncMode === "song"
    ? `moosik_lyrics_offset_${videoId}`
    : `moosik_lyrics_offset_video_${videoId}_${syncTargetId}`;

  useEffect(() => {
    setSyncOffsetInput(formatSyncOffset(syncOffsetMs));
  }, [syncOffsetMs]);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(syncStorageKey) || 0);
      setSyncOffsetMs(Number.isFinite(saved) ? saved : 0);
    } catch { setSyncOffsetMs(0); }
    setShowSyncPanel(false);
  }, [syncStorageKey]);

  const saveSyncOffset = useCallback((offsetMs: number) => {
    if (!Number.isFinite(offsetMs)) return;
    setSyncOffsetMs(offsetMs);
    try { localStorage.setItem(syncStorageKey, String(offsetMs)); } catch {}
  }, [syncStorageKey]);

  const adjustSyncOffset = useCallback((delta: number) => {
    saveSyncOffset(syncOffsetMs + delta);
  }, [saveSyncOffset, syncOffsetMs]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    setManualScrollLock(false);
    lastAutoScrollIdxRef.current = -1;
    didInitialAutoScrollRef.current = false;
    activeIdxRef.current = -1;
    lineRefs.current = [];
    userPickedDisplayModeRef.current = false;
    modePillMeasuredRef.current = false;
    setActiveLineIndex(-1);
    setTranslations([]);
    setRomanizations([]);
    setDisplayMode("all");
    setSourceMenuOpen(false);
    if (scrollAnimRafRef.current) {
      cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = 0;
    }
    if (scrollContainerRef.current) {
      isProgrammaticScrollRef.current = true;
      scrollContainerRef.current.scrollTop = 0;
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    }
  }, [videoId]);

  // Only reset scroll/active line when the track (video_id) changes.
  // Changing lyrics source for the same video (e.g. switching visual
  // modes) keeps the current position instead of jumping back to top.
  useEffect(() => {
    lineRefs.current = [];
    lastAutoScrollIdxRef.current = -1;
    didInitialAutoScrollRef.current = false;
    if (scrollContainerRef.current) {
      isProgrammaticScrollRef.current = true;
      scrollContainerRef.current.scrollTop = 0;
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    }
  }, [lyrics?.video_id]);


  useEffect(() => {
    return () => {
      if (scrollAnimRafRef.current) {
        cancelAnimationFrame(scrollAnimRafRef.current);
      }
    };
  }, []);

  const syncedLines = useMemo<SyncedLyricLine[]>(
    () => (lyrics?.has_timestamps && lyrics?.synced_lines ? lyrics.synced_lines : []),
    [lyrics]
  );

  const isMonotonicLines = useMemo(() => {
    let prev = -Infinity;
    for (let i = 0; i < syncedLines.length; i++) {
      const s = syncedLines[i].start_ms;
      if (typeof s !== "number" || s < prev) return false;
      prev = s;
    }
    return true;
  }, [syncedLines]);

  const plainLines = useMemo<string[]>(() => {
    if (syncedLines.length > 0) return syncedLines.map((l) => l.text);
    if (!lyrics?.lyrics) return [];
    return lyrics.lyrics.split(/\r?\n/);
  }, [syncedLines, lyrics?.lyrics]);

  const hasMultipleAgents = useMemo(() => {
    const agents = new Set(syncedLines.map((l) => l.agent).filter(Boolean));
    return agents.size > 1;
  }, [syncedLines]);

  const preparedSyncedLines = useMemo<PreparedSyncedLine[]>(() => {
    return syncedLines.map((line, index) => {
      const isSecondaryAgent =
        hasMultipleAgents && (line.agent === "v2" || line.agent === "v1000");
      const lineHasNonLatin = hasNonLatinChars(line.text);
      const rawNorm = normalizeForCompare(line.text);
      const romText = romanizations[index] || "";
      const trText = translations[index] || "";
      const showRom = Boolean(
        lineHasNonLatin && romText && normalizeForCompare(romText) !== rawNorm
      );
      const showTr = Boolean(
        trText && rawNorm.length > 0 && normalizeForCompare(trText) !== rawNorm
      );
      return { line, index, isSecondaryAgent, romText, trText, showRom, showTr };
    });
  }, [syncedLines, hasMultipleAgents, romanizations, translations]);

  const preparedPlainLines = useMemo(() => {
    return plainLines.map((txt, i) => {
      const trimmed = txt.trim();
      if (!trimmed) {
        return { trimmed: "", romText: "", trText: "", showRom: false, showTr: false };
      }
      const lineHasNonLatin = hasNonLatinChars(trimmed);
      const rawNorm = normalizeForCompare(trimmed);
      const romText = romanizations[i] || "";
      const trText = translations[i] || "";
      const showRom = Boolean(
        lineHasNonLatin && romText && normalizeForCompare(romText) !== rawNorm
      );
      const showTr = Boolean(trText && normalizeForCompare(trText) !== rawNorm);
      return { trimmed, romText, trText, showRom, showTr };
    });
  }, [plainLines, romanizations, translations]);

  const { hasAnyRom, hasAnyTr } = useMemo(() => {
    const src = preparedSyncedLines.length > 0 ? preparedSyncedLines : preparedPlainLines;
    return {
      hasAnyRom: src.some((item) => item.showRom),
      hasAnyTr: src.some((item) => item.showTr),
    };
  }, [preparedSyncedLines, preparedPlainLines]);

  const hasLanguageHelpers = hasAnyRom || hasAnyTr;
  const modeOptions = useMemo<Array<{ id: LyricsDisplayMode; label: string }>>(() => {
    if (!hasLanguageHelpers) return [];
    const opts: Array<{ id: LyricsDisplayMode; label: string }> = [];
    if (hasAnyRom) {
      opts.push({ id: "sing", label: "Sing" });
      opts.push({ id: "all", label: "All" });
      if (hasAnyTr) opts.push({ id: "meaning", label: "Meaning" });
    } else if (hasAnyTr) {
      opts.push({ id: "meaning", label: "Meaning" });
    }
    opts.push({ id: "original", label: "Original" });
    return opts;
  }, [hasLanguageHelpers, hasAnyRom, hasAnyTr]);
  const modeOptionsKey = modeOptions.map((o) => o.id).join(",");

  useLayoutEffect(() => {
    if (modeOptions.length <= 1 || !active) {
      modePillMeasuredRef.current = false;
      setModePill((prev) => (prev.ready ? { ...prev, ready: false, animate: false } : prev));
      return;
    }

    const measure = () => {
      const btn = modeTabBtnRefs.current[displayMode];
      if (!btn || btn.offsetWidth === 0) return;
      const shouldAnimate = modePillMeasuredRef.current && !reducedMotion;
      modePillMeasuredRef.current = true;
      setModePill({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
        animate: shouldAnimate,
      });
    };

    measure();
    const listEl = modeTabListRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(listEl);
    return () => ro.disconnect();
  }, [displayMode, modeOptionsKey, modeOptions.length, active, reducedMotion]);

  // Default Romanization + English Translation ON automatically when non-English or non-Latin lyrics load
  useEffect(() => {
    setTranslations([]);
    setRomanizations([]);

    if (plainLines.length === 0) return;

    const lang = (lyrics?.language || "").trim().toLowerCase();
    const isExplicitEnglish =
      lang === "en" || lang.startsWith("en-") || lang.startsWith("en_");
    if (isExplicitEnglish && !hasNonLatinScript(plainLines)) {
      setTranslating(false);
      return;
    }

    let cancelled = false;
    setTranslating(true);
    translatePlayerLyrics({
      lines: plainLines,
      target_lang: "en",
      romanize: true,
      source_lang: lyrics?.language || null,
    })
      .then((res) => {
        if (cancelled) return;
        setTranslations(res.translations || []);
        setRomanizations(res.romanizations || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [plainLines, lyrics?.language]);

  useEffect(() => {
    if (userPickedDisplayModeRef.current) {
      if ((displayMode === "sing" || displayMode === "all") && !hasAnyRom && hasAnyTr) {
        setDisplayMode("meaning");
      }
      return;
    }
    setDisplayMode(hasAnyRom ? "sing" : hasAnyTr ? "meaning" : "original");
  }, [hasAnyRom, hasAnyTr, displayMode]);

  // Reset word span refs cleanly whenever activeLineIndex changes and paint current word position
  useLayoutEffect(() => {
    wordSpanRefs.current.length =
      activeLineIndex >= 0 && syncedLines[activeLineIndex]?.parts
        ? syncedLines[activeLineIndex].parts!.length
        : 0;
    wordStateCacheRef.current = [];
    if (activeLineIndex >= 0) {
      const parts = syncedLines[activeLineIndex]?.parts;
      if (parts && parts.length > 0) {
        const nowMs = Math.round(getPlaybackTimeSec() * 1000) - syncOffsetMs;
        const nextWordIdx = findActiveWordIndex(parts, nowMs);
        if (nextWordIdx !== activeWordIdxRef.current) {
          activeWordIdxRef.current = nextWordIdx;
          setActiveWordIndex(nextWordIdx);
        }
        updateWordSpansImperative(
          parts,
          wordSpanRefs.current,
          wordStateCacheRef.current,
          nowMs,
          reducedMotion
        );
      } else if (activeWordIdxRef.current !== -1) {
        activeWordIdxRef.current = -1;
        setActiveWordIndex(-1);
      }
    } else if (activeWordIdxRef.current !== -1) {
      activeWordIdxRef.current = -1;
      setActiveWordIndex(-1);
    }
  }, [activeLineIndex, syncedLines, getPlaybackTimeSec, reducedMotion, syncOffsetMs, lyricsViewStyle]);

  // 60fps imperative loop: only triggers React re-render when active line advances, never per frame
  useEffect(() => {
    // Note: do not clear the active line index here when syncedLines is
    // momentarily empty (e.g. switching visual modes reloads the lyrics).
    // Clearing it made the view scroll back to the top, then jump back
    // to the current line — the jitter you are seeing.
    if (!lyrics?.has_timestamps || syncedLines.length === 0) {
      return;
    }

    const syncAtCurrentTime = () => {
      const nowMs = Math.round(getPlaybackTimeSec() * 1000) - syncOffsetMs;
      const nextIdx = findActiveLineIndex(
        syncedLines,
        nowMs,
        activeIdxRef.current,
        isMonotonicLines
      );
      if (nextIdx !== activeIdxRef.current) {
        activeIdxRef.current = nextIdx;
        setActiveLineIndex(nextIdx);
        const nextParts = nextIdx >= 0 ? syncedLines[nextIdx]?.parts : undefined;
        const nextW = nextParts && nextParts.length > 0 ? findActiveWordIndex(nextParts, nowMs) : -1;
        if (nextW !== activeWordIdxRef.current) {
          activeWordIdxRef.current = nextW;
          setActiveWordIndex(nextW);
        }
      } else if (nextIdx >= 0) {
        const parts = syncedLines[nextIdx]?.parts;
        if (parts && parts.length > 0) {
          const nextW = findActiveWordIndex(parts, nowMs);
          if (nextW !== activeWordIdxRef.current) {
            activeWordIdxRef.current = nextW;
            setActiveWordIndex(nextW);
          }
          updateWordSpansImperative(
            parts,
            wordSpanRefs.current,
            wordStateCacheRef.current,
            nowMs,
            reducedMotion
          );
        }
      }
    };

    syncAtCurrentTime();
    if (!isPlaying || !active || !tabVisible) return;

    let rafId = 0;
    const tick = () => {
      syncAtCurrentTime();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    syncedLines,
    isMonotonicLines,
    lyrics?.has_timestamps,
    isPlaying,
    active,
    tabVisible,
    seekNonce,
    getPlaybackTimeSec,
    reducedMotion,
    syncOffsetMs,
  ]);

  const prevLayoutRef = useRef<{
    displayMode: LyricsDisplayMode;
    viewportHeight: number;
  }>({ displayMode, viewportHeight });

  const scrollToLine = useCallback(
    (idx: number, smooth: boolean = true) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      let targetTop = 0;
      if (idx >= 0) {
        const el = lineRefs.current[idx];
        if (!el) return;
        targetTop = Math.max(
          0,
          el.offsetTop + el.clientHeight * 0.5 - container.clientHeight * 0.5
        );
      }

      if (scrollAnimRafRef.current) {
        cancelAnimationFrame(scrollAnimRafRef.current);
        scrollAnimRafRef.current = 0;
      }

      if (!smooth || reducedMotion) {
        isProgrammaticScrollRef.current = true;
        container.scrollTop = targetTop;
        requestAnimationFrame(() => {
          isProgrammaticScrollRef.current = false;
        });
        return;
      }

      const startTop = container.scrollTop;
      const delta = targetTop - startTop;
      if (Math.abs(delta) < 1.5) return;

      const durationMs = 520;
      const startTime = performance.now();
      isProgrammaticScrollRef.current = true;

      const step = (now: number) => {
        const elapsed = now - startTime;
        const p = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - p, 4);
        container.scrollTop = startTop + delta * eased;

        if (p < 1) {
          scrollAnimRafRef.current = requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = 0;
          requestAnimationFrame(() => {
            isProgrammaticScrollRef.current = false;
          });
        }
      };

      scrollAnimRafRef.current = requestAnimationFrame(step);
    },
    [reducedMotion]
  );

  useEffect(() => {
    if (!active || manualScrollLock) return;
    if (activeLineIndex >= 0 && activeLineIndex !== lastAutoScrollIdxRef.current) {
      lastAutoScrollIdxRef.current = activeLineIndex;
      const shouldSmooth = didInitialAutoScrollRef.current || activeLineIndex === 0;
      didInitialAutoScrollRef.current = true;
      scrollToLine(activeLineIndex, shouldSmooth);
    } else if (activeLineIndex === -1 && lastAutoScrollIdxRef.current !== -1) {
      lastAutoScrollIdxRef.current = -1;
      scrollToLine(-1, !reducedMotion);
    }
  }, [active, activeLineIndex, manualScrollLock, scrollToLine, reducedMotion]);

  useLayoutEffect(() => {
    const prev = prevLayoutRef.current;
    const layoutChanged =
      prev.displayMode !== displayMode || prev.viewportHeight !== viewportHeight;
    prevLayoutRef.current = { displayMode, viewportHeight };
    if (!layoutChanged) return;

    const curIdx = activeIdxRef.current;
    if (active && curIdx >= 0 && !manualScrollLock) {
      lastAutoScrollIdxRef.current = curIdx;
      scrollToLine(curIdx, false);
    }
  }, [displayMode, viewportHeight, active, manualScrollLock, scrollToLine]);

  useLayoutEffect(() => {
    // Re-snap after visual/lyrics mode switches so layout changes don't
    // leave the view stuck at a stale scroll position.
    const curIdx = activeIdxRef.current;
    if (active && curIdx >= 0 && !manualScrollLock) {
      lastAutoScrollIdxRef.current = curIdx;
      scrollToLine(curIdx, false);
    }
  }, [syncMode, syncTargetId, active, manualScrollLock, scrollToLine]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.clientHeight;
      if (h > 0) {
        setViewportHeight((prev) => (prev === h ? prev : h));
      }
      // Width/height changes reflow wrapped lyrics, so re-snap to the
      // active line to avoid ending up at a stale scroll position.
      const curIdx = activeIdxRef.current;
      if (active && curIdx >= 0 && !manualScrollLock) {
        scrollToLine(curIdx, false);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, manualScrollLock, scrollToLine]);


  const handleUserScrollIntent = useCallback(() => {
    if (scrollAnimRafRef.current) {
      cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = 0;
      isProgrammaticScrollRef.current = false;
    }
    if (syncedLines.length > 0) {
      setManualScrollLock(true);
    }
  }, [syncedLines.length]);

  const handleSnapToCurrent = useCallback(() => {
    setManualScrollLock(false);
    const idx = activeIdxRef.current;
    if (idx >= 0) {
      lastAutoScrollIdxRef.current = idx;
      scrollToLine(idx, true);
    }
  }, [scrollToLine]);

  const registerLineRef = useCallback((index: number, el: HTMLButtonElement | null) => {
    lineRefs.current[index] = el;
  }, []);

  const handleLineClick = useCallback(
    (startMs?: number | null) => {
      if (typeof startMs === "number") {
        setManualScrollLock(false);
        onSeek((startMs + syncOffsetMs) / 1000);
      }
    },
    [onSeek, syncOffsetMs]
  );

  // Show nothing only while the initial lyrics fetch is loading; keep line-by-line visible while auto-sync runs.
  if (loading && (!lyrics || (!lyrics.lyrics && syncedLines.length === 0))) {
    return singleLineBottom ? <div className="min-h-[76px]" /> : null;
  }

  if (!lyrics || (!lyrics.lyrics && syncedLines.length === 0)) {
    return singleLineBottom ? <div className="min-h-[76px]" /> : (
      <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-center px-4">
        <p className="text-sm text-[#AAAAAA]">No lyrics found for this track.</p>
        <p className="text-xs text-[#6F6F6F]">
          Checked Better Lyrics, Unison, LRCLIB, and YouTube Music.
        </p>
      </div>
    );
  }

  const sources = lyrics.available_sources || [];

  const hasSynced = preparedSyncedLines.length > 0;
  const topSpacerPx = hasSynced ? Math.max(120, Math.round(viewportHeight * 0.43)) : 16;
  const bottomSpacerPx = hasSynced ? Math.max(160, Math.round(viewportHeight * 0.5)) : 28;
  const showIntroCue =
    hasSynced &&
    activeLineIndex === -1 &&
    typeof syncedLines[0]?.start_ms === "number" &&
    syncedLines[0].start_ms! > 1200;

  const hasWordSyncData = Boolean(
    hasSynced && (lyrics.sync_type === "richsync" || lyrics.has_word_sync)
  );
  const isWordKinetic = hasWordSyncData && lyricsViewStyle === "word";

  if (singleLineBottom) {
    if (lyricsViewStyle === "hide") {
      return <div className="min-h-[88px]" />;
    }
    const isSyncingWords = lyrics.auto_sync_status === "syncing" && isWordKinetic;
    const activePrepared = activeLineIndex >= 0 ? preparedSyncedLines[activeLineIndex] : null;
    if (!hasSynced) {
      const nonEmptyPlain = plainLines.map((s) => s.trim()).filter(Boolean);
      if (nonEmptyPlain.length === 0) {
        return <div className="min-h-[88px]" />;
      }
      return (
        <div className="w-full min-h-[88px] flex flex-col items-center justify-center gap-1.5 px-4 text-center font-lyrics">
          <div className="max-h-[72px] overflow-y-auto text-[18px] sm:text-[22px] leading-[1.3] font-semibold text-white/90 whitespace-pre-line">
            {nonEmptyPlain.slice(0, 2).join("\n")}
          </div>
          {isSyncingWords && (
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-white/55">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              Syncing word timing...
            </span>
          )}
        </div>
      );
    }
    if (!activePrepared) {
      const firstLineText = preparedSyncedLines[0]?.line.text || "";
      return (
        <div className="w-full min-h-[88px] flex flex-col items-center justify-center gap-1.5 px-4 text-center font-lyrics">
          <span className="inline-flex items-center gap-2 tracking-[0.35em] animate-pulse text-white/75 text-[24px]">
            •••
          </span>
          {firstLineText && (
            <span className="text-xs sm:text-sm text-white/45 truncate max-w-md">
              {firstLineText}
            </span>
          )}
          {isSyncingWords && (
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-white/55">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              Syncing word timing...
            </span>
          )}
        </div>
      );
    }
    const { line } = activePrepared;
    const kineticWord =
      isWordKinetic && line.parts && activeWordIndex >= 0
        ? line.parts[activeWordIndex]?.text?.trim() || ""
        : "";
    return (
      <div className="w-full min-h-[88px] flex flex-col items-center justify-center gap-1 px-4 text-center font-lyrics">
        {isWordKinetic ? (
          kineticWord ? (
            <div
              key={`${lyrics.video_id}-${activeLineIndex}-${activeWordIndex}`}
              className="kinetic-word-in text-[38px] sm:text-[50px] lg:text-[60px] leading-[1.08] font-extrabold tracking-[0.04em] text-white/80 drop-shadow-[0_4px_24px_rgba(0,0,0,0.45)]"
            >
              {kineticWord}
            </div>
          ) : line.is_instrumental ? (
            <span
              className="inline-flex items-center gap-2 tracking-[0.35em] animate-pulse text-white/80 text-[28px]"
              aria-label="Instrumental break"
            >
              •••
            </span>
          ) : (
            <div className="min-h-[54px]" />
          )
        ) : (
          <div
            key={`${lyrics.video_id}-${activeLineIndex}`}
            className="text-[28px] sm:text-[36px] lg:text-[42px] leading-[1.18] font-bold tracking-[-0.025em] text-white animate-in fade-in zoom-in-95 duration-200"
          >
            {line.is_instrumental ? (
              <span
                className="inline-flex items-center gap-2 tracking-[0.35em] animate-pulse text-white/80"
                aria-label="Instrumental break"
              >
                •••
              </span>
            ) : hasWordSyncData && line.parts && line.parts.length > 0 ? (
              <span className="whitespace-pre-wrap">
                {line.parts.map((part, pIdx) => (
                  <span
                    key={pIdx}
                    ref={(el) => {
                      if (wordSpanRefs) wordSpanRefs.current[pIdx] = el;
                    }}
                    className={`inline-block whitespace-pre-wrap ${
                      part.is_background ? "text-[0.82em] opacity-85" : ""
                    }`}
                    style={{
                      backgroundImage: WORD_FILL_IDLE,
                      WebkitBackgroundClip: "text",
                      backgroundClip: "text",
                      color: "transparent",
                    }}
                  >
                    {part.text}
                  </span>
                ))}
              </span>
            ) : (
              <span>{line.text}</span>
            )}
          </div>
        )}
        {isSyncingWords && (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-white/50">
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
            Syncing word timing...
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden font-lyrics rounded-2xl bg-white/[0.08] backdrop-blur-2xl backdrop-saturate-150 border border-white/20 ring-1 ring-inset ring-white/10 shadow-[0_12px_40px_rgba(0,0,0,0.45)] p-3 sm:p-4">
      {/* Top Lyrics Controls: Display Modes, View Style (Word / Line / Hide) & Source Switcher */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 pb-2 px-1 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <div
              role="tablist"
              aria-label="Lyrics view style"
              className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.06] backdrop-blur-md border border-white/10 p-0.5 text-[11px] font-medium"
            >
              {(
                [
                  ...(hasWordSyncData ? [{ id: "word" as const, label: "Word" }] : []),
                  { id: "line" as const, label: "Line" },
                  { id: "hide" as const, label: "Hide" },
                ] as const
              ).map((opt) => {
                const effectiveSelected =
                  lyricsViewStyle === opt.id ||
                  (lyricsViewStyle === "word" && !hasWordSyncData && opt.id === "line");
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={effectiveSelected}
                    onClick={() => updateLyricsViewStyle(opt.id)}
                    className={`px-2.5 py-1 rounded-full transition-colors duration-200 ${
                      effectiveSelected
                        ? "bg-white text-[#030303] font-semibold shadow-sm"
                        : "text-white/70 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {modeOptions.length > 1 && lyricsViewStyle !== "hide" && (
              <div
                ref={modeTabListRef}
                role="tablist"
                aria-label="Lyrics display mode"
                className="relative inline-flex items-center gap-0.5 rounded-full bg-white/[0.06] backdrop-blur-md border border-white/10 p-0.5 text-[11px] font-medium"
              >
                {modePill.ready && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute left-0 top-0.5 bottom-0.5 rounded-full bg-white shadow-sm ${
                      modePill.animate
                        ? "transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        : ""
                    }`}
                    style={{
                      width: modePill.width,
                      transform: `translate3d(${modePill.left}px, 0, 0)`,
                    }}
                  />
                )}
                {modeOptions.map((opt) => {
                  const selected = displayMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      ref={(el) => {
                        modeTabBtnRefs.current[opt.id] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => {
                        userPickedDisplayModeRef.current = true;
                        setDisplayMode(opt.id);
                      }}
                      className={`relative z-10 px-2.5 py-1 rounded-full transition-colors duration-200 ${
                        selected
                          ? modePill.ready
                            ? "text-[#030303] font-semibold"
                            : "bg-white text-[#030303] font-semibold"
                          : "text-white/65 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {translating && (
              <span className="inline-flex items-center gap-1 text-[11px] text-white/55">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Translating</span>
              </span>
            )}
          </div>

          <div className="relative shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => {
                if (sources.length > 1) setSourceMenuOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-white/55 transition-colors ${
                sources.length > 1
                  ? "hover:text-white/90 hover:bg-white/[0.08] cursor-pointer"
                  : "cursor-default"
              }`}
            >
              <span>{lyrics.source || "Lyrics"}</span>
              {(loading || (lyrics.auto_sync_status === "syncing" && isWordKinetic)) && (
                <Loader2 className="h-3 w-3 animate-spin text-white/60" />
              )}
              {sources.length > 1 && <ChevronDown className="h-3 w-3 opacity-70" />}
            </button>

            {sourceMenuOpen && sources.length > 1 && (
              <div className="absolute right-0 top-full mt-1.5 z-30 min-w-[205px] rounded-xl bg-[#181818]/95 backdrop-blur-md border border-white/15 py-1 shadow-2xl">
                {sources.map((src) => {
                  const selected = src.key === lyrics.source_key;
                  return (
                    <button
                      key={src.key}
                      onClick={() => {
                        setSourceMenuOpen(false);
                        if (!selected) onSwitchSource(src.key);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left transition-colors ${
                        selected
                          ? "bg-white/10 text-white font-medium"
                          : "text-[#BBBBBB] hover:bg-white/[0.06] hover:text-white"
                      }`}
                    >
                      <span>{src.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      {/* Hidden state, Kinetic Word Stage, or Scrollable Better Lyrics Canvas */}
      {lyricsViewStyle === "hide" ? (
        <div className="relative flex-1 flex flex-col items-center justify-center text-center px-4">
          <p className="text-xs text-white/40">Lyrics hidden</p>
        </div>
      ) : isWordKinetic ? (
        <div className="relative flex-1 flex flex-col items-center justify-center px-4 text-center select-none overflow-hidden">
          {(() => {
            const activePrepared =
              activeLineIndex >= 0 ? preparedSyncedLines[activeLineIndex] : null;
            if (!activePrepared || activePrepared.line.is_instrumental) {
              return (
                <div className="flex items-center gap-2" aria-label="Instrumental break">
                  <span className="h-2.5 w-2.5 rounded-full bg-white/75 animate-pulse" />
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-white/55 animate-pulse"
                    style={{ animationDelay: "180ms" }}
                  />
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-white/35 animate-pulse"
                    style={{ animationDelay: "360ms" }}
                  />
                </div>
              );
            }
            const parts = activePrepared.line.parts;
            const currentWord =
              parts && parts.length > 0
                ? activeWordIndex >= 0
                  ? parts[activeWordIndex]?.text?.trim() || ""
                  : ""
                : activePrepared.line.text;
            if (!currentWord) {
              return null;
            }
            const translation =
              (displayMode === "meaning" || displayMode === "all") &&
              activePrepared.trText &&
              activePrepared.trText !== activePrepared.line.text
                ? activePrepared.trText
                : null;
            return (
              <div className="flex flex-col items-center gap-4 max-w-full">
                <div
                  key={`${lyrics.video_id}-${activeLineIndex}-${activeWordIndex}`}
                  className="kinetic-word-in text-[44px] sm:text-[58px] lg:text-[70px] leading-[1.05] font-extrabold tracking-[0.04em] text-white/80 drop-shadow-[0_4px_24px_rgba(0,0,0,0.45)] break-words"
                >
                  {currentWord}
                </div>
                {translation && (
                  <p className="text-sm sm:text-base text-white/55 font-medium max-w-md">
                    {translation}
                  </p>
                )}
              </div>
            );
          })()}
        </div>
      ) : (
      <div
        ref={scrollContainerRef}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        onScroll={() => {
          const curIdx = activeIdxRef.current;
          if (!isProgrammaticScrollRef.current && syncedLines.length > 0 && curIdx >= 0) {
            // Only lock if user dragged scrollbar directly outside wheel/touch
            const el = lineRefs.current[curIdx];
            const container = scrollContainerRef.current;
            if (el && container) {
              const ideal = Math.max(
                0,
                el.offsetTop + el.clientHeight * 0.5 - container.clientHeight * 0.5
              );
              if (Math.abs(container.scrollTop - ideal) > container.clientHeight * 0.42) {
                setManualScrollLock(true);
              }
            }
          }
        }}
        style={{
          maskImage:
            "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.5) 7%, #000 16%, #000 84%, rgba(0,0,0,0.5) 93%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.5) 7%, #000 16%, #000 84%, rgba(0,0,0,0.5) 93%, transparent 100%)",
        }}
        className="lyrics-scroll relative flex-1 overflow-y-auto px-1 sm:px-2"
      >
        {/* Top vertical centering spacer so line 0 starts in the middle */}
        <div
          style={{ height: topSpacerPx }}
          className="flex flex-col justify-end px-3 pb-3 shrink-0"
        >
          {showIntroCue && (
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="h-2 w-2 rounded-full bg-white/70 animate-pulse" />
              <span
                className="h-2 w-2 rounded-full bg-white/50 animate-pulse"
                style={{ animationDelay: "180ms" }}
              />
              <span
                className="h-2 w-2 rounded-full bg-white/35 animate-pulse"
                style={{ animationDelay: "360ms" }}
              />
            </div>
          )}
        </div>

        {hasSynced ? (
          <div
            className={
              hasLanguageHelpers && displayMode !== "original" ? "space-y-5" : "space-y-4"
            }
          >
            {preparedSyncedLines.map((prepared) => {
              const i = prepared.index;
              const isActive = i === activeLineIndex;
              const isPast = activeLineIndex >= 0 && i < activeLineIndex;
              const distance = activeLineIndex >= 0 ? Math.abs(i - activeLineIndex) : i;

              return (
                <LyricLineRow
                  key={`${i}-${prepared.line.start_ms ?? "p"}`}
                  prepared={prepared}
                  displayMode={displayMode}
                  isActive={isActive}
                  isPast={isPast}
                  distance={distance}
                  hasActiveLine={activeLineIndex >= 0}
                  hasTimestamps={lyrics.has_timestamps}
                  wordSpanRefs={isActive ? wordSpanRefs : undefined}
                  registerLineRef={registerLineRef}
                  onLineClick={handleLineClick}
                />
              );
            })}
          </div>
        ) : (
          <div className={`${hasLanguageHelpers ? "space-y-4" : "space-y-3"} px-3`}>
            {preparedPlainLines.map((item, i) => {
              if (!item.trimmed) {
                return <div key={i} className="h-3" />;
              }
              const useSingLead = displayMode === "sing" && item.showRom;
              const showRomBelow = displayMode === "all" && item.showRom;
              const showTrBelow =
                (displayMode === "all" || displayMode === "sing" || displayMode === "meaning") &&
                item.showTr;

              return (
                <div key={i} className="space-y-1">
                  <p className="text-base font-medium leading-relaxed text-white/95">
                    {useSingLead ? item.romText : item.trimmed}
                  </p>
                  {showRomBelow && (
                    <p className="text-xs tracking-wide text-white/55">{item.romText}</p>
                  )}
                  {showTrBelow && (
                    <p className="text-sm text-white/80">{item.trText}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Quiet Songwriter Credits */}
        {lyrics.songwriters && lyrics.songwriters.length > 0 && (
          <div className="mt-8 pt-4 px-3 border-t border-white/[0.08] text-xs text-white/45">
            <p className="truncate">Written by {lyrics.songwriters.join(", ")}</p>
          </div>
        )}

        {/* Bottom vertical centering spacer so final lines remain centered */}
        <div style={{ height: bottomSpacerPx }} className="shrink-0" />
      </div>
      )}

      {/* Floating "Sync to current" pill when user scrolls manually */}
      {manualScrollLock && activeLineIndex >= 0 && (
        <div className="pointer-events-none absolute bottom-4 inset-x-0 flex justify-center">
          <button
            onClick={handleSnapToCurrent}
            className="pointer-events-auto rounded-full bg-white text-[#030303] px-3.5 py-1.5 text-xs font-semibold shadow-xl hover:bg-white/90 transition-all"
          >
            Sync to current
          </button>
        </div>
      )}
    </div>
  );
}
