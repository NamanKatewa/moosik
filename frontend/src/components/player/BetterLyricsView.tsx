"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Languages,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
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

const TRANSLATE_LANGS = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "pt", label: "Portuguese" },
];

function syncBadgeLabel(syncType?: string): string {
  if (syncType === "richsync") return "Syllable sync";
  if (syncType === "linesync") return "Line sync";
  return "Static";
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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
  const lastAutoScrollIdxRef = useRef<number>(-1);

  const [offsetMs, setOffsetMs] = useState(0);
  const [showOffsetTray, setShowOffsetTray] = useState(false);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);

  const [manualScrollLock, setManualScrollLock] = useState(false);
  const [timeMs, setTimeMs] = useState(() => Math.round(progressSec * 1000));

  // Translation & Romanization state
  const [showTranslation, setShowTranslation] = useState(false);
  const [showRomanization, setShowRomanization] = useState(false);
  const [targetLang, setTargetLang] = useState("en");
  const [translating, setTranslating] = useState(false);
  const [translations, setTranslations] = useState<string[]>([]);
  const [romanizations, setRomanizations] = useState<string[]>([]);

  // Restore saved offset per track
  useEffect(() => {
    setManualScrollLock(false);
    lastAutoScrollIdxRef.current = -1;
    setTranslations([]);
    setRomanizations([]);
    setSourceMenuOpen(false);
    try {
      const saved = localStorage.getItem(`moosik_lyrics_offset_${videoId}`);
      setOffsetMs(saved ? Number(saved) || 0 : 0);
    } catch {
      setOffsetMs(0);
    }
  }, [videoId]);

  const updateOffset = useCallback(
    (next: number) => {
      const clamped = clamp(Math.round(next), -5000, 5000);
      setOffsetMs(clamped);
      try {
        if (clamped === 0) {
          localStorage.removeItem(`moosik_lyrics_offset_${videoId}`);
        } else {
          localStorage.setItem(`moosik_lyrics_offset_${videoId}`, String(clamped));
        }
      } catch {}
    },
    [videoId]
  );

  // Smooth 60fps clock inside Lyrics view for syllable-level fill
  useEffect(() => {
    setTimeMs(Math.round(getPlaybackTimeSec() * 1000) + offsetMs);
    if (!isPlaying || !lyrics?.has_timestamps) return;

    let rafId = 0;
    const tick = () => {
      setTimeMs(Math.round(getPlaybackTimeSec() * 1000) + offsetMs);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, lyrics?.has_timestamps, offsetMs, progressSec, getPlaybackTimeSec]);

  const syncedLines = useMemo<SyncedLyricLine[]>(
    () => (lyrics?.has_timestamps && lyrics?.synced_lines ? lyrics.synced_lines : []),
    [lyrics]
  );

  const plainLines = useMemo<string[]>(() => {
    if (syncedLines.length > 0) return syncedLines.map((l) => l.text);
    if (!lyrics?.lyrics) return [];
    return lyrics.lyrics.split(/\r?\n/);
  }, [syncedLines, lyrics?.lyrics]);

  // Fetch translation / romanization lazily when enabled
  useEffect(() => {
    if ((!showTranslation && !showRomanization) || plainLines.length === 0) return;

    let cancelled = false;
    setTranslating(true);
    translatePlayerLyrics({
      lines: plainLines,
      target_lang: targetLang,
      romanize: showRomanization,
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
  }, [showTranslation, showRomanization, targetLang, plainLines, lyrics?.language]);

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

  const scrollToLine = useCallback((idx: number, smooth: boolean = true) => {
    const el = lineRefs.current[idx];
    const container = scrollContainerRef.current;
    if (!el || !container) return;

    const targetTop = el.offsetTop - container.clientHeight * 0.36 + el.clientHeight * 0.5;
    isProgrammaticScrollRef.current = true;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: smooth ? "smooth" : "auto",
    });
    setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, 550);
  }, []);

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
    if (!isProgrammaticScrollRef.current && syncedLines.length > 0) {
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
      {/* Compact Better Lyrics Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08] shrink-0">
        {/* Source Switcher */}
        <div className="relative">
          <button
            onClick={() => {
              if (sources.length > 1) setSourceMenuOpen((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-white/85 transition-colors ${
              sources.length > 1 ? "hover:bg-white/[0.12] cursor-pointer" : "cursor-default"
            }`}
            title="Lyrics provider"
          >
            <Sparkles className="h-3 w-3 text-white/70" />
            <span>{lyrics.source || "Lyrics"}</span>
            <span className="text-white/45">· {syncBadgeLabel(lyrics.sync_type)}</span>
            {sources.length > 1 && <ChevronDown className="h-3 w-3 text-white/60" />}
            {loading && <Loader2 className="h-3 w-3 animate-spin text-white/70" />}
          </button>

          {sourceMenuOpen && sources.length > 1 && (
            <div className="absolute left-0 top-full mt-1.5 z-30 min-w-[210px] rounded-lg bg-[#1A1A1A] border border-white/15 py-1 shadow-2xl">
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

        {/* Translation / Romanization / Sync Offset */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setShowRomanization((v) => !v)}
            title="Toggle romanization"
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              showRomanization
                ? "bg-white text-[#030303]"
                : "bg-white/[0.07] text-[#BBBBBB] hover:text-white hover:bg-white/[0.12]"
            }`}
          >
            <span>Aa</span>
          </button>

          <div className="inline-flex items-center rounded-full bg-white/[0.07]">
            <button
              onClick={() => setShowTranslation((v) => !v)}
              title="Toggle lyrics translation"
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                showTranslation
                  ? "bg-white text-[#030303]"
                  : "text-[#BBBBBB] hover:text-white hover:bg-white/[0.12]"
              }`}
            >
              <Languages className="h-3 w-3" />
              <span>{targetLang.toUpperCase()}</span>
            </button>
            {showTranslation && (
              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                aria-label="Translation language"
                className="bg-transparent pr-2 pl-0.5 py-1 text-[11px] text-white outline-none cursor-pointer"
              >
                {TRANSLATE_LANGS.map((l) => (
                  <option key={l.code} value={l.code} className="bg-[#181818] text-white">
                    {l.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          {lyrics.has_timestamps && (
            <button
              onClick={() => setShowOffsetTray((v) => !v)}
              title="Adjust lyrics timing offset"
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                showOffsetTray || offsetMs !== 0
                  ? "bg-white/15 text-white"
                  : "bg-white/[0.07] text-[#BBBBBB] hover:text-white hover:bg-white/[0.12]"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              {offsetMs !== 0 && (
                <span className="tabular-nums">
                  {offsetMs > 0 ? `+${(offsetMs / 1000).toFixed(2)}s` : `${(offsetMs / 1000).toFixed(2)}s`}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Expandable Offset Fine-Tune Tray */}
      {showOffsetTray && lyrics.has_timestamps && (
        <div className="flex items-center justify-between gap-3 py-2 px-3 mt-2 rounded-lg bg-[#141414] border border-white/10 text-xs shrink-0">
          <span className="text-[#AAAAAA]">Sync offset</span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => updateOffset(offsetMs - 250)}
              aria-label="Delay lyrics by 0.25s"
              className="p-1 rounded bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="min-w-[60px] text-center tabular-nums text-white font-medium">
              {offsetMs >= 0 ? `+${(offsetMs / 1000).toFixed(2)}s` : `${(offsetMs / 1000).toFixed(2)}s`}
            </span>
            <button
              onClick={() => updateOffset(offsetMs + 250)}
              aria-label="Advance lyrics by 0.25s"
              className="p-1 rounded bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              <Plus className="h-3 w-3" />
            </button>
            {offsetMs !== 0 && (
              <button
                onClick={() => updateOffset(0)}
                aria-label="Reset lyrics offset"
                className="p-1 rounded text-[#AAAAAA] hover:text-white transition-colors ml-1"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Lyrics Canvas */}
      <div
        ref={scrollContainerRef}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        className="relative flex-1 overflow-y-auto py-6 pr-2 space-y-4 scroll-smooth"
      >
        {syncedLines.length > 0 ? (
          syncedLines.map((line, i) => {
            const isActive = i === activeLineIndex;
            const isPast = activeLineIndex >= 0 && i < activeLineIndex;
            const distance = activeLineIndex >= 0 ? Math.abs(i - activeLineIndex) : 0;
            const isSecondaryAgent =
              hasMultipleAgents && (line.agent === "v2" || line.agent === "v1000");

            const romText = showRomanization ? romanizations[i] : "";
            const trText = showTranslation ? translations[i] : "";
            const showRom = Boolean(
              romText && romText.toLowerCase().trim() !== line.text.toLowerCase().trim()
            );
            const showTr = Boolean(
              trText && trText.toLowerCase().trim() !== line.text.toLowerCase().trim()
            );

            // Depth blur keeps focus anchored on current phrase without feeling noisy
            const blurClass =
              isActive || activeLineIndex < 0
                ? ""
                : distance === 1
                ? "blur-[0.35px] group-hover:blur-0"
                : "blur-[0.75px] group-hover:blur-0";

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
                className={`group block w-full rounded-lg px-2 py-1.5 transition-all duration-300 ${
                  isSecondaryAgent ? "text-right" : "text-left"
                } ${typeof line.start_ms === "number" ? "cursor-pointer hover:bg-white/[0.04]" : "cursor-default"}`}
              >
                <div
                  className={`text-[21px] sm:text-[23px] leading-[1.32] font-bold tracking-tight transition-all duration-300 ${blurClass} ${
                    isActive
                      ? "text-white scale-[1.01] origin-left"
                      : isPast
                      ? "text-white/40 group-hover:text-white/80"
                      : "text-white/35 group-hover:text-white/80"
                  }`}
                  style={isSecondaryAgent && isActive ? { transformOrigin: "right center" } : undefined}
                >
                  {line.parts && line.parts.length > 0 && isActive ? (
                    <span className="whitespace-pre-wrap">
                      {line.parts.map((part, pIdx) => {
                        const dur = Math.max(1, part.end_ms - part.start_ms);
                        const ratio = clamp((timeMs - part.start_ms) / dur, 0, 1);
                        const pct = Math.round(ratio * 1000) / 10;
                        const activeWord = ratio > 0 && ratio < 1;

                        return (
                          <span
                            key={pIdx}
                            className={`inline transition-transform duration-150 ${
                              part.is_background ? "text-[0.8em] opacity-85" : ""
                            }`}
                            style={{
                              backgroundImage: `linear-gradient(90deg, #FFFFFF ${pct}%, rgba(255,255,255,0.36) ${pct}%)`,
                              WebkitBackgroundClip: "text",
                              backgroundClip: "text",
                              color: "transparent",
                              textShadow: activeWord
                                ? "0 0 18px rgba(255,255,255,0.22)"
                                : undefined,
                            }}
                          >
                            {part.text}
                          </span>
                        );
                      })}
                    </span>
                  ) : (
                    <span>{line.text}</span>
                  )}
                </div>

                {showRom && (
                  <p
                    className={`mt-1 text-xs tracking-wide transition-colors ${
                      isActive ? "text-white/75" : "text-white/40"
                    }`}
                  >
                    {romText}
                  </p>
                )}

                {showTr && (
                  <p
                    className={`mt-0.5 text-sm font-normal transition-colors ${
                      isActive ? "text-white/85" : "text-white/45"
                    }`}
                  >
                    {trText}
                  </p>
                )}
              </button>
            );
          })
        ) : (
          <div className="space-y-2.5 px-2">
            {plainLines.map((txt, i) => {
              const trimmed = txt.trim();
              if (!trimmed) {
                return <div key={i} className="h-3" />;
              }
              const romText = showRomanization ? romanizations[i] : "";
              const trText = showTranslation ? translations[i] : "";
              return (
                <div key={i} className="space-y-0.5">
                  <p className="text-base leading-relaxed text-white/90">{trimmed}</p>
                  {romText && romText.trim() !== trimmed && (
                    <p className="text-xs text-white/55">{romText}</p>
                  )}
                  {trText && trText.trim() !== trimmed && (
                    <p className="text-sm text-white/70">{trText}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {(lyrics.songwriters?.length || translating) && (
          <div className="pt-6 pb-4 px-2 border-t border-white/[0.08] flex items-center justify-between gap-2 text-xs text-[#717171]">
            {lyrics.songwriters && lyrics.songwriters.length > 0 ? (
              <p className="truncate">Written by {lyrics.songwriters.join(", ")}</p>
            ) : (
              <span />
            )}
            {translating && (
              <span className="inline-flex items-center gap-1 text-[#AAAAAA]">
                <Loader2 className="h-3 w-3 animate-spin" />
                Translating...
              </span>
            )}
          </div>
        )}
      </div>

      {/* Floating "Snap to active" pill when user scrolls manually */}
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
