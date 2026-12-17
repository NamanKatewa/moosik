"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Kawarp, type KawarpRef } from "@kawarp/react";
import { Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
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
}

const EMPTY_BANDS: MiniBands = { bass: 0, mid: 0, high: 0, energy: 0, beat: 0 };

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

  const bandsRef = useRef<MiniBands>({ ...EMPTY_BANDS });
  const kawarpRef = useRef<KawarpRef>(null);
  const planetRef = useRef<HTMLDivElement>(null);
  const haloRef = useRef<HTMLDivElement>(null);
  const orbitRef = useRef<HTMLDivElement>(null);

  const artworkUrl = snap.track?.artwork_url || null;
  const kawarpSrc = artworkUrl ? getArtworkSrc(artworkUrl, { size: 480 }) || artworkUrl : null;
  const planetSrc = artworkUrl ? getArtworkSrc(artworkUrl, { size: 320 }) || artworkUrl : null;

  useEffect(() => {
    setWebglSupported(detectWebGLSupport());
    const unsubscribe = window.moosik?.onMiniWidgetMessage?.((data) => {
      if (data?.type === "state" && data.payload) setSnap(data.payload);
      else if (data?.type === "bands" && data.payload) bandsRef.current = { ...EMPTY_BANDS, ...data.payload };
    });
    window.moosik?.requestMiniWidgetSnapshot?.();
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    setShaderErrored(false);
  }, [artworkUrl]);

  const sendCmd = (cmd: "toggle" | "next" | "prev") => {
    try {
      window.moosik?.sendMiniWidgetMessage?.({ type: "cmd", cmd });
    } catch {}
  };

  const shouldRenderKawarp = webglSupported && !shaderErrored && Boolean(kawarpSrc);
  const shouldAnimate = shouldRenderKawarp && snap.isPlaying;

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

  // Same band-to-shader mapping as KawarpBackdrop, fed by the main player's analyser.
  useEffect(() => {
    if (!snap.isPlaying) {
      if (planetRef.current) planetRef.current.style.transform = "scale(1)";
      if (haloRef.current) haloRef.current.style.opacity = "0.55";
      return;
    }
    let rafId = 0;
    const step = () => {
      const bands = bandsRef.current;
      const instance = kawarpRef.current?.instance;
      if (instance) {
        instance.animationSpeed =
          VISUALIZER_TUNING.backdropBaseSpeed +
          bands.mid * VISUALIZER_TUNING.backdropMidSpeed +
          bands.high * VISUALIZER_TUNING.backdropHighSpeed +
          bands.beat * VISUALIZER_TUNING.backdropBeatSpeed;
        instance.warpIntensity =
          VISUALIZER_TUNING.backdropBaseWarp +
          bands.bass * VISUALIZER_TUNING.backdropBassWarp +
          bands.high * VISUALIZER_TUNING.backdropHighWarp +
          bands.beat * VISUALIZER_TUNING.backdropBeatWarp;
        instance.scale =
          VISUALIZER_TUNING.backdropBaseScale +
          bands.bass * VISUALIZER_TUNING.backdropBassScale +
          bands.high * VISUALIZER_TUNING.backdropHighScale +
          bands.beat * VISUALIZER_TUNING.backdropBeatScale;
        instance.saturation =
          VISUALIZER_TUNING.backdropBaseSaturation +
          bands.energy * VISUALIZER_TUNING.backdropEnergySaturation +
          bands.high * VISUALIZER_TUNING.backdropHighSaturation;
      }

      if (planetRef.current) {
        const scale =
          1 +
          bands.bass * VISUALIZER_TUNING.coverBassScale +
          bands.beat * VISUALIZER_TUNING.coverBeatScale;
        planetRef.current.style.transform = `scale(${scale.toFixed(4)})`;
      }
      if (orbitRef.current) {
        orbitRef.current.style.transform = `translate(-50%, -50%) rotate(${(performance.now() * 0.018 + bands.high * 24) % 360}deg) scale(${1 + bands.beat * 0.035})`;
        orbitRef.current.style.opacity = String(0.42 + Math.min(0.58, bands.energy * 0.8 + bands.beat * 0.3));
        orbitRef.current.style.filter = `hue-rotate(${Math.round(bands.high * 55)}deg) drop-shadow(0 0 ${8 + bands.bass * 28}px rgba(130,180,255,.65))`;
      }
    if (haloRef.current) {
        haloRef.current.style.opacity = String(Math.min(1, 0.45 + bands.energy * 0.8 + bands.beat * 0.9));
        haloRef.current.style.filter = `hue-rotate(${Math.round(bands.high * 42)}deg) brightness(${1 + bands.beat * 0.75})`;
        haloRef.current.style.boxShadow = `0 0 ${30 + bands.bass * 80}px ${4 + bands.beat * 18}px rgba(150,190,255,${0.12 + bands.energy * 0.5})`;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [snap.isPlaying]);

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-[#030303] text-white select-none"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      {/* Kawarp wings: same source, colors and reactivity as the main backdrop */}
      <div className="pointer-events-none absolute inset-0">
        {shouldRenderKawarp ? (
          <Kawarp
            ref={kawarpRef}
            src={kawarpSrc || undefined}
            video={null}
            videoOptions={{ frameRate: 24, smoothing: 420 }}
            autoPlay={false}
            warpIntensity={VISUALIZER_TUNING.backdropBaseWarp}
            blurPasses={6}
            animationSpeed={VISUALIZER_TUNING.backdropBaseSpeed}
            transitionDuration={950}
            saturation={VISUALIZER_TUNING.backdropBaseSaturation}
            tintColor={TINT_DARK}
            tintIntensity={0.08}
            scale={VISUALIZER_TUNING.backdropBaseScale}
            onLoad={handleLoad}
            onError={handleError}
            className="h-full w-full"
          />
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
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,transparent_38%,rgba(3,3,3,0.62)_100%)]" />

      {/* Audio-reactive orbital rings frame a smaller, spinning album planet. */}
      <div className="pointer-events-none absolute inset-0">
        <div
          ref={orbitRef}
          className="absolute left-1/2 top-1/2 h-[52%] w-[86%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border border-cyan-100/70"
          style={{ opacity: 0.55, boxShadow: "0 0 34px 6px rgba(255,255,255,0.14)" }}
        />
        <div className="absolute left-1/2 top-1/2 h-[70%] w-[60%] -translate-x-1/2 -translate-y-1/2 rotate-[58deg] rounded-[50%] border border-violet-100/35 shadow-[0_0_26px_rgba(145,120,255,0.3)]" />

        <div
          className="absolute left-1/2 top-1/2 h-[44%] w-[44%] -translate-x-1/2 -translate-y-1/2"
          style={{ perspective: "900px" }}
        >
          <div
            ref={planetRef}
            className={`relative h-full w-full overflow-hidden rounded-full ${snap.isPlaying ? "animate-[spin_24s_linear_infinite]" : ""}`}
            style={{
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
              className={`absolute inset-0 rounded-full ${snap.isPlaying ? "animate-[spin_18s_linear_infinite]" : ""}`}
              style={{
                background:
                  "conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,0.08) 90deg, transparent 180deg, rgba(0,0,0,0.2) 270deg, transparent 360deg)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Center transport controls on a dark-glass pill */}
      <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
        <div
          className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-black/40 p-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.55)] backdrop-blur-md"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => sendCmd("prev")}
            aria-label="Previous track"
            className="rounded-full p-2 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={() => sendCmd("toggle")}
            aria-label={snap.isPlaying ? "Pause" : "Play"}
            className="rounded-full bg-white p-2.5 text-[#030303] transition-colors hover:bg-white/90"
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
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
        </div>
      </div>

      {/* Close in the corner */}
      <button
        type="button"
        onClick={() => window.close()}
        aria-label="Close mini widget"
        className="absolute right-2.5 top-2.5 z-20 rounded-full bg-black/35 p-1.5 text-white/70 backdrop-blur-md transition-colors hover:bg-black/55 hover:text-white"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {/* Track meta along the bottom edge */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-0.5 bg-gradient-to-t from-black/75 to-transparent px-3 pb-3 pt-8">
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
