"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ListPlus, MoreVertical, Music2, Play, Shuffle, Sparkles } from "lucide-react";
import { getArtworkSrc, getBrowsePlaylist, PlayerTrackItem, YTMPlaylistDetail } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMTrackRow } from "@/components/ytm/YTMItems";

export default function PlaylistDetailPage() {
  const params = useParams<{ id: string }>();
  const playlistId = decodeURIComponent(params?.id || "");
  const { playList, addToQueue } = usePlayer();

  const [detail, setDetail] = useState<YTMPlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!playlistId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getBrowsePlaylist(playlistId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Failed to load playlist.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId]);

  if (loading) {
    return (
      <div className="space-y-6 pt-4">
        <div className="flex flex-col sm:flex-row gap-6">
          <div className="h-52 w-52 rounded-lg bg-[#181818] animate-pulse shrink-0" />
          <div className="space-y-3 flex-1 pt-4">
            <div className="h-8 w-64 rounded bg-[#181818] animate-pulse" />
            <div className="h-4 w-40 rounded bg-[#181818] animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="py-12 text-sm text-[#AAAAAA]">
        {error || "Playlist not found."}
      </div>
    );
  }

  const playableTracks: PlayerTrackItem[] = (detail.tracks || []).map((t) => ({
    video_id: t.video_id,
    title: t.title,
    artist: t.artist,
    album: t.album,
    duration_seconds: t.duration_seconds,
    duration_text: t.duration_seconds
      ? `${Math.floor(t.duration_seconds / 60)}:${String(t.duration_seconds % 60).padStart(2, "0")}`
      : undefined,
    artwork_url: t.thumbnail_url,
    is_explicit: t.is_explicit,
  }));

  return (
    <div className="space-y-8">
      {/* Playlist Hero Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-end gap-6">
        <div className="h-48 w-48 sm:h-56 sm:w-56 shrink-0 overflow-hidden rounded-lg bg-[#181818] shadow-xl">
          {detail.thumbnail_url ? (
            <img
              src={getArtworkSrc(detail.thumbnail_url, { highRes: true })}
              alt={detail.title}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-[#717171]">
              <Music2 className="h-14 w-14" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
            {detail.title}
          </h1>
          {detail.description && (
            <p className="text-sm text-[#AAAAAA] max-w-2xl line-clamp-2">
              {detail.description}
            </p>
          )}
          <p className="text-xs text-[#AAAAAA] tabular-nums">
            Playlist · {detail.track_count} songs
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={() => playList(playableTracks, 0, false)}
              disabled={playableTracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-5 py-2 text-sm font-semibold hover:bg-white/90 disabled:opacity-40 transition-colors"
            >
              <Play className="h-4 w-4 fill-current" />
              Play
            </button>

            <button
              onClick={() => playList(playableTracks, 0, true)}
              disabled={playableTracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full border border-white/25 hover:bg-white/10 px-5 py-2 text-sm font-medium text-white disabled:opacity-40 transition-colors"
            >
              <Shuffle className="h-4 w-4" />
              Shuffle
            </button>

            <div className="relative">
              <button
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Playlist options"
                className="p-2 rounded-full hover:bg-white/10 text-[#AAAAAA] hover:text-white transition-colors"
              >
                <MoreVertical className="h-5 w-5" />
              </button>

              {menuOpen && (
                <div className="absolute left-0 mt-1 w-48 rounded-lg bg-[#212121] border border-white/10 shadow-xl py-1 z-20 text-sm">
                  <button
                    onClick={() => {
                      playableTracks.forEach((t) => addToQueue(t));
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-white hover:bg-white/10"
                  >
                    <ListPlus className="h-4 w-4 text-[#AAAAAA]" />
                    Add all to queue
                  </button>
                  <Link
                    href={`/settings?tab=clean&playlist=${encodeURIComponent(detail.id)}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-white hover:bg-white/10"
                  >
                    <Sparkles className="h-4 w-4 text-[#AAAAAA]" />
                    Clean duplicates
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Track List */}
      <div className="divide-y divide-white/[0.06]">
        {playableTracks.map((track, idx) => (
          <YTMTrackRow
            key={`${track.video_id}-${idx}`}
            track={track}
            index={idx}
            onPlay={() => playList(playableTracks, idx)}
          />
        ))}
      </div>
    </div>
  );
}
