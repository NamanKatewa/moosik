"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Kawarp, type KawarpRef } from "@kawarp/react";
import { ensureAudioAnalyser, sampleAudioBands } from "@/lib/audioAnalyser";

interface KawarpBackdropProps {
  artworkUrl?: string;
  audioElement?: HTMLAudioElement | null;
  videoElement?: HTMLVideoElement | null;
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

  // Real-time 60fps audio reactivity modulating Kawarp shader uniforms directly (zero re-blur, zero React re-renders)
  useEffect(() => {
    if (!shouldAnimate) {
      if (pulseLayerRef.current) {
        pulseLayerRef.current.style.opacity = "0";
        pulseLayerRef.current.style.transform = "scale(1)";
      }
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      const instance = kawarpRef.current?.instance;
      const bands = sampleAudioBands(audioElement, isPlaying, now);

      if (instance) {
        instance.animationSpeed = 1.15 + bands.mid * 2.5 + bands.beat * 5.2;
        instance.warpIntensity = 0.48 + bands.bass * 0.34 + bands.beat * 0.18;
        instance.scale = 1.04 + bands.bass * 0.13 + bands.beat * 0.09;
        instance.saturation = 1.35 + bands.energy * 0.55 + bands.high * 0.45;
      }

      if (pulseLayerRef.current) {
        const pulseScale = 0.96 + bands.bass * 0.18 + bands.beat * 0.16;
        const pulseOpacity = Math.min(0.42, 0.06 + bands.bass * 0.18 + bands.beat * 0.24);
        pulseLayerRef.current.style.transform = `scale(${pulseScale.toFixed(3)})`;
        pulseLayerRef.current.style.opacity = pulseOpacity.toFixed(3);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [shouldAnimate, audioElement, isPlaying]);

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

      {/* Subtle audio-reactive bloom layered over Kawarp for crisp beat feedback */}
      <div
        ref={pulseLayerRef}
        className="absolute inset-0 transition-none"
        style={{
          opacity: 0,
          background:
            "radial-gradient(circle at 32% 48%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.06) 35%, transparent 72%)",
          mixBlendMode: "overlay",
          willChange: "transform, opacity",
        }}
      />

      {/* Contrast scrim keeps lyrics legible while letting warped album colors stay vivid */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#030303]/38 via-[#030303]/46 to-[#030303]/86" />
    </div>
  );
}
