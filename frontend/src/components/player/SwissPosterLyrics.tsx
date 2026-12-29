"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LyricWordPart, PlayerLyricsResponse, PlayerTrackItem } from "@/lib/api";
import { createAudioBandsScratch, sampleAudioBands } from "@/lib/audioAnalyser";
import {
  DEFAULT_PRIMARY_RGB,
  DEFAULT_SECONDARY_RGB,
  Rgb,
  sampleColorsFromSource,
} from "@/lib/liveColorSampler";
import { mapMvTimeToSongTime, VideoAlignmentSegment } from "@/lib/videoTimeMap";

interface SwissPosterLyricsProps {
  track: PlayerTrackItem;
  lyrics: PlayerLyricsResponse | null;
  loading?: boolean;
  artworkUrl?: string;
  videoElement?: HTMLVideoElement | null;
  getRoomCanvas?: () => HTMLCanvasElement | null;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
  active: boolean;
  getPlaybackTimeSec: () => number;
  autoSyncOffsetMs?: number;
  autoSyncSegments?: VideoAlignmentSegment[];
  granularity?: "line" | "word";
}

interface PosterSlot {
  style: React.CSSProperties;
  align: "left" | "right";
  baseTilt: number;
}

// Peripheral negative-space zones around the center artwork & track meta
const POSTER_SLOTS: PosterSlot[] = [
  { style: { top: "13%", left: "3%" }, align: "left", baseTilt: -2.5 },
  { style: { top: "14%", right: "3%" }, align: "right", baseTilt: 2.2 },
  { style: { top: "40%", left: "2.5%" }, align: "left", baseTilt: 1.4 },
  { style: { top: "38%", right: "2.5%" }, align: "right", baseTilt: -1.8 },
  { style: { bottom: "17%", left: "3.5%" }, align: "left", baseTilt: -1.5 },
  { style: { bottom: "25%", right: "3.5%" }, align: "right", baseTilt: 2.6 },
  { style: { top: "26%", left: "5.5%" }, align: "left", baseTilt: 3.1 },
  { style: { top: "25%", right: "5.5%" }, align: "right", baseTilt: -2.8 },
];

interface PosterFont {
  id: string;
  family: string;
  weight: number;
  style?: "normal" | "italic";
  letterSpacing: string;
  lineHeight: number;
  uppercase: boolean;
  scale: number;
  bucket: "heavy" | "mid" | "soft";
}

const POSTER_FONTS: PosterFont[] = [
  {
    id: "anton",
    family: "var(--font-poster-anton), sans-serif",
    weight: 400,
    letterSpacing: "0.01em",
    lineHeight: 0.9,
    uppercase: true,
    scale: 1.08,
    bucket: "heavy",
  },
  {
    id: "syne",
    family: "var(--font-poster-syne), sans-serif",
    weight: 800,
    letterSpacing: "-0.04em",
    lineHeight: 0.92,
    uppercase: true,
    scale: 0.92,
    bucket: "heavy",
  },
  {
    id: "archivo",
    family: "var(--font-poster-archivo), sans-serif",
    weight: 400,
    letterSpacing: "-0.025em",
    lineHeight: 0.93,
    uppercase: true,
    scale: 0.96,
    bucket: "mid",
  },
  {
    id: "unbounded",
    family: "var(--font-poster-unbounded), sans-serif",
    weight: 800,
    letterSpacing: "-0.03em",
    lineHeight: 0.95,
    uppercase: true,
    scale: 0.84,
    bucket: "mid",
  },
  {
    id: "space",
    family: "var(--font-poster-space), sans-serif",
    weight: 700,
    letterSpacing: "-0.035em",
    lineHeight: 0.94,
    uppercase: true,
    scale: 1.0,
    bucket: "mid",
  },
  {
    id: "serif",
    family: "var(--font-poster-serif), serif",
    weight: 400,
    style: "italic",
    letterSpacing: "-0.01em",
    lineHeight: 0.95,
    uppercase: false,
    scale: 1.24,
    bucket: "soft",
  },
  {
    id: "bodoni",
    family: "var(--font-poster-bodoni), serif",
    weight: 700,
    style: "italic",
    letterSpacing: "-0.02em",
    lineHeight: 0.96,
    uppercase: false,
    scale: 1.06,
    bucket: "soft",
  },
];

