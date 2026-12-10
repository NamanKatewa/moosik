"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { getArtworkSrc, getPlayerVideoUrl, LyricWordPart, SyncedLyricLine } from "@/lib/api";
import { usePlayer, usePlayerProgress, VideoQuality } from "./PlayerContext";

const QUALITY_OPTIONS: VideoQuality[] = [1080, 720, 480, 360];
const SUBTITLE_FILL_DONE = "linear-gradient(90deg, #FFFFFF 0%, #FFFFFF 100%)";
const SUBTITLE_FILL_IDLE =
  "linear-gradient(90deg, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0.4) 100%)";

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function findOverlayLineIndex(lines: SyncedLyricLine[], timeMs: number): number {
  let foundIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].start_ms;
    if (typeof start === "number" && timeMs >= start - 50) {
      foundIdx = i;
    }
  }
  if (foundIdx < 0) return -1;
  const found = lines[foundIdx];
  if (typeof found.end_ms === "number" && timeMs > found.end_ms + 700) {
    return -1;
  }
  return foundIdx;
}

function updateSubtitleWordsImperative(
  parts: LyricWordPart[],
  spanRefs: Array<HTMLSpanElement | null>,
  stateCache: number[],
  timeMs: number
): void {
  for (let i = 0; i < parts.length; i++) {
    const el = spanRefs[i];
    if (!el) continue;
    const part = parts[i];
    const dur = Math.max(1, part.end_ms - part.start_ms);
    const ratio = clamp((timeMs - part.start_ms) / dur, 0, 1);

    if (ratio >= 1) {
      if (stateCache[i] === 2) continue;
      stateCache[i] = 2;
      el.style.backgroundImage = SUBTITLE_FILL_DONE;
      el.style.transform = "";
      el.style.textShadow = "";
    } else if (ratio <= 0) {
      if (stateCache[i] === -1) continue;
      stateCache[i] = -1;
      el.style.backgroundImage = SUBTITLE_FILL_IDLE;
      el.style.transform = "";
      el.style.textShadow = "";
    } else {
      const quantized = Math.round(ratio * 200) / 200;
      if (stateCache[i] === quantized) continue;
      stateCache[i] = quantized;
      const head = Math.round(ratio * 124 * 10) / 10;
      const solid = Math.max(0, Math.round((head - 24) * 10) / 10);
      const lift = Math.sin(ratio * Math.PI) * -1.5;
      el.style.backgroundImage = `linear-gradient(90deg, #FFFFFF ${solid}%, rgba(255,255,255,0.4) ${Math.min(100, head)}%)`;
      el.style.transform = lift ? `translateY(${lift.toFixed(2)}px)` : "";
      el.style.textShadow = "0 0 14px rgba(255,255,255,0.28)";
    }
  }
}

function VideoSeekScrubber({ onSeek }: { onSeek: (sec: number) => void }) {
  const { progress, duration } = usePlayerProgress();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

  return (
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
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Seek video position"
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
    </div>
  );
}

function VideoTimeDisplay() {
  const { progress, duration } = usePlayerProgress();
  return (
    <span className="text-[11px] text-white/80 tabular-nums ml-1">
      {formatSec(progress)} / {formatSec(duration)}
    </span>
  );
}

