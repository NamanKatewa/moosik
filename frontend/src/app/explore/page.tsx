"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Flame, Smile, TrendingUp, X } from "lucide-react";
import {
  getMoodPlaylists,
  getPlayerExplore,
  PlayerExploreResponse,
  PlayerShelfItem,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMShelfCard, YTMTrackRow } from "@/components/ytm/YTMItems";

export default function ExplorePage() {
  const { playList, playTrack } = usePlayer();
  const searchParams = useSearchParams();
  const requestedMood = searchParams.get("mood");
  const autoOpenedMoodRef = useRef<string | null>(null);
  const [data, setData] = useState<PlayerExploreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [moodPlaylists, setMoodPlaylists] = useState<PlayerShelfItem[]>([]);
  const [loadingMood, setLoadingMood] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setLoadError(false);

    getPlayerExplore("IN")
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoading(false);
        retryTimer = setTimeout(() => {
          if (!cancelled) setRetryNonce((n) => n + 1);
        }, 2500);
      });
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [retryNonce]);

  const handleOpenMood = async (title: string, params: string) => {
    setSelectedMood(title);
    setLoadingMood(true);
    try {
      const items = await getMoodPlaylists(params);
      setMoodPlaylists(items);
    } catch {
      setMoodPlaylists([]);
    } finally {
      setLoadingMood(false);
    }
  };

  useEffect(() => {
    if (!data || !requestedMood) return;
    if (autoOpenedMoodRef.current === requestedMood) return;
    const needle = requestedMood.toLowerCase();
    for (const cat of data.moods || []) {
      for (const item of cat.items || []) {
        const title = (item.title || "").toLowerCase();
        if (title === needle || title.includes(needle) || needle.includes(title)) {
          autoOpenedMoodRef.current = requestedMood;
          void handleOpenMood(item.title, item.params);
          return;
        }
      }
    }
  }, [data, requestedMood]);

  if (loading) {
    return (
      <div className="space-y-8 pt-2">
        <div className="h-9 w-44 rounded bg-[#1A1A1A] animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-14 rounded-md bg-[#121212] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-10">

      {loadError && !data && (
        <div className="rounded-xl bg-[#0F0F0F] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">Waiting for moosik backend...</h2>
            <p className="text-sm text-[#AAAAAA] mt-1">
              The local server is still starting up. Retrying automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRetryNonce((n) => n + 1);
            }}
            className="self-start sm:self-auto shrink-0 rounded-full bg-white text-[#030303] px-4 py-2 text-xs font-semibold hover:bg-white/90 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* Mood page (full view) */}
      {selectedMood ? (
        <section className="space-y-6">
          <div className="flex items-center gap-3.5">
            <button
              onClick={() => {
                setSelectedMood(null);
                setMoodPlaylists([]);
              }}
              aria-label="Back to Explore"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white transition-colors"
            >
              <ArrowLeft className="h-6 w-6" />
            </button>
            <h2 className="text-3xl font-bold tracking-tight text-white">{selectedMood}</h2>
          </div>

          {loadingMood ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="space-y-2.5 w-full">
                  <div className="aspect-square w-full rounded-lg bg-[#121212] animate-pulse" />
                  <div className="h-4 w-3/4 rounded bg-[#121212] animate-pulse" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
              {moodPlaylists.map((item, idx) => (
                <YTMShelfCard key={`mood-pl-${idx}`} item={item} />
              ))}
            </div>
          )}
        </section>
      ) : (
      <>
      {/* Moods & Moments */}
      {data && data.moods.length > 0 && (
        <section className="space-y-8">
          {data.moods
            .filter(
              (cat) =>
                cat.category.toLowerCase() !== "for you" &&
                cat.category.toLowerCase() !== "genres"
            )
            .map((cat) => (
            <div key={cat.category} className="space-y-3">
              <h2 className="text-2xl font-bold tracking-tight text-white">
                {cat.category}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {cat.items.map((m) => (
                  <button
                    key={m.params}
                    onClick={() => handleOpenMood(m.title, m.params)}
                    className="group flex items-center justify-between rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] hover:border-white/[0.14] px-4 py-3.5 text-left text-sm font-medium text-white/90 hover:text-white transition-all duration-200"
                  >
                    <span className="truncate">{m.title}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Discover Tracks */}
      {data && (data as any).discover_tracks?.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold tracking-tight text-white">Discover tracks</h2>
            <button
              onClick={() => playList((data as any).discover_tracks, 0)}
              className="rounded-full border border-white/15 hover:bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition-colors"
            >
              Play all
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
            {(data as any).discover_tracks.slice(0, 10).map((t: any, idx: number) => (
              <YTMShelfCard
                key={`discover-${t.video_id}-${idx}`}
                item={{
                  item_type: "song",
                  title: t.title,
                  subtitle: t.artist,
                  artists: t.artists,
                  artwork_url: t.artwork_url,
                  video_id: t.video_id,
                }}
              />
            ))}
          </div>
        </section>
      )}

      {/* Discover Artists */}
      {data && (data as any).discover_artists?.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-white">Artists to explore</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
            {(data as any).discover_artists.slice(0, 10).map((artist: any, idx: number) => (
              <YTMShelfCard key={`discover-artist-${idx}`} item={artist} />
            ))}
          </div>
        </section>
      )}
      </>
      )}
    </div>
  );
}
