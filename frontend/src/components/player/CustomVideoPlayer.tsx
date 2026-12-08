"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Captions,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { getArtworkSrc, getPlayerVideoUrl } from "@/lib/api";
import { usePlayer, VideoQuality } from "./PlayerContext";

const QUALITY_OPTIONS: VideoQuality[] = [1080, 720, 480, 360];

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export default function CustomVideoPlayer() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    videoBuffering,
    videoError,
    videoQuality,
    progress,
    duration,
    volume,
    isMuted,
    lyrics,
    videoRef,
    bindVideoElement,
    togglePlay,
    seek,
    setVolume,
    toggleMute,
    setVideoQuality,
    setVideoError,
    syncAudioWithVideoReady,
    pauseAudioForVideoBuffer,
    getPlaybackTimeSec,
  } = usePlayer();

  const stageRef = useRef<HTMLDivElement | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [showOverlayLyrics, setShowOverlayLyrics] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [timeMs, setTimeMs] = useState(() => Math.round(progress * 1000));

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      if (isPlaying && !qualityMenuOpen) {
        setControlsVisible(false);
      }
    }, 2400);
  }, [isPlaying, qualityMenuOpen]);

  useEffect(() => {
    if (!isPlaying) {
      setControlsVisible(true);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    } else {
      wakeControls();
    }
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [isPlaying, wakeControls]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // 60fps time ticker only when Karaoke subtitle overlay is enabled and synced lyrics exist
  useEffect(() => {
    if (!showOverlayLyrics || !lyrics?.has_timestamps) return;
    setTimeMs(Math.round(getPlaybackTimeSec() * 1000));
    if (!isPlaying) return;

    let rafId = 0;
    const tick = () => {
      setTimeMs(Math.round(getPlaybackTimeSec() * 1000));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [showOverlayLyrics, lyrics?.has_timestamps, isPlaying, progress, getPlaybackTimeSec]);

  const activeLyricLine = useMemo(() => {
    if (!showOverlayLyrics || !lyrics?.has_timestamps || !lyrics?.synced_lines?.length) {
      return null;
    }
    let found = null;
    for (const line of lyrics.synced_lines) {
      if (typeof line.start_ms === "number" && timeMs >= line.start_ms - 50) {
        found = line;
      }
    }
    if (!found) return null;
    if (typeof found.end_ms === "number" && timeMs > found.end_ms + 700) {
      return null;
    }
    return found;
  }, [showOverlayLyrics, lyrics, timeMs]);

  const toggleFullscreen = useCallback(async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {}
  }, []);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || typeof document === "undefined") return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch {}
  }, [videoRef]);

  if (!currentTrack) return null;

  const videoSrc = `${getPlayerVideoUrl(currentTrack.video_id, videoQuality)}&r=${reloadNonce}`;
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  const posterUrl = currentTrack.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { highRes: true })
    : undefined;
  const showSpinner = (videoBuffering || isBuffering) && !videoError;
  const hudVisible = controlsVisible || !isPlaying || qualityMenuOpen;

  return (
    <div
      ref={stageRef}
      onMouseMove={wakeControls}
      onMouseLeave={() => {
        if (isPlaying && !qualityMenuOpen) setControlsVisible(false);
      }}
      onTouchStart={wakeControls}
      className="relative w-full max-w-[740px] aspect-video rounded-lg overflow-hidden bg-black shadow-2xl select-none group"
    >
      {/* Direct HTML5 Video Stream (muted; audio plays seamlessly from master <audio>) */}
      <video
        key={`${currentTrack.video_id}-${videoQuality}-${reloadNonce}`}
        ref={bindVideoElement}
        src={videoSrc}
        poster={posterUrl}
        crossOrigin="anonymous"
        muted
        playsInline
        preload="auto"
        onClick={() => {
          setQualityMenuOpen(false);
          togglePlay();
        }}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={syncAudioWithVideoReady}
        onCanPlay={syncAudioWithVideoReady}
        onWaiting={pauseAudioForVideoBuffer}
        onPlaying={syncAudioWithVideoReady}
        onError={() => {
          setVideoError("Direct video stream unavailable for this track.");
        }}
        className="h-full w-full object-contain bg-black cursor-pointer"
      />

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
          <button
            onClick={() => {
              setVideoError(null);
              setReloadNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <RotateCw className="h-3.5 w-3.5" />
            Retry video
          </button>
        </div>
      )}

      {/* Centered Buffering Indicator */}
      {showSpinner && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-black/65 backdrop-blur-sm">
            <Loader2 className="h-6 w-6 animate-spin text-white" />
          </div>
        </div>
      )}

      {/* Better Lyrics Karaoke Subtitle Overlay */}
      {activeLyricLine && !videoError && (
        <div
          className={`pointer-events-none absolute inset-x-4 flex justify-center transition-all duration-200 ${
            hudVisible ? "bottom-16" : "bottom-5"
          }`}
        >
          <div className="max-w-[88%] rounded-xl bg-black/65 px-4 py-2 text-center backdrop-blur-md shadow-lg">
            <div className="text-sm sm:text-base font-semibold leading-snug tracking-tight">
              {activeLyricLine.parts && activeLyricLine.parts.length > 0 ? (
                <span className="whitespace-pre-wrap">
                  {activeLyricLine.parts.map((part, idx) => {
                    const dur = Math.max(1, part.end_ms - part.start_ms);
                    const ratio = clamp((timeMs - part.start_ms) / dur, 0, 1);
                    const head = Math.round(ratio * 124 * 10) / 10;
                    const solid = Math.max(0, Math.round((head - 24) * 10) / 10);
                    const lift = ratio > 0 && ratio < 1 ? Math.sin(ratio * Math.PI) * -1.5 : 0;
                    return (
                      <span
                        key={idx}
                        className="inline-block whitespace-pre-wrap"
                        style={{
                          backgroundImage:
                            ratio >= 1
                              ? "linear-gradient(90deg, #FFFFFF 0%, #FFFFFF 100%)"
                              : ratio <= 0
                                ? "linear-gradient(90deg, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0.4) 100%)"
                                : `linear-gradient(90deg, #FFFFFF ${solid}%, rgba(255,255,255,0.4) ${Math.min(100, head)}%)`,
                          WebkitBackgroundClip: "text",
                          backgroundClip: "text",
                          color: "transparent",
                          transform: lift ? `translateY(${lift.toFixed(2)}px)` : undefined,
                          textShadow:
                            ratio > 0 && ratio < 1 ? "0 0 14px rgba(255,255,255,0.28)" : undefined,
                        }}
                      >
                        {part.text}
                      </span>
                    );
                  })}
                </span>
              ) : (
                <span className="text-white">{activeLyricLine.text}</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom Auto-Hiding Bottom Control Bar */}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3.5 pb-2.5 pt-8 transition-opacity duration-200 ${
          hudVisible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Custom Seek Scrubber */}
        <div className="group/seek relative h-3 flex items-center cursor-pointer mb-1.5">
          <div className="w-full h-[3px] group-hover/seek:h-[5px] bg-white/25 rounded-full overflow-hidden transition-all">
            <div style={{ width: `${pct}%` }} className="h-full bg-[#FF0000]" />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.25}
            value={progress}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Seek video position"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-white">
          {/* Left Controls */}
          <div className="flex items-center gap-2">
            <button
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause video" : "Play video"}
              className="p-1.5 rounded-full hover:bg-white/15 transition-colors"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
            </button>

            <div className="flex items-center gap-1.5">
              <button
                onClick={toggleMute}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="p-1.5 rounded-full hover:bg-white/15 transition-colors"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={isMuted ? 0 : volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Video volume"
                className="hidden sm:block w-16 accent-white cursor-pointer h-1"
              />
            </div>

            <span className="text-[11px] text-white/80 tabular-nums ml-1">
              {formatSec(progress)} / {formatSec(duration)}
            </span>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-1">
            {lyrics?.has_timestamps && (
              <button
                onClick={() => setShowOverlayLyrics((v) => !v)}
                aria-label="Toggle karaoke subtitle overlay"
                title={showOverlayLyrics ? "Hide karaoke lyrics" : "Show karaoke lyrics"}
                className={`p-1.5 rounded-md transition-colors ${
                  showOverlayLyrics
                    ? "bg-white/20 text-white"
                    : "text-white/70 hover:text-white hover:bg-white/15"
                }`}
              >
                <Captions className="h-4 w-4" />
              </button>
            )}

            {/* Quality Selector */}
            <div className="relative">
              <button
                onClick={() => setQualityMenuOpen((v) => !v)}
                aria-label="Select video quality"
                className="rounded-md px-2 py-1 text-[11px] font-medium text-white/90 hover:bg-white/15 transition-colors tabular-nums"
              >
                {videoQuality}p
              </button>
              {qualityMenuOpen && (
                <div className="absolute right-0 bottom-full mb-1.5 z-30 min-w-[84px] rounded-lg bg-[#1A1A1A] border border-white/15 py-1 shadow-2xl">
                  {QUALITY_OPTIONS.map((q) => (
                    <button
                      key={q}
                      onClick={() => {
                        setVideoQuality(q);
                        setQualityMenuOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 text-left text-xs tabular-nums transition-colors ${
                        videoQuality === q
                          ? "bg-white/15 text-white font-semibold"
                          : "text-[#CCCCCC] hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      {q}p
                    </button>
                  ))}
                </div>
              )}
            </div>

            {typeof document !== "undefined" && "pictureInPictureEnabled" in document && (
              <button
                onClick={togglePiP}
                aria-label="Picture in Picture"
                title="Picture in Picture"
                className="p-1.5 rounded-md text-white/80 hover:text-white hover:bg-white/15 transition-colors"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>
            )}

            <button
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              className="p-1.5 rounded-md text-white/80 hover:text-white hover:bg-white/15 transition-colors"
            >
              {isFullscreen ? (
                <Minimize className="h-4 w-4" />
              ) : (
                <Maximize className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
