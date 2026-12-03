"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Play, Radio, Shuffle } from "lucide-react";
import { getArtworkSrc, getBrowseArtist, PlayerArtistDetail } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMShelfCard, YTMTrackRow } from "@/components/ytm/YTMItems";

export default function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const channelId = decodeURIComponent(params?.id || "");
  const { playList, startRadioForTrack } = usePlayer();

  const [artist, setArtist] = useState<PlayerArtistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!channelId) return;
    let cancelled = false;
    setLoading(true);
    getBrowseArtist(channelId)
      .then((res) => {
        if (!cancelled) setArtist(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Failed to load artist.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [channelId]);

  if (loading) {
    return (
      <div className="space-y-6 pt-4">
        <div className="h-44 rounded-xl bg-[#181818] animate-pulse" />
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 rounded bg-[#121212] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !artist) {
    return <div className="py-12 text-sm text-[#AAAAAA]">{error || "Artist not found."}</div>;
  }

  return (
    <div className="space-y-10">
      {/* Artist Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
        {artist.artwork_url && (
          <img
            src={getArtworkSrc(artist.artwork_url, { highRes: true })}
            alt={artist.name}
            decoding="async"
            className="h-36 w-36 sm:h-44 sm:w-44 rounded-full object-cover bg-[#181818] shrink-0"
          />
        )}

        <div className="space-y-3 min-w-0">
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            {artist.name}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#AAAAAA]">
            {artist.monthly_listeners && <span>{artist.monthly_listeners}</span>}
            {artist.subscribers && <span>{artist.subscribers} subscribers</span>}
          </div>
          {artist.description && (
            <p className="text-sm text-[#AAAAAA] max-w-2xl line-clamp-2">
              {artist.description}
            </p>
          )}

          {artist.top_songs.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                onClick={() => playList(artist.top_songs, 0, true)}
                className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-5 py-2 text-sm font-semibold hover:bg-white/90 transition-colors"
              >
                <Shuffle className="h-4 w-4" />
                Shuffle
              </button>
              <button
                onClick={() => startRadioForTrack(artist.top_songs[0])}
                className="inline-flex items-center gap-2 rounded-full border border-white/25 hover:bg-white/10 px-5 py-2 text-sm font-medium text-white transition-colors"
              >
                <Radio className="h-4 w-4" />
                Radio
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Top Songs */}
      {artist.top_songs.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-white">Songs</h2>
            <button
              onClick={() => playList(artist.top_songs, 0)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#AAAAAA] hover:text-white"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play all
            </button>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {artist.top_songs.map((t, idx) => (
              <YTMTrackRow
                key={`${t.video_id}-${idx}`}
                track={t}
                index={idx}
                onPlay={() => playList(artist.top_songs, idx)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Albums */}
      {artist.albums.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-white">Albums</h2>
          <div className="flex gap-5 overflow-x-auto pb-2">
            {artist.albums.map((a, idx) => (
              <YTMShelfCard key={`art-alb-${idx}`} item={a} />
            ))}
          </div>
        </section>
      )}

      {/* Singles */}
      {artist.singles.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-white">Singles</h2>
          <div className="flex gap-5 overflow-x-auto pb-2">
            {artist.singles.map((s, idx) => (
              <YTMShelfCard key={`art-sgl-${idx}`} item={s} />
            ))}
          </div>
        </section>
      )}

      {/* Fans Might Also Like */}
      {artist.related.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-white">Fans might also like</h2>
          <div className="flex gap-5 overflow-x-auto pb-2">
            {artist.related.map((r, idx) => (
              <YTMShelfCard key={`art-rel-${idx}`} item={r} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
