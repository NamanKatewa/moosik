"use client";

import Link from "next/link";
import { BookmarkPlus, ListPlus, Music2, Play, Radio, Trash2 } from "lucide-react";
import { getArtworkSrc, getBrowseAlbum, getBrowsePlaylist, PlayerShelfItem, PlayerTrackItem } from "@/lib/api";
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
      style={{ contentVisibility: "auto", containIntrinsicSize: "0 60px" }}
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
          <p className="truncate text-sm font-medium text-white">
            {track.title}
          </p>
          <div className="flex items-center gap-1.5 text-xs text-[#AAAAAA] truncate">
            {track.is_explicit && (
              <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[2px] bg-[#717171] text-[9px] font-bold text-[#030303] shrink-0">
                E
              </span>
            )}
            <span className="truncate">
              {(track.artists?.length ? track.artists : [{ name: track.artist, id: track.artist_id }]).map((a, i, arr) => (
                <span key={`${a.id || a.name}-${i}`}>
                  {a.name && a.name !== "Unknown Artist" ? (
                    <Link href={`/channel/${encodeURIComponent(a.id || a.name)}`} className="hover:text-white hover:underline">
                      {a.name}
                    </Link>
                  ) : (
                    <span>{a.name}</span>
                  )}
                  {i < arr.length - 1 ? ", " : ""}
                </span>
              ))}
            </span>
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

export function YTMShelfCard({ item, fluid = false }: { item: PlayerShelfItem; fluid?: boolean }) {
  const { playTrack, playList } = usePlayer();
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
    const cleanSubtitle = (item.subtitle || "")
      .replace(/\s*[•·]\s*\d+\s+plays?(?:\s+this\s+week)?\s*$/i, "")
      .trim();
    const artistFromRefs =
      item.artists && item.artists.length > 0
        ? item.artists.map((a) => a.name).filter(Boolean).join(", ")
        : "";
    playTrack({
      video_id: item.video_id,
      title: item.title,
      artist: artistFromRefs || cleanSubtitle || "YouTube Music",
      artist_id: item.artist_id,
      artists: item.artists,
      artwork_url: item.artwork_url,
      duration_seconds: item.duration_seconds,
      duration_text: item.duration_text,
    });
  };

  const handlePlayCollection = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      // Playlist
      const playlistId =
        item.playlist_id ||
        (item.browse_id?.startsWith("VL") ? item.browse_id.slice(2) : null);
      if (playlistId) {
        const detail = await getBrowsePlaylist(playlistId);
        const tracks: PlayerTrackItem[] = (detail.tracks || []).map((t) => ({
          video_id: t.video_id,
          title: t.title,
          artist: t.artist,
          album: t.album ?? null,
          duration_seconds: t.duration_seconds ?? null,
          duration_text: t.duration_seconds
            ? `${Math.floor(t.duration_seconds / 60)}:${String(t.duration_seconds % 60).padStart(2, "0")}`
            : undefined,
          artwork_url: t.thumbnail_url ?? null,
          is_explicit: t.is_explicit,
          like_status: (t as { like_status?: string | null }).like_status ?? null,
        }));
        if (tracks.length > 0) playList(tracks, 0);
        return;
      }

      // Album
      const albumBrowseId =
        item.item_type === "album"
          ? item.browse_id || null
          : item.browse_id?.startsWith("MPRE")
            ? item.browse_id
            : null;
      if (albumBrowseId) {
        const album = await getBrowseAlbum(albumBrowseId);
        const tracks: PlayerTrackItem[] = (album.tracks || []).map((t) => ({
          video_id: t.video_id,
          title: t.title,
          artist: t.artist,
          album: t.album ?? album.title ?? null,
          album_id: t.album_id ?? album.browse_id ?? null,
          artist_id: t.artist_id ?? album.artist_id ?? null,
          duration_seconds: t.duration_seconds ?? null,
          duration_text: t.duration_seconds
            ? `${Math.floor(t.duration_seconds / 60)}:${String(t.duration_seconds % 60).padStart(2, "0")}`
            : undefined,
          artwork_url: t.artwork_url ?? album.artwork_url ?? null,
          is_explicit: t.is_explicit,
        }));
        if (tracks.length > 0) playList(tracks, 0);
      }
    } catch {
      // ignore play errors from shelf quick action
    }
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

  const artistHref =
    item.artist_id || (isArtist ? item.browse_id : null)
      ? `/channel/${encodeURIComponent((item.artist_id || item.browse_id) as string)}`
      : null;

  const canPlayCollection =
    !isSong &&
    !isArtist &&
    Boolean(
      item.playlist_id ||
        item.browse_id?.startsWith("VL") ||
        item.item_type === "album" ||
        item.browse_id?.startsWith("MPRE")
    );

  if (isSong) {
    return (
      <div className={`group space-y-2.5 text-left ${fluid ? "w-full min-w-0" : "w-[164px] sm:w-[184px] shrink-0"}`}>
        <button
          type="button"
          onClick={handlePlaySong}
          className={`relative aspect-square w-full overflow-hidden bg-[#181818] ${
            isArtist ? "rounded-full" : "rounded-md"
          }`}
          aria-label={`Play ${item.title}`}
        >
          {artwork}
          <span
            aria-hidden="true"
            className="absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white opacity-0 group-hover:opacity-100 transition-all shadow-lg"
          >
            <Play className="h-4 w-4 fill-current ml-0.5" />
          </span>
        </button>
        <div className={isArtist ? "text-center" : "text-left"}>
          <button
            type="button"
            onClick={handlePlaySong}
            className="block max-w-full truncate text-left text-sm font-medium text-white"
          >
            {item.title}
          </button>
          {item.subtitle && (
            item.artists?.length ? (
              <p className="truncate text-xs text-[#AAAAAA] mt-0.5">
                {item.artists.map((a, i, arr) => (
                  <span key={`${a.id || a.name}-${i}`}>
                    {a.id ? (
                      <Link href={`/channel/${encodeURIComponent(a.id)}`} onClick={(e) => e.stopPropagation()} className="hover:text-white hover:underline">{a.name}</Link>
                    ) : (
                      <span>{a.name}</span>
                    )}
                    {i < arr.length - 1 ? ", " : ""}
                  </span>
                ))}
              </p>
            ) : artistHref ? (
              <Link
                href={artistHref}
                onClick={(e) => e.stopPropagation()}
                className="block truncate text-xs text-[#AAAAAA] mt-0.5 hover:text-white hover:underline"
              >
                {item.subtitle}
              </Link>
            ) : (
              <p className="truncate text-xs text-[#AAAAAA] mt-0.5">{item.subtitle}</p>
            )
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`group space-y-2.5 ${fluid ? "w-full min-w-0" : "w-[164px] sm:w-[184px] shrink-0"}`}>
      <div
        className={`relative aspect-square w-full overflow-hidden bg-[#181818] ${
          isArtist ? "rounded-full" : "rounded-md"
        }`}
      >
        <Link href={href} className="block h-full w-full">
          {artwork}
        </Link>
        {(item.video_id || canPlayCollection) && (
          <button
            onClick={item.video_id ? handlePlaySong : handlePlayCollection}
            aria-label={`Play ${item.title}`}
            className="absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white opacity-0 group-hover:opacity-100 hover:scale-105 hover:bg-black transition-all shadow-lg"
          >
            <Play className="h-4 w-4 fill-current ml-0.5" />
          </button>
        )}
      </div>
      <div className={isArtist ? "text-center" : "text-left"}>
        <Link href={href} className="block">
          <p className="truncate text-sm font-medium text-white group-hover:underline">
            {item.title}
          </p>
        </Link>
        {item.subtitle && (
          item.artists?.length && !isArtist ? (
            <p className="truncate text-xs text-[#AAAAAA] mt-0.5">
              {item.artists.map((a, i, arr) => (
                <span key={`${a.id || a.name}-${i}`}>
                  {a.id ? (
                    <Link href={`/channel/${encodeURIComponent(a.id)}`} onClick={(e) => e.stopPropagation()} className="hover:text-white hover:underline">{a.name}</Link>
                  ) : (
                    <span>{a.name}</span>
                  )}
                  {i < arr.length - 1 ? ", " : ""}
                </span>
              ))}
            </p>
          ) : artistHref && !isArtist ? (
            <Link
              href={artistHref}
              onClick={(e) => e.stopPropagation()}
              className="block truncate text-xs text-[#AAAAAA] mt-0.5 hover:text-white hover:underline"
            >
              {item.subtitle}
            </Link>
          ) : (
            <p className="truncate text-xs text-[#AAAAAA] mt-0.5">{item.subtitle}</p>
          )
        )}
      </div>
    </div>
  );
}