function pickPosterFont(
  intensity: number,
  vocalLevel: number,
  lastFontId: string | null
): PosterFont {
  let targetBucket: PosterFont["bucket"] = "mid";
  if (intensity >= 0.56) {
    targetBucket = "heavy";
  } else if (intensity < 0.24 || (vocalLevel > 0.52 && intensity < 0.36)) {
    targetBucket = "soft";
  } else {
    targetBucket = "mid";
  }
  // Occasional surprise cross-bucket pick keeps even steady sections visually lively.
  const useBucket = Math.random() < 0.78;
  const pool = POSTER_FONTS.filter((f) =>
    (useBucket ? f.bucket === targetBucket : true) && f.id !== lastFontId
  );
  const candidates = pool.length > 0 ? pool : POSTER_FONTS.filter((f) => f.id !== lastFontId);
  return candidates[Math.floor(Math.random() * candidates.length)] ?? POSTER_FONTS[0];
}

interface StampedPhrase {
  id: string;
  text: string;
  parts: LyricWordPart[] | null;
  wordIdx?: number;
  slotIndex: number;
  offsetX: number;
  offsetY: number;
  intensity: number; // 0..1 captured from bass/energy at stamp time
  tilt: number;
  useSecondary: boolean;
  font: PosterFont;
}

function sampleFallbackFromArtwork(
  artworkUrl: string | undefined,
  onColors: (next: [Rgb, Rgb]) => void
): () => void {
  if (!artworkUrl) {
    onColors([DEFAULT_PRIMARY_RGB, DEFAULT_SECONDARY_RGB]);
    return () => {};
  }
  let cancelled = false;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    if (cancelled) return;
    const c = document.createElement("canvas");
    c.width = 12;
    c.height = 12;
    const g = c.getContext("2d");
    const sampled = g ? sampleColorsFromSource(img, g, 12) : null;
    onColors(sampled ?? [DEFAULT_PRIMARY_RGB, DEFAULT_SECONDARY_RGB]);
  };
  img.onerror = () => {
    if (!cancelled) onColors([DEFAULT_PRIMARY_RGB, DEFAULT_SECONDARY_RGB]);
  };
  img.src = artworkUrl;
  return () => {
    cancelled = true;
  };
}

