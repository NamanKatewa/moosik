"use client";

import React, { useEffect, useRef, useState } from "react";
import { getArtworkSrc, getPlayerVideoUrl } from "@/lib/api";
import { usePlayer } from "./PlayerContext";

interface VideoCrop {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const ZERO_CROP: VideoCrop = { top: 0, bottom: 0, left: 0, right: 0 };
const _videoCropCache = new Map<string, VideoCrop>();
const _videoElCropMap = new WeakMap<HTMLVideoElement, VideoCrop>();

export function getVideoElementCrop(el: HTMLVideoElement | null): VideoCrop | null {
  return el ? _videoElCropMap.get(el) || null : null;
}
const SAMPLE_W = 96;
const SAMPLE_H = 54;
const BLACK_LUMA_THRESHOLD = 18;
const BLACK_ROW_FRACTION = 0.94;
const MIN_BAR_FRACTION = 0.05;
const MAX_BAR_FRACTION = 0.30;
const MAX_SAMPLES = 5;

function detectFrameCrop(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): VideoCrop | null {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
    const data = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
  
    // Skip mostly-black frames (fades, intros, dark title cards) to avoid false crops.
    let totalLuma = 0;
    const pixelCount = SAMPLE_W * SAMPLE_H;
    for (let i = 0; i < data.length; i += 4) {
      totalLuma += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    if (totalLuma / pixelCount < 22) return null;

    const isRowBlack = (y: number) => {
      let dark = 0;
      const rowOffset = y * SAMPLE_W * 4;
      for (let x = 0; x < SAMPLE_W; x++) {
        const i = rowOffset + x * 4;
        const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (luma <= BLACK_LUMA_THRESHOLD) dark++;
      }
      return dark / SAMPLE_W >= BLACK_ROW_FRACTION;
    };

    const isColBlack = (x: number) => {
      let dark = 0;
      for (let y = 0; y < SAMPLE_H; y++) {
        const i = (y * SAMPLE_W + x) * 4;
        const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (luma <= BLACK_LUMA_THRESHOLD) dark++;
      }
      return dark / SAMPLE_H >= BLACK_ROW_FRACTION;
    };

    let topRows = 0;
    while (topRows < SAMPLE_H * MAX_BAR_FRACTION && isRowBlack(topRows)) topRows++;
    let bottomRows = 0;
    while (bottomRows < SAMPLE_H * MAX_BAR_FRACTION && isRowBlack(SAMPLE_H - 1 - bottomRows)) {
      bottomRows++;
    }
    let leftCols = 0;
    while (leftCols < SAMPLE_W * MAX_BAR_FRACTION && isColBlack(leftCols)) leftCols++;
    let rightCols = 0;
    while (rightCols < SAMPLE_W * MAX_BAR_FRACTION && isColBlack(SAMPLE_W - 1 - rightCols)) {
      rightCols++;
    }

    return {
      top: topRows / SAMPLE_H,
      bottom: bottomRows / SAMPLE_H,
      left: leftCols / SAMPLE_W,
      right: rightCols / SAMPLE_W,
    };
  } catch {
    return null;
  }
}

function finalizeCrop(raw: VideoCrop): VideoCrop {
  // Apply vertical or horizontal crop only when both edges have consistent bars >= 5%.
  const hasH = raw.top >= MIN_BAR_FRACTION && raw.bottom >= MIN_BAR_FRACTION;
  const hasV = raw.left >= MIN_BAR_FRACTION && raw.right >= MIN_BAR_FRACTION;
  return {
    top: hasH ? raw.top : 0,
    bottom: hasH ? raw.bottom : 0,
    left: hasV ? raw.left : 0,
    right: hasV ? raw.right : 0,
  };
}

export default function CustomVideoPlayer({
  isVisible = true,
  onAspectChange,
}: {
  isVisible?: boolean;
  onAspectChange?: (aspect: number | null) => void;
}) {
  const {
    currentTrack,
    playMode,
    videoError,
    videoQuality,
    videoPreloadReady,
    musicVideo,
    bindVideoElement,
    syncAudioWithVideoReady,
    pauseAudioForVideoBuffer,
    recoverAudioFromVideoError,
    togglePlay,
  } = usePlayer();

  const [videoAspect, setVideoAspect] = useState<number | null>(null);
  const [crop, setCrop] = useState<VideoCrop>(ZERO_CROP);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCountRef = useRef(0);
  const minCropRef = useRef<VideoCrop | null>(null);

  const activeVideoId =
    musicVideo?.available && musicVideo.music_video_id ? musicVideo.music_video_id : null;

  const setRefs = React.useCallback(
    (el: HTMLVideoElement | null) => {
      videoElRef.current = el;
      bindVideoElement(el);
    },
    [bindVideoElement]
  );

  const emitEffectiveAspect = React.useCallback(
    (nativeAspect: number | null, nextCrop: VideoCrop) => {
      if (!nativeAspect || nativeAspect <= 0) {
        onAspectChange?.(null);
        return;
      }
      const innerW = Math.max(0.4, 1 - nextCrop.left - nextCrop.right);
      const innerH = Math.max(0.4, 1 - nextCrop.top - nextCrop.bottom);
      onAspectChange?.((nativeAspect * innerW) / innerH);
    },
    [onAspectChange]
  );

  useEffect(() => {
    setVideoAspect(null);
    sampleCountRef.current = 0;
    minCropRef.current = null;
    const cached = activeVideoId ? _videoCropCache.get(activeVideoId) : undefined;
    const nextCrop = cached || ZERO_CROP;
    setCrop(nextCrop);
    if (videoElRef.current) {
      _videoElCropMap.set(videoElRef.current, nextCrop);
    }
    onAspectChange?.(null);
  }, [activeVideoId, onAspectChange]);

  // Sample a few frames while visible & playing to detect baked-in black bars (fastest path, zero backend decode).
  useEffect(() => {
    if (!isVisible || !activeVideoId || !videoAspect) return;
    if (_videoCropCache.has(activeVideoId)) {
      const cached = _videoCropCache.get(activeVideoId)!;
      setCrop(cached);
      if (videoElRef.current) {
        _videoElCropMap.set(videoElRef.current, cached);
      }
      emitEffectiveAspect(videoAspect, cached);
      return;
    }

    if (!canvasRef.current) {
      const c = document.createElement("canvas");
      c.width = SAMPLE_W;
      c.height = SAMPLE_H;
      canvasRef.current = c;
    }

    const timer = window.setInterval(() => {
      const video = videoElRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.paused) return;

      const sample = detectFrameCrop(video, canvas);
      if (!sample) return;

      const prev = minCropRef.current;
      const nextMin: VideoCrop = prev
        ? {
            top: Math.min(prev.top, sample.top),
            bottom: Math.min(prev.bottom, sample.bottom),
            left: Math.min(prev.left, sample.left),
            right: Math.min(prev.right, sample.right),
          }
        : sample;
      minCropRef.current = nextMin;
      sampleCountRef.current += 1;

      // Short-circuit immediately once a frame proves there are no significant bars.
      const candidate = finalizeCrop(nextMin);
      const hasAnyBar =
        candidate.top > 0 || candidate.bottom > 0 || candidate.left > 0 || candidate.right > 0;
      if (!hasAnyBar) {
        _videoCropCache.set(activeVideoId, ZERO_CROP);
        _videoElCropMap.set(video, ZERO_CROP);
        setCrop(ZERO_CROP);
        emitEffectiveAspect(videoAspect, ZERO_CROP);
        window.clearInterval(timer);
        return;
      }

      if (sampleCountRef.current >= MAX_SAMPLES) {
        _videoCropCache.set(activeVideoId, candidate);
        _videoElCropMap.set(video, candidate);
        setCrop(candidate);
        emitEffectiveAspect(videoAspect, candidate);
        window.clearInterval(timer);
      }
    }, 1200);

    return () => window.clearInterval(timer);
  }, [isVisible, activeVideoId, videoAspect, emitEffectiveAspect]);

