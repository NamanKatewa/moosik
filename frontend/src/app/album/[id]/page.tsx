"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ListPlus, Music2, Play, Shuffle } from "lucide-react";
import { getArtworkSrc, getBrowseAlbum, PlayerAlbumDetail } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import BackButton from "@/components/ui/BackButton";
import { YTMTrackRow } from "@/components/ytm/YTMItems";

export default function AlbumDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const browseId = decodeURIComponent(params?.id || "");
  const { playList, addToQueue } = usePlayer();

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
      <div className="space-y-8">
        <div>
          <BackButton onClick={() => router.back()} ariaLabel="Go back" />
        </div>
        <div className="flex flex-col sm:flex-row items-start sm:items-end gap-8">
          <div className="h-52 w-52 sm:h-64 sm:w-64 rounded-2xl bg-white/[0.06] animate-pulse shrink-0" />
          <div className="space-y-4 flex-1">
            <div className="h-11 w-72 rounded-xl bg-white/[0.06] animate-pulse" />
            <div className="h-4 w-44 rounded bg-white/[0.05] animate-pulse" />
            <div className="flex gap-2.5 pt-2">
              <div className="h-9 w-24 rounded-full bg-white/[0.08] animate-pulse" />
              <div className="h-9 w-28 rounded-full bg-white/[0.05] animate-pulse" />
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] px-4 py-3 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-white/[0.04] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !album) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-md p-10 text-center text-sm text-white/60">
        {error || "Album not found."}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <BackButton onClick={() => router.back()} ariaLabel="Go back" />
      </div>

      <div className="flex flex-col sm:flex-row items-start sm:items-end gap-8">
        <div className="h-56 w-56 sm:h-72 sm:w-72 shrink-0 overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.04] shadow-2xl">
          {album.artwork_url ? (
            <img
              src={getArtworkSrc(album.artwork_url, { highRes: true })}
              alt={album.title}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-[#717171]">
              <Music2 className="h-16 w-16" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3.5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/45">
            Album
          </p>
          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight text-white">
            {album.title}
          </h1>
          <p className="text-sm text-white/60">
            {album.artist_id ? (
              <Link
                href={`/channel/${encodeURIComponent(album.artist_id)}`}
                className="font-medium text-white hover:underline"
              >
                {album.artist}
              </Link>
            ) : (
              <span className="font-medium text-white">{album.artist}</span>
            )}
            {album.year ? ` · ${album.year}` : ""}
            {album.tracks.length > 0 ? ` · ${album.tracks.length} songs` : ""}
            {album.duration ? ` · ${album.duration}` : ""}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              onClick={() => playList(album.tracks, 0, false)}
              disabled={album.tracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-6 py-2.5 text-sm font-semibold hover:bg-white/90 disabled:opacity-40 transition-colors"
            >
              <Play className="h-4 w-4 fill-current" />
              Play
            </button>
            <button
              onClick={() => playList(album.tracks, 0, true)}
              disabled={album.tracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-5 py-2.5 text-sm font-medium text-white/90 hover:text-white disabled:opacity-40 transition-all duration-200"
            >
              <Shuffle className="h-4 w-4" />
              Shuffle
            </button>
            <button
              type="button"
              onClick={() => album.tracks.forEach((t) => addToQueue(t))}
              disabled={album.tracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-5 py-2.5 text-sm font-medium text-white/90 hover:text-white disabled:opacity-40 transition-all duration-200"
            >
              <ListPlus className="h-4 w-4" />
              Add to queue
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] backdrop-blur-md p-4 sm:p-5 space-y-2">
        {album.tracks.map((track, idx) => (
          <div key={`${track.video_id}-${idx}`} className="rounded-xl px-2 py-1.5 transition-colors hover:bg-white/[0.04]">
            <YTMTrackRow
              track={track}
              index={idx}
              onPlay={() => playList(album.tracks, idx)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
