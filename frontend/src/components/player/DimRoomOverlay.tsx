"use client";

import { useEffect, useRef, useState } from "react";
import { createAudioBandsScratch, sampleAudioBands } from "@/lib/audioAnalyser";
import {
  DEFAULT_PRIMARY_RGB,
  Rgb,
  sampleColorsFromSource,
} from "@/lib/liveColorSampler";

interface DimRoomOverlayProps {
  artworkUrl?: string;
  videoElement?: HTMLVideoElement | null;
  getRoomCanvas?: () => HTMLCanvasElement | null;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
  active: boolean;
  leftOffsetPx?: number;
}

const WARM_LAMP: Rgb = { r: 245, g: 168, b: 72 };

function blendWarm(c: Rgb, warmWeight = 0.48): Rgb {
  const keep = 1 - warmWeight;
  return {
    r: Math.round(c.r * keep + WARM_LAMP.r * warmWeight),
    g: Math.round(c.g * keep + WARM_LAMP.g * warmWeight),
    b: Math.round(c.b * keep + WARM_LAMP.b * warmWeight),
  };
}

export default function DimRoomOverlay({
  artworkUrl,
  videoElement = null,
  getRoomCanvas,
  audioElement,
  isPlaying,
  active,
  leftOffsetPx = 0,
}: DimRoomOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lampRef = useRef<HTMLDivElement | null>(null);
  const bandsRef = useRef(createAudioBandsScratch());
  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetColorRef = useRef<Rgb>(WARM_LAMP);
  const currentColorRef = useRef<Rgb>(WARM_LAMP);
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

  // Fallback artwork color when video/Room canvas isn't ready
  useEffect(() => {
    if (!active || videoElement || !artworkUrl) {
      if (!artworkUrl) targetColorRef.current = WARM_LAMP;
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
      const sampled = g ? sampleColorsFromSource(img, g, 12) : null;
      targetColorRef.current = sampled ? blendWarm(sampled[0], 0.48) : WARM_LAMP;
    };
    img.onerror = () => {
      if (!cancelled) targetColorRef.current = WARM_LAMP;
    };
    img.src = artworkUrl;
    return () => {
      cancelled = true;
    };
  }, [artworkUrl, videoElement]);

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

    // Soft floating dust motes caught in the warm listening-room lamp
    const motes = Array.from({ length: 22 }, (_, i) => ({
      x: ((i * 47 + 13) % 100) / 100,
      y: ((i * 71 + 19) % 100) / 100,
      phase: i * 1.37,
      speedY: 0.000014 + ((i * 11) % 7) * 0.000003,
      driftX: 0.00035 + ((i * 17) % 5) * 0.00008,
      radius: 1.1 + ((i * 13) % 4) * 0.45,
      alpha: 0.14 + ((i * 19) % 5) * 0.045,
    }));

    let width = 0;
    let height = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      width = Math.max(1, Math.floor(window.innerWidth));
      height = Math.max(1, Math.floor(window.innerHeight));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    let lastSampleMs = 0;
    let lastLampR = -1;
    let lastLampG = -1;
    let lastLampB = -1;
    let lastLampCenterPct = -1;
    let smoothLeftPx = leftOffsetRef.current;
    let smoothEnergy = 0;
    let smoothBass = 0;
    let smoothBeat = 0;
    let raf = 0;

    const tick = (now: number) => {
      const playingNow = isPlayingRef.current;
      const bands = sampleAudioBands(audioElement, playingNow, now, bandsRef.current);

      // Smooth audio envelopes so idle/pause and drops glide instead of snapping
      const targetEnergy = playingNow ? bands.energy : 0;
      const targetBass = playingNow ? bands.bass : 0;
      const targetBeat = playingNow ? bands.beat : 0;
      smoothEnergy += (targetEnergy - smoothEnergy) * 0.08;
      smoothBass += (targetBass - smoothBass) * 0.12;
      smoothBeat += (targetBeat - smoothBeat) * 0.14;
      smoothLeftPx += (leftOffsetRef.current - smoothLeftPx) * 0.18;

      // Sample live Room backdrop (or video) every 500ms and blend with warm tungsten
      if (samplerCtx && now - lastSampleMs > 500) {
        lastSampleMs = now;
        const roomCanvas = getRoomCanvas?.() ?? null;
        let sampled: [Rgb, Rgb] | null = null;
        if (roomCanvas && roomCanvas.width > 0 && roomCanvas.height > 0) {
          sampled = sampleColorsFromSource(roomCanvas, samplerCtx, 6, DEFAULT_PRIMARY_RGB);
        }
        if (!sampled && videoElement && videoElement.readyState >= 2) {
          sampled = sampleColorsFromSource(videoElement, samplerCtx, 6, DEFAULT_PRIMARY_RGB);
        }
        if (sampled) {
          targetColorRef.current = blendWarm(sampled[0], 0.48);
        }
      }

      // Smoothly transition color
      const cur = currentColorRef.current;
      const tgt = targetColorRef.current;
      cur.r += (tgt.r - cur.r) * 0.04;
      cur.g += (tgt.g - cur.g) * 0.04;
      cur.b += (tgt.b - cur.b) * 0.04;

      const r = Math.round(cur.r);
      const g = Math.round(cur.g);
      const b = Math.round(cur.b);

      const availW = Math.max(1, width - smoothLeftPx);
      const cx = smoothLeftPx + availW * 0.5;
      const cy = height * 0.42;
      const centerPct = Math.round((cx / Math.max(1, width)) * 100);

      // Update GPU-composited breathing lamp halo behind the center stage (re-paint gradient only when color/center shifts)
      if (lampRef.current) {
        const idleBreath = Math.sin(now * 0.00085) * 0.5 + 0.5;
        const lampScale = 1 + idleBreath * 0.04 + smoothBass * 0.14 + smoothBeat * 0.06;
        const lampOpacity = 0.58 + idleBreath * 0.10 + smoothEnergy * 0.22 + smoothBass * 0.10;
        lampRef.current.style.transform = `translate3d(0, 0, 0) scale(${lampScale.toFixed(4)})`;
        lampRef.current.style.opacity = Math.min(1, lampOpacity).toFixed(3);
        const colorDelta = Math.abs(r - lastLampR) + Math.abs(g - lastLampG) + Math.abs(b - lastLampB);
        if (colorDelta >= 4 || centerPct !== lastLampCenterPct) {
          lastLampR = r;
          lastLampG = g;
          lastLampB = b;
          lastLampCenterPct = centerPct;
          lampRef.current.style.background = `radial-gradient(circle at ${centerPct}% 42%, rgba(${r}, ${g}, ${b}, 0.28) 0%, rgba(${Math.round(
            r * 0.45
          )}, ${Math.round(g * 0.35)}, ${Math.round(
            b * 0.25
          )}, 0.10) 42%, rgba(3, 3, 3, 0.94) 76%)`;
        }
      }

      // Draw gentle drifting dust motes in the warm cone
      ctx.clearRect(0, 0, width, height);
      const speedBoost = 1 + smoothEnergy * 2.1 + smoothBass * 1.4;
      const maxDist = Math.hypot(availW * 0.48, height * 0.48);

      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        m.y -= m.speedY * 16 * speedBoost;
        if (m.y < -0.04) m.y = 1.04;

        const px =
          smoothLeftPx +
          m.x * availW +
          Math.sin(now * m.driftX + m.phase) * (14 + smoothEnergy * 18);
        const py = m.y * height;

        // Fade motes softly near the dark room edges so they only catch the lamp light
        const distNorm = Math.min(1, Math.hypot(px - cx, py - cy) / maxDist);
        const coneFalloff = Math.max(0, 1 - distNorm * 1.12);
        if (coneFalloff <= 0.02) continue;

        const twinkle = 0.72 + Math.sin(now * 0.0018 + m.phase) * 0.28;
        const alpha = m.alpha * coneFalloff * twinkle * (0.75 + smoothEnergy * 0.55);

        ctx.fillStyle = `rgba(${Math.min(255, r + 35)}, ${Math.min(255, g + 30)}, ${Math.min(
          255,
          b + 20
        )}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, m.radius * (1 + smoothBeat * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [active, tabVisible, audioElement, videoElement, getRoomCanvas]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div
        ref={lampRef}
        className="absolute inset-0 will-change-transform"
        style={{
          background:
            "radial-gradient(circle at 50% 42%, rgba(245,168,72,0.14) 0%, rgba(110,58,20,0.05) 42%, rgba(3,3,3,0.94) 76%)",
        }}
      />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {/* Subtle analog vignette keeping edges deep for late-night viewing */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,transparent_38%,rgba(2,2,2,0.72)_100%)]" />
    </div>
  );
}
