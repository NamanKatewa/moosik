"use client";

import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
import { usePlayer, usePlayerProgress } from "./PlayerContext";

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function PlayerSeekBar({
  onSeek,
  translucent,
}: {
  onSeek: (sec: number) => void;
  translucent: boolean;
}) {
  const { progress, duration } = usePlayerProgress();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

  return (
    <div className="group absolute -top-[3px] inset-x-0 h-[6px] cursor-pointer flex items-center">
      <div
        className={`w-full h-[2px] group-hover:h-[4px] transition-all relative overflow-hidden ${
          translucent ? "bg-white/25" : "bg-white/15"
        }`}
      >
        <div
          style={{ width: `${pct}%` }}
          className="h-full bg-[#FF0000]"
        />
      </div>
      <input
        type="range"
        min={0}
        max={duration || 100}
        step={0.5}
        value={progress}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Seek track position"
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
    </div>
  );
}

function PlayerTimeDisplay({ translucent }: { translucent: boolean }) {
  const { progress, duration } = usePlayerProgress();
  return (
    <span
      className={`hidden md:inline-block text-xs tabular-nums ml-1 ${
        translucent ? "text-white/80" : "text-[#AAAAAA]"
      }`}
    >
      {formatSec(progress)} / {formatSec(duration)}
    </span>
  );
}

