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
import { usePlayer } from "./PlayerContext";

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function PlayerBar() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    videoBuffering,
    resolvingQuery,
    progress,
    duration,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    playMode,
    nowPlayingOpen,
    likedIds,
    playbackError,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setPlayMode,
    setNowPlayingOpen,
    toggleLike,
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

  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  const isLiked = likedIds.has(currentTrack.video_id);

  return (
    <div className="fixed bottom-0 inset-x-0 z-50 h-[72px] bg-[#212121] border-t border-white/10 select-none">
      {/* Top-edge full-width seek bar */}
      <div className="group absolute -top-[3px] inset-x-0 h-[6px] cursor-pointer flex items-center">
        <div className="w-full h-[2px] group-hover:h-[4px] bg-white/15 transition-all relative overflow-hidden">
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
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Seek track position"
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>

      <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-4">
        {/* Left: Transport controls & time */}
        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <button
            onClick={prevTrack}
            aria-label="Previous track"
            className="p-2 text-white/80 hover:text-white transition-colors"
          >
            <SkipBack className="h-5 w-5 fill-current" />
          </button>

          <button
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/10 transition-colors"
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
            className="p-2 text-white/80 hover:text-white transition-colors"
          >
            <SkipForward className="h-5 w-5 fill-current" />
          </button>

          <span className="hidden md:inline-block text-xs text-[#AAAAAA] tabular-nums ml-1">
            {formatSec(progress)} / {formatSec(duration)}
          </span>
        </div>

        {/* Center: Artwork, title, artist, rating */}
        <div className="flex items-center gap-3 min-w-0 max-w-xl flex-1 justify-center">
          <button
            onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
            className="h-11 w-11 shrink-0 rounded overflow-hidden bg-[#121212]"
            title="Toggle Now Playing"
          >
            {currentTrack.artwork_url && (
              <img
                src={getArtworkSrc(currentTrack.artwork_url, { size: 226 })}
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
            <div className="flex items-center gap-1.5 text-xs text-[#AAAAAA] truncate">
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

          <div className="hidden sm:flex items-center gap-1 shrink-0">
            <button
              onClick={() => toggleLike(currentTrack.video_id)}
              aria-label="Like track"
              className={`p-2 rounded-full hover:bg-white/10 transition-colors ${
                isLiked ? "text-white" : "text-[#AAAAAA] hover:text-white"
              }`}
            >
              <ThumbsUp className={`h-4 w-4 ${isLiked ? "fill-current" : ""}`} />
            </button>
            <button
              onClick={() => {
                if (isLiked) toggleLike(currentTrack.video_id);
              }}
              aria-label="Dislike track"
              className="p-2 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
            >
              <ThumbsDown className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Right: Song/Video, Volume, Repeat, Shuffle, Expand */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <div className="hidden lg:flex items-center rounded-full bg-[#121212] p-0.5 text-[11px] font-medium">
            <button
              onClick={() => setPlayMode("song")}
              className={`px-2.5 py-1 rounded-full transition-colors ${
                playMode === "song" ? "bg-[#2F2F2F] text-white" : "text-[#AAAAAA] hover:text-white"
              }`}
            >
              Song
            </button>
            <button
              onClick={() => setPlayMode("video")}
              className={`px-2.5 py-1 rounded-full transition-colors ${
                playMode === "video" ? "bg-[#2F2F2F] text-white" : "text-[#AAAAAA] hover:text-white"
              }`}
            >
              Video
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1.5 px-1">
            <button
              onClick={toggleMute}
              aria-label={isMuted ? "Unmute" : "Mute"}
              className="p-1.5 text-[#AAAAAA] hover:text-white transition-colors"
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
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/10 transition-colors ${
              repeatMode !== "off" ? "text-white" : "text-[#AAAAAA] hover:text-white"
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
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/10 transition-colors ${
              shuffle ? "text-white" : "text-[#AAAAAA] hover:text-white"
            }`}
            title="Shuffle"
          >
            <Shuffle className="h-4 w-4" />
          </button>

          <button
            onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
            aria-label={nowPlayingOpen ? "Collapse Now Playing" : "Expand Now Playing"}
            className="p-2 rounded-full text-white hover:bg-white/10 transition-colors"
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
            className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
            title="Stop playback"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