export default function CustomVideoPlayer({ active = true }: { active?: boolean }) {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    videoBuffering,
    videoError,
    videoQuality,
    seekNonce,
    volume,
    isMuted,
    lyrics,
    musicVideo,
    loadingMusicVideo,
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
    recoverAudioFromVideoError,
    getPlaybackTimeSec,
  } = usePlayer();

  const stageRef = useRef<HTMLDivElement | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wordSpanRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const wordStateCacheRef = useRef<number[]>([]);
  const activeIdxRef = useRef<number>(-1);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [showOverlayLyrics, setShowOverlayLyrics] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [videoAspect, setVideoAspect] = useState<number | null>(null);
  const [activeLineIndex, setActiveLineIndex] = useState<number>(-1);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  );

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

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const activeVideoId =
    musicVideo?.available && musicVideo.music_video_id ? musicVideo.music_video_id : null;

  useEffect(() => {
    setVideoAspect(null);
  }, [activeVideoId]);

  const subtitleTimingMatches = useMemo(() => {
    if (!currentTrack || !activeVideoId) return true;
    if (activeVideoId === currentTrack.video_id) return true;
    const songDur = currentTrack.duration_seconds || 0;
    const mvDur = musicVideo?.duration_seconds || 0;
    if (songDur > 0 && mvDur > 0 && Math.abs(songDur - mvDur) <= 4) {
      return true;
    }
    return false;
  }, [currentTrack, activeVideoId, musicVideo?.duration_seconds]);

  const syncedLines = useMemo<SyncedLyricLine[]>(
    () =>
      showOverlayLyrics &&
      subtitleTimingMatches &&
      lyrics?.has_timestamps &&
      lyrics?.synced_lines
        ? lyrics.synced_lines
        : [],
    [showOverlayLyrics, subtitleTimingMatches, lyrics]
  );

  const activeLyricLine =
    activeLineIndex >= 0 && activeLineIndex < syncedLines.length
      ? syncedLines[activeLineIndex]
      : null;

  useLayoutEffect(() => {
    wordSpanRefs.current.length = activeLyricLine?.parts ? activeLyricLine.parts.length : 0;
    wordStateCacheRef.current = [];
    if (activeLyricLine?.parts && activeLyricLine.parts.length > 0) {
      const nowMs = Math.round(getPlaybackTimeSec() * 1000);
      updateSubtitleWordsImperative(
        activeLyricLine.parts,
        wordSpanRefs.current,
        wordStateCacheRef.current,
        nowMs
      );
    }
  }, [activeLyricLine, getPlaybackTimeSec]);

  // 60fps imperative ticker only when Karaoke subtitle overlay is visible, active, and playing
  useEffect(() => {
    if (!showOverlayLyrics || syncedLines.length === 0) {
      if (activeIdxRef.current !== -1) {
        activeIdxRef.current = -1;
        setActiveLineIndex(-1);
      }
      return;
    }

    const syncSubtitleAtNow = () => {
      const nowMs = Math.round(getPlaybackTimeSec() * 1000);
      const nextIdx = findOverlayLineIndex(syncedLines, nowMs);
      if (nextIdx !== activeIdxRef.current) {
        activeIdxRef.current = nextIdx;
        setActiveLineIndex(nextIdx);
      } else if (nextIdx >= 0) {
        const parts = syncedLines[nextIdx]?.parts;
        if (parts && parts.length > 0) {
          updateSubtitleWordsImperative(
            parts,
            wordSpanRefs.current,
            wordStateCacheRef.current,
            nowMs
          );
        }
      }
    };

    syncSubtitleAtNow();
    if (!isPlaying || !active || !tabVisible) return;

    let rafId = 0;
    const tick = () => {
      syncSubtitleAtNow();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [showOverlayLyrics, syncedLines, isPlaying, active, tabVisible, seekNonce, getPlaybackTimeSec]);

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

  const videoSrc = activeVideoId
    ? `${getPlayerVideoUrl(activeVideoId, videoQuality)}&r=${reloadNonce}`
    : null;
  const posterUrl = currentTrack.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { maxRes: true })
    : undefined;
  const showSpinner =
    (loadingMusicVideo || !activeVideoId || videoBuffering || isBuffering) && !videoError;
  const hudVisible = controlsVisible || !isPlaying || qualityMenuOpen;
  const effectiveAspect = videoAspect ?? 16 / 9;
  const stageStyle: React.CSSProperties | undefined = isFullscreen
    ? undefined
    : {
        aspectRatio: `${effectiveAspect}`,
        width: `min(100%, calc(clamp(240px, calc(100dvh - 285px), 760px) * ${effectiveAspect}))`,
      };

  return (
    <div
      ref={stageRef}
      style={stageStyle}
      onMouseMove={wakeControls}
      onMouseLeave={() => {
        if (isPlaying && !qualityMenuOpen) setControlsVisible(false);
      }}
      onTouchStart={wakeControls}
      className={`relative overflow-hidden bg-black shadow-2xl select-none group ${
        isFullscreen ? "h-full w-full rounded-none" : "rounded-xl"
      }`}
    >
      {/* Direct HTML5 Official Music Video Stream (muted; audio plays seamlessly from master <audio>) */}
      {videoSrc ? (
        <video
          key={`${activeVideoId}-${videoQuality}-${reloadNonce}`}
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
          onLoadedMetadata={(e) => {
            const vw = e.currentTarget.videoWidth;
            const vh = e.currentTarget.videoHeight;
            if (vw > 0 && vh > 0) {
              setVideoAspect(vw / vh);
            }
            syncAudioWithVideoReady();
          }}
          onCanPlay={syncAudioWithVideoReady}
          onWaiting={pauseAudioForVideoBuffer}
          onPlaying={syncAudioWithVideoReady}
          onError={() => {
            recoverAudioFromVideoError("Official music video stream unavailable for this track.");
          }}
          className="h-full w-full object-contain bg-black cursor-pointer"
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
          className={`pointer-events-none absolute inset-x-4 flex justify-center transition-[bottom] duration-200 ${
            hudVisible ? "bottom-16" : "bottom-5"
          }`}
        >
          <div className="max-w-[88%] rounded-xl bg-black/65 px-4 py-2 text-center backdrop-blur-md shadow-lg">
            <div className="text-sm sm:text-base font-semibold leading-snug tracking-tight">
              {activeLyricLine.parts && activeLyricLine.parts.length > 0 ? (
                <span className="whitespace-pre-wrap">
                  {activeLyricLine.parts.map((part, idx) => (
                    <span
                      key={idx}
                      ref={(el) => {
                        wordSpanRefs.current[idx] = el;
                      }}
                      className="inline-block whitespace-pre-wrap"
                      style={{
                        backgroundImage: SUBTITLE_FILL_IDLE,
                        WebkitBackgroundClip: "text",
                        backgroundClip: "text",
                        color: "transparent",
                      }}
                    >
                      {part.text}
                    </span>
                  ))}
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
        <VideoSeekScrubber onSeek={seek} />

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

            <VideoTimeDisplay />
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-1">
            {lyrics?.has_timestamps && subtitleTimingMatches && (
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