export default function SwissPosterLyrics({
  track,
  lyrics,
  loading = false,
  artworkUrl,
  videoElement = null,
  getRoomCanvas,
  audioElement,
  isPlaying,
  active,
  getPlaybackTimeSec,
  autoSyncOffsetMs = 0,
  autoSyncSegments,
  granularity = "line",
}: SwissPosterLyricsProps) {
  const isWordMode = granularity === "word";
  const [stamps, setStamps] = useState<StampedPhrase[]>([]);
  const [activeWordIndex, setActiveWordIndex] = useState(-1);
  const [colors, setColors] = useState<[Rgb, Rgb]>([DEFAULT_PRIMARY_RGB, DEFAULT_SECONDARY_RGB]);

  const activeStampElRef = useRef<HTMLDivElement | null>(null);
  const activeWordElRef = useRef<HTMLSpanElement | null>(null);
  const lastWordFillPctRef = useRef<number>(-1);
  const bandsRef = useRef(createAudioBandsScratch());
  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastLineIdxRef = useRef<number>(-1);
  const lastWordIdxRef = useRef<number>(-1);
  const lastWordStampKeyRef = useRef<string>("");
  const lastSlotIdxRef = useRef<number>(-1);
  const lastFontIdRef = useRef<string | null>(null);
  const activeSlotSetRef = useRef<number[]>([]);
  const stampSeqRef = useRef<number>(0);
  const lastVideoSampleMsRef = useRef<number>(0);
  const lastPlainAdvanceMsRef = useRef<number>(0);
  const liveScaleRef = useRef<number>(1);
  const rollingIntensityRef = useRef<number>(0);
  const liveTiltOffsetRef = useRef<number>(0);
  const lastTiltDirRef = useRef<1 | -1>(1);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const autoSyncOffsetMsRef = useRef(autoSyncOffsetMs);
  autoSyncOffsetMsRef.current = autoSyncOffsetMs;
  const autoSyncSegmentsRef = useRef(autoSyncSegments);
  autoSyncSegmentsRef.current = autoSyncSegments;
  const lastColorsRef = useRef<[Rgb, Rgb]>([DEFAULT_PRIMARY_RGB, DEFAULT_SECONDARY_RGB]);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const lyricsForTrack =
    !loading && lyrics && (!lyrics.video_id || lyrics.video_id === track.video_id) ? lyrics : null;

  const lines = useMemo(() => {
    if (!lyricsForTrack) return [];
    if (lyricsForTrack.synced_lines?.length) {
      const filtered = lyricsForTrack.synced_lines
        .map((l) => ({
          startMs: l.start_ms ?? 0,
          rawEndMs: l.end_ms ?? null,
          text: (l.text || "").trim(),
          parts: (l.parts || null) as LyricWordPart[] | null,
          isInstrumental: Boolean(l.is_instrumental),
        }))
        .filter((l) => l.text && !l.isInstrumental);
      return filtered.map((l, i) => {
        const nextStart = filtered[i + 1]?.startMs ?? null;
        const endMs =
          l.rawEndMs && l.rawEndMs > l.startMs
            ? l.rawEndMs
            : nextStart && nextStart > l.startMs
              ? Math.min(nextStart, l.startMs + 6500)
              : l.startMs + 3500;
        return {
          startMs: l.startMs,
          endMs,
          text: l.text,
          parts: l.parts,
          isInstrumental: l.isInstrumental,
        };
      });
    }
    if (lyricsForTrack.lyrics) {
      return lyricsForTrack.lyrics
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((text, idx) => ({
          startMs: idx * 3500,
          endMs: (idx + 1) * 3500,
          text,
          parts: null as LyricWordPart[] | null,
          isInstrumental: false,
        }));
    }
    return [];
  }, [lyricsForTrack]);

  // Reset stamps when track or granularity changes
  useEffect(() => {
    lastLineIdxRef.current = -1;
    lastWordIdxRef.current = -1;
    lastWordStampKeyRef.current = "";
    activeSlotSetRef.current = [];
    setStamps([]);
    setActiveWordIndex(-1);
    lastWordFillPctRef.current = -1;
    if (activeWordElRef.current) {
      activeWordElRef.current.style.setProperty("--poster-word-fill", "0%");
    }
  }, [track.video_id, isWordMode]);

  // Artwork color fallback (also re-runs when videoElement clears back to Cover mode)
  useEffect(() => {
    if (!active || videoElement) return;
    return sampleFallbackFromArtwork(artworkUrl, (next) => {
      lastColorsRef.current = next;
      setColors(next);
    });
  }, [active, artworkUrl, videoElement]);

  useEffect(() => {
    if (!active || !tabVisible) return;

    if (!samplerCanvasRef.current) {
      const sc = document.createElement("canvas");
      sc.width = 6;
      sc.height = 6;
      samplerCanvasRef.current = sc;
    }
    const samplerCtx = samplerCanvasRef.current.getContext("2d", { willReadFrequently: true });

    let raf = 0;
    const tick = (now: number) => {
      const playingNow = isPlayingRef.current;
      const bands = sampleAudioBands(audioElement, playingNow, now, bandsRef.current);

      // Sample directly from the active Room backdrop canvas when available,
      // throttled to avoid frequent GPU->CPU readback stalls during video playback.
      const sampleIntervalMs = videoElement ? 1500 : 1000;
      if (samplerCtx && now - lastVideoSampleMsRef.current > sampleIntervalMs) {
        lastVideoSampleMsRef.current = now;
        const roomCanvas = getRoomCanvas?.() ?? null;
        let sampled: [Rgb, Rgb] | null = null;
        if (roomCanvas && roomCanvas.width > 0 && roomCanvas.height > 0) {
          sampled = sampleColorsFromSource(roomCanvas, samplerCtx, 6);
        }
        if (!sampled && videoElement && videoElement.readyState >= 2) {
          sampled = sampleColorsFromSource(videoElement, samplerCtx, 6);
        }
        if (sampled) {
          const prev = lastColorsRef.current;
          const diff =
            Math.abs(sampled[0].r - prev[0].r) +
            Math.abs(sampled[0].g - prev[0].g) +
            Math.abs(sampled[0].b - prev[0].b) +
            Math.abs(sampled[1].r - prev[1].r) +
            Math.abs(sampled[1].g - prev[1].g) +
            Math.abs(sampled[1].b - prev[1].b);
          if (diff > 8) {
            lastColorsRef.current = sampled;
            setColors(sampled);
          }
        }
      }

      // Track a rolling section intensity (fast attack, slow ~1s decay) so lines stamped
      // slightly between kicks still inherit the loudness of the verse vs chorus/drop.
      const frameRawIntensity = playingNow
        ? Math.min(1, bands.bass * 0.45 + bands.beat * 0.55 + bands.energy * 0.35)
        : 0;
      const intensityLerp = frameRawIntensity > rollingIntensityRef.current ? 0.32 : 0.045;
      rollingIntensityRef.current +=
        (frameRawIntensity - rollingIntensityRef.current) * intensityLerp;

      // Imperative 60fps beat, bass & high-frequency swell/tilt on the active poster stamp
      const targetScale = playingNow
        ? 1 + bands.beat * 0.34 + bands.bass * 0.24 + bands.energy * 0.14
        : 1;
      const lerpRate = targetScale > liveScaleRef.current ? 0.42 : 0.14;
      liveScaleRef.current += (targetScale - liveScaleRef.current) * lerpRate;

      const targetTiltOffset = playingNow
        ? lastTiltDirRef.current * (bands.beat * 4.8 + bands.high * 3.4 - bands.mid * 1.4)
        : 0;
      liveTiltOffsetRef.current += (targetTiltOffset - liveTiltOffsetRef.current) * 0.22;

      if (activeStampElRef.current) {
        activeStampElRef.current.style.setProperty(
          "--poster-beat-scale",
          liveScaleRef.current.toFixed(4)
        );
        activeStampElRef.current.style.setProperty(
          "--poster-tilt-offset",
          `${liveTiltOffsetRef.current.toFixed(2)}deg`
        );
      }

      if (lines.length > 0) {
        let idx = 0;
        if (lyricsForTrack?.synced_lines?.length) {
          const ms = mapMvTimeToSongTime(
            getPlaybackTimeSec() * 1000,
            autoSyncSegmentsRef.current,
            autoSyncOffsetMsRef.current
          );
          idx = -1;
          for (let i = 0; i < lines.length; i++) {
            if (ms >= lines[i].startMs - 50) idx = i;
            else break;
          }

          if (idx >= 0) {
            const lineObj = lines[idx];
            const parts = lineObj?.parts;
            if (parts && parts.length > 0) {
              let wIdx = -1;
              let wProgress = 0;
              for (let j = 0; j < parts.length; j++) {
                if (!parts[j].text.trim()) continue;
                const start = parts[j].start_ms ?? 0;
                const rawPartEnd = parts[j].end_ms;
                let nextTimed: number | undefined;
                for (let k = j + 1; k < parts.length; k++) {
                  if (parts[k].text.trim() && Number.isFinite(parts[k].start_ms)) {
                    nextTimed = parts[k].start_ms;
                    break;
                  }
                }
                const end =
                  Number.isFinite(rawPartEnd) && rawPartEnd > start
                    ? Number(rawPartEnd)
                    : Number.isFinite(nextTimed)
                      ? Number(nextTimed)
                      : lineObj.endMs;
                if (ms >= start - 40) {
                  wIdx = j;
                  wProgress = Math.max(0, Math.min(1, (ms - start) / Math.max(120, end - start)));
                } else break;
              }
              const fillPct = Math.round(wProgress * 1000) / 10;
              const wordChanged = wIdx !== lastWordIdxRef.current;
              const targetWordEl = activeWordElRef.current;
              if (targetWordEl && targetWordEl.dataset.wordIdx === String(wIdx)) {
                if (fillPct !== lastWordFillPctRef.current) {
                  lastWordFillPctRef.current = fillPct;
                  targetWordEl.style.setProperty("--poster-word-fill", `${fillPct}%`);
                }
              }
              if (wordChanged) {
                lastWordIdxRef.current = wIdx;
                lastWordFillPctRef.current = -1;
                if (!isWordMode) {
                  setActiveWordIndex(wIdx);
                }
              }
            } else {
              if (lastWordIdxRef.current !== -1) {
                lastWordIdxRef.current = -1;
                setActiveWordIndex(-1);
              }
              const lineDuration = Math.max(300, lineObj.endMs - lineObj.startMs);
              const lineFill = Math.max(0, Math.min(1, (ms - lineObj.startMs) / lineDuration));
              const fillPct = Math.round(lineFill * 1000) / 10;
              if (fillPct !== lastWordFillPctRef.current) {
                lastWordFillPctRef.current = fillPct;
                activeWordElRef.current?.style.setProperty("--poster-word-fill", `${fillPct}%`);
              }
            }
          }
        } else {
          // Plain lyrics fallback (also while word/line sync is processing): advance on beat after 1.8s or every 3.4s
          idx = lastLineIdxRef.current < 0 ? 0 : lastLineIdxRef.current;
          const elapsed = now - lastPlainAdvanceMsRef.current;
          if (playingNow && ((bands.beat > 0.68 && elapsed > 1800) || elapsed > 3400)) {
            idx = (idx + 1) % lines.length;
          }
        }

        if (isWordMode && idx >= 0 && lines[idx]?.parts?.length) {
          const lineObj = lines[idx];
          const wIdx = lastWordIdxRef.current;
          if (wIdx >= 0) {
            const wordText = (lineObj.parts?.[wIdx]?.text || "").trim();
            const stampKey = `${idx}:${wIdx}`;
            if (wordText && stampKey !== lastWordStampKeyRef.current) {
              lastWordStampKeyRef.current = stampKey;
              lastLineIdxRef.current = idx;
              lastPlainAdvanceMsRef.current = now;
              const occupied = new Set(activeSlotSetRef.current);
              const freeSlots = POSTER_SLOTS.map((_, sIdx) => sIdx).filter((sIdx) => !occupied.has(sIdx));
              const candidates =
                freeSlots.length > 0
                  ? freeSlots
                  : POSTER_SLOTS.map((_, sIdx) => sIdx).filter((sIdx) => sIdx !== lastSlotIdxRef.current);
              const chosenSlot = candidates[Math.floor(Math.random() * candidates.length)];
              lastSlotIdxRef.current = chosenSlot;
              activeSlotSetRef.current = [...activeSlotSetRef.current.slice(-4), chosenSlot];

              const instantIntensity = Math.min(1, bands.bass * 0.45 + bands.beat * 0.55 + bands.energy * 0.35);
              const rawIntensity = Math.max(instantIntensity, rollingIntensityRef.current);
              const intensity = Math.min(1, Math.pow(rawIntensity, 0.92));
              const vocalLevel = Math.min(1, bands.high * 0.55 + bands.mid * 0.45);
              const chosenFont = pickPosterFont(intensity, vocalLevel, lastFontIdRef.current);
              lastFontIdRef.current = chosenFont.id;
              const nextDir: 1 | -1 = Math.random() < 0.8 ? (lastTiltDirRef.current === 1 ? -1 : 1) : lastTiltDirRef.current;
              lastTiltDirRef.current = nextDir;
              const tiltMagnitude = 2.5 + intensity * 8.5 + Math.random() * 2.5;
              const randomTilt = nextDir * tiltMagnitude;
              stampSeqRef.current += 1;
              const newStamp: StampedPhrase = {
                id: `${track.video_id}-w-${idx}-${wIdx}-${stampSeqRef.current}`,
                text: wordText,
                parts: null,
                wordIdx: wIdx,
                slotIndex: chosenSlot,
                offsetX: (Math.random() - 0.5) * 4,
                offsetY: (Math.random() - 0.5) * 6,
                intensity,
                tilt: randomTilt,
                useSecondary: Math.random() < 0.45,
                font: chosenFont,
              };
              lastWordFillPctRef.current = -1;
              setStamps((prev) => [...prev.slice(-3), newStamp]);
            }
          }
        } else if (idx >= 0 && idx !== lastLineIdxRef.current) {
          lastLineIdxRef.current = idx;
          lastPlainAdvanceMsRef.current = now;
          const lineObj = lines[idx];
          // Pick a random peripheral slot not occupied by any currently visible stamp
          const occupied = new Set(activeSlotSetRef.current);
          const freeSlots = POSTER_SLOTS.map((_, sIdx) => sIdx).filter((sIdx) => !occupied.has(sIdx));
          const candidates =
            freeSlots.length > 0
              ? freeSlots
              : POSTER_SLOTS.map((_, sIdx) => sIdx).filter((sIdx) => sIdx !== lastSlotIdxRef.current);
          const chosenSlot = candidates[Math.floor(Math.random() * candidates.length)];
          lastSlotIdxRef.current = chosenSlot;
          activeSlotSetRef.current = [...activeSlotSetRef.current.slice(-2), chosenSlot];

          const instantIntensity = Math.min(1, bands.bass * 0.45 + bands.beat * 0.55 + bands.energy * 0.35);
          const rawIntensity = Math.max(instantIntensity, rollingIntensityRef.current);
          const intensity = Math.min(1, Math.pow(rawIntensity, 0.92));
          const vocalLevel = Math.min(1, bands.high * 0.55 + bands.mid * 0.45);
          const chosenFont = pickPosterFont(intensity, vocalLevel, lastFontIdRef.current);
          lastFontIdRef.current = chosenFont.id;
          // Alternate tilt direction across stamps (with occasional organic break), scaled by music intensity
          const nextDir: 1 | -1 = Math.random() < 0.8 ? (lastTiltDirRef.current === 1 ? -1 : 1) : lastTiltDirRef.current;
          lastTiltDirRef.current = nextDir;
          const tiltMagnitude = 2.5 + intensity * 8.5 + Math.random() * 2.5;
          const randomTilt = nextDir * tiltMagnitude;
          stampSeqRef.current += 1;
          const newStamp: StampedPhrase = {
            id: `${track.video_id}-${idx}-${stampSeqRef.current}`,
            text: lineObj.text,
            parts: lineObj.parts,
            slotIndex: chosenSlot,
            offsetX: (Math.random() - 0.5) * 3,
            offsetY: (Math.random() - 0.5) * 5,
            intensity,
            tilt: randomTilt,
            useSecondary: Math.random() < 0.4,
            font: chosenFont,
          };
          setStamps((prev) => [...prev.slice(-2), newStamp]);
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, tabVisible, audioElement, videoElement, getRoomCanvas, lines, lyricsForTrack?.synced_lines?.length, getPlaybackTimeSec, track.video_id, isWordMode]);

  if (loading || !lyricsForTrack || stamps.length === 0) return null;

  const [c1, c2] = colors;
  const cssPrimary = `rgb(${c1.r}, ${c1.g}, ${c1.b})`;
  const cssSecondary = `rgb(${c2.r}, ${c2.g}, ${c2.b})`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30 overflow-hidden select-none"
      style={{ contain: "layout style" }}
    >
      {stamps.map((stamp, idx) => {
        const isCurrent = idx === stamps.length - 1;
        const slot = POSTER_SLOTS[stamp.slotIndex];
        const accentColor = stamp.useSecondary ? cssSecondary : cssPrimary;
        const lengthFactor = isWordMode
          ? Math.max(0.72, Math.min(1.08, 9 / Math.max(5, stamp.text.length)))
          : Math.max(0.68, Math.min(1.22, 18 / Math.max(8, stamp.text.length)));
        const fontSizeVw =
          (isWordMode
            ? 1.55 + stamp.intensity * 4.6 + (isCurrent ? 0.45 : 0)
            : 1.1 + stamp.intensity * 4.4 + (isCurrent ? 0.35 : 0)) *
          lengthFactor *
          stamp.font.scale;
        const backDist = stamps.length - 1 - idx;
        const opacity = isCurrent
          ? 0.98
          : isWordMode
            ? Math.max(0.06, 0.28 - (backDist - 1) * 0.08)
            : idx === stamps.length - 2
              ? 0.20
              : 0.08;
        const nudgedStyle: React.CSSProperties = {
          ...(slot.style.top !== undefined
            ? { top: `calc(${slot.style.top} + ${stamp.offsetY.toFixed(1)}%)` }
            : { bottom: `calc(${slot.style.bottom} + ${stamp.offsetY.toFixed(1)}%)` }),
          ...(slot.style.left !== undefined
            ? { left: `calc(${slot.style.left} + ${stamp.offsetX.toFixed(1)}%)` }
            : { right: `calc(${slot.style.right} + ${stamp.offsetX.toFixed(1)}%)` }),
        };

        return (
          <div
            key={stamp.id}
            ref={isCurrent ? activeStampElRef : undefined}
            className="hidden sm:block fixed max-w-[34vw] transition-opacity duration-500"
            style={{
              ...nudgedStyle,
              textAlign: slot.align,
              opacity,
              color: isCurrent ? "#FFFFFF" : accentColor,
              fontFamily: stamp.font.family,
              fontWeight: stamp.font.weight,
              fontStyle: stamp.font.style ?? "normal",
              letterSpacing: stamp.font.letterSpacing,
              lineHeight: stamp.font.lineHeight,
              textTransform: stamp.font.uppercase ? "uppercase" : "none",
              fontSize: `clamp(1.05rem, ${fontSizeVw.toFixed(2)}vw, 6.2rem)`,
              filter: isCurrent || isWordMode ? undefined : backDist === 1 ? "blur(0.4px)" : "blur(1.2px)",
              textShadow: isCurrent
                ? `0 8px 32px rgba(0,0,0,0.85), 0 0 24px ${accentColor}55`
                : "0 4px 16px rgba(0,0,0,0.5)",
              transform: isCurrent
                ? `rotate(calc(${stamp.tilt.toFixed(2)}deg + var(--poster-tilt-offset, 0deg))) scale(var(--poster-beat-scale, 1))`
                : `rotate(${stamp.tilt.toFixed(2)}deg) scale(0.92)`,
              transformOrigin: slot.align === "right" ? "right center" : "left center",
              willChange: isCurrent ? "transform, opacity" : "opacity",
            }}
          >
            {isCurrent && stamp.parts && stamp.parts.length > 0 ? (
              stamp.parts.map((p, pIdx) => (
                <span
                  key={pIdx}
                  ref={pIdx === activeWordIndex ? activeWordElRef : undefined}
                  data-word-idx={pIdx}
                  className="poster-word-fill"
                  style={{
                    color: pIdx < activeWordIndex ? accentColor : pIdx === activeWordIndex ? "transparent" : "rgba(255,255,255,0.45)",
                    backgroundImage: pIdx === activeWordIndex
                      ? `linear-gradient(90deg, ${accentColor} 0%, ${accentColor} var(--poster-word-fill, 0%), rgba(255,255,255,0.68) var(--poster-word-fill, 0%), rgba(255,255,255,0.68) 100%)`
                      : "none",
                    backgroundRepeat: "no-repeat",
                    backgroundSize: pIdx === activeWordIndex ? "100% 100%" : undefined,
                    WebkitBackgroundClip: pIdx === activeWordIndex ? "text" : undefined,
                    backgroundClip: pIdx === activeWordIndex ? "text" : undefined,
                    WebkitTextFillColor:
                      pIdx < activeWordIndex
                        ? accentColor
                        : pIdx === activeWordIndex
                        ? "transparent"
                        : "rgba(255,255,255,0.45)",
                    paddingBlock: "0.32em",
                    marginBlock: "-0.32em",
                    paddingInline: "0.06em",
                    marginInline: "-0.06em",
                    boxDecorationBreak: "clone",
                    WebkitBoxDecorationBreak: "clone",
                    transition: "none",
                  }}
                >
                  {p.text}
                </span>
              ))
            ) : isCurrent && lyricsForTrack?.synced_lines?.length ? (
              <span
                ref={activeWordElRef}
                data-word-idx={stamp.wordIdx !== undefined ? String(stamp.wordIdx) : undefined}
                className="poster-word-fill"
                style={{
                  color: "transparent",
                  backgroundImage: `linear-gradient(90deg, ${accentColor} 0%, ${accentColor} var(--poster-word-fill, 0%), rgba(255,255,255,0.68) var(--poster-word-fill, 0%), rgba(255,255,255,0.68) 100%)`,
                  backgroundRepeat: "no-repeat",
                  backgroundSize: "100% 100%",
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                  paddingBlock: "0.32em",
                  marginBlock: "-0.32em",
                  paddingInline: "0.06em",
                  marginInline: "-0.06em",
                  boxDecorationBreak: "clone",
                  WebkitBoxDecorationBreak: "clone",
                  transition: "none",
                }}
              >
                {stamp.text}
              </span>
            ) : (
              stamp.text
            )}
          </div>
        );
      })}
    </div>
  );
}
