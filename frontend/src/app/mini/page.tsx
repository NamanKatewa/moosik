"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Kawarp, type KawarpRef } from "@kawarp/react";
import { Disc3, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, X } from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
import {
  DEFAULT_PRIMARY_RGB,
  DEFAULT_SECONDARY_RGB,
  sampleColorsFromSource,
  type Rgb,
} from "@/lib/liveColorSampler";
import {
  TINT_DARK,
  VISUALIZER_TUNING,
} from "@/components/player/KawarpBackdrop";

interface MiniBands {
  bass: number;
  mid: number;
  high: number;
  energy: number;
  beat: number;
  bins?: number[];
}

interface MiniMixStatus {
  phase: "idle" | "analyzing" | "ready" | "mixing";
  currentBpm?: number | null;
  nextBpm?: number | null;
  beatMatched?: boolean;
  label?: string;
  preparing?: boolean;
}

interface MiniSnapshot {
  track: {
    video_id: string;
    title: string;
    artist: string;
    artwork_url?: string | null;
  } | null;
  isPlaying: boolean;
  dspPreset?: string;
  mixStatus?: MiniMixStatus;
  volume?: number;
  isMuted?: boolean;
}

interface ArtPalette {
  primary: Rgb;
  secondary: Rgb;
  accent: Rgb;
}

const EMPTY_BANDS: MiniBands = { bass: 0, mid: 0, high: 0, energy: 0, beat: 0 };

const DEFAULT_PALETTE: ArtPalette = {
  primary: DEFAULT_PRIMARY_RGB,
  secondary: DEFAULT_SECONDARY_RGB,
  accent: { r: 255, g: 224, b: 130 },
};

/** PIP-only tuning: hot enough for a small 340px window to feel alive. */
const PIP_TUNING = {
  ...VISUALIZER_TUNING,
  coverBassScale: 0.05,
  coverBeatScale: 0.16,
  backdropBaseSpeed: 2.0,
  backdropMidSpeed: 4.8,
  backdropHighSpeed: 6.2,
  backdropBeatSpeed: 12.0,
  backdropBaseWarp: 0.62,
  backdropBassWarp: 0.48,
  backdropHighWarp: 0.54,
  backdropBeatWarp: 0.42,
  backdropBaseScale: 1.08,
  backdropHighScale: 0.36,
  backdropBaseSaturation: 1.65,
  backdropEnergySaturation: 0.95,
  backdropHighSaturation: 1.45,
} as const;

const RING_MASK_STYLE: React.CSSProperties = {
  padding: "2px",
  WebkitMask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  WebkitMaskComposite: "xor",
  maskComposite: "exclude",
};

