"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Flame, Smile, TrendingUp, X } from "lucide-react";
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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-white">Explore</h1>
        <div className="flex items-center gap-2 text-xs text-[#AAAAAA]">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A1A1A] px-3 py-2 text-white">
            <TrendingUp className="h-4 w-4" /> Charts
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A1A1A] px-3 py-2 text-white">
            <Smile className="h-4 w-4" /> Moods & genres
          </span>
        </div>
      </div>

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
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setSelectedMood(null);
                setMoodPlaylists([]);
              }}
              className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 transition-colors"
            >
              Back
            </button>
            <h2 className="text-2xl font-bold tracking-tight text-white">{selectedMood}</h2>
          </div>

          {data?.moods?.length ? (
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {data.moods.flatMap((cat) => cat.items || []).slice(0, 24).map((m, idx) => (
                <button
                  key={`${m.params}-${idx}`}
                  onClick={() => handleOpenMood(m.title, m.params)}
                  className={`shrink-0 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    selectedMood === m.title
                      ? "bg-white text-[#030303]"
                      : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  {m.title}
                </button>
              ))}
            </div>
          ) : null}

          {loadingMood ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-5">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="aspect-square rounded-md bg-[#121212] animate-pulse" />
                  <div className="h-4 w-28 rounded bg-[#121212] animate-pulse" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
              {moodPlaylists.map((item, idx) => (
                <YTMShelfCard key={`mood-pl-${idx}`} item={item} />
              ))}
            </div>
          )}
        </section>
      ) : (
      <>
      {/* Top Songs */}
      {data && data.top_songs.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
              <Flame className="h-5 w-5 text-[#FF0000]" />
              Top songs
            </h2>
            <button
              onClick={() => playList(data.top_songs, 0)}
              className="rounded-full border border-white/20 hover:bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition-colors"
            >
              Play all
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-1">
            {data.top_songs.slice(0, 16).map((t, idx) => (
              <YTMTrackRow
                key={`${t.video_id}-${idx}`}
                track={t}
                index={idx}
                onPlay={() => playTrack(t)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Top Artists */}
      {data && data.top_artists.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold tracking-tight text-white">Top artists</h2>
          <div className="flex gap-5 overflow-x-auto pb-2">
            {data.top_artists.map((artist, idx) => (
              <YTMShelfCard key={`chart-artist-${idx}`} item={artist} />
            ))}
          </div>
        </section>
      )}

      {/* Moods & Genres */}
      {data && data.moods.length > 0 && (
        <section className="space-y-6">
          <h2 className="text-xl font-bold tracking-tight text-white">Moods & genres</h2>
          <div className="space-y-6">
            {data.moods.map((cat) => (
              <div key={cat.category} className="space-y-3">
                <h3 className="text-sm font-semibold text-[#AAAAAA]">{cat.category}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
                  {cat.items.map((m) => (
                    <button
                      key={m.params}
                      onClick={() => handleOpenMood(m.title, m.params)}
                      className="rounded-md bg-[#1A1A1A] hover:bg-[#242424] px-3.5 py-2.5 text-left text-sm font-medium text-white truncate transition-colors"
                    >
                      {m.title}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      </>
      )}
    </div>
  );
}
