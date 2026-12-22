"use client";

import React, { useEffect, useState } from "react";
import { getArtworkSrc, getPlayerVideoUrl } from "@/lib/api";
import { usePlayer } from "./PlayerContext";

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

  const activeVideoId =
    musicVideo?.available && musicVideo.music_video_id ? musicVideo.music_video_id : null;

  useEffect(() => {
    setVideoAspect(null);
    onAspectChange?.(null);
  }, [activeVideoId, onAspectChange]);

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
          ref={bindVideoElement}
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
              onAspectChange?.(nextAspect);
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
          className="h-full w-full object-contain bg-black"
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