  const prevVisibleRef = React.useRef(false);
  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = isVisible;
    if (isVisible && !wasVisible) {
      syncAudioWithVideoReady();
    }
  }, [isVisible, syncAudioWithVideoReady]);

  if (!currentTrack) return null;

  // In song mode, wait until Phase 3 (videoPreloadReady) before attaching src so
  // video frame buffering never competes with the current song or next cover art.
  const shouldLoadVideo = Boolean(activeVideoId && (isVisible || playMode === "video" || videoPreloadReady));
  const videoSrc = shouldLoadVideo && activeVideoId
    ? getPlayerVideoUrl(activeVideoId, videoQuality)
    : null;
  const posterUrl = currentTrack.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { maxRes: true })
    : undefined;
  const innerWFrac = Math.max(0.4, 1 - crop.left - crop.right);
  const innerHFrac = Math.max(0.4, 1 - crop.top - crop.bottom);
  const hasCrop = crop.top > 0 || crop.bottom > 0 || crop.left > 0 || crop.right > 0;

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-lg bg-black shadow-2xl select-none cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        togglePlay();
      }}
      role="button"
      tabIndex={0}
      aria-label="Toggle playback"
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          togglePlay();
        }
      }}
    >
      {/* Direct HTML5 Official Music Video Stream (muted; audio plays seamlessly from master <audio>) */}
      {videoSrc ? (
        <video
          key={`${activeVideoId}-${videoQuality}`}
          ref={setRefs}
          src={videoSrc}
          poster={posterUrl}
          crossOrigin="anonymous"
          muted
          playsInline
          preload="auto"
          onLoadedMetadata={(e) => {
            const vw = e.currentTarget.videoWidth;
            const vh = e.currentTarget.videoHeight;
            if (vw > 0 && vh > 0) {
              const nextAspect = vw / vh;
              setVideoAspect(nextAspect);
              const cached = activeVideoId ? _videoCropCache.get(activeVideoId) : undefined;
              emitEffectiveAspect(nextAspect, cached || ZERO_CROP);
            }
            if (isVisible) syncAudioWithVideoReady();
          }}
          onCanPlay={() => {
            if (isVisible) syncAudioWithVideoReady();
          }}
          onWaiting={() => {
            if (isVisible) pauseAudioForVideoBuffer();
          }}
          onPlaying={() => {
            if (isVisible) syncAudioWithVideoReady();
          }}
          onError={() => {
            if (isVisible) {
              recoverAudioFromVideoError("Official music video stream unavailable for this track.");
            }
          }}
          style={
            hasCrop
              ? {
                  position: "absolute",
                  maxWidth: "none",
                  maxHeight: "none",
                  width: `${100 / innerWFrac}%`,
                  height: `${100 / innerHFrac}%`,
                  left: `${-(crop.left / innerWFrac) * 100}%`,
                  top: `${-(crop.top / innerHFrac) * 100}%`,
                }
              : undefined
          }
          className={hasCrop ? "object-cover bg-black" : "h-full w-full object-contain bg-black"}
        />
      ) : (
        <div className="h-full w-full bg-black flex items-center justify-center">
          {posterUrl && (
            <img
              src={posterUrl}
              alt={currentTrack.title}
              className="h-full w-full object-cover opacity-35 blur-sm scale-105"
            />
          )}
        </div>
      )}

      {/* Video Unavailable Fallback Overlay */}
      {videoError && (
        <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-3 px-6 text-center">
          {posterUrl && (
            <img
              src={posterUrl}
              alt={currentTrack.title}
              className="h-28 w-28 rounded-md object-cover opacity-80 shadow-lg"
            />
          )}
          <p className="text-sm text-white/90">{videoError}</p>
        </div>
      )}

    </div>
  );
}
