"use client";

import Link from "next/link";
import { BookmarkPlus, Music2, Play, Radio, Trash2, Waves, X } from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
import BetterLyricsView from "./BetterLyricsView";
import CustomVideoPlayer from "./CustomVideoPlayer";
import KawarpBackdrop from "./KawarpBackdrop";
import { usePlayer } from "./PlayerContext";

export default function NowPlayingSheet() {
  const {
    queue,
    currentIndex,
    currentTrack,
    isPlaying,
    progress,
    playMode,
    effectiveEngine,
    autoRadio,
    nowPlayingOpen,
    nowPlayingTab,
    lyrics,
    loadingLyrics,
    ytHostRef,
    videoElement,
    visualizerEnabled,
    toggleVisualizer,
    setPlayMode,
    setAutoRadio,
    setNowPlayingOpen,
    setNowPlayingTab,
    jumpToIndex,
    removeFromQueue,
    clearQueue,
    startRadioForTrack,
    openSaveToPlaylistModal,
    seek,
    getPlaybackTimeSec,
    switchLyricsSource,
  } = usePlayer();

  const showEmbedFallback = effectiveEngine === "embed";
  const showCustomVideo = !showEmbedFallback && playMode === "video";
  const ambientArtwork = currentTrack?.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { size: 320 })
    : undefined;

  return (
    <div
      aria-hidden={!nowPlayingOpen}
      className={`fixed inset-x-0 top-16 bottom-[72px] z-40 bg-[#030303] transition-all duration-200 ease-out overflow-hidden ${
        nowPlayingOpen && currentTrack
          ? "translate-y-0 opacity-100 pointer-events-auto"
          : "translate-y-full opacity-0 pointer-events-none"
      }`}
    >
      {/* Better Lyrics Kawarp WebGL fluid background */}
      <KawarpBackdrop
        artworkUrl={ambientArtwork}
        videoElement={showCustomVideo ? videoElement : null}
        active={nowPlayingOpen && Boolean(currentTrack)}
        enabled={visualizerEnabled}
        isPlaying={isPlaying}
      />

      <div className="relative mx-auto h-full max-w-7xl px-4 py-6 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 overflow-y-auto lg:overflow-hidden">
        {/* Left Stage: Song Artwork or Direct Custom Video */}
        <div className="lg:col-span-7 flex flex-col items-center justify-center gap-5">
          {/* Song / Video Segmented Toggle + Ambient Visualizer Toggle */}
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full bg-[#212121] p-1 text-xs font-medium">
              <button
                onClick={() => setPlayMode("song")}
                className={`px-4 py-1.5 rounded-full transition-colors ${
                  playMode === "song" ? "bg-[#3A3A3A] text-white" : "text-[#AAAAAA] hover:text-white"
                }`}
              >
                Song
              </button>
              <button
                onClick={() => setPlayMode("video")}
                className={`px-4 py-1.5 rounded-full transition-colors ${
                  playMode === "video" ? "bg-[#3A3A3A] text-white" : "text-[#AAAAAA] hover:text-white"
                }`}
              >
                Video
              </button>
            </div>

            <button
              type="button"
              onClick={toggleVisualizer}
              aria-label="Toggle ambient visualizer"
              aria-pressed={visualizerEnabled}
              title={visualizerEnabled ? "Ambient visualizer on" : "Ambient visualizer off"}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#212121] transition-colors ${
                visualizerEnabled
                  ? "text-white hover:bg-[#3A3A3A]"
                  : "text-[#717171] hover:text-white hover:bg-[#2A2A2A]"
              }`}
            >
              <Waves className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Media Frame */}
          <div className="relative w-full flex items-center justify-center">
            {!showCustomVideo && !showEmbedFallback && currentTrack && (
              <div className="w-full max-w-[380px] sm:max-w-[420px] aspect-square rounded-lg overflow-hidden bg-[#121212] shadow-2xl">
                {currentTrack.artwork_url ? (
                  <img
                    src={getArtworkSrc(currentTrack.artwork_url, { highRes: true })}
                    alt={currentTrack.title}
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="h-full w-full flex items-center justify-center text-[#717171]">
                    <Music2 className="h-16 w-16" />
                  </div>
                )}
              </div>
            )}

            {showCustomVideo && currentTrack && <CustomVideoPlayer />}

            {/* Kept mounted offscreen only for rare audio-stream failure IFrame fallback */}
            <div
              className={
                showEmbedFallback
                  ? "w-full max-w-[680px] aspect-video rounded-lg overflow-hidden bg-black shadow-2xl"
                  : "fixed -left-[9999px] -top-[9999px] w-px h-px overflow-hidden pointer-events-none"
              }
            >
              <div ref={ytHostRef} className="w-full h-full" />
            </div>
          </div>

          {/* Track Meta + Radio shortcut */}
          {currentTrack && (
            <div className="text-center space-y-1.5 max-w-md">
              <h2 className="text-xl font-semibold text-white truncate">{currentTrack.title}</h2>
              <p className="text-sm text-[#AAAAAA] truncate">
                {currentTrack.artist_id ? (
                  <Link
                    href={`/channel/${encodeURIComponent(currentTrack.artist_id)}`}
                    onClick={() => setNowPlayingOpen(false)}
                    className="hover:text-white hover:underline"
                  >
                    {currentTrack.artist}
                  </Link>
                ) : (
                  currentTrack.artist
                )}
                {currentTrack.album ? ` · ${currentTrack.album}` : ""}
              </p>
              <div className="pt-1 flex items-center justify-center gap-2">
                <button
                  onClick={() => startRadioForTrack(currentTrack)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <Radio className="h-3.5 w-3.5" />
                  Start radio
                </button>
                <button
                  onClick={() => openSaveToPlaylistModal(currentTrack)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  Save to playlist
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Up Next / Lyrics / Related */}
        <div className="lg:col-span-5 flex flex-col min-h-[420px] lg:h-full overflow-hidden">
          <div className="grid grid-cols-3 border-b border-white/10 text-xs font-medium tracking-wider shrink-0">
            {(
              [
                { id: "upnext", label: "UP NEXT" },
                { id: "lyrics", label: "LYRICS" },
                { id: "related", label: "RELATED" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setNowPlayingTab(tab.id)}
                className={`py-3 text-center transition-colors border-b-2 ${
                  nowPlayingTab === tab.id
                    ? "border-white text-white"
                    : "border-transparent text-[#AAAAAA] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            className={`flex-1 pt-3 ${
              nowPlayingTab === "lyrics" ? "overflow-hidden" : "overflow-y-auto pr-1"
            }`}
          >
            {nowPlayingTab === "upnext" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-2 py-1 text-xs text-[#AAAAAA]">
                  <div className="flex items-center gap-2">
                    <span>Autoplay</span>
                    <button
                      onClick={() => setAutoRadio(!autoRadio)}
                      aria-label="Toggle autoplay radio"
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        autoRadio ? "bg-white" : "bg-[#3A3A3A]"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                          autoRadio ? "translate-x-4 bg-[#030303]" : "translate-x-1 bg-white"
                        }`}
                      />
                    </button>
                  </div>

                  {queue.length > 1 && (
                    <button
                      onClick={clearQueue}
                      className="inline-flex items-center gap-1 text-[#AAAAAA] hover:text-white transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  )}
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {queue.map((item, idx) => {
                    const active = idx === currentIndex;
                    return (
                      <div
                        key={`${item.video_id}-${idx}`}
                        className={`group flex items-center justify-between gap-3 px-2 py-2.5 rounded-md transition-colors ${
                          active ? "bg-[#212121]" : "hover:bg-white/[0.06]"
                        }`}
                      >
                        <button
                          onClick={() => jumpToIndex(idx)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          <div className="relative h-10 w-10 shrink-0 rounded overflow-hidden bg-[#121212]">
                            {item.artwork_url && (
                              <img
                                src={getArtworkSrc(item.artwork_url, { size: 160 })}
                                alt={item.title}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            )}
                            {active ? (
                              <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                                <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
                              </div>
                            ) : (
                              <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                <Play className="h-4 w-4 text-white fill-current" />
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-white">
                              {item.title}
                            </p>
                            <p className="truncate text-xs text-[#AAAAAA]">{item.artist}</p>
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.duration_text && (
                            <span className="text-xs text-[#AAAAAA] tabular-nums">
                              {item.duration_text}
                            </span>
                          )}
                          {!active && (
                            <button
                              onClick={() => removeFromQueue(idx)}
                              aria-label="Remove from queue"
                              className="opacity-0 group-hover:opacity-100 p-1 text-[#AAAAAA] hover:text-white transition-opacity"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {nowPlayingTab === "lyrics" && currentTrack && (
              <BetterLyricsView
                videoId={currentTrack.video_id}
                lyrics={lyrics}
                loading={loadingLyrics}
                isPlaying={isPlaying}
                progressSec={progress}
                getPlaybackTimeSec={getPlaybackTimeSec}
                onSeek={seek}
                onSwitchSource={switchLyricsSource}
              />
            )}

            {nowPlayingTab === "related" && (
              <div className="space-y-2 px-1">
                {queue.slice(currentIndex + 1, currentIndex + 15).length === 0 ? (
                  <div className="py-6 text-sm text-[#AAAAAA] space-y-3">
                    <p>No upcoming tracks queued yet.</p>
                    {currentTrack && (
                      <button
                        onClick={() => startRadioForTrack(currentTrack)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        Load radio tracks
                      </button>
                    )}
                  </div>
                ) : (
                  queue.slice(currentIndex + 1, currentIndex + 15).map((item, idx) => {
                    const realIndex = currentIndex + 1 + idx;
                    return (
                      <button
                        key={`rel-${item.video_id}-${idx}`}
                        onClick={() => jumpToIndex(realIndex)}
                        className="w-full flex items-center gap-3 px-2 py-2 rounded-md hover:bg-white/[0.06] text-left transition-colors"
                      >
                        <div className="h-10 w-10 shrink-0 rounded overflow-hidden bg-[#121212]">
                          {item.artwork_url && (
                            <img
                              src={getArtworkSrc(item.artwork_url, { size: 160 })}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">{item.title}</p>
                          <p className="truncate text-xs text-[#AAAAAA]">{item.artist}</p>
                        </div>
                        {item.duration_text && (
                          <span className="text-xs text-[#AAAAAA] tabular-nums">
                            {item.duration_text}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
