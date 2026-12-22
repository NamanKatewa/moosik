"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Play, Radio, Shuffle } from "lucide-react";
import {
  getArtistLibrarySongs,
  getArtworkSrc,
  getBrowseAlbum,
  getBrowseArtist,
  PlayerArtistDetail,
  PlayerShelfItem,
  PlayerTrackItem,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import BackButton from "@/components/ui/BackButton";
import { YTMShelfCard, YTMTrackRow } from "@/components/ytm/YTMItems";

export default function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const channelId = decodeURIComponent(params?.id || "");
  const { playList, startRadioForTrack } = usePlayer();

  const [artist, setArtist] = useState<PlayerArtistDetail | null>(null);
  const [librarySongs, setLibrarySongs] = useState<PlayerTrackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!channelId) return;
    let cancelled = false;
    setLoading(true);
    setLibrarySongs([]);
    getBrowseArtist(channelId)
      .then((res) => {
        if (!cancelled) {
          setArtist(res);
          getArtistLibrarySongs(res.name, 20)
            .then((songs) => {
              if (!cancelled) setLibrarySongs(songs || []);
            })
            .catch(() => {});
        }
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

  const handleOpenSingle = async (item: PlayerShelfItem) => {
    if (item.video_id) {
      playList(
        [
          {
            video_id: item.video_id,
            title: item.title,
            artist: artist?.name || item.subtitle,
            artist_id: channelId,
            artwork_url: item.artwork_url,
          },
        ],
        0
      );
      return;
    }
    if (!item.browse_id) return;
    try {
      const alb = await getBrowseAlbum(item.browse_id);
      if (alb.tracks.length === 1) {
        playList(alb.tracks, 0);
        return;
      }
    } catch {}
    router.push(`/album/${encodeURIComponent(item.browse_id)}`);
  };

  if (loading) {
    return (
      <div className="space-y-8">
        <div>
          <BackButton onClick={() => router.back()} ariaLabel="Go back" />
        </div>
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-8">
          <div className="h-40 w-40 sm:h-48 sm:w-48 rounded-full bg-white/[0.06] animate-pulse shrink-0" />
          <div className="space-y-4 flex-1">
            <div className="h-11 w-64 rounded-xl bg-white/[0.06] animate-pulse" />
            <div className="h-4 w-40 rounded bg-white/[0.05] animate-pulse" />
            <div className="flex gap-2.5 pt-1">
              <div className="h-9 w-28 rounded-full bg-white/[0.08] animate-pulse" />
              <div className="h-9 w-24 rounded-full bg-white/[0.05] animate-pulse" />
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] px-4 py-3 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-white/[0.04] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2.5">
              <div className="aspect-square rounded-xl bg-white/[0.06] animate-pulse" />
              <div className="h-4 w-3/4 rounded bg-white/[0.05] animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || !artist) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-md p-10 text-center text-sm text-white/60">
        {error || "Artist not found."}
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <div>
        <BackButton onClick={() => router.back()} ariaLabel="Go back" />
      </div>

      {/* Artist Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-8">
        {artist.artwork_url && (
          <img
            src={getArtworkSrc(artist.artwork_url, { highRes: true })}
            alt={artist.name}
            decoding="async"
            className="h-40 w-40 sm:h-48 sm:w-48 rounded-full object-cover border border-white/[0.1] bg-white/[0.04] shadow-2xl shrink-0"
          />
        )}

        <div className="space-y-3 min-w-0">
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
            {artist.name}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-white/60">
            {artist.monthly_listeners && <span>{artist.monthly_listeners}</span>}
            {artist.subscribers && <span>{artist.subscribers} subscribers</span>}
          </div>
          {artist.description && (
            <p className="text-sm text-white/65 max-w-2xl line-clamp-2">
              {artist.description}
            </p>
          )}

          {artist.top_songs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                onClick={() => playList(artist.top_songs, 0, true)}
                className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-5 py-2 text-sm font-semibold hover:bg-white/90 transition-colors"
              >
                <Shuffle className="h-4 w-4" />
                Shuffle
              </button>
              <button
                onClick={() => startRadioForTrack(artist.top_songs[0])}
                className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-5 py-2 text-sm font-medium text-white/90 hover:text-white transition-all duration-200"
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
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold tracking-tight text-white">Top 10</h2>
            <button
              onClick={() => playList(artist.top_songs, 0)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-1.5 text-xs font-medium text-white/90 hover:text-white transition-all duration-200"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play all
            </button>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] backdrop-blur-md p-3 sm:p-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-2">
              {artist.top_songs.map((t, idx) => (
                <div
                  key={`${t.video_id}-${idx}`}
                  className="flex items-center gap-3 rounded-xl px-2 transition-colors hover:bg-white/[0.04]"
                >
                  <span
                    className={`w-9 shrink-0 text-right text-2xl font-bold tracking-tight tabular-nums select-none ${
                      idx < 3 ? "text-white/85" : "text-white/25"
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <YTMTrackRow
                      track={t}
                      onPlay={() => playList(artist.top_songs, idx)}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* From your library */}
      {librarySongs.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold tracking-tight text-white">From your library</h2>
            <button
              onClick={() => playList(librarySongs, 0)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-1.5 text-xs font-medium text-white/90 hover:text-white transition-all duration-200"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play all
            </button>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] backdrop-blur-md p-3 sm:p-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-1">
              {librarySongs.map((t, idx) => (
                <div
                  key={`lib-${t.video_id}-${idx}`}
                  className="rounded-xl px-2 transition-colors hover:bg-white/[0.04]"
                >
                  <YTMTrackRow
                    track={t}
                    onPlay={() => playList(librarySongs, idx)}
                  />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Albums */}
      {artist.albums.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Albums <span className="text-base font-medium text-white/40 ml-1 tabular-nums">{artist.albums.length}</span>
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
            {artist.albums.map((a, idx) => (
              <YTMShelfCard key={`art-alb-${idx}`} item={a} />
            ))}
          </div>
        </section>
      )}

      {/* Singles */}
      {artist.singles.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Singles <span className="text-base font-medium text-white/40 ml-1 tabular-nums">{artist.singles.length}</span>
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
            {artist.singles.map((s, idx) => (
              <div
                key={`art-sgl-${idx}`}
                onClickCapture={(e) => {
                  if ((e.target as HTMLElement).closest("a[href^='/channel/']")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  void handleOpenSingle(s);
                }}
                className="w-full [&>*]:w-full cursor-pointer"
              >
                <YTMShelfCard item={s} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Fans Might Also Like */}
      {artist.related.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-white">Fans might also like</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
            {artist.related.map((r, idx) => (
              <YTMShelfCard key={`art-rel-${idx}`} item={r} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
