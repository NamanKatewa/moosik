"use client";

import { useRef } from "react";
import Link from "next/link";
import { BookmarkPlus, ListPlus, Loader2, Music2, Play, Radio, Trash2, X } from "lucide-react";
import { getArtworkSrc, PlayerShelfItem } from "@/lib/api";
import BetterLyricsView from "./BetterLyricsView";
import CustomVideoPlayer from "./CustomVideoPlayer";
import KawarpBackdrop from "./KawarpBackdrop";
import { usePlayer } from "./PlayerContext";

function resolveShelfHref(item: PlayerShelfItem): string {
  if (item.playlist_id) {
    return `/playlist/${encodeURIComponent(item.playlist_id)}`;
  }
  if (item.item_type === "album" && item.browse_id) {
    return `/album/${encodeURIComponent(item.browse_id)}`;
  }
  if (item.item_type === "artist" && (item.artist_id || item.browse_id)) {
    return `/channel/${encodeURIComponent((item.artist_id || item.browse_id)!)}`;
  }
  if (item.browse_id && item.browse_id.startsWith("VL")) {
    return `/playlist/${encodeURIComponent(item.browse_id.slice(2))}`;
  }
  if (item.browse_id && item.browse_id.startsWith("MPRE")) {
    return `/album/${encodeURIComponent(item.browse_id)}`;
  }
  if (item.browse_id && item.browse_id.startsWith("UC")) {
    return `/channel/${encodeURIComponent(item.browse_id)}`;
  }
  return "#";
}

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
    related,
    loadingRelated,
    ytHostRef,
    audioElement,
    videoElement,
    setPlayMode,
    setAutoRadio,
    setNowPlayingOpen,
    setNowPlayingTab,
    playTrack,
    addToQueue,
    jumpToIndex,
    removeFromQueue,
    clearQueue,
    startRadioForTrack,
    openSaveToPlaylistModal,
    seek,
    getPlaybackTimeSec,
    switchLyricsSource,
  } = usePlayer();

  const artworkStageRef = useRef<HTMLDivElement | null>(null);
  const showEmbedFallback = effectiveEngine === "embed";
  const showCustomVideo = !showEmbedFallback && playMode === "video";
  const ambientArtwork = currentTrack?.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { size: 480 })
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
        audioElement={showEmbedFallback ? null : audioElement}
        videoElement={showCustomVideo ? videoElement : null}
        artworkStageRef={showCustomVideo || showEmbedFallback ? undefined : artworkStageRef}
        active={nowPlayingOpen && Boolean(currentTrack)}
        isPlaying={isPlaying}
      />

      <div className="relative mx-auto h-full max-w-7xl px-4 py-6 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 overflow-y-auto lg:overflow-hidden">
        {/* Left Stage: Song Artwork or Direct Custom Video */}
        <div className="lg:col-span-7 flex flex-col items-center justify-center gap-5">
          {/* Song / Video Segmented Toggle */}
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

          {/* Media Frame */}
          <div className="relative w-full flex items-center justify-center">
            {!showCustomVideo && !showEmbedFallback && currentTrack && (
              <div
                ref={artworkStageRef}
                style={{ willChange: "transform, box-shadow" }}
                className="w-full max-w-[380px] sm:max-w-[420px] aspect-square rounded-lg overflow-hidden bg-[#121212] shadow-2xl"
              >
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
                                src={getArtworkSrc(item.artwork_url, { size: 226 })}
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
              <div className="space-y-5 pb-6 px-1">
                {loadingRelated && !related ? (
                  <div className="flex items-center gap-2.5 px-2 py-8 text-sm text-[#AAAAAA]">
                    <Loader2 className="h-4 w-4 animate-spin text-white/70" />
                    <span>Finding related music...</span>
                  </div>
                ) : !related || related.sections.length === 0 ? (
                  <div className="px-2 py-8 text-sm text-[#AAAAAA] space-y-3">
                    <p>No related suggestions available for this track.</p>
                    {currentTrack && (
                      <button
                        onClick={() => startRadioForTrack(currentTrack)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        Start radio
                      </button>
                    )}
                  </div>
                ) : (
                  related.sections.map((sec, sIdx) => (
                    <section key={`${sec.title}-${sIdx}`} className="space-y-2">
                      <h3 className="px-2 text-xs font-semibold uppercase tracking-wider text-[#AAAAAA]">
                        {sec.title}
                      </h3>

                      {sec.kind === "songs" && sec.tracks.length > 0 && (
                        <div className="divide-y divide-white/[0.06]">
                          {sec.tracks.map((item, idx) => {
                            const active = item.video_id === currentTrack?.video_id;
                            return (
                              <div
                                key={`rel-song-${item.video_id}-${idx}`}
                                className={`group flex items-center justify-between gap-3 px-2 py-2 rounded-md transition-colors ${
                                  active ? "bg-[#212121]" : "hover:bg-white/[0.06]"
                                }`}
                              >
                                <button
                                  onClick={() => playTrack(item)}
                                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                                >
                                  <div className="relative h-11 w-11 shrink-0 rounded overflow-hidden bg-[#121212]">
                                    {item.artwork_url ? (
                                      <img
                                        src={getArtworkSrc(item.artwork_url, { size: 226 })}
                                        alt={item.title}
                                        loading="lazy"
                                        decoding="async"
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <div className="h-full w-full flex items-center justify-center text-[#717171]">
                                        <Music2 className="h-4 w-4" />
                                      </div>
                                    )}
                                    {active ? (
                                      <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                                        <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
                                      </div>
                                    ) : (
                                      <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                        <Play className="h-4 w-4 text-white fill-current ml-0.5" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium text-white">
                                      {item.title}
                                    </p>
                                    <p className="truncate text-xs text-[#AAAAAA]">
                                      {item.artist}
                                      {item.album ? ` · ${item.album}` : ""}
                                    </p>
                                  </div>
                                </button>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity">
                                    <button
                                      onClick={() => openSaveToPlaylistModal(item)}
                                      title="Save to playlist"
                                      aria-label={`Save ${item.title} to playlist`}
                                      className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
                                    >
                                      <BookmarkPlus className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      onClick={() => addToQueue(item)}
                                      title="Add to queue"
                                      aria-label={`Add ${item.title} to queue`}
                                      className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
                                    >
                                      <ListPlus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                  {item.duration_text && (
                                    <span className="text-xs text-[#AAAAAA] tabular-nums w-10 text-right">
                                      {item.duration_text}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {(sec.kind === "playlists" ||
                        sec.kind === "albums" ||
                        sec.kind === "artists") &&
                        sec.items.length > 0 && (
                          <div className="grid grid-cols-2 gap-3 px-2 pt-0.5">
                            {sec.items.map((item, idx) => {
                              const isArtist =
                                item.item_type === "artist" || sec.kind === "artists";
                              const href = resolveShelfHref(item);
                              return (
                                <Link
                                  key={`rel-item-${item.browse_id || item.playlist_id || idx}`}
                                  href={href}
                                  onClick={() => setNowPlayingOpen(false)}
                                  className="group space-y-2"
                                >
                                  <div
                                    className={`aspect-square w-full overflow-hidden bg-[#121212] ${
                                      isArtist ? "rounded-full" : "rounded-md"
                                    }`}
                                  >
                                    {item.artwork_url ? (
                                      <img
                                        src={getArtworkSrc(item.artwork_url, { size: 360 })}
                                        alt={item.title}
                                        loading="lazy"
                                        decoding="async"
                                        className="h-full w-full object-cover group-hover:brightness-75 transition-all duration-200"
                                      />
                                    ) : (
                                      <div className="h-full w-full flex items-center justify-center text-[#717171]">
                                        <Music2 className="h-7 w-7" />
                                      </div>
                                    )}
                                  </div>
                                  <div className={isArtist ? "text-center" : "text-left"}>
                                    <p className="truncate text-sm font-medium text-white group-hover:underline">
                                      {item.title}
                                    </p>
                                    {item.subtitle && (
                                      <p className="truncate text-xs text-[#AAAAAA]">
                                        {item.subtitle}
                                      </p>
                                    )}
                                  </div>
                                </Link>
                              );
                            })}
                          </div>
                        )}

                      {sec.kind === "about" && sec.text && (
                        <div className="mx-2 rounded-lg bg-white/[0.04] p-3.5 text-xs leading-relaxed text-[#CCCCCC] whitespace-pre-line">
                          {sec.text}
                        </div>
                      )}
                    </section>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
