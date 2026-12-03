"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Music2, Play, Shuffle } from "lucide-react";
import { getArtworkSrc, getBrowseAlbum, PlayerAlbumDetail } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMTrackRow } from "@/components/ytm/YTMItems";

export default function AlbumDetailPage() {
  const params = useParams<{ id: string }>();
  const browseId = decodeURIComponent(params?.id || "");
  const { playList } = usePlayer();

  const [album, setAlbum] = useState<PlayerAlbumDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!browseId) return;
    let cancelled = false;
    setLoading(true);
    getBrowseAlbum(browseId)
      .then((res) => {
        if (!cancelled) setAlbum(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Failed to load album.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [browseId]);

  if (loading) {
    return (
      <div className="flex flex-col sm:flex-row gap-6 pt-4">
        <div className="h-52 w-52 rounded-lg bg-[#181818] animate-pulse shrink-0" />
        <div className="space-y-3 flex-1 pt-4">
          <div className="h-8 w-64 rounded bg-[#181818] animate-pulse" />
          <div className="h-4 w-40 rounded bg-[#181818] animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !album) {
    return <div className="py-12 text-sm text-[#AAAAAA]">{error || "Album not found."}</div>;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row items-start sm:items-end gap-6">
        <div className="h-48 w-48 sm:h-56 sm:w-56 shrink-0 overflow-hidden rounded-lg bg-[#181818] shadow-xl">
          {album.artwork_url ? (
            <img
              src={getArtworkSrc(album.artwork_url, { highRes: true })}
              alt={album.title}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-[#717171]">
              <Music2 className="h-14 w-14" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2.5">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
            {album.title}
          </h1>
          <p className="text-sm text-[#AAAAAA]">
            {album.artist_id ? (
              <Link
                href={`/channel/${encodeURIComponent(album.artist_id)}`}
                className="text-white hover:underline"
              >
                {album.artist}
              </Link>
            ) : (
              <span className="text-white">{album.artist}</span>
            )}
            {album.year ? ` · ${album.year}` : ""}
            {album.duration ? ` · ${album.duration}` : ""}
          </p>

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={() => playList(album.tracks, 0, false)}
              disabled={album.tracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-5 py-2 text-sm font-semibold hover:bg-white/90 disabled:opacity-40 transition-colors"
            >
              <Play className="h-4 w-4 fill-current" />
              Play
            </button>
            <button
              onClick={() => playList(album.tracks, 0, true)}
              disabled={album.tracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full border border-white/25 hover:bg-white/10 px-5 py-2 text-sm font-medium text-white disabled:opacity-40 transition-colors"
            >
              <Shuffle className="h-4 w-4" />
              Shuffle
            </button>
          </div>
        </div>
      </div>

      <div className="divide-y divide-white/[0.06]">
        {album.tracks.map((track, idx) => (
          <YTMTrackRow
            key={`${track.video_id}-${idx}`}
            track={track}
            index={idx}
            onPlay={() => playList(album.tracks, idx)}
          />
        ))}
      </div>
    </div>
  );
}
