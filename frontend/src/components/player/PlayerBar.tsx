"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Disc3,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
import {
  createAudioBandsScratch,
  ensureAudioAnalyser,
  sampleAudioBands,
  sampleSpectrumBars,
  sampleWaveform,
} from "@/lib/audioAnalyser";
import { useRoomMood, type RoomMood } from "@/lib/roomMood";
import { usePlayer, usePlayerProgress } from "./PlayerContext";
import TrackArtwork from "./TrackArtwork";

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

type Rgb = { r: number; g: number; b: number };
const DEFAULT_ACCENT: Rgb = { r: 255, g: 60, b: 60 };

function clampChannel(v: number) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function mixWithWhite(color: Rgb, amount: number): Rgb {
  return {
    r: clampChannel(color.r + (255 - color.r) * amount),
    g: clampChannel(color.g + (255 - color.g) * amount),
    b: clampChannel(color.b + (255 - color.b) * amount),
  };
}

function toRgba({ r, g, b }: Rgb, a: number) {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const tt = Math.max(0, Math.min(1, t));
  return {
    r: clampChannel(a.r + (b.r - a.r) * tt),
    g: clampChannel(a.g + (b.g - a.g) * tt),
    b: clampChannel(a.b + (b.b - a.b) * tt),
  };
}

function extractPaletteFromImageData(data: Uint8ClampedArray): Rgb[] {
  const candidates: Array<{ color: Rgb; score: number }> = [];
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha < 40) continue;
    const rr = data[i];
    const gg = data[i + 1];
    const bb = data[i + 2];
    const max = Math.max(rr, gg, bb);
    const min = Math.min(rr, gg, bb);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const brightness = (rr + gg + bb) / 3 / 255;
    const vividScore = saturation * 0.75 + Math.max(0, 1 - Math.abs(brightness - 0.55) * 1.8) * 0.25;
    const weight = 0.25 + vividScore * 1.6;
    r += rr * weight;
    g += gg * weight;
    b += bb * weight;
    count += weight;

    if (saturation > 0.12 && brightness > 0.1 && brightness < 0.95) {
      candidates.push({
        color: { r: rr, g: gg, b: bb },
        score: saturation * 0.8 + (0.2 + brightness * 0.8) * 0.2,
      });
    }
  }

  if (count <= 0) return [DEFAULT_ACCENT];
  const avg = { r: r / count, g: g / count, b: b / count };
  candidates.sort((a, b) => b.score - a.score);
  const picked: Rgb[] = [];
  for (const c of candidates) {
    if (picked.length >= 4) break;
    const tooClose = picked.some((p) => {
      const dr = p.r - c.color.r;
      const dg = p.g - c.color.g;
      const db = p.b - c.color.b;
      return Math.sqrt(dr * dr + dg * dg + db * db) < 42;
    });
    if (!tooClose) picked.push(c.color);
  }
  if (picked.length === 0) picked.push(avg);

  const normalized = picked.map((c) => {
    const blended = {
      r: clampChannel(avg.r * 0.25 + c.r * 0.75),
      g: clampChannel(avg.g * 0.25 + c.g * 0.75),
      b: clampChannel(avg.b * 0.25 + c.b * 0.75),
    };
    const lift = Math.max(blended.r, blended.g, blended.b) < 80 ? 0.28 : 0.04;
    return mixWithWhite(blended, lift);
  });
  if (normalized.length === 1) normalized.push(mixWithWhite(normalized[0], 0.28));
  return normalized;
}

function useVisualizerPalette(
  artworkUrl?: string | null,
  visualizerVideoElement?: HTMLVideoElement | null,
  active?: boolean
): Rgb[] {
  const [palette, setPalette] = useState<Rgb[]>([DEFAULT_ACCENT]);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    const canvas = document.createElement("canvas");
    const size = 24;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const sampleVideo = () => {
      const video = visualizerVideoElement;
      if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return false;
      }
      try {
        ctx.drawImage(video, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        if (!cancelled) setPalette(extractPaletteFromImageData(data));
        return true;
      } catch {
        return false;
      }
    };

    const sampleArtwork = () => {
      if (!artworkUrl) {
        if (!cancelled) setPalette([DEFAULT_ACCENT]);
        return;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        if (cancelled) return;
        try {
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          const data = ctx.getImageData(0, 0, size, size).data;
          setPalette(extractPaletteFromImageData(data));
        } catch {
          setPalette([DEFAULT_ACCENT]);
        }
      };
      img.onerror = () => {
        if (!cancelled) setPalette([DEFAULT_ACCENT]);
      };
      img.src = artworkUrl;
    };

    // Prefer the actual active visualizer source (video/canvas-video) when present.
    if (!sampleVideo()) {
      sampleArtwork();
    }

    // When a video is the active visualizer source, keep sampling so colors stay dynamic with the video.
    const interval = window.setInterval(() => {
      if (cancelled) return;
      if (!sampleVideo()) {
        // No active video frame available; keep artwork palette.
      }
    }, 900);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [active, artworkUrl, visualizerVideoElement]);

  return palette;
}

