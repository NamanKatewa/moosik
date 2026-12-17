"use client";

import { useEffect, useRef, useState } from "react";
import {
  createAudioBandsScratch,
  sampleAudioBands,
  sampleSpectrumBars,
  sampleWaveform,
} from "@/lib/audioAnalyser";
import { getCachedBeatAnalysis } from "@/lib/beatMatch";
import { Rgb, sampleColorsFromSource } from "@/lib/liveColorSampler";

interface OscilloscopeCanvasProps {
  videoId?: string;
  artworkUrl?: string;
  videoElement?: HTMLVideoElement | null;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
  active: boolean;
  leftOffsetPx?: number;
  getPlaybackTimeSec?: () => number;
}

const DEFAULT_PRIMARY: Rgb = { r: 244, g: 244, b: 245 };
const DEFAULT_SECONDARY: Rgb = { r: 148, g: 163, b: 184 };

function lerpColor(cur: Rgb, target: Rgb, t: number): Rgb {
  return {
    r: cur.r + (target.r - cur.r) * t,
    g: cur.g + (target.g - cur.g) * t,
    b: cur.b + (target.b - cur.b) * t,
  };
}

export default function OscilloscopeCanvas({
  videoId,
  artworkUrl,
  videoElement = null,
  audioElement,
  isPlaying,
  active,
  leftOffsetPx = 0,
  getPlaybackTimeSec,
}: OscilloscopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const targetColorsRef = useRef<[Rgb, Rgb]>([DEFAULT_PRIMARY, DEFAULT_SECONDARY]);
  const currentColorsRef = useRef<[Rgb, Rgb]>([DEFAULT_PRIMARY, DEFAULT_SECONDARY]);
  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const leftOffsetRef = useRef(leftOffsetPx);
  leftOffsetRef.current = leftOffsetPx;
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (!active || videoElement) return;
    if (!artworkUrl) {
      targetColorsRef.current = [DEFAULT_PRIMARY, DEFAULT_SECONDARY];
      return;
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
      const sampled = g ? sampleColorsFromSource(img, g, 12, DEFAULT_PRIMARY, DEFAULT_SECONDARY) : null;
      targetColorsRef.current = sampled ?? [DEFAULT_PRIMARY, DEFAULT_SECONDARY];
    };
    img.onerror = () => {
      if (!cancelled) targetColorsRef.current = [DEFAULT_PRIMARY, DEFAULT_SECONDARY];
    };
    img.src = artworkUrl;
    return () => {
      cancelled = true;
    };
  }, [active, artworkUrl, videoElement]);

  useEffect(() => {
    if (!active || !tabVisible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    if (!samplerCanvasRef.current) {
      const sc = document.createElement("canvas");
      sc.width = 6;
      sc.height = 6;
      samplerCanvasRef.current = sc;
    }
    const samplerCtx = samplerCanvasRef.current.getContext("2d", { willReadFrequently: true });

    const wave = new Float32Array(72);
    const bars = new Float32Array(48);
    const bands = createAudioBandsScratch();

    // Ring buffer of last 2 frames for zero-cost phosphor ghost trails
    const trailWaves: Float32Array[] = [new Float32Array(72), new Float32Array(72)];
    const trailBars: Float32Array[] = [new Float32Array(48), new Float32Array(48)];
    let trailWriteIdx = 0;
    let frameCounter = 0;

    const motes = Array.from({ length: 34 }, (_, i) => ({
      angle: (i / 34) * Math.PI * 2,
      radiusX: 0.22 + ((i * 37) % 100) / 115,
      radiusY: 0.2 + ((i * 53) % 100) / 118,
      speed: 0.00018 + ((i * 17) % 30) * 0.000014,
      size: 1.4 + ((i * 13) % 3) * 0.55,
      phase: i * 0.7,
    }));

    let lastVideoSampleMs = 0;
    let lastGlowR1 = -1;
    let lastGlowG1 = -1;
    let lastGlowB1 = -1;
    let lastGlowCenterPct = -1;
    let smoothLeftPx = leftOffsetRef.current;
    let activeMix = isPlayingRef.current ? 1 : 0;
    let raf = 0;
    const beatAnalysis = videoId ? getCachedBeatAnalysis(videoId) : null;

    let cssW = canvas.clientWidth || window.innerWidth;
    const resize = () => {
      cssW = canvas.clientWidth || window.innerWidth;
      const ch = canvas.clientHeight || window.innerHeight;
      const scale = Math.min(1, 960 / Math.max(1, cssW));
      canvas.width = Math.max(320, Math.floor(cssW * scale));
      canvas.height = Math.max(200, Math.floor(ch * scale));
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      if (w === 0 || h === 0) {
        raf = requestAnimationFrame(draw);
        return;
      }

      if (
        videoElement &&
        samplerCtx &&
        videoElement.readyState >= 2 &&
        now - lastVideoSampleMs > 450
      ) {
        lastVideoSampleMs = now;
        const sampled = sampleColorsFromSource(
          videoElement,
          samplerCtx,
          6,
          DEFAULT_PRIMARY,
          DEFAULT_SECONDARY
        );
        if (sampled) {
          targetColorsRef.current = sampled;
        }
      }

      currentColorsRef.current = [
        lerpColor(currentColorsRef.current[0], targetColorsRef.current[0], 0.08),
        lerpColor(currentColorsRef.current[1], targetColorsRef.current[1], 0.08),
      ];
      const [c1, c2] = currentColorsRef.current;
      const r1 = Math.round(c1.r);
      const g1 = Math.round(c1.g);
      const b1 = Math.round(c1.b);
      const r2 = Math.round(c2.r);
      const g2 = Math.round(c2.g);
      const b2 = Math.round(c2.b);

      const playingNow = isPlayingRef.current;
      sampleWaveform(audioElement, playingNow, now, wave);
      sampleSpectrumBars(audioElement, playingNow, now, bars);
      sampleAudioBands(audioElement, playingNow, now, bands);

      // Smoothly settle into a calm hairline circle when paused
      activeMix += ((playingNow ? 1 : 0) - activeMix) * 0.05;
      smoothLeftPx += (leftOffsetRef.current - smoothLeftPx) * 0.18;

      let bpmPulse = 0;
      let bpmRateScale = 1;
      if (beatAnalysis && beatAnalysis.beatPeriodSec > 0 && playingNow) {
        const curSec = getPlaybackTimeSec ? getPlaybackTimeSec() : (audioElement?.currentTime ?? 0);
        const phase =
          (((curSec - beatAnalysis.beatOffsetSec) % beatAnalysis.beatPeriodSec) +
            beatAnalysis.beatPeriodSec) %
          beatAnalysis.beatPeriodSec;
        const normPhase = phase / beatAnalysis.beatPeriodSec;
        bpmPulse = Math.pow(Math.max(0, 1 - normPhase * 2.2), 2);
        bpmRateScale = Math.max(0.7, Math.min(1.5, beatAnalysis.bpm / 115));
      }

      const reactiveBeat = Math.max(bands.beat, bpmPulse * 0.55) * activeMix;
      const canvasScaleX = w / Math.max(1, cssW);
      const leftPx = Math.min(w * 0.45, smoothLeftPx * canvasScaleX);
      const availW = Math.max(1, w - leftPx);
      const cx = leftPx + availW * 0.5;
      const cy = h * 0.48;
      const centerPct = Math.round((cx / w) * 100);

      if (glowRef.current) {
        const s = 1 + (bands.bass * 0.14 + reactiveBeat * 0.08) * activeMix;
        const glowOpacity = 0.62 + (0.16 + bands.energy * 0.22) * activeMix;
        glowRef.current.style.transform = `translate3d(0,0,0) scale(${s.toFixed(3)})`;
        glowRef.current.style.opacity = glowOpacity.toFixed(3);
        const colorDelta =
          Math.abs(r1 - lastGlowR1) + Math.abs(g1 - lastGlowG1) + Math.abs(b1 - lastGlowB1);
        if (colorDelta >= 6 || centerPct !== lastGlowCenterPct) {
          lastGlowR1 = r1;
          lastGlowG1 = g1;
          lastGlowB1 = b1;
          lastGlowCenterPct = centerPct;
          glowRef.current.style.background = `radial-gradient(ellipse 88% 78% at ${centerPct}% 48%, rgba(${r1},${g1},${b1},0.34) 0%, rgba(${r2},${g2},${b2},0.16) 52%, transparent 85%)`;
        }
      }

      ctx.clearRect(0, 0, w, h);

      const t = now * 0.001;
      const minDim = Math.min(availW, h);

      // Orbiting light motes batched into a single path fill
      ctx.fillStyle = `rgba(${r1}, ${g1}, ${b1}, ${(0.18 + (0.14 + bands.high * 0.5) * activeMix).toFixed(2)})`;
      ctx.beginPath();
      for (const m of motes) {
        m.angle += m.speed * (0.35 + activeMix * (0.9 + bands.energy * 2.6) * bpmRateScale);
        const rx = availW * 0.5 * (m.radiusX + reactiveBeat * 0.04 + Math.sin(t * 1.4 + m.phase) * 0.015 * activeMix);
        const ry = h * 0.5 * (m.radiusY + reactiveBeat * 0.04 + Math.cos(t * 1.2 + m.phase) * 0.015 * activeMix);
        const mx = cx + Math.cos(m.angle) * rx;
        const my = cy + Math.sin(m.angle) * ry;
        const mr = m.size * (0.85 + reactiveBeat * 0.75);
        ctx.moveTo(mx + mr, my);
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
      }
      ctx.fill();

      const strokeRing = (
        ringIdx: number,
        ringBars: Float32Array,
        ringWave: Float32Array,
        alphaMul: number,
        lineScale: number
      ) => {
        const segs = 72;
        const isOuterWide = ringIdx === 2;
        const baseRx = isOuterWide
          ? availW * (0.43 + bands.bass * 0.02 * activeMix)
          : minDim * (0.29 + ringIdx * 0.095 + bands.bass * 0.024 * activeMix);
        const baseRy = isOuterWide
          ? h * (0.40 + bands.bass * 0.02 * activeMix)
          : minDim * (0.29 + ringIdx * 0.095 + bands.bass * 0.024 * activeMix);
        const rr = ringIdx === 1 ? r2 : r1;
        const gg = ringIdx === 1 ? g2 : g1;
        const bb = ringIdx === 1 ? b2 : b1;

        ctx.beginPath();
        for (let i = 0; i <= segs; i++) {
          const theta = (i / segs) * Math.PI * 2;
          const barVal = ringBars[Math.floor((i / segs) * (ringBars.length - 1))] || 0;
          const waveVal = ringWave[Math.floor((i / segs) * (ringWave.length - 1))] || 0;
          const harmonic =
            (Math.sin(theta * (3 + ringIdx * 2) + t * (1.2 + ringIdx * 0.4) * bpmRateScale) *
              (6 + bands.mid * 16) +
              barVal * (16 + reactiveBeat * 24) +
              waveVal * (10 + bands.high * 16)) *
            activeMix;
          const px = cx + Math.cos(theta) * (baseRx + harmonic);
          const py = cy + Math.sin(theta) * (baseRy + harmonic);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();

        if (lineScale === 1) {
          ctx.strokeStyle = `rgba(${rr}, ${gg}, ${bb}, ${((0.12 + reactiveBeat * 0.16) * alphaMul).toFixed(3)})`;
          ctx.lineWidth = 7 + reactiveBeat * 4;
          ctx.stroke();
        }
        ctx.strokeStyle = `rgba(${rr}, ${gg}, ${bb}, ${((0.24 + (0.18 + reactiveBeat * 0.42) * activeMix) * alphaMul).toFixed(3)})`;
        ctx.lineWidth = (ringIdx === 0 ? 1.8 : 1.2) * lineScale;
        ctx.stroke();
      };

      // Ghost trails (2 previous snapshots at 0.24 and 0.12 alpha)
      if (activeMix > 0.08) {
        const g1Idx = (trailWriteIdx + 1) % 2;
        const g2Idx = trailWriteIdx % 2;
        strokeRing(0, trailBars[g1Idx], trailWaves[g1Idx], 0.24, 1.4);
        strokeRing(2, trailBars[g2Idx], trailWaves[g2Idx], 0.14, 1.6);
      }

      // 2 center rings + 1 full-viewport elliptical field ring
      strokeRing(0, bars, wave, 1, 1);
      strokeRing(1, bars, wave, 1, 1);
      strokeRing(2, bars, wave, 0.72, 1);

      // Full-width dual-trace stereo horizon ribbon
      const ribbonY = h * 0.52;
      const amp = h * (0.16 + reactiveBeat * 0.10) * activeMix;
      const tiltSlope = ((bands.bass - 0.25) * 0.11 + reactiveBeat * 0.06) * h * activeMix;

      const strokeRibbon = (
        traceIdx: number,
        ribbonWave: Float32Array,
        alphaMul: number,
        haloPass: boolean
      ) => {
        const shift = traceIdx === 0 ? 0 : 10;
        const rr = traceIdx === 0 ? r1 : r2;
        const gg = traceIdx === 0 ? g1 : g2;
        const bb = traceIdx === 0 ? b1 : b2;
        ctx.beginPath();
        for (let i = 0; i < ribbonWave.length; i++) {
          const normX = i / (ribbonWave.length - 1);
          const x = leftPx + normX * availW;
          const env = 0.22 + 0.78 * Math.sin(normX * Math.PI);
          const tiltOffset = (normX - 0.5) * tiltSlope * (traceIdx === 0 ? 1 : -0.65);
          const sample = ribbonWave[(i + shift) % ribbonWave.length];
          const y =
            ribbonY +
            tiltOffset +
            (sample * amp * env + Math.sin(i * 0.16 + t * 2.4 * bpmRateScale + traceIdx) * 5 * activeMix);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        if (haloPass) {
          ctx.strokeStyle = `rgba(${rr}, ${gg}, ${bb}, ${((0.15 + reactiveBeat * 0.18) * alphaMul).toFixed(3)})`;
          ctx.lineWidth = 8 + reactiveBeat * 4;
          ctx.stroke();
        }
        ctx.strokeStyle = `rgba(${rr}, ${gg}, ${bb}, ${((0.20 + (0.42 + reactiveBeat * 0.35) * activeMix) * alphaMul).toFixed(3)})`;
        ctx.lineWidth = traceIdx === 0 ? 2 : 1.3;
        ctx.stroke();
      };

      if (activeMix > 0.08) {
        const prevIdx = (trailWriteIdx + 1) % 2;
        strokeRibbon(0, trailWaves[prevIdx], 0.22, false);
      }
      strokeRibbon(0, wave, 1, true);
      strokeRibbon(1, wave, 1, true);

      // Record snapshot every 2nd frame for ghost trail
      frameCounter++;
      if (frameCounter % 2 === 0) {
        trailWaves[trailWriteIdx].set(wave);
        trailBars[trailWriteIdx].set(bars);
        trailWriteIdx = (trailWriteIdx + 1) % 2;
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [audioElement, videoElement, videoId, active, tabVisible, getPlaybackTimeSec]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#040509]">
      <div
        ref={glowRef}
        className="absolute inset-0 will-change-transform"
        style={{
          background:
            "radial-gradient(circle at 50% 48%, rgba(244,244,245,0.16) 0%, transparent 70%)",
        }}
      />
      <canvas ref={canvasRef} className="relative h-full w-full" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_45%,rgba(0,0,0,0.72)_100%)]" />
    </div>
  );
}
