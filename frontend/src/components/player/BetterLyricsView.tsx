"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronUp, Loader2 } from "lucide-react";
import {
  PlayerLyricsResponse,
  SyncedLyricLine,
  translatePlayerLyrics,
} from "@/lib/api";

interface BetterLyricsViewProps {
  videoId: string;
  lyrics: PlayerLyricsResponse | null;
  loading: boolean;
  isPlaying: boolean;
  progressSec: number;
  getPlaybackTimeSec: () => number;
  onSeek: (seconds: number) => void;
  onSwitchSource: (sourceKey: string) => Promise<void>;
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

function syncBadgeLabel(syncType?: string): string {
  if (syncType === "richsync") return "Syllable sync";
  if (syncType === "linesync") return "Line sync";
  return "Static";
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

export default function BetterLyricsView({
  videoId,
  lyrics,
  loading,
  isPlaying,
  progressSec,
  getPlaybackTimeSec,
  onSeek,
  onSwitchSource,
}: BetterLyricsViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isProgrammaticScrollRef = useRef(false);
  const scrollAnimRafRef = useRef<number>(0);
  const lastAutoScrollIdxRef = useRef<number>(-1);

  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [manualScrollLock, setManualScrollLock] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [timeMs, setTimeMs] = useState(() => Math.round(progressSec * 1000));

  const [translating, setTranslating] = useState(false);
  const [translations, setTranslations] = useState<string[]>([]);
  const [romanizations, setRomanizations] = useState<string[]>([]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    setManualScrollLock(false);
    lastAutoScrollIdxRef.current = -1;
    setTranslations([]);
    setRomanizations([]);
    setSourceMenuOpen(false);
    if (scrollAnimRafRef.current) {
      cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = 0;
    }
  }, [videoId]);

  useEffect(() => {
    return () => {
      if (scrollAnimRafRef.current) {
        cancelAnimationFrame(scrollAnimRafRef.current);
      }
    };
  }, []);

  // 60fps clock inside Lyrics view for fluid Better Lyrics syllable sweep
  useEffect(() => {
    setTimeMs(Math.round(getPlaybackTimeSec() * 1000));
    if (!isPlaying || !lyrics?.has_timestamps) return;

    let rafId = 0;
    const tick = () => {
      setTimeMs(Math.round(getPlaybackTimeSec() * 1000));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, lyrics?.has_timestamps, progressSec, getPlaybackTimeSec]);

  const syncedLines = useMemo<SyncedLyricLine[]>(
    () => (lyrics?.has_timestamps && lyrics?.synced_lines ? lyrics.synced_lines : []),
    [lyrics]
  );

  const plainLines = useMemo<string[]>(() => {
    if (syncedLines.length > 0) return syncedLines.map((l) => l.text);
    if (!lyrics?.lyrics) return [];
    return lyrics.lyrics.split(/\r?\n/);
  }, [syncedLines, lyrics?.lyrics]);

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

  // Detect active line index from timestamp
  const activeLineIndex = useMemo(() => {
    if (syncedLines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < syncedLines.length; i++) {
      const start = syncedLines[i].start_ms;
      if (typeof start === "number" && timeMs >= start - 60) {
        idx = i;
      }
    }
    return idx;
  }, [syncedLines, timeMs]);

  const hasMultipleAgents = useMemo(() => {
    const agents = new Set(syncedLines.map((l) => l.agent).filter(Boolean));
    return agents.size > 1;
  }, [syncedLines]);

  const scrollToLine = useCallback(
    (idx: number, smooth: boolean = true) => {
      const el = lineRefs.current[idx];
      const container = scrollContainerRef.current;
      if (!el || !container) return;

      const targetTop = Math.max(
        0,
        el.offsetTop - container.clientHeight * 0.34 + el.clientHeight * 0.5
      );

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
      if (Math.abs(delta) < 2) return;

      const durationMs = 460;
      const startTime = performance.now();
      isProgrammaticScrollRef.current = true;

      const step = (now: number) => {
        const elapsed = now - startTime;
        const p = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - p, 3);
        container.scrollTop = startTop + delta * eased;

        if (p < 1) {
          scrollAnimRafRef.current = requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = 0;
          isProgrammaticScrollRef.current = false;
        }
      };

      scrollAnimRafRef.current = requestAnimationFrame(step);
    },
    [reducedMotion]
  );

  useEffect(() => {
    if (
      activeLineIndex >= 0 &&
      !manualScrollLock &&
      activeLineIndex !== lastAutoScrollIdxRef.current
    ) {
      lastAutoScrollIdxRef.current = activeLineIndex;
      scrollToLine(activeLineIndex, true);
    }
  }, [activeLineIndex, manualScrollLock, scrollToLine]);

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
    if (activeLineIndex >= 0) {
      lastAutoScrollIdxRef.current = activeLineIndex;
      scrollToLine(activeLineIndex, true);
    }
  }, [activeLineIndex, scrollToLine]);

  if (loading && !lyrics) {
    return (
      <div className="flex h-full min-h-[240px] items-center justify-center gap-2.5 text-sm text-[#AAAAAA]">
        <Loader2 className="h-4 w-4 animate-spin text-white" />
        <span>Fetching synced lyrics...</span>
      </div>
    );
  }

  if (!lyrics || (!lyrics.lyrics && syncedLines.length === 0)) {
    return (
      <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-center px-4">
        <p className="text-sm text-[#AAAAAA]">No lyrics found for this track.</p>
        <p className="text-xs text-[#6F6F6F]">
          Checked Better Lyrics, Unison, LRCLIB, and YouTube Music.
        </p>
      </div>
    );
  }

  const sources = lyrics.available_sources || [];

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Scrollable Better Lyrics Canvas */}
      <div
        ref={scrollContainerRef}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        onScroll={() => {
          if (!isProgrammaticScrollRef.current && syncedLines.length > 0 && activeLineIndex >= 0) {
            // Only lock if user dragged scrollbar directly outside wheel/touch
            const el = lineRefs.current[activeLineIndex];
            const container = scrollContainerRef.current;
            if (el && container) {
              const ideal = el.offsetTop - container.clientHeight * 0.34 + el.clientHeight * 0.5;
              if (Math.abs(container.scrollTop - ideal) > container.clientHeight * 0.45) {
                setManualScrollLock(true);
              }
            }
          }
        }}
        style={{
          maskImage:
            "linear-gradient(to bottom, transparent 0%, #000 7%, #000 84%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, transparent 0%, #000 7%, #000 84%, transparent 100%)",
        }}
        className="relative flex-1 overflow-y-auto pt-8 pb-20 pr-2 space-y-5"
      >
        {syncedLines.length > 0 ? (
          syncedLines.map((line, i) => {
            const isActive = i === activeLineIndex;
            const isPast = activeLineIndex >= 0 && i < activeLineIndex;
            const distance = activeLineIndex >= 0 ? Math.abs(i - activeLineIndex) : 0;
            const isSecondaryAgent =
              hasMultipleAgents && (line.agent === "v2" || line.agent === "v1000");

            const lineHasNonLatin = hasNonLatinChars(line.text);
            const rawNorm = normalizeForCompare(line.text);
            const romText = romanizations[i] || "";
            const trText = translations[i] || "";
            const showRom = Boolean(
              lineHasNonLatin && romText && normalizeForCompare(romText) !== rawNorm
            );
            const showTr = Boolean(
              trText && rawNorm.length > 0 && normalizeForCompare(trText) !== rawNorm
            );

            const blurClass =
              isActive || activeLineIndex < 0
                ? "blur-0"
                : distance === 1
                ? "blur-[0.35px] group-hover:blur-0"
                : distance === 2
                ? "blur-[0.75px] group-hover:blur-0"
                : "blur-[1.15px] group-hover:blur-0";

            return (
              <button
                key={`${i}-${line.start_ms ?? "p"}`}
                ref={(el) => {
                  lineRefs.current[i] = el;
                }}
                onClick={() => {
                  if (typeof line.start_ms === "number") {
                    setManualScrollLock(false);
                    onSeek(line.start_ms / 1000);
                  }
                }}
                className={`group block w-full rounded-xl px-2.5 py-2 transition-colors duration-200 ${
                  isSecondaryAgent ? "text-right" : "text-left"
                } ${typeof line.start_ms === "number" ? "cursor-pointer hover:bg-white/[0.04]" : "cursor-default"}`}
              >
                <div
                  className={`text-[21px] sm:text-[24px] leading-[1.28] font-semibold tracking-[-0.02em] transition-[transform,opacity,filter,color] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${blurClass} ${
                    isActive
                      ? "text-white scale-100 opacity-100"
                      : isPast
                      ? "text-white/[0.36] scale-[0.95] group-hover:text-white/85 group-hover:scale-[0.975]"
                      : "text-white/[0.30] scale-[0.95] group-hover:text-white/85 group-hover:scale-[0.975]"
                  }`}
                  style={{
                    transformOrigin: isSecondaryAgent ? "right center" : "left center",
                  }}
                >
                  {line.parts && line.parts.length > 0 && isActive ? (
                    <span className="whitespace-pre-wrap">
                      {line.parts.map((part, pIdx) => {
                        const dur = Math.max(1, part.end_ms - part.start_ms);
                        const ratio = clamp((timeMs - part.start_ms) / dur, 0, 1);
                        const activeWord = ratio > 0 && ratio < 1;
                        const head = Math.round(ratio * 124 * 10) / 10;
                        const solid = Math.max(0, Math.round((head - 24) * 10) / 10);
                        const lift =
                          !reducedMotion && activeWord ? Math.sin(ratio * Math.PI) * -2.2 : 0;

                        return (
                          <span
                            key={pIdx}
                            className={`inline-block whitespace-pre-wrap ${
                              part.is_background ? "text-[0.82em] opacity-85" : ""
                            }`}
                            style={{
                              backgroundImage:
                                ratio >= 1
                                  ? "linear-gradient(90deg, #FFFFFF 0%, #FFFFFF 100%)"
                                  : ratio <= 0
                                    ? "linear-gradient(90deg, rgba(255,255,255,0.30) 0%, rgba(255,255,255,0.30) 100%)"
                                    : `linear-gradient(90deg, #FFFFFF ${solid}%, rgba(255,255,255,0.30) ${Math.min(100, head)}%)`,
                              WebkitBackgroundClip: "text",
                              backgroundClip: "text",
                              color: "transparent",
                              transform: lift ? `translateY(${lift.toFixed(2)}px)` : undefined,
                              textShadow: activeWord
                                ? "0 0 20px rgba(255,255,255,0.32)"
                                : undefined,
                            }}
                          >
                            {part.text}
                          </span>
                        );
                      })}
                    </span>
                  ) : (
                    <span
                      style={
                        isActive && lyrics.has_timestamps
                          ? { textShadow: "0 0 22px rgba(255,255,255,0.22)" }
                          : undefined
                      }
                    >
                      {line.text}
                    </span>
                  )}
                </div>

                {showRom && (
                  <p
                    className={`mt-1 text-xs tracking-wide transition-opacity duration-300 ${
                      isActive ? "text-white/75" : "text-white/38 group-hover:text-white/65"
                    }`}
                  >
                    {romText}
                  </p>
                )}

                {showTr && (
                  <p
                    className={`mt-0.5 text-sm font-normal transition-opacity duration-300 ${
                      isActive ? "text-white/85" : "text-white/42 group-hover:text-white/70"
                    }`}
                  >
                    {trText}
                  </p>
                )}
              </button>
            );
          })
        ) : (
          <div className="space-y-3 px-2.5">
            {plainLines.map((txt, i) => {
              const trimmed = txt.trim();
              if (!trimmed) {
                return <div key={i} className="h-3" />;
              }
              const lineHasNonLatin = hasNonLatinChars(trimmed);
              const rawNorm = normalizeForCompare(trimmed);
              const romText = romanizations[i] || "";
              const trText = translations[i] || "";
              const showRom = Boolean(
                lineHasNonLatin && romText && normalizeForCompare(romText) !== rawNorm
              );
              const showTr = Boolean(trText && normalizeForCompare(trText) !== rawNorm);
              return (
                <div key={i} className="space-y-0.5">
                  <p className="text-base leading-relaxed text-white/90">{trimmed}</p>
                  {showRom && <p className="text-xs text-white/55">{romText}</p>}
                  {showTr && <p className="text-sm text-white/75">{trText}</p>}
                </div>
              );
            })}
          </div>
        )}

        {/* Quiet Footer Credits & Provider Attribution */}
        <div className="pt-6 pb-4 px-2.5 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs text-white/45">
          <div className="min-w-0 flex-1">
            {lyrics.songwriters && lyrics.songwriters.length > 0 ? (
              <p className="truncate">Written by {lyrics.songwriters.join(", ")}</p>
            ) : translating ? (
              <span className="inline-flex items-center gap-1.5 text-white/60">
                <Loader2 className="h-3 w-3 animate-spin" />
                Translating...
              </span>
            ) : null}
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (sources.length > 1) setSourceMenuOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1 text-[11px] text-white/45 transition-colors ${
                sources.length > 1 ? "hover:text-white/80 cursor-pointer" : "cursor-default"
              }`}
            >
              <span>{lyrics.source || "Lyrics"}</span>
              <span>· {syncBadgeLabel(lyrics.sync_type)}</span>
              {loading && <Loader2 className="h-3 w-3 animate-spin text-white/60" />}
              {sources.length > 1 && <ChevronUp className="h-3 w-3 opacity-70" />}
            </button>

            {sourceMenuOpen && sources.length > 1 && (
              <div className="absolute right-0 bottom-full mb-2 z-30 min-w-[205px] rounded-lg bg-[#1A1A1A] border border-white/15 py-1 shadow-2xl">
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
                      <span className="text-[10px] text-[#888888]">
                        {syncBadgeLabel(src.sync_type)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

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