function PlayerSeekBar({
  onSeek,
  translucent,
  fullscreen = false,
}: {
  onSeek: (sec: number) => void;
  translucent: boolean;
  fullscreen?: boolean;
}) {
  const { progress, duration } = usePlayerProgress();
  const { audioElement, isPlaying, currentTrack, visualizerVideoElement, autoMix, mixStatus } = usePlayer();
  const [roomMood] = useRoomMood();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  const artworkSrc = currentTrack?.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { size: 64 }) ?? null
    : null;
  const palette = useVisualizerPalette(artworkSrc, visualizerVideoElement, Boolean(currentTrack));
  const accent = palette[0] ?? DEFAULT_ACCENT;

  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const trackHitRef = useRef<HTMLDivElement>(null);
  const bandsRef = useRef(createAudioBandsScratch());
  const spectrumBarsRef = useRef(new Float32Array(32));
  const waveRef = useRef(new Float32Array(96));
  const fullscreenRef = useRef(fullscreen);
  const rafRef = useRef<number>(0);
  const smoothRef = useRef({ vocal: 0, energy: 0, beat: 0, bass: 0, fs: fullscreen ? 1 : 0 });
  const pctRef = useRef(pct);
  const durationRef = useRef(duration);
  const hoverPctRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  const audioElementRef = useRef(audioElement);
  const paletteRef = useRef(palette);
  const autoMixRef = useRef(autoMix);
  const mixPhaseRef = useRef(mixStatus.phase);
  const mixStartSecRef = useRef<number | null>(mixStatus.mixStartSec ?? null);
  const roomMoodRef = useRef<RoomMood>(roomMood);
  const displayPaletteRef = useRef<Rgb[]>(palette.map((c) => ({ ...c })));
  const waveXScratchRef = useRef(new Float32Array(256));
  const waveYScratchRef = useRef(new Float32Array(256));
  const echoYScratchRef = useRef(new Float32Array(256));

  pctRef.current = pct;
  durationRef.current = duration;
  hoverPctRef.current = hoverPct;
  draggingRef.current = dragging;
  isPlayingRef.current = isPlaying;
  audioElementRef.current = audioElement;
  paletteRef.current = palette;
  fullscreenRef.current = fullscreen;
  autoMixRef.current = autoMix;
  mixPhaseRef.current = mixStatus.phase;
  roomMoodRef.current = roomMood;
  mixStartSecRef.current =
    typeof mixStatus.mixStartSec === "number" && Number.isFinite(mixStatus.mixStartSec)
      ? mixStatus.mixStartSec
      : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let tabVisible = typeof document === "undefined" ? true : !document.hidden;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const rect = canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.floor(rect.width * dpr));
      const nextH = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
    };

    const onVisibility = () => {
      tabVisible = !document.hidden;
    };

    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return () => {
        ro?.disconnect();
        window.removeEventListener("resize", resize);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    }

    const draw = (now: number) => {
      if (!tabVisible) {
        rafRef.current = requestAnimationFrame(draw);
        return;
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const playing = isPlayingRef.current;
      const audio = audioElementRef.current;
      const isFs = fullscreenRef.current;
      const curPct = pctRef.current;
      const progressX = (curPct / 100) * w;
      const hoverVal = hoverPctRef.current;
      const hoverX = hoverVal !== null ? (hoverVal / 100) * w : null;
      const dur = durationRef.current;

      let vocal = 0;
      let energy = 0;
      let bass = 0;
      let beat = 0;
      const specBars = spectrumBarsRef.current;
      const wave = waveRef.current;
      if (playing && !reduceMotion) {
        if (audio) ensureAudioAnalyser(audio);
        const bands = sampleAudioBands(audio, playing, now, bandsRef.current);
        const rawVocal = bands.high * 0.75 + bands.mid * 0.25;
        vocal = bands.live ? rawVocal : rawVocal * 0.35;
        energy = bands.live ? bands.energy : bands.energy * 0.35;
        bass = bands.live ? bands.bass : bands.bass * 0.35;
        beat = bands.live ? bands.beat : bands.beat * 0.35;
        sampleSpectrumBars(audio, playing, now, specBars);
        sampleWaveform(audio, playing, now, wave);
      } else {
        sampleSpectrumBars(audio, false, now, specBars);
        sampleWaveform(audio, false, now, wave);
      }

      // Smooth motion in place (zero canvas reallocation during fullscreen transition)
      const s = smoothRef.current;
      const smoothing = playing ? 0.2 : 0.12;
      s.vocal += (vocal - s.vocal) * smoothing;
      s.energy += (energy - s.energy) * smoothing;
      s.bass += (bass - s.bass) * (bass > s.bass ? 0.42 : 0.18);
      s.beat = beat > s.beat ? beat : s.beat * 0.82;
      s.fs += ((isFs ? 1 : 0) - s.fs) * 0.16;
      const fs = Math.max(0, Math.min(1, s.fs));
      const sv = s.vocal;
      const se = s.energy;
      const sb = s.bass;
      const sBeat = s.beat;

      // Mutate smoothed palette colors in place
      const targetPal = paletteRef.current.length > 0 ? paletteRef.current : [DEFAULT_ACCENT];
      const display = displayPaletteRef.current;
      const palLen = Math.max(2, targetPal.length);
      while (display.length < palLen) {
        const src = targetPal[display.length % targetPal.length] ?? DEFAULT_ACCENT;
        display.push({ r: src.r, g: src.g, b: src.b });
      }
      if (display.length > palLen) display.length = palLen;
      for (let i = 0; i < palLen; i++) {
        const to = targetPal[i % targetPal.length] ?? DEFAULT_ACCENT;
        display[i].r += (to.r - display[i].r) * 0.04;
        display[i].g += (to.g - display[i].g) * 0.04;
        display[i].b += (to.b - display[i].b) * 0.04;
      }

      const tColor = (now * 0.00016 + se * 0.28) % display.length;
      const i0 = Math.floor(tColor) % display.length;
      const i1 = (i0 + 1) % display.length;
      const frac = tColor - Math.floor(tColor);
      const eased = frac * frac * (3 - 2 * frac);
      const mood = roomMoodRef.current;
      const isDim = mood === "dim";
      const isSwarm = mood === "swarm";
      const isInk = mood === "ink";

      // Every mode always rides the live drifting artwork/video palette (never static colors)
      const curAccent = mixRgb(display[i0], display[i1], eased);
      const accentSoft = mixWithWhite(curAccent, isDim ? 0.24 : 0.34);
      const accentGlow = mixWithWhite(curAccent, isDim ? 0.48 : 0.68);

      // Smooth layered live wave inside a constant 104px canvas (zero bar clutter, silky morph)
      const baseY = h - (72 * (1 - fs) + 1) * dpr;
      const maxWaveH = (isDim ? 12 + 30 * fs : 24 + 68 * fs) * dpr;
      const bassKick = sb * 0.55 + sBeat * 0.45;
      const activeWave = playing || sv > 0.01;
      const t = now * 0.0018;

      // Subtle track structure ticks (25% / 50% / 75%) on tracks > 45s
      if (dur > 45) {
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        const tickH = (4 + 4 * fs) * dpr;
        for (const fracTick of [0.25, 0.5, 0.75]) {
          const tx = Math.round(w * fracTick);
          ctx.fillRect(tx, baseY - tickH, Math.max(1, dpr), tickH);
        }
      }

      // Real analyzed auto-mix transition tick (only shown once beat analysis reports mixStartSec)
      const mixStartSec = mixStartSecRef.current;
      if (autoMixRef.current && dur > 18 && mixStartSec !== null && mixStartSec > 0 && mixStartSec < dur) {
        const mx = Math.round((mixStartSec / dur) * w);
        const isHot = mixPhaseRef.current === "mixing" || mixPhaseRef.current === "ready";
        ctx.fillStyle = isHot ? toRgba(accentGlow, 0.9) : "rgba(255,255,255,0.34)";
        const tickH = (10 + 10 * fs) * dpr;
        ctx.fillRect(mx - dpr * 0.75, baseY - tickH, Math.max(1.5, 1.5 * dpr), tickH);
        if (isHot) {
          ctx.beginPath();
          ctx.arc(mx, baseY - tickH, (2 + 0.5 * fs) * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Compute wave points ONCE per frame into reusable Float32Arrays (no duplicate trig passes)
      const samples = Math.min(180, Math.max(80, Math.floor(w / (8 * dpr))));
      const waveLen = wave.length;
      const specLen = specBars.length;
      const xs = waveXScratchRef.current;
      const ys = waveYScratchRef.current;
      const eys = echoYScratchRef.current;

      for (let i = 0; i <= samples; i++) {
        const xFrac = i / samples;
        const x = xFrac * w;
        xs[i] = x;

        const wIdxF = Math.abs(Math.sin(xFrac * Math.PI * 2.5)) * (waveLen - 1);
        const w0 = wIdxF | 0;
        const wFrac = wIdxF - w0;
        const liveW = wave[w0] * (1 - wFrac) + wave[Math.min(waveLen - 1, w0 + 1)] * wFrac;

        const sIdxF = Math.abs(Math.sin(xFrac * Math.PI * 1.5)) * (specLen - 1);
        const s0 = sIdxF | 0;
        const sFrac = sIdxF - s0;
        const liveS = specBars[s0] * (1 - sFrac) + specBars[Math.min(specLen - 1, s0 + 1)] * sFrac;

        if (x <= progressX) {
          if (isDim) {
            // Dim: gentle, slow tungsten breathing line instead of reactive jumps
            const slowBreath = 0.5 + 0.5 * Math.sin(xFrac * 8 - now * 0.00055);
            const calmAmp = 0.08 + 0.1 * slowBreath + se * 0.08;
            ys[i] = baseY - calmAmp * maxWaveH;
            eys[i] = ys[i];
          } else {
            const playFrac = progressX > 1 ? x / progressX : 1;
            const taper = 1 - fs * 0.44 * (1 - Math.pow(playFrac, 0.65));
            const swell = 0.5 + 0.5 * Math.sin(xFrac * 18 - t * 2.1);
            const swellEcho = 0.5 + 0.5 * Math.sin(xFrac * 18 - t * 2.1 + 1.35);
            const harmonic = 0.5 + 0.5 * Math.cos(xFrac * 34 + t * 1.4);
            const baseAmp =
              (Math.abs(liveW) * 0.52 + liveS * 0.48) * (0.62 + swell * 0.38) +
              bassKick * (0.28 + 0.24 * fs) * harmonic * (0.65 + 0.35 * playFrac);
            const norm = activeWave ? Math.min(1, Math.max(0.04, baseAmp * taper)) : 0.04;
            const echoNorm = activeWave
              ? Math.min(1, Math.max(0.03, baseAmp * taper * (0.66 + 0.22 * swellEcho)))
              : 0.03;
            ys[i] = baseY - norm * maxWaveH;
            eys[i] = baseY - echoNorm * maxWaveH;
          }
        } else {
          const aheadT = (x - progressX) / Math.max(1, w - progressX);
          if (isDim) {
            ys[i] = baseY - 0.05 * maxWaveH;
          } else {
            const calm = 0.5 + 0.5 * Math.sin(xFrac * 22 - t * 0.9);
            const ripple = (0.09 + 0.05 * calm) * (1 - aheadT * 0.35);
            ys[i] = baseY - ripple * maxWaveH;
          }
          eys[i] = ys[i];
        }
      }

      const traceSlice = (yArr: Float32Array, startX: number, endX: number): boolean => {
        if (endX <= startX + 0.5) return false;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i <= samples; i++) {
          const x = xs[i];
          if (x < startX || x > endX) continue;
          if (!started) {
            ctx.moveTo(x, yArr[i]);
            started = true;
          } else {
            ctx.lineTo(x, yArr[i]);
          }
        }
        return started;
      };

      // 1) Played visualizer-matched seekbar style (clipped cleanly to progressX)
      if (progressX > 1 * dpr) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, progressX, h);
        ctx.clip();

        if (isSwarm) {
          // Swarm: dotted particle wave ribbon along the seek line (matches the 3D particle swarm)
          const dotStep = Math.max(1, Math.round(samples / (progressX > 400 ? 110 : 72)));
          for (let i = 0; i <= samples; i += dotStep) {
            const x = xs[i];
            if (x > progressX) break;
            const y = ys[i];
            const ey = eys[i];
            const playFrac = progressX > 1 ? x / progressX : 1;
            const ampNorm = Math.max(0, Math.min(1, (baseY - y) / Math.max(1, maxWaveH)));
            const rCore = (1.1 + ampNorm * (1.8 + 1.1 * fs) + sBeat * 0.7) * dpr;
            const rEcho = (0.85 + ampNorm * 1.1) * dpr;

            // Echo mist dot (live artwork color)
            ctx.fillStyle = toRgba(curAccent, 0.28 + 0.22 * playFrac);
            ctx.beginPath();
            ctx.arc(x, ey, rEcho, 0, Math.PI * 2);
            ctx.fill();

            // Main bright bead dot (live artwork color shifting to glow on peaks)
            ctx.fillStyle =
              ampNorm > 0.45
                ? toRgba(accentGlow, 0.82 + 0.16 * playFrac)
                : toRgba(accentSoft, 0.56 + 0.36 * playFrac);
            ctx.beginPath();
            ctx.arc(x, y, rCore, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (isInk) {
          // Ink: dark obsidian liquid silhouette with crisp bright rim highlight
          if (traceSlice(ys, 0, w)) {
            ctx.lineTo(xs[samples], baseY);
            ctx.lineTo(0, baseY);
            ctx.closePath();
            const inkFill = ctx.createLinearGradient(0, baseY - maxWaveH, 0, baseY);
            inkFill.addColorStop(0, "rgba(10,10,14,0.88)");
            inkFill.addColorStop(0.6, "rgba(10,10,14,0.58)");
            inkFill.addColorStop(1, "rgba(10,10,14,0.18)");
            ctx.fillStyle = inkFill;
            ctx.fill();
          }
          if (traceSlice(eys, 0, w)) {
            ctx.strokeStyle = toRgba(curAccent, 0.4 + 0.18 * fs);
            ctx.lineWidth = (1.2 + 0.4 * fs) * dpr;
            ctx.lineJoin = "round";
            ctx.stroke();
          }
          if (traceSlice(ys, 0, w)) {
            const rimStroke = ctx.createLinearGradient(0, 0, Math.max(1, progressX), 0);
            rimStroke.addColorStop(0, toRgba(curAccent, 0.45));
            rimStroke.addColorStop(0.55, toRgba(accentSoft, 0.82));
            rimStroke.addColorStop(1, toRgba(accentGlow, 0.98));
            ctx.strokeStyle = rimStroke;
            ctx.lineWidth = (1.5 + 0.5 * fs) * dpr;
            ctx.lineJoin = "round";
            ctx.stroke();
          }
        } else {
          // Room (layered artwork wave) & Dim (minimal warm tungsten wave)
          if (!isDim && traceSlice(eys, 0, w)) {
            ctx.lineTo(xs[samples], baseY);
            ctx.lineTo(0, baseY);
            ctx.closePath();
            const echoFill = ctx.createLinearGradient(0, baseY - maxWaveH, 0, baseY);
            echoFill.addColorStop(0, toRgba(curAccent, 0.2 + 0.08 * fs));
            echoFill.addColorStop(1, toRgba(curAccent, 0.02));
            ctx.fillStyle = echoFill;
            ctx.fill();
          }

          if (traceSlice(ys, 0, w)) {
            ctx.lineTo(xs[samples], baseY);
            ctx.lineTo(0, baseY);
            ctx.closePath();
            const mainFill = ctx.createLinearGradient(0, baseY - maxWaveH, 0, baseY);
            mainFill.addColorStop(0, toRgba(accentSoft, isDim ? 0.22 + sv * 0.08 : 0.42 + sv * 0.14));
            mainFill.addColorStop(0.55, toRgba(curAccent, isDim ? 0.1 : 0.2));
            mainFill.addColorStop(1, toRgba(curAccent, 0.02));
            ctx.fillStyle = mainFill;
            ctx.fill();
          }

          if (traceSlice(ys, 0, w)) {
            const crestStroke = ctx.createLinearGradient(0, 0, Math.max(1, progressX), 0);
            crestStroke.addColorStop(0, toRgba(curAccent, isDim ? 0.35 : 0.45));
            crestStroke.addColorStop(0.55, toRgba(accentSoft, isDim ? 0.65 : 0.8));
            crestStroke.addColorStop(1, toRgba(accentGlow, 0.98));
            ctx.strokeStyle = crestStroke;
            ctx.lineWidth = (isDim ? 1.25 : 1.6 + 0.4 * fs) * dpr;
            ctx.lineJoin = "round";
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 2) Upcoming calm path ahead of playhead (matched per mode)
      if (progressX < w - 1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(progressX, 0, w - progressX, h);
        ctx.clip();

        if (isSwarm) {
          const dotStep = Math.max(1, Math.round(samples / 90));
          ctx.fillStyle = toRgba(accentSoft, 0.24);
          for (let i = 0; i <= samples; i += dotStep) {
            const x = xs[i];
            if (x < progressX) continue;
            ctx.beginPath();
            ctx.arc(x, ys[i], 1.15 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          if (traceSlice(ys, Math.max(0, progressX - 16 * dpr), w)) {
            ctx.lineTo(w, baseY);
            ctx.lineTo(Math.max(0, progressX - 16 * dpr), baseY);
            ctx.closePath();
            const upFill = ctx.createLinearGradient(0, baseY - maxWaveH * 0.25, 0, baseY);
            upFill.addColorStop(0, toRgba(curAccent, isDim ? 0.08 : 0.1));
            upFill.addColorStop(1, toRgba(curAccent, 0.01));
            ctx.fillStyle = upFill;
            ctx.fill();
          }
          if (traceSlice(ys, Math.max(0, progressX - 16 * dpr), w)) {
            ctx.strokeStyle = toRgba(accentSoft, isInk ? 0.26 : isDim ? 0.22 : 0.2);
            ctx.lineWidth = 1.0 * dpr;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 3) Hover-scrub highlight between playhead and cursor
      if (hoverX !== null && Math.abs(hoverX - progressX) > 2 * dpr) {
        const hStart = Math.min(progressX, hoverX);
        const hEnd = Math.max(progressX, hoverX);
        ctx.save();
        ctx.beginPath();
        ctx.rect(hStart, 0, hEnd - hStart, h);
        ctx.clip();
        if (traceSlice(ys, Math.max(0, hStart - 16 * dpr), Math.min(w, hEnd + 16 * dpr))) {
          ctx.lineTo(Math.min(w, hEnd + 16 * dpr), baseY);
          ctx.lineTo(Math.max(0, hStart - 16 * dpr), baseY);
          ctx.closePath();
          const hFill = ctx.createLinearGradient(0, baseY - maxWaveH * 0.4, 0, baseY);
          hFill.addColorStop(0, toRgba(accentSoft, draggingRef.current ? 0.44 : 0.26));
          hFill.addColorStop(1, toRgba(curAccent, 0.04));
          ctx.fillStyle = hFill;
          ctx.fill();
        }
        if (traceSlice(ys, Math.max(0, hStart - 16 * dpr), Math.min(w, hEnd + 16 * dpr))) {
          ctx.strokeStyle = toRgba(accentGlow, draggingRef.current ? 0.85 : 0.55);
          ctx.lineWidth = 1.35 * dpr;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4) Hover hairline guide
      if (hoverX !== null) {
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.fillRect(Math.round(hoverX), Math.max(0, baseY - maxWaveH), Math.max(1, dpr), maxWaveH);
      }

      // 5) Baseline seek track & active fill drawn right at baseY so dot/line/wave stay 100% locked
      const trackH = 2 * dpr;
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(0, baseY - trackH * 0.5, w, trackH);
      if (progressX > 0) {
        ctx.fillStyle = toRgba(curAccent, 0.95);
        ctx.fillRect(0, baseY - trackH * 0.5, progressX, trackH);
      }

      // 6) Kick-reactive playhead dot + symmetric halo (calm & steady in Dim mode)
      if (progressX > 1 * dpr) {
        const beatMul = isDim ? 0.08 : 0.45;
        const bassMul = isDim ? 0.04 : 0.14;
        const flareR = (isDim ? 7 + 6 * fs : 9 + 11 * fs) * dpr * (1 + sBeat * beatMul + sb * bassMul);
        const halo = ctx.createRadialGradient(progressX, baseY, 0, progressX, baseY, flareR);
        halo.addColorStop(0, toRgba(accentGlow, isDim ? 0.36 + 0.1 * fs : 0.5 + 0.18 * fs + sBeat * 0.22));
        halo.addColorStop(0.45, toRgba(curAccent, isDim ? 0.12 : 0.16 + 0.08 * fs));
        halo.addColorStop(1, toRgba(curAccent, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(progressX, baseY, flareR, 0, Math.PI * 2);
        ctx.fill();

        const dotR = (2.5 + 0.75 * fs) * dpr * (1 + sBeat * (isDim ? 0.04 : 0.2));
        ctx.fillStyle = toRgba(accentGlow, isDim ? 0.9 : 1);
        ctx.beginPath();
        ctx.arc(progressX, baseY, dotR, 0, Math.PI * 2);
        ctx.fill();
      }

      if (fillRef.current) {
        fillRef.current.style.backgroundColor = `rgb(${Math.round(curAccent.r)}, ${Math.round(curAccent.g)}, ${Math.round(curAccent.b)})`;
      }

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafRef.current);
      ro?.disconnect();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const updateHoverFromClientX = (clientX: number) => {
    const el = trackHitRef.current;
    if (!el || duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    setHoverPct(ratio * 100);
  };

  const hoverSec = hoverPct !== null && duration > 0 ? (hoverPct / 100) * duration : null;
  const clampedLabelPct = hoverPct !== null ? Math.max(3, Math.min(97, hoverPct)) : 50;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[52]"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Constant-height spectrum bars canvas: zero backing-store reallocations during fullscreen morph */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 h-[104px] w-full"
      />

      {/* Floating hover timestamp pill */}
      {hoverSec !== null && (
        <div
          aria-hidden="true"
          style={{ left: `${clampedLabelPct}%` }}
          className={`pointer-events-none fixed -translate-x-1/2 rounded-full border border-white/15 bg-[#0A0B10]/85 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white shadow-lg backdrop-blur-md transition-[bottom] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${
            fullscreen ? "bottom-[86px]" : "bottom-[104px]"
          }`}
        >
          {formatSec(hoverSec)}
        </div>
      )}

      <div
        ref={trackHitRef}
        onPointerMove={(e) => updateHoverFromClientX(e.clientX)}
        onPointerEnter={(e) => updateHoverFromClientX(e.clientX)}
        onPointerLeave={() => {
          setHoverPct(null);
          setDragging(false);
        }}
        onPointerDown={(e) => {
          setDragging(true);
          updateHoverFromClientX(e.clientX);
        }}
        onPointerUp={() => setDragging(false)}
        className={`pointer-events-auto group fixed inset-x-0 h-[12px] cursor-pointer flex items-center transition-[bottom] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${
          fullscreen ? "bottom-[-4px]" : "bottom-[66px]"
        }`}
      >
        <div
          className={`w-full h-[2px] group-hover:h-[4px] transition-all relative overflow-visible ${
            translucent ? "bg-white/0" : "bg-white/0"
          }`}
        >
          <div
            ref={fillRef}
            style={{ width: `${pct}%`, backgroundColor: `rgb(${accent.r}, ${accent.g}, ${accent.b})` }}
            className="h-full relative opacity-0 group-hover:opacity-100 transition-opacity"
          />
        </div>
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.5}
          value={progress}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Seek track position"
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>
    </div>
  );
}

function PlayerTimeDisplay({ translucent }: { translucent: boolean }) {
  const { progress, duration } = usePlayerProgress();
  return (
    <span
      className={`hidden md:inline-block text-xs tabular-nums ml-1 ${
        translucent ? "text-white/80" : "text-[#AAAAAA]"
      }`}
    >
      {formatSec(progress)} / {formatSec(duration)}
    </span>
  );
}

export default function PlayerBar() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    videoBuffering,
    visualizerVideoElement,
    resolvingQuery,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    autoMix,
    mixStatus,
    nowPlayingOpen,
    nowPlayingFullscreen,
    fullscreenLocked,
    toggleFullscreenLocked,
    likedIds,
    dislikedIds,
    playbackError,
    togglePlay,
    retryPlayback,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    toggleAutoMix,
    cycleRepeat,
    setNowPlayingOpen,
    toggleLike,
    toggleDislike,
  } = usePlayer();

  const mixArtworkSrc = currentTrack?.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { size: 64 }) ?? null
    : null;
  const mixPalette = useVisualizerPalette(mixArtworkSrc, visualizerVideoElement, Boolean(currentTrack));
  const mixAccent = autoMix && mixStatus.phase === "mixing" ? (mixPalette[0] ?? null) : null;

  if (!currentTrack && !resolvingQuery) return null;

  if (!currentTrack && resolvingQuery) {
    return (
      <div data-player-bar className="fixed bottom-0 inset-x-0 z-50 h-[72px] bg-[#212121] border-t border-white/10 px-4 flex items-center justify-center gap-3 text-xs text-[#AAAAAA]">
        <Loader2 className="h-4 w-4 animate-spin text-white" />
        <span>Loading {resolvingQuery}...</span>
      </div>
    );
  }

  if (!currentTrack) return null;

  const isLiked = likedIds.has(currentTrack.video_id);
  const isDisliked = dislikedIds.has(currentTrack.video_id);
  // Blend the bar into the visualizer whenever artwork/visualizer backdrop is present.
  const fullVisualizer = Boolean(currentTrack?.artwork_url) || nowPlayingOpen;
  const subtleText = fullVisualizer ? "text-white/75" : "text-[#AAAAAA]";

  return (
    <>
      {/* Detached full-width seek bar & spectrum visualizer so bars expand downward as the bar slides out */}
      <PlayerSeekBar
        onSeek={seek}
        translucent={fullVisualizer}
        fullscreen={nowPlayingFullscreen}
      />
      <div
        data-player-bar
        className={`fixed bottom-0 inset-x-0 z-50 h-[72px] select-none transition-[transform,colors] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] cursor-pointer ${
          nowPlayingFullscreen ? "translate-y-full pointer-events-none" : "translate-y-0"
        } ${
          fullVisualizer
            ? "bg-[#030303]/[0.42] backdrop-blur-md border-t border-white/15 shadow-[0_-4px_24px_rgba(0,0,0,0.28)]"
            : "bg-[#212121] border-t border-white/10"
        }`}
        onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
        role="button"
        tabIndex={0}
        aria-label={nowPlayingOpen ? "Close Now Playing" : "Open Now Playing"}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setNowPlayingOpen(!nowPlayingOpen);
          }
        }}
      >

      <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-4">
        {/* Left: Transport controls & time */}
        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); prevTrack(); }}
            aria-label="Previous track"
            className="p-2 text-white/85 hover:text-white transition-colors"
          >
            <SkipBack className="h-5 w-5 fill-current" />
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); togglePlay(); }}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors"
          >
            {isPlaying ? (
              <Pause className="h-6 w-6 fill-current" />
            ) : (isBuffering || videoBuffering) ? (
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            ) : (
              <Play className="h-6 w-6 fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); nextTrack(); }}
            aria-label="Next track"
            className="p-2 text-white/85 hover:text-white transition-colors"
          >
            <SkipForward className="h-5 w-5 fill-current" />
          </button>

          <PlayerTimeDisplay translucent={fullVisualizer} />
        </div>

        {/* Center: Artwork, title, artist, rating */}
        <div className="flex items-center gap-3 min-w-0 max-w-xl flex-1 justify-center">
          <TrackArtwork
            trackId={currentTrack.video_id}
            src={currentTrack.artwork_url ? getArtworkSrc(currentTrack.artwork_url, { size: 160 }) ?? null : null}
            alt={currentTrack.title}
            className="relative h-11 w-11 shrink-0 rounded bg-[#121212] ring-1 ring-white/10"
          />

          <div key={currentTrack.video_id} className="track-meta-enter min-w-0 flex-1 max-w-xs sm:max-w-sm">
            <p className="block w-full text-left truncate text-sm font-medium text-white">
              {currentTrack.title}
            </p>
            <div className={`flex items-center gap-1.5 text-xs truncate ${subtleText}`} onClick={(e) => e.stopPropagation()}>
              <span className="truncate">
                {(currentTrack.artists?.length ? currentTrack.artists : [{ name: currentTrack.artist, id: currentTrack.artist_id }]).map((a, i, arr) => (
                  <span key={`${a.id || a.name}-${i}`}>
                    {a.name && a.name !== "Unknown Artist" ? (
                      <Link href={`/channel/${encodeURIComponent(a.id || a.name)}`} className="hover:text-white hover:underline">
                        {a.name}
                      </Link>
                    ) : (
                      <span>{a.name}</span>
                    )}
                    {i < arr.length - 1 ? ", " : ""}
                  </span>
                ))}
              </span>
              {currentTrack.album && (
                <>
                  <span>·</span>
                  {currentTrack.album_id ? (
                    <Link
                      href={`/album/${encodeURIComponent(currentTrack.album_id)}`}
                      className="truncate hover:text-white hover:underline"
                    >
                      {currentTrack.album}
                    </Link>
                  ) : (
                    <span className="truncate">{currentTrack.album}</span>
                  )}
                </>
              )}
            </div>
            {playbackError && (
              <div className="flex items-center gap-2 min-w-0">
                <p className="text-[11px] text-red-400 truncate" title={playbackError}>
                  {playbackError}
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    retryPlayback();
                  }}
                  className="shrink-0 text-[11px] font-medium text-white/90 underline underline-offset-2 hover:text-white"
                >
                  Retry
                </button>
                {playbackError.toLowerCase().includes("settings") && (
                  <Link
                    href="/settings"
                    onClick={(e) => e.stopPropagation()}
                    className="shrink-0 text-[11px] font-medium text-white/75 underline underline-offset-2 hover:text-white"
                  >
                    Settings
                  </Link>
                )}
              </div>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-0.5 shrink-0">
            <button
              onClick={(e) => { e.stopPropagation(); toggleLike(currentTrack.video_id); }}
              aria-label={isLiked ? "Remove like" : "Like track"}
              aria-pressed={isLiked}
              title={isLiked ? "Liked" : "Like"}
              className={`inline-flex h-8 w-8 items-center justify-center transition-all duration-150 active:scale-90 ${
                isLiked
                  ? "text-white"
                  : `${subtleText} hover:text-white`
              }`}
            >
              <ThumbsUp className={`h-4 w-4 ${isLiked ? "fill-current" : ""}`} strokeWidth={isLiked ? 2.5 : 2} />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); toggleDislike(currentTrack.video_id); }}
              aria-label={isDisliked ? "Remove dislike" : "Dislike track"}
              aria-pressed={isDisliked}
              title={isDisliked ? "Disliked" : "Dislike"}
              className={`inline-flex h-8 w-8 items-center justify-center transition-all duration-150 active:scale-90 ${
                isDisliked
                  ? "text-white"
                  : `${subtleText} hover:text-white`
              }`}
            >
              <ThumbsDown className={`h-4 w-4 ${isDisliked ? "fill-current" : ""}`} strokeWidth={isDisliked ? 2.5 : 2} />
            </button>
          </div>
        </div>

        {/* Right: Volume, Repeat, Shuffle */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1.5 px-1">
            <button
              onClick={(e) => { e.stopPropagation(); toggleMute(); }}
              aria-label={isMuted ? "Unmute" : "Mute"}
              className={`p-1.5 ${subtleText} hover:text-white transition-colors`}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              onClick={(e) => e.stopPropagation()}
              aria-label="Volume"
              className="w-16 accent-white cursor-pointer h-1"
            />
          </div>

          <button
            onClick={(e) => { e.stopPropagation(); cycleRepeat(); }}
            aria-label={`Repeat: ${repeatMode}`}
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              repeatMode !== "off" ? "text-white" : `${subtleText} hover:text-white`
            }`}
            title={`Repeat (${repeatMode})`}
          >
            {repeatMode === "one" ? (
              <Repeat1 className="h-4 w-4" strokeWidth={2.75} />
            ) : (
              <Repeat className="h-4 w-4" strokeWidth={repeatMode !== "off" ? 2.75 : 2} />
            )}
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); toggleShuffle(); }}
            aria-label="Toggle shuffle"
            aria-pressed={shuffle}
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              shuffle ? "text-white" : `${subtleText} hover:text-white`
            }`}
            title="Shuffle"
          >
            <Shuffle className="h-4 w-4" strokeWidth={shuffle ? 2.75 : 2} />
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); toggleAutoMix(); }}
            aria-label="Toggle auto beat-match mix"
            aria-pressed={autoMix}
            title={autoMix && mixStatus.label ? `Auto Mix: ${mixStatus.label}` : "Auto Beat-Match Mix (Beta)"}
            style={
              mixAccent
                ? {
                    backgroundColor: toRgba(mixAccent, 0.22),
                    color: toRgba(mixWithWhite(mixAccent, 0.72), 1),
                    boxShadow: `0 0 0 1px ${toRgba(mixWithWhite(mixAccent, 0.35), 0.55)}`,
                  }
                : undefined
            }
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-all ${
              autoMix
                ? mixStatus.phase === "mixing"
                  ? ""
                  : "bg-white/20 text-white ring-1 ring-white/30"
                : `${subtleText} hover:text-white hover:bg-white/15`
            }`}
          >
            <Disc3 className={`h-3.5 w-3.5 ${autoMix && mixStatus.phase === "mixing" ? "animate-spin" : ""}`} />
            <span>
              {autoMix && mixStatus.label ? mixStatus.label : "Mix"}
            </span>
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); toggleFullscreenLocked(); }}
            aria-label={fullscreenLocked ? "Exit fullscreen" : "Enter fullscreen"}
            aria-pressed={fullscreenLocked}
            title="Fullscreen"
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              fullscreenLocked ? "text-white" : `${subtleText} hover:text-white`
            }`}
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
