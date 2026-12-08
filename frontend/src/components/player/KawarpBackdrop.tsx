"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Kawarp, type KawarpRef } from "@kawarp/react";
import { ensureAudioAnalyser, sampleAudioBands } from "@/lib/audioAnalyser";

interface KawarpBackdropProps {
  artworkUrl?: string;
  audioElement?: HTMLAudioElement | null;
  videoElement?: HTMLVideoElement | null;
  artworkStageRef?: React.RefObject<HTMLDivElement | null>;
  active: boolean;
  isPlaying: boolean;
}

const TINT_DARK: [number, number, number] = [0.03, 0.03, 0.05];
const VIDEO_OPTIONS = {
  frameRate: 24,
  smoothing: 420,
};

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

export default function KawarpBackdrop({
  artworkUrl,
  audioElement = null,
  videoElement = null,
  artworkStageRef,
  active,
  isPlaying,
}: KawarpBackdropProps) {
  const kawarpRef = useRef<KawarpRef>(null);
  const pulseLayerRef = useRef<HTMLDivElement>(null);
  const [webglSupported, setWebglSupported] = useState(false);
  const [shaderErrored, setShaderErrored] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    setWebglSupported(detectWebGLSupport());
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    setShaderErrored(false);
  }, [artworkUrl]);

  const shouldRenderKawarp =
    webglSupported && !shaderErrored && Boolean(artworkUrl || videoElement);
  const shouldAnimate = shouldRenderKawarp && active && isPlaying && !reducedMotion;

  // Bind Web Audio analyser on playback start (user gesture guarantees AudioContext resumes)
  useEffect(() => {
    if (audioElement && isPlaying) {
      ensureAudioAnalyser(audioElement);
    }
  }, [audioElement, isPlaying]);

  useEffect(() => {
    if (!shouldRenderKawarp) return;
    if (shouldAnimate) {
      kawarpRef.current?.start();
    } else {
      kawarpRef.current?.stop();
    }
  }, [shouldRenderKawarp, shouldAnimate]);

  // Real-time 60fps bass-reactive loop modulating Kawarp shaders, beat bloom, and cover bounce
  useEffect(() => {
    if (!shouldAnimate) {
      if (pulseLayerRef.current) {
        pulseLayerRef.current.style.opacity = "0";
        pulseLayerRef.current.style.transform = "scale(1)";
      }
      if (artworkStageRef?.current) {
        artworkStageRef.current.style.transform = "scale(1)";
        artworkStageRef.current.style.boxShadow = "";
      }
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      const instance = kawarpRef.current?.instance;
      const bands = sampleAudioBands(audioElement, isPlaying, now);
      const kick = Math.min(1, bands.bass * 0.65 + bands.beat * 0.75);

      if (instance) {
        instance.animationSpeed = 1.2 + bands.mid * 2.8 + bands.beat * 6.8;
        instance.warpIntensity = 0.52 + bands.bass * 0.42 + bands.beat * 0.28;
        instance.scale = 1.04 + bands.bass * 0.22 + bands.beat * 0.16;
        instance.saturation = 1.4 + bands.energy * 0.65 + bands.high * 0.45;
      }

      if (pulseLayerRef.current) {
        const pulseScale = 0.94 + kick * 0.28;
        const pulseOpacity = Math.min(0.58, 0.08 + bands.bass * 0.22 + bands.beat * 0.34);
        pulseLayerRef.current.style.transform = `scale(${pulseScale.toFixed(3)})`;
        pulseLayerRef.current.style.opacity = pulseOpacity.toFixed(3);
      }

      if (artworkStageRef?.current) {
        const artScale = 1 + bands.bass * 0.038 + bands.beat * 0.068;
        const glowAlpha = Math.min(0.45, 0.14 + kick * 0.32);
        const glowSpread = Math.round(28 + kick * 46);
        artworkStageRef.current.style.transform = `scale(${artScale.toFixed(4)})`;
        artworkStageRef.current.style.boxShadow = `0 22px ${glowSpread}px rgba(0, 0, 0, 0.68), 0 0 ${glowSpread}px rgba(255, 255, 255, ${glowAlpha.toFixed(3)})`;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [shouldAnimate, audioElement, isPlaying, artworkStageRef]);

  const handleLoad = useCallback(() => {
    if (!shouldAnimate) {
      kawarpRef.current?.instance?.renderFrame();
    }
  }, [shouldAnimate]);

  const handleError = useCallback(() => {
    if (!videoElement) {
      setShaderErrored(true);
    }
  }, [videoElement]);

  if (!artworkUrl && !videoElement) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-500 ${
        active ? "opacity-95" : "opacity-0"
      }`}
    >
      {shouldRenderKawarp ? (
        <Kawarp
          ref={kawarpRef}
          src={artworkUrl}
          video={videoElement}
          videoOptions={VIDEO_OPTIONS}
          autoPlay={false}
          warpIntensity={0.62}
          blurPasses={5}
          animationSpeed={1.25}
          transitionDuration={950}
          saturation={1.45}
          tintColor={TINT_DARK}
          tintIntensity={0.08}
          scale={1.06}
          onLoad={handleLoad}
          onError={handleError}
          className="h-full w-full"
        />
      ) : (
        artworkUrl && (
          <img
            src={artworkUrl}
            alt=""
            className="h-full w-full scale-125 object-cover opacity-25 blur-3xl saturate-150"
          />
        )
      )}

      {/* Kick-reactive radial bloom centered behind artwork stage */}
      <div
        ref={pulseLayerRef}
        className="absolute inset-0 transition-none"
        style={{
          opacity: 0,
          background:
            "radial-gradient(circle at 30% 48%, rgba(255,255,255,0.30) 0%, rgba(255,255,255,0.09) 34%, transparent 68%)",
          mixBlendMode: "overlay",
          willChange: "transform, opacity",
        }}
      />

      {/* Balanced contrast scrim keeping lyrics crisp while letting bass pulse show through */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#030303]/30 via-[#030303]/40 to-[#030303]/82" />
    </div>
  );
}