export default function PlayerBar() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    videoBuffering,
    resolvingQuery,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    nowPlayingOpen,
    likedIds,
    dislikedIds,
    playbackError,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setNowPlayingOpen,
    toggleLike,
    toggleDislike,
    closePlayer,
  } = usePlayer();

  if (!currentTrack && !resolvingQuery) return null;

  if (!currentTrack && resolvingQuery) {
    return (
      <div className="fixed bottom-0 inset-x-0 z-50 h-[72px] bg-[#212121] border-t border-white/10 px-4 flex items-center justify-center gap-3 text-xs text-[#AAAAAA]">
        <Loader2 className="h-4 w-4 animate-spin text-white" />
        <span>Loading {resolvingQuery}...</span>
      </div>
    );
  }

  if (!currentTrack) return null;

  const isLiked = likedIds.has(currentTrack.video_id);
  const isDisliked = dislikedIds.has(currentTrack.video_id);
  const fullVisualizer = nowPlayingOpen;
  const subtleText = fullVisualizer ? "text-white/75" : "text-[#AAAAAA]";

  return (
    <div
      className={`fixed bottom-0 inset-x-0 z-50 h-[72px] select-none transition-colors duration-200 ${
        fullVisualizer
          ? "bg-[#030303]/[0.42] backdrop-blur-md border-t border-white/15 shadow-[0_-4px_24px_rgba(0,0,0,0.28)]"
          : "bg-[#212121] border-t border-white/10"
      }`}
    >
      {/* Top-edge full-width seek bar */}
      <PlayerSeekBar onSeek={seek} translucent={fullVisualizer} />

      <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-4">
        {/* Left: Transport controls & time */}
        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <button
            onClick={prevTrack}
            aria-label="Previous track"
            className="p-2 text-white/85 hover:text-white transition-colors"
          >
            <SkipBack className="h-5 w-5 fill-current" />
          </button>

          <button
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors"
          >
            {isBuffering || videoBuffering ? (
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            ) : isPlaying ? (
              <Pause className="h-6 w-6 fill-current" />
            ) : (
              <Play className="h-6 w-6 fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={nextTrack}
            aria-label="Next track"
            className="p-2 text-white/85 hover:text-white transition-colors"
          >
            <SkipForward className="h-5 w-5 fill-current" />
          </button>

          <PlayerTimeDisplay translucent={fullVisualizer} />
        </div>

        {/* Center: Artwork, title, artist, rating */}
        <div className="flex items-center gap-3 min-w-0 max-w-xl flex-1 justify-center">
          <button
            onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
            className="h-11 w-11 shrink-0 rounded overflow-hidden bg-[#121212] ring-1 ring-white/10"
            title="Toggle Now Playing"
          >
            {currentTrack.artwork_url && (
              <img
                src={getArtworkSrc(currentTrack.artwork_url, { size: 160 })}
                alt={currentTrack.title}
                decoding="async"
                className="h-full w-full object-cover"
              />
            )}
          </button>

          <div className="min-w-0 flex-1 max-w-xs sm:max-w-sm">
            <button
              onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
              className="block w-full text-left truncate text-sm font-medium text-white hover:underline"
            >
              {currentTrack.title}
            </button>
            <div className={`flex items-center gap-1.5 text-xs truncate ${subtleText}`}>
              {currentTrack.artist_id ? (
                <Link
                  href={`/channel/${encodeURIComponent(currentTrack.artist_id)}`}
                  className="truncate hover:text-white hover:underline"
                >
                  {currentTrack.artist}
                </Link>
              ) : (
                <span className="truncate">{currentTrack.artist}</span>
              )}
              {currentTrack.album && (
                <>
                  <span>·</span>
                  {currentTrack.album_id ? (
                    <Link
                      href={`/album/${encodeURIComponent(currentTrack.album_id)}`}
                      className="truncate hover:text-white hover:underline"
                    >
                      {currentTrack.album}
                    </Link>
                  ) : (
                    <span className="truncate">{currentTrack.album}</span>
                  )}
                </>
              )}
            </div>
            {playbackError && (
              <p className="text-[11px] text-red-400 truncate">{playbackError}</p>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-0.5 shrink-0">
            <button
              onClick={() => toggleLike(currentTrack.video_id)}
              aria-label={isLiked ? "Remove like" : "Like track"}
              aria-pressed={isLiked}
              title={isLiked ? "Liked" : "Like"}
              className={`inline-flex h-8 w-8 items-center justify-center transition-all duration-150 active:scale-90 ${
                isLiked
                  ? "text-white"
                  : `${subtleText} hover:text-white`
              }`}
            >
              <ThumbsUp className={`h-4 w-4 ${isLiked ? "fill-current" : ""}`} />
            </button>
            <button
              onClick={() => toggleDislike(currentTrack.video_id)}
              aria-label={isDisliked ? "Remove dislike" : "Dislike track"}
              aria-pressed={isDisliked}
              title={isDisliked ? "Disliked" : "Dislike"}
              className={`inline-flex h-8 w-8 items-center justify-center transition-all duration-150 active:scale-90 ${
                isDisliked
                  ? "text-white"
                  : `${subtleText} hover:text-white`
              }`}
            >
              <ThumbsDown className={`h-4 w-4 ${isDisliked ? "fill-current" : ""}`} />
            </button>
          </div>
        </div>

        {/* Right: Volume, Repeat, Shuffle, Expand */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1.5 px-1">
            <button
              onClick={toggleMute}
              aria-label={isMuted ? "Unmute" : "Mute"}
              className={`p-1.5 ${subtleText} hover:text-white transition-colors`}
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
              aria-label="Volume"
              className="w-16 accent-white cursor-pointer h-1"
            />
          </div>

          <button
            onClick={cycleRepeat}
            aria-label={`Repeat: ${repeatMode}`}
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              repeatMode !== "off" ? "text-white" : `${subtleText} hover:text-white`
            }`}
            title={`Repeat (${repeatMode})`}
          >
            {repeatMode === "one" ? (
              <Repeat1 className="h-4 w-4" />
            ) : (
              <Repeat className="h-4 w-4" />
            )}
          </button>

          <button
            onClick={toggleShuffle}
            aria-label="Toggle shuffle"
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              shuffle ? "text-white" : `${subtleText} hover:text-white`
            }`}
            title="Shuffle"
          >
            <Shuffle className="h-4 w-4" />
          </button>

          <button
            onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
            aria-label={nowPlayingOpen ? "Collapse Now Playing" : "Expand Now Playing"}
            className="p-2 rounded-full text-white hover:bg-white/15 transition-colors"
            title={nowPlayingOpen ? "Close player sheet" : "Open Up Next & Lyrics"}
          >
            {nowPlayingOpen ? (
              <ChevronDown className="h-5 w-5" />
            ) : (
              <ChevronUp className="h-5 w-5" />
            )}
          </button>

          <button
            onClick={closePlayer}
            aria-label="Stop and close player"
            className={`p-1.5 rounded-full ${subtleText} hover:text-white hover:bg-white/15 transition-colors`}
            title="Stop playback"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
