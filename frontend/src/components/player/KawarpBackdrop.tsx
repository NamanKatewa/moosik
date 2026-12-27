"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Kawarp, type KawarpRef } from "@kawarp/react";
import {
  createAudioBandsScratch,
  ensureAudioAnalyser,
  sampleAudioBands,
} from "@/lib/audioAnalyser";
import { getVideoElementCrop } from "./CustomVideoPlayer";

interface KawarpBackdropProps {
  artworkUrl?: string;
  audioElement?: HTMLAudioElement | null;
  videoElement?: HTMLVideoElement | null;
  artworkStageRef?: React.RefObject<HTMLDivElement | null>;
  backdropContainerRef?: React.Ref<HTMLDivElement>;
  active: boolean;
  isPlaying: boolean;
  isBuffering?: boolean;
  opacity?: number;
}

/**
 * Tuning knobs for cover art bounce and Kawarp background reactivity.
 * Keeps both the cover bounce and backdrop shader punchy and dynamic.
 */
export const VISUALIZER_TUNING = {
  /** Cover scale ride on bass (0.024 = +2.4% max). */
  coverBassScale: 0.024,
  /** Cover scale punch on detected beat hits (0.088 = +8.8% max bounce). */
  coverBeatScale: 0.088,

  /** Steady background shader zoom baseline and high-frequency spread. */
  backdropBaseScale: 1.06,
  /** Background scale bounce on bass, highs, and beat hits. */
  backdropBassScale: 0,
  backdropHighScale: 0.24,
  backdropBeatScale: 0,
  /** Resting background swirl speed and reactive speed boosts. */
  backdropBaseSpeed: 1.2,
  backdropMidSpeed: 2.6,
  backdropHighSpeed: 3.4,
  backdropBeatSpeed: 6.4,
  /** Background shader warp baseline and reactive boosts. */
  backdropBaseWarp: 0.52,
  backdropBassWarp: 0.28,
  backdropHighWarp: 0.32,
  backdropBeatWarp: 0.2,
  /** Background saturation baseline and reactive boosts. */
  backdropBaseSaturation: 1.45,
  backdropEnergySaturation: 0.55,
  backdropHighSaturation: 1.05,
} as const;

