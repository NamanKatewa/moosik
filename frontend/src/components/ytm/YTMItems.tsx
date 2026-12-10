"use client";

import Link from "next/link";
import { BookmarkPlus, ListPlus, Music2, Play, Radio, Trash2 } from "lucide-react";
import { getArtworkSrc, PlayerShelfItem, PlayerTrackItem } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

export function YTMTrackRow({
  track,
  index,
  onPlay,
  onRemoveFromPlaylist,
}: {
  track: PlayerTrackItem;
  index?: number;
  onPlay?: () => void;
  onRemoveFromPlaylist?: () => void;
}) {
  const {
    currentTrack,
    isPlaying,
    playTrack,
    addToQueue,
    startRadioForTrack,
    openSaveToPlaylistModal,
  } = usePlayer();
  const active = currentTrack?.video_id === track.video_id;

  const handlePlay = () => {
    if (onPlay) onPlay();
    else playTrack(track);
  };

  return (
    <div
      className={`group flex items-center justify-between gap-3 px-2.5 py-2 rounded-md transition-colors ${
        active ? "bg-[#212121]" : "hover:bg-white/[0.06]"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {typeof index === "number" && (
          <span className="w-6 text-right text-xs text-[#717171] tabular-nums shrink-0">
            {index + 1}
          </span>
        )}

        <button
          onClick={handlePlay}
          className="relative h-11 w-11 shrink-0 rounded overflow-hidden bg-[#121212]"
          aria-label={`Play ${track.title}`}
        >
          {track.artwork_url ? (
            <img
              src={getArtworkSrc(track.artwork_url, { size: 160 })}
              alt={track.title}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-[#717171]">
              <Music2 className="h-4 w-4" />
            </div>
          )}
          <div
            className={`absolute inset-0 bg-black/55 flex items-center justify-center transition-opacity ${
              active ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
          >
            {active && isPlaying ? (
              <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
            ) : (
              <Play className="h-4 w-4 text-white fill-current ml-0.5" />
            )}
          </div>
        </button>

        <div className="min-w-0 flex-1">
          <button
            onClick={handlePlay}
            className="block max-w-full truncate text-left text-sm font-medium text-white hover:underline"
          >
            {track.title}
          </button>
          <div className="flex items-center gap-1.5 text-xs text-[#AAAAAA] truncate">
            {track.is_explicit && (
              <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[2px] bg-[#717171] text-[9px] font-bold text-[#030303] shrink-0">
                E
              </span>
            )}
            {track.artist_id ? (
              <Link
                href={`/channel/${encodeURIComponent(track.artist_id)}`}
                className="truncate hover:text-white hover:underline"
              >
                {track.artist}
              </Link>
            ) : (
              <span className="truncate">{track.artist}</span>
            )}
            {track.album && (
              <>
                <span>•</span>
                {track.album_id ? (
                  <Link
                    href={`/album/${encodeURIComponent(track.album_id)}`}
                    className="truncate hover:text-white hover:underline"
                  >
                    {track.album}
                  </Link>
                ) : (
                  <span className="truncate">{track.album}</span>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 transition-opacity">
          <button
            onClick={() => openSaveToPlaylistModal(track)}
            title="Save to playlist"
            aria-label={`Save ${track.title} to playlist`}
            className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
          >
            <BookmarkPlus className="h-4 w-4" />
          </button>
          <button
            onClick={() => addToQueue(track)}
            title="Add to queue"
            aria-label={`Add ${track.title} to queue`}
            className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
          >
            <ListPlus className="h-4 w-4" />
          </button>
          <button
            onClick={() => startRadioForTrack(track)}
            title="Start radio"
            aria-label={`Start radio from ${track.title}`}
            className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
          >
            <Radio className="h-4 w-4" />
          </button>
          {onRemoveFromPlaylist && (
            <button
              onClick={onRemoveFromPlaylist}
              title="Remove from playlist"
              aria-label={`Remove ${track.title} from playlist`}
              className="p-1.5 rounded-full text-[#AAAAAA] hover:text-rose-400 hover:bg-white/10 transition-colors"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {(track.duration_text || track.duration_seconds) && (
          <span className="text-xs text-[#AAAAAA] tabular-nums w-11 text-right">
            {track.duration_text ||
              `${Math.floor((track.duration_seconds || 0) / 60)}:${String(
                (track.duration_seconds || 0) % 60
              ).padStart(2, "0")}`}
          </span>
        )}
      </div>
    </div>
  );
}

export function YTMShelfCard({ item }: { item: PlayerShelfItem }) {
  const { playTrack } = usePlayer();
  const isArtist = item.item_type === "artist";
  const isSong = Boolean(item.video_id && (item.item_type === "song" || item.item_type === "video"));

  let href = "#";
  if (item.playlist_id) {
    href = `/playlist/${encodeURIComponent(item.playlist_id)}`;
  } else if (item.item_type === "album" && item.browse_id) {
    href = `/album/${encodeURIComponent(item.browse_id)}`;
  } else if (isArtist && (item.artist_id || item.browse_id)) {
    href = `/channel/${encodeURIComponent((item.artist_id || item.browse_id)!)}`;
  } else if (item.browse_id && item.browse_id.startsWith("VL")) {
    href = `/playlist/${encodeURIComponent(item.browse_id.slice(2))}`;
  } else if (item.browse_id && item.browse_id.startsWith("MPRE")) {
    href = `/album/${encodeURIComponent(item.browse_id)}`;
  }

  const handlePlaySong = (e: React.MouseEvent) => {
    if (!item.video_id) return;
    e.preventDefault();
    e.stopPropagation();
    playTrack({
      video_id: item.video_id,
      title: item.title,
      artist: item.subtitle || "YouTube Music",
      artist_id: item.artist_id,
      artwork_url: item.artwork_url,
      duration_seconds: item.duration_seconds,
      duration_text: item.duration_text,
    });
  };

  const artwork = item.artwork_url ? (
    <img
      src={getArtworkSrc(item.artwork_url, { size: 240 })}
      alt={item.title}
      loading="lazy"
      decoding="async"
      className="h-full w-full object-cover group-hover:brightness-75 transition-all duration-200"
    />
  ) : (
    <div className="h-full w-full flex items-center justify-center text-[#717171]">
      <Music2 className="h-10 w-10" />
    </div>
  );

  const titleBlock = (
    <div className={isArtist ? "text-center" : "text-left"}>
      <p className="truncate text-sm font-medium text-white group-hover:underline">
        {item.title}
      </p>
      {item.subtitle && (
        <p className="truncate text-xs text-[#AAAAAA] mt-0.5">{item.subtitle}</p>
      )}
    </div>
  );

  if (isSong) {
    return (
      <button
        onClick={handlePlaySong}
        className="group w-[164px] sm:w-[184px] shrink-0 space-y-2.5 text-left"
      >
        <div
          className={`relative aspect-square w-full overflow-hidden bg-[#181818] ${
            isArtist ? "rounded-full" : "rounded-md"
          }`}
        >
          {artwork}
          <span
            aria-hidden="true"
            className="absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white opacity-0 group-hover:opacity-100 transition-all shadow-lg"
          >
            <Play className="h-4 w-4 fill-current ml-0.5" />
          </span>
        </div>
        {titleBlock}
      </button>
    );
  }

  return (
    <div className="group w-[164px] sm:w-[184px] shrink-0 space-y-2.5">
      <div
        className={`relative aspect-square w-full overflow-hidden bg-[#181818] ${
          isArtist ? "rounded-full" : "rounded-md"
        }`}
      >
        <Link href={href} className="block h-full w-full">
          {artwork}
        </Link>
        {item.video_id && (
          <button
            onClick={handlePlaySong}
            aria-label={`Play ${item.title}`}
            className="absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white opacity-0 group-hover:opacity-100 hover:scale-105 hover:bg-black transition-all shadow-lg"
          >
            <Play className="h-4 w-4 fill-current ml-0.5" />
          </button>
        )}
      </div>
      <Link href={href} className={isArtist ? "block text-center" : "block text-left"}>
        {titleBlock}
      </Link>
    </div>
  );
}
