"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Kawarp, type KawarpRef } from "@kawarp/react";

interface KawarpBackdropProps {
  artworkUrl?: string;
  videoElement?: HTMLVideoElement | null;
  active: boolean;
  enabled: boolean;
  isPlaying: boolean;
}

const TINT_DARK: [number, number, number] = [0.02, 0.02, 0.03];
const VIDEO_OPTIONS = {
  frameRate: 24,
  smoothing: 480,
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
  videoElement = null,
  active,
  enabled,
  isPlaying,
}: KawarpBackdropProps) {
  const kawarpRef = useRef<KawarpRef>(null);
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

  // Reset image fallback flag whenever the track artwork changes
  useEffect(() => {
    setShaderErrored(false);
  }, [artworkUrl]);

  const shouldRenderKawarp =
    enabled && webglSupported && !shaderErrored && Boolean(artworkUrl || videoElement);
  const shouldAnimate = shouldRenderKawarp && active && isPlaying && !reducedMotion;

  useEffect(() => {
    if (!shouldRenderKawarp) return;
    if (shouldAnimate) {
      kawarpRef.current?.start();
    } else {
      kawarpRef.current?.stop();
    }
  }, [shouldRenderKawarp, shouldAnimate]);

  const handleLoad = useCallback(() => {
    // Draw the freshly blurred frame once when the sheet is open but playback is paused
    if (!shouldAnimate) {
      kawarpRef.current?.instance?.renderFrame();
    }
  }, [shouldAnimate]);

  const handleError = useCallback(() => {
    // When a video frame fails, Kawarp already falls back to `src`; only disable WebGL if artwork itself fails
    if (!videoElement) {
      setShaderErrored(true);
    }
  }, [videoElement]);

  if (!enabled || (!artworkUrl && !videoElement)) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-500 ${
        active ? "opacity-80" : "opacity-0"
      }`}
    >
      {shouldRenderKawarp ? (
        <Kawarp
          ref={kawarpRef}
          src={artworkUrl}
          video={videoElement}
          videoOptions={VIDEO_OPTIONS}
          autoPlay={false}
          warpIntensity={0.85}
          blurPasses={10}
          animationSpeed={0.85}
          transitionDuration={1100}
          saturation={1.35}
          tintColor={TINT_DARK}
          tintIntensity={0.22}
          scale={1.08}
          onLoad={handleLoad}
          onError={handleError}
          className="h-full w-full"
        />
      ) : (
        artworkUrl && (
          <img
            src={artworkUrl}
            alt=""
            className="h-full w-full scale-125 object-cover opacity-20 blur-3xl saturate-150"
          />
        )
      )}

      {/* Dark vignette ensures synced lyrics and controls stay legible on bright album covers */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#030303]/60 via-[#030303]/68 to-[#030303]/92" />
    </div>
  );
}