function rgbStr(c: Rgb, alpha = 1): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(3)})`;
}

function deriveAccent(p: Rgb, s: Rgb): Rgb {
  // Shift channels so even monochromatic album art produces a distinct, vibrant third highlight.
  const dist = Math.abs(p.r - s.r) + Math.abs(p.g - s.g) + Math.abs(p.b - s.b);
  if (dist < 110) {
    return {
      r: Math.min(255, Math.round(p.g * 0.65 + s.b * 0.35 + 72)),
      g: Math.min(255, Math.round(p.b * 0.65 + s.r * 0.35 + 72)),
      b: Math.min(255, Math.round(p.r * 0.65 + s.g * 0.35 + 72)),
    };
  }
  return {
    r: Math.min(255, Math.round((p.r + s.r) * 0.5 + 56)),
    g: Math.min(255, Math.round((p.g + s.g) * 0.5 + 56)),
    b: Math.min(255, Math.round((p.b + s.b) * 0.5 + 56)),
  };
}

function detectWebGLSupport(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
        canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false })
    );
  } catch {
    return false;
  }
}

export default function MiniDeskWidgetPage() {
  const [snap, setSnap] = useState<MiniSnapshot>({ track: null, isPlaying: false });
  const [webglSupported, setWebglSupported] = useState(false);
  const [shaderErrored, setShaderErrored] = useState(false);
  const [ipcHovered, setIpcHovered] = useState(false);
  const [localHovered, setLocalHovered] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [mixRequested, setMixRequested] = useState(false);
  const [volHud, setVolHud] = useState<{ level: number; visible: boolean }>({ level: 1, visible: false });
  const isHovered = ipcHovered || localHovered;

  const bandsRef = useRef<MiniBands>({ ...EMPTY_BANDS });
  const smoothRef = useRef<MiniBands>({ ...EMPTY_BANDS });
  const smoothBinsRef = useRef<Float32Array>(new Float32Array(16));
  const volRef = useRef<number>(1);
  const volTimerRef = useRef<number | null>(null);
  const paletteRef = useRef<ArtPalette>(DEFAULT_PALETTE);
  const cachedGradsRef = useRef<{
    pal: ArtPalette;
    glow: CanvasGradient;
    core: CanvasGradient;
  } | null>(null);
  const canvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });

  const kawarpRef = useRef<KawarpRef>(null);
  const planetRef = useRef<HTMLDivElement>(null);
  const haloRef = useRef<HTMLDivElement>(null);
  const orbitBassRef = useRef<HTMLDivElement>(null);
  const orbitMidRef = useRef<HTMLDivElement>(null);
  const orbitHighRef = useRef<HTMLDivElement>(null);
  const shockwaveRef = useRef<HTMLDivElement>(null);
  const ringCanvasRef = useRef<HTMLCanvasElement>(null);

  const artworkUrl = snap.track?.artwork_url || null;
  const kawarpSrc = artworkUrl ? getArtworkSrc(artworkUrl, { size: 240 }) || artworkUrl : null;
  const planetSrc = artworkUrl ? getArtworkSrc(artworkUrl, { size: 320 }) || artworkUrl : null;

  /** Apply high-contrast circulating conic-gradient arcs once per track so the 60fps loop only mutates transform & opacity. */
  const applyPaletteToDom = useCallback((pal: ArtPalette) => {
    cachedGradsRef.current = null;
    if (haloRef.current) {
      haloRef.current.style.background = `radial-gradient(circle, ${rgbStr(pal.primary, 0.72)} 0%, ${rgbStr(pal.primary, 0.44)} 26%, ${rgbStr(pal.secondary, 0.24)} 52%, transparent 76%)`;
    }
    if (orbitBassRef.current) {
      orbitBassRef.current.style.background = `conic-gradient(from 0deg, transparent 0deg, ${rgbStr(pal.primary, 0.98)} 55deg, ${rgbStr(pal.accent, 0.95)} 105deg, transparent 165deg, ${rgbStr(pal.secondary, 0.85)} 235deg, ${rgbStr(pal.primary, 0.9)} 295deg, transparent 360deg)`;
      orbitBassRef.current.style.color = rgbStr(pal.primary, 0.95);
    }
    if (orbitMidRef.current) {
      orbitMidRef.current.style.background = `conic-gradient(from 120deg, transparent 0deg, ${rgbStr(pal.secondary, 0.95)} 60deg, ${rgbStr(pal.accent, 0.9)} 115deg, transparent 175deg, ${rgbStr(pal.primary, 0.85)} 245deg, transparent 360deg)`;
      orbitMidRef.current.style.color = rgbStr(pal.secondary, 0.95);
    }
    if (orbitHighRef.current) {
      orbitHighRef.current.style.background = `conic-gradient(from 240deg, transparent 0deg, ${rgbStr(pal.accent, 0.95)} 50deg, ${rgbStr(pal.primary, 0.85)} 110deg, transparent 170deg, ${rgbStr(pal.secondary, 0.85)} 250deg, transparent 360deg)`;
      orbitHighRef.current.style.color = rgbStr(pal.accent, 0.95);
    }
    if (shockwaveRef.current) {
      shockwaveRef.current.style.borderColor = rgbStr(pal.accent, 0.85);
      shockwaveRef.current.style.boxShadow = `0 0 20px ${rgbStr(pal.primary, 0.55)}`;
    }
  }, []);

  useEffect(() => {
    setWebglSupported(detectWebGLSupport());
    applyPaletteToDom(paletteRef.current);

    const handlePayload = (data: { type?: string; payload?: unknown } | null | undefined) => {
      if (!data) return;
      if (data.type === "state" && data.payload) {
        const nextSnap = data.payload as MiniSnapshot;
        setSnap(nextSnap);
        if (nextSnap.mixStatus?.phase !== "mixing" && !nextSnap.mixStatus?.preparing) {
          setMixRequested(false);
        }
        if (typeof nextSnap.volume === "number") {
          volRef.current = nextSnap.isMuted ? 0 : nextSnap.volume;
        }
      } else if (data.type === "bands" && data.payload) {
        bandsRef.current = { ...EMPTY_BANDS, ...(data.payload as Partial<MiniBands>) };
      } else if (data.type === "hover") {
        setIpcHovered(Boolean((data as { hovered?: boolean }).hovered));
      } else if (data.type === "visibility") {
        setIsVisible(Boolean((data as { visible?: boolean }).visible));
      }
    };

    const unsubscribe = window.moosik?.onMiniWidgetMessage?.(handlePayload);
    let channel: BroadcastChannel | null = null;
    const onChannelMessage = (event: MessageEvent) => handlePayload(event.data);
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel("moosik_mini_sync");
        channel.addEventListener("message", onChannelMessage);
      } catch {}
    }

    try {
      const cached = localStorage.getItem("moosik_mini_snapshot");
      if (cached) {
        const parsed = JSON.parse(cached) as MiniSnapshot;
        if (parsed && typeof parsed === "object") setSnap(parsed);
      }
    } catch {}

    window.moosik?.requestMiniWidgetSnapshot?.();
    return () => {
      unsubscribe?.();
      if (channel) {
        channel.removeEventListener("message", onChannelMessage);
        channel.close();
      }
    };
  }, [applyPaletteToDom]);

  // Cache canvas pixel dimensions via ResizeObserver so the RAF loop never triggers layout reflow.
  useEffect(() => {
    const canvas = ringCanvasRef.current;
    if (!canvas) return;
    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      canvasSizeRef.current = { w, h, dpr };
      cachedGradsRef.current = null;
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setShaderErrored(false);
  }, [artworkUrl]);

  // Extract primary/secondary/accent colors directly from the current album art.
  useEffect(() => {
    if (!planetSrc) {
      paletteRef.current = DEFAULT_PALETTE;
      applyPaletteToDom(DEFAULT_PALETTE);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      const sampler = document.createElement("canvas");
      sampler.width = 32;
      sampler.height = 32;
      const ctx = sampler.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      const colors = sampleColorsFromSource(img, ctx, 32);
      if (colors) {
        const pal = {
          primary: colors[0],
          secondary: colors[1],
          accent: deriveAccent(colors[0], colors[1]),
        };
        paletteRef.current = pal;
        applyPaletteToDom(pal);
      }
    };
    img.src = planetSrc;
    return () => {
      cancelled = true;
    };
  }, [planetSrc, applyPaletteToDom]);

  const sendCmd = (cmd: "toggle" | "next" | "prev") => {
    if (cmd === "next" && snap.isPlaying) {
      setMixRequested(true);
      window.setTimeout(() => setMixRequested(false), 3000);
    } else if (cmd === "prev") {
      setMixRequested(false);
    }
    try {
      if (window.moosik?.sendMiniWidgetMessage) {
        window.moosik.sendMiniWidgetMessage({ type: "cmd", cmd });
      } else if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel("moosik_mini_sync");
        ch.postMessage({ type: "cmd", cmd });
        ch.close();
      }
    } catch {}
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) < 1) return;
    const step = e.deltaY < 0 ? 0.05 : -0.05;
    const nextVol = Math.max(0, Math.min(1, Math.round((volRef.current + step) * 100) / 100));
    volRef.current = nextVol;
    setVolHud({ level: nextVol, visible: true });
    if (volTimerRef.current !== null) window.clearTimeout(volTimerRef.current);
    volTimerRef.current = window.setTimeout(() => {
      setVolHud((prev) => ({ ...prev, visible: false }));
    }, 1100);
    try {
      if (window.moosik?.sendMiniWidgetMessage) {
        window.moosik.sendMiniWidgetMessage({ type: "cmd", cmd: "volume", value: nextVol });
      } else if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel("moosik_mini_sync");
        ch.postMessage({ type: "cmd", cmd: "volume", value: nextVol });
        ch.close();
      }
    } catch {}
  };

  const shouldRenderKawarp = webglSupported && !shaderErrored && Boolean(kawarpSrc);
  const shouldAnimate = shouldRenderKawarp && snap.isPlaying && isVisible;

  useEffect(() => {
    if (!shouldRenderKawarp) return;
    if (shouldAnimate) kawarpRef.current?.start();
    else kawarpRef.current?.stop();
  }, [shouldRenderKawarp, shouldAnimate]);

  const handleLoad = useCallback(() => {
    if (shouldAnimate) kawarpRef.current?.start();
    else kawarpRef.current?.instance?.renderFrame();
  }, [shouldAnimate]);

  const handleError = useCallback(() => setShaderErrored(true), []);

  // Real-time 60fps visualizer loop: only mutates GPU-composited transform & opacity on DOM nodes,
  // and batches the radial spectrum canvas into 3 color paths with zero shadowBlur.
  useEffect(() => {
    const canvas = ringCanvasRef.current;
    const ctx = canvas ? canvas.getContext("2d") : null;

    if (!snap.isPlaying || !isVisible) {
      if (planetRef.current) planetRef.current.style.transform = "scale(1)";
      if (haloRef.current) {
        haloRef.current.style.opacity = "0.45";
        haloRef.current.style.transform = "scale(1)";
      }
      if (orbitBassRef.current) orbitBassRef.current.style.opacity = "0.38";
      if (orbitMidRef.current) orbitMidRef.current.style.opacity = "0.3";
      if (orbitHighRef.current) orbitHighRef.current.style.opacity = "0.24";
      if (shockwaveRef.current) shockwaveRef.current.style.opacity = "0";
      if (ctx) {
        const { w, h } = canvasSizeRef.current;
        ctx.clearRect(0, 0, w, h);
      }
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let lastDraw = 0;
    let angleBass = 0;
    let angleMid = 58;
    let angleHigh = -18;
    let shockProgress = 1;
    let lastShockAt = 0;

    const step = (now: number) => {
      // Cap to ~60fps even on 120Hz/144Hz displays so the PiP doesn't burn extra GPU/CPU frames.
      if (now - lastDraw < 15.5) {
        rafId = requestAnimationFrame(step);
        return;
      }
      lastDraw = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const target = bandsRef.current;
      const s = smoothRef.current;
      s.bass += (target.bass - s.bass) * Math.min(1, dt * 22);
      s.mid += (target.mid - s.mid) * Math.min(1, dt * 18);
      s.high += (target.high - s.high) * Math.min(1, dt * 24);
      s.energy += (target.energy - s.energy) * Math.min(1, dt * 16);
      s.beat = target.beat > s.beat ? target.beat : s.beat + (target.beat - s.beat) * Math.min(1, dt * 18);

      const sBins = smoothBinsRef.current;
      const targetBins = target.bins;
      const hasBins = Boolean(targetBins && targetBins.length >= 16);
      if (hasBins && targetBins) {
        const binLerp = Math.min(1, dt * 24);
        for (let b = 0; b < 16; b++) {
          sBins[b] += ((targetBins[b] || 0) - sBins[b]) * binLerp;
        }
      }

      const pal = paletteRef.current;

      // 1. Kawarp WebGL backdrop
      const instance = kawarpRef.current?.instance;
      if (instance) {
        instance.animationSpeed =
          PIP_TUNING.backdropBaseSpeed +
          s.mid * PIP_TUNING.backdropMidSpeed +
          s.high * PIP_TUNING.backdropHighSpeed +
          s.beat * PIP_TUNING.backdropBeatSpeed;
        instance.warpIntensity =
          PIP_TUNING.backdropBaseWarp +
          s.bass * PIP_TUNING.backdropBassWarp +
          s.high * PIP_TUNING.backdropHighWarp +
          s.beat * PIP_TUNING.backdropBeatWarp;
        instance.scale =
          PIP_TUNING.backdropBaseScale +
          s.bass * PIP_TUNING.backdropBassScale +
          s.high * PIP_TUNING.backdropHighScale +
          s.beat * PIP_TUNING.backdropBeatScale;
        instance.saturation =
          PIP_TUNING.backdropBaseSaturation +
          s.energy * PIP_TUNING.backdropEnergySaturation +
          s.high * PIP_TUNING.backdropHighSaturation;
      }

      // 2. Smoothly integrated orbital angles
      angleBass = (angleBass + dt * (26 + s.bass * 90 + s.beat * 150)) % 360;
      angleMid = (angleMid - dt * (18 + s.mid * 85 + s.energy * 70)) % 360;
      angleHigh = (angleHigh + dt * (36 + s.high * 160 + s.beat * 95)) % 360;

      // 3. Album planet bounce
      if (planetRef.current) {
        const scale = 1 + s.bass * PIP_TUNING.coverBassScale + s.beat * PIP_TUNING.coverBeatScale;
        planetRef.current.style.transform = `scale(${scale.toFixed(4)})`;
      }

      // 4. Behind-planet album-colored halo (pure transform + opacity, zero repaint)
      if (haloRef.current) {
        const haloScale = 1 + s.bass * 0.22 + s.beat * 0.34;
        const haloOpacity = Math.min(1, 0.36 + s.energy * 0.55 + s.beat * 0.45);
        haloRef.current.style.transform = `scale(${haloScale.toFixed(3)})`;
        haloRef.current.style.opacity = haloOpacity.toFixed(3);
      }

      // 5. Three distinct audio-reactive orbital rings (pure transform + opacity, zero repaint)
      if (orbitBassRef.current) {
        const sx = 1 + s.bass * 0.14 + s.beat * 0.2;
        const sy = 1 + s.bass * 0.22 + s.beat * 0.26;
        const op = Math.min(1, 0.38 + s.bass * 0.45 + s.beat * 0.45);
        orbitBassRef.current.style.transform = `translate(-50%, -50%) rotate(${angleBass.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
        orbitBassRef.current.style.opacity = op.toFixed(3);
      }

      if (orbitMidRef.current) {
        const sx = 1 + s.mid * 0.16 + s.energy * 0.1;
        const sy = 1 + s.mid * 0.24 + s.beat * 0.12;
        const op = Math.min(1, 0.3 + s.mid * 0.5 + s.energy * 0.3);
        orbitMidRef.current.style.transform = `translate(-50%, -50%) rotate(${angleMid.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
        orbitMidRef.current.style.opacity = op.toFixed(3);
      }

      if (orbitHighRef.current) {
        const sx = 1 + s.high * 0.22 + s.beat * 0.14;
        const sy = 1 + s.high * 0.14 + s.beat * 0.16;
        const op = Math.min(1, 0.22 + s.high * 0.65 + s.beat * 0.3);
        orbitHighRef.current.style.transform = `translate(-50%, -50%) rotate(${angleHigh.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
        orbitHighRef.current.style.opacity = op.toFixed(3);
      }

      // 6. Beat shockwave burst
      if (s.beat > 0.36 && now - lastShockAt > 190) {
        shockProgress = 0;
        lastShockAt = now;
      }
      if (shockwaveRef.current) {
        if (shockProgress < 1) {
          shockProgress = Math.min(1, shockProgress + dt * 2.4);
          const ease = 1 - Math.pow(1 - shockProgress, 3);
          const swScale = 0.88 + ease * 0.85;
          const swOp = (1 - shockProgress) * 0.85;
          shockwaveRef.current.style.transform = `translate(-50%, -50%) scale(${swScale.toFixed(3)})`;
          shockwaveRef.current.style.opacity = swOp.toFixed(3);
        } else {
          shockwaveRef.current.style.opacity = "0";
        }
      }

      // 7. Circulating conic-gradient radial spectrum canvas (2 stroke calls total, 0 shadowBlur)
      if (ctx) {
        const { w, h, dpr } = canvasSizeRef.current;
        if (w > 0 && h > 0) {
          ctx.clearRect(0, 0, w, h);

          const cx = w * 0.5;
          const cy = h * 0.5;
          const minDim = w < h ? w : h;
          const baseRadius = minDim * 0.255 * (1 + s.bass * 0.045 + s.beat * 0.085);
          const maxBar = minDim * 0.145;
          const barCount = 54;
          const rotRad = (angleBass * Math.PI) / 180;
          const colorRotRad = (-angleMid * 2.2 * Math.PI) / 180;
          const tSec = now * 0.001;

          if (!cachedGradsRef.current || cachedGradsRef.current.pal !== pal) {
            const glow = ctx.createConicGradient(0, 0, 0);
            glow.addColorStop(0, rgbStr(pal.primary, 0.28));
            glow.addColorStop(0.33, rgbStr(pal.secondary, 0.28));
            glow.addColorStop(0.66, rgbStr(pal.accent, 0.28));
            glow.addColorStop(1, rgbStr(pal.primary, 0.28));

            const core = ctx.createConicGradient(0, 0, 0);
            core.addColorStop(0, rgbStr(pal.primary, 0.95));
            core.addColorStop(0.33, rgbStr(pal.secondary, 0.95));
            core.addColorStop(0.66, rgbStr(pal.accent, 0.95));
            core.addColorStop(1, rgbStr(pal.primary, 0.95));

            cachedGradsRef.current = { pal, glow, core };
          }

          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(colorRotRad);
          const relRotRad = rotRad - colorRotRad;

          ctx.lineCap = "round";
          ctx.beginPath();

          for (let i = 0; i < barCount; i++) {
            const frac = i / barCount;
            const theta = frac * 6.2831853 + relRotRad;
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);

            let amp = 0;
            if (hasBins) {
              const halfPos = i < barCount / 2 ? i / (barCount / 2) : (barCount - i) / (barCount / 2);
              const binFloat = halfPos * 15;
              const b0 = Math.min(15, Math.floor(binFloat));
              const b1 = Math.min(15, b0 + 1);
              const fracBin = binFloat - b0;
              const binVal = sBins[b0] * (1 - fracBin) + sBins[b1] * fracBin;
              amp = binVal * 0.92 + s.beat * 0.22;
            } else {
              const bassWave = 0.5 + 0.5 * Math.sin(frac * 18.849556 + tSec * 3.2);
              const midWave = 0.5 + 0.5 * Math.cos(frac * 31.415926 - tSec * 4.5);
              const highWave = 0.5 + 0.5 * Math.sin(frac * 69.115038 + tSec * 9.0);
              amp =
                s.bass * (0.45 + 0.55 * bassWave) * 0.55 +
                s.mid * (0.35 + 0.65 * midWave) * 0.45 +
                s.high * (0.25 + 0.75 * highWave) * 0.45 +
                s.beat * 0.42;
            }

            const barLen = Math.max(3 * dpr, Math.min(1.15, amp) * maxBar);
            const r0 = baseRadius;
            const r1 = baseRadius + barLen;

            ctx.moveTo(cosT * r0, sinT * r0);
            ctx.lineTo(cosT * r1, sinT * r1);
          }

          const baseAlpha = Math.min(0.95, 0.4 + s.energy * 0.42 + s.beat * 0.22);
          ctx.globalAlpha = baseAlpha;

          ctx.strokeStyle = cachedGradsRef.current.glow;
          ctx.lineWidth = (5.4 + s.beat * 2.8) * dpr;
          ctx.stroke();

          ctx.strokeStyle = cachedGradsRef.current.core;
          ctx.lineWidth = (2.1 + s.beat * 1.2) * dpr;
          ctx.stroke();

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [snap.isPlaying, isVisible]);

  const isMixing = mixRequested || snap.mixStatus?.phase === "mixing" || Boolean(snap.mixStatus?.preparing);

  return (
    <div
      onMouseEnter={() => setLocalHovered(true)}
      onMouseLeave={() => setLocalHovered(false)}
      onWheel={handleWheel}
      className="relative h-screen w-screen overflow-hidden bg-[#030303] text-white select-none"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      {/* Kawarp wings: half-res WebGL scaled 2x cuts 75% of fragment shading cost with identical soft warp */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {shouldRenderKawarp ? (
          <div className="h-1/2 w-1/2 origin-top-left scale-[2]" style={{ willChange: "transform" }}>
            <Kawarp
              ref={kawarpRef}
              src={kawarpSrc || undefined}
              video={null}
              videoOptions={{ frameRate: 24, smoothing: 420 }}
              autoPlay={false}
              warpIntensity={PIP_TUNING.backdropBaseWarp}
              blurPasses={4}
              dithering={0}
              animationSpeed={PIP_TUNING.backdropBaseSpeed}
              transitionDuration={450}
              saturation={PIP_TUNING.backdropBaseSaturation}
              tintColor={TINT_DARK}
              tintIntensity={0.08}
              scale={PIP_TUNING.backdropBaseScale}
              onLoad={handleLoad}
              onError={handleError}
              className="h-full w-full"
            />
          </div>
        ) : (
          kawarpSrc && (
            <img
              src={kawarpSrc}
              alt=""
              className="h-full w-full scale-125 object-cover opacity-25 blur-3xl saturate-150"
            />
          )
        )}
      </div>

      {/* Soft vignette so the centered controls stay legible over any artwork */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,transparent_36%,rgba(3,3,3,0.62)_100%)]" />

      {/* Audio-reactive radial spectrum canvas + 3 album-colored orbital rings + beat shockwave */}
      <div className="pointer-events-none absolute inset-0">
        <canvas ref={ringCanvasRef} className="absolute inset-0 h-full w-full" />

        <div
          ref={shockwaveRef}
          className="absolute left-1/2 top-1/2 h-[46%] w-[46%] -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
          style={{ opacity: 0, willChange: "transform, opacity" }}
        />

        <div
          ref={orbitBassRef}
          className="absolute left-1/2 top-1/2 h-[56%] w-[90%] -translate-x-1/2 -translate-y-1/2 rounded-[50%]"
          style={{ ...RING_MASK_STYLE, opacity: 0.45, willChange: "transform, opacity" }}
        />
        <div
          ref={orbitMidRef}
          className="absolute left-1/2 top-1/2 h-[74%] w-[64%] -translate-x-1/2 -translate-y-1/2 rounded-[50%]"
          style={{ ...RING_MASK_STYLE, opacity: 0.35, willChange: "transform, opacity" }}
        />
        <div
          ref={orbitHighRef}
          className="absolute left-1/2 top-1/2 h-[42%] w-[96%] -translate-x-1/2 -translate-y-1/2 rounded-[50%]"
          style={{ ...RING_MASK_STYLE, padding: "1.5px", opacity: 0.28, willChange: "transform, opacity" }}
        />

        <div
          className="absolute left-1/2 top-1/2 h-[44%] w-[44%] -translate-x-1/2 -translate-y-1/2"
          style={{ perspective: "900px" }}
        >
          {/* Reactive halo behind the planet (soft multi-stop gradient, zero CSS blur filter) */}
          <div
            ref={haloRef}
            className="absolute -inset-[28%] rounded-full"
            style={{ opacity: 0.48, willChange: "transform, opacity" }}
          />
          <div
            ref={planetRef}
            className="relative h-full w-full"
            style={{ willChange: "transform" }}
          >
            <div
              className="relative h-full w-full overflow-hidden rounded-full animate-[spin_18s_linear_infinite]"
              style={{
                animationPlayState: snap.isPlaying ? "running" : "paused",
                backgroundImage: planetSrc ? `url("${planetSrc}")` : undefined,
                backgroundSize: "cover",
                backgroundPosition: "center",
                backgroundColor: "#15161D",
                boxShadow:
                  "inset -20px -16px 48px rgba(0,0,0,0.9), inset 14px 10px 32px rgba(255,255,255,0.2), 0 0 40px rgba(0,0,0,0.7)",
                transformStyle: "preserve-3d",
              }}
            >
              {/* Sphere shading: lit upper-left, falling into a dark limb */}
              <div
                className="absolute inset-0 rounded-full"
                style={{
                  background:
                    "radial-gradient(circle at 30% 24%, rgba(255,255,255,0.42), rgba(255,255,255,0) 44%), radial-gradient(circle at 50% 54%, rgba(0,0,0,0) 42%, rgba(0,0,0,0.68) 100%)",
                }}
              />
              {/* Slow sheen that turns while playback runs */}
              <div
                className="absolute inset-0 rounded-full animate-[spin_14s_linear_infinite]"
                style={{
                  animationPlayState: snap.isPlaying ? "running" : "paused",
                  background:
                    "conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,0.1) 90deg, transparent 180deg, rgba(0,0,0,0.2) 270deg, transparent 360deg)",
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Center transport controls on a dark-glass pill (visible on hover anywhere over window) */}
      <div
        className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-opacity duration-100 ${
          isHovered ? "opacity-100" : "opacity-0"
        }`}
      >
        <div
          className={`flex items-center gap-1 rounded-full border border-white/15 bg-black/75 p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)] ${
            isHovered ? "pointer-events-auto" : "pointer-events-none"
          }`}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => sendCmd("prev")}
            aria-label="Previous track"
            className="rounded-full p-2 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={() => sendCmd("toggle")}
            aria-label={snap.isPlaying ? "Pause" : "Play"}
            className="rounded-full bg-white p-2.5 text-[#030303] transition-colors hover:bg-white/90"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            {snap.isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={() => sendCmd("next")}
            aria-label="Next track"
            className="rounded-full p-2 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
        </div>
      </div>

      {/* Mix icon indicator (top-left) shown immediately on next/mix */}
      {isMixing && (
        <div className="pointer-events-none absolute left-2.5 top-2.5 z-20 flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-black/75 text-white/90">
          <Disc3 className="h-3.5 w-3.5 animate-spin" />
        </div>
      )}

      {/* Scroll-wheel volume HUD */}
      <div
        className={`pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-2.5 py-1 text-[11px] font-medium text-white transition-opacity duration-200 ${
          volHud.visible ? "opacity-100" : "opacity-0"
        }`}
      >
        {volHud.level === 0 ? <VolumeX className="h-3 w-3 text-white/75" /> : <Volume2 className="h-3 w-3 text-white/85" />}
        <span>{Math.round(volHud.level * 100)}%</span>
      </div>

      {/* Close in the corner (visible on hover anywhere over window) */}
      <button
        type="button"
        onClick={() => window.close()}
        aria-label="Close mini widget"
        className={`absolute right-2.5 top-2.5 z-20 rounded-full bg-black/70 p-1.5 text-white/80 transition-opacity duration-100 hover:bg-black/90 hover:text-white ${
          isHovered ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        }`}
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {/* Track meta along the bottom edge (visible on hover anywhere over window) */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-0.5 bg-gradient-to-t from-black/80 to-transparent px-3 pb-3 pt-8 transition-opacity duration-100 ${
          isHovered ? "opacity-100" : "opacity-0"
        }`}
      >
        <p className="max-w-full truncate text-xs font-semibold tracking-tight text-white drop-shadow">
          {snap.track?.title || "moosik ready"}
        </p>
        <p className="max-w-full truncate text-[11px] text-white/70">
          {snap.track?.artist || "Play a song in the main window"}
        </p>
      </div>
    </div>
  );
}