export const TINT_DARK: [number, number, number] = [0.03, 0.03, 0.05];
// Sample live video frames into a tiny offscreen canvas instead of letting Kawarp
// hook requestVideoFrameCallback and run texImage2D(UNPACK_FLIP_Y_WEBGL) on full 1080p frames.
const VIDEO_PROXY_WIDTH = 64;
const VIDEO_PROXY_HEIGHT = 36;
const VIDEO_PROXY_INTERVAL_MS = 200;
const VIDEO_TRANSITION_MS = 280;
const ARTWORK_TRANSITION_MS = 950;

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
  backdropContainerRef,
  active,
  isPlaying,
  isBuffering = false,
  opacity = 0.95,
}: KawarpBackdropProps) {
  const kawarpRef = useRef<KawarpRef>(null);
  const bandsScratchRef = useRef(createAudioBandsScratch());
  const [webglSupported, setWebglSupported] = useState(false);
  const [shaderErrored, setShaderErrored] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  );
  const [mountWebGL, setMountWebGL] = useState(active);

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
    if (typeof document === "undefined") return;
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Delay unmount by 260ms on close so the 200ms slide transition stays smooth while freeing GPU offscreen
  useEffect(() => {
    if (active) {
      setMountWebGL(true);
      return;
    }
    const timer = setTimeout(() => setMountWebGL(false), 260);
    return () => clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    if (active) {
      setShaderErrored(false);
    }
  }, [active, artworkUrl]);

  const shouldRenderKawarp =
    mountWebGL && webglSupported && !shaderErrored && Boolean(artworkUrl || videoElement);
  const shouldAnimateKawarp =
    shouldRenderKawarp && active && isPlaying && tabVisible && !reducedMotion;
  // Keep the artwork still while the stream buffers: the fake analyser pulse would otherwise
  // look like a loading bounce. The backdrop may keep animating; only the cover is suppressed.
  const shouldBounceCover =
    active && isPlaying && !isBuffering && tabVisible && !reducedMotion && Boolean(artworkStageRef);
  const shouldRunLoop = shouldAnimateKawarp || shouldBounceCover;

  // Bind Web Audio analyser on playback start (user gesture guarantees AudioContext resumes)
  useEffect(() => {
    if (active && audioElement && isPlaying) {
      ensureAudioAnalyser(audioElement);
    }
  }, [active, audioElement, isPlaying]);

  useEffect(() => {
    if (!shouldRenderKawarp) return;
    if (shouldAnimateKawarp) {
      kawarpRef.current?.start();
    } else {
      kawarpRef.current?.stop();
    }
  }, [shouldRenderKawarp, shouldAnimateKawarp]);

  // Live video-to-canvas proxy: keeps the Kawarp backdrop synced to the video's colors/motion
  // while uploading 64x36 (~9KB) instead of full 1080p (~8MB) textures per frame.
  useEffect(() => {
    if (!shouldRenderKawarp || !videoElement || !active || !tabVisible) return;

    const proxy = document.createElement("canvas");
    proxy.width = VIDEO_PROXY_WIDTH;
    proxy.height = VIDEO_PROXY_HEIGHT;
    const ctx = proxy.getContext("2d", { alpha: false });
    if (!ctx) return;

    let cancelled = false;
    const sample = () => {
      if (cancelled || videoElement.readyState < 2 || videoElement.videoWidth === 0) return;
      const instance = kawarpRef.current?.instance;
      if (!instance) return;
      try {
        const crop = getVideoElementCrop(videoElement);
        if (crop && (crop.top > 0 || crop.bottom > 0 || crop.left > 0 || crop.right > 0)) {
          const vw = videoElement.videoWidth;
          const vh = videoElement.videoHeight;
          const sx = Math.round(vw * crop.left);
          const sy = Math.round(vh * crop.top);
          const sw = Math.max(1, Math.round(vw * (1 - crop.left - crop.right)));
          const sh = Math.max(1, Math.round(vh * (1 - crop.top - crop.bottom)));
          ctx.drawImage(videoElement, sx, sy, sw, sh, 0, 0, VIDEO_PROXY_WIDTH, VIDEO_PROXY_HEIGHT);
        } else {
          ctx.drawImage(videoElement, 0, 0, VIDEO_PROXY_WIDTH, VIDEO_PROXY_HEIGHT);
        }
        instance.loadImageElement(proxy);
      } catch {
        // Ignore CORS-tainted or mid-seek frame errors
      }
    };

    sample();
    if (!isPlaying) {
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setInterval(sample, VIDEO_PROXY_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [shouldRenderKawarp, videoElement, active, tabVisible, isPlaying]);

  // Ensure Kawarp reloads artwork cleanly when switching from Video back to Song mode
  const prevVideoElRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const prev = prevVideoElRef.current;
    prevVideoElRef.current = videoElement;
    if (prev && !videoElement && artworkUrl && shouldRenderKawarp) {
      kawarpRef.current
        ?.loadImage(artworkUrl)
        .then(() => {
          if (shouldAnimateKawarp) {
            kawarpRef.current?.start();
          } else {
            kawarpRef.current?.instance?.renderFrame();
          }
        })
        .catch(() => {});
    }
  }, [videoElement, artworkUrl, shouldRenderKawarp, shouldAnimateKawarp]);

  // Real-time 60fps loop: cover art takes the beat punch, Kawarp stays calm and atmospheric
  useEffect(() => {
    if (!shouldRunLoop) {
      if (artworkStageRef?.current) {
        artworkStageRef.current.style.transform = "scale(1)";
      }
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      const bands = sampleAudioBands(audioElement, isPlaying, now, bandsScratchRef.current);

      if (shouldAnimateKawarp) {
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
      }

      if (shouldBounceCover && artworkStageRef?.current) {
        const artScale =
          1 +
          bands.bass * VISUALIZER_TUNING.coverBassScale +
          bands.beat * VISUALIZER_TUNING.coverBeatScale;
        artworkStageRef.current.style.transform = `scale(${artScale.toFixed(4)})`;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [shouldRunLoop, shouldAnimateKawarp, shouldBounceCover, audioElement, isPlaying, artworkStageRef]);

  const handleLoad = useCallback(() => {
    if (shouldAnimateKawarp) {
      kawarpRef.current?.start();
    } else {
      kawarpRef.current?.instance?.renderFrame();
    }
  }, [shouldAnimateKawarp]);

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
      ref={backdropContainerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-200"
      style={{ opacity: active ? opacity : 0 }}
    >
      {shouldRenderKawarp ? (
        <Kawarp
          ref={kawarpRef}
          src={artworkUrl}
          video={null}
          autoPlay={false}
          warpIntensity={VISUALIZER_TUNING.backdropBaseWarp}
          blurPasses={6}
          animationSpeed={VISUALIZER_TUNING.backdropBaseSpeed}
          transitionDuration={videoElement ? VIDEO_TRANSITION_MS : ARTWORK_TRANSITION_MS}
          saturation={VISUALIZER_TUNING.backdropBaseSaturation}
          tintColor={TINT_DARK}
          tintIntensity={0.08}
          scale={VISUALIZER_TUNING.backdropBaseScale}
          onLoad={handleLoad}
          onError={handleError}
          className="h-full w-full"
        />
      ) : (
        mountWebGL &&
        artworkUrl && (
          <img
            src={artworkUrl}
            alt=""
            className="h-full w-full scale-125 object-cover opacity-25 blur-3xl saturate-150"
          />
        )
      )}

      {/* Balanced contrast scrim keeping lyrics, navbar, and bottom controls crisp */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#030303]/30 via-[#030303]/25 to-[#030303]/[0.46]" />
    </div>
  );
}
