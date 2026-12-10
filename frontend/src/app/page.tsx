"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Music2, Play, RotateCw } from "lucide-react";
import { getArtworkSrc, getPlayerHome, PlayerHomeResponse } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMShelfCard } from "@/components/ytm/YTMItems";

const QUICK_MOODS = [
  { label: "All", query: "" },
  { label: "Focus", query: "focus instrumental study music" },
  { label: "Energize", query: "workout hype music" },
  { label: "Relax", query: "chill late night music" },
  { label: "Commute", query: "feel good driving mix" },
];

function hasHomeContent(res: PlayerHomeResponse | null | undefined): boolean {
  if (!res) return false;
  return (
    res.quick_picks.length > 0 ||
    res.library_playlists.length > 0 ||
    res.shelves.length > 0
  );
}

export default function HomePage() {
  const { playTrack, playList, currentTrack, isPlaying } = usePlayer();
  const [data, setData] = useState<PlayerHomeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshingPicks, setRefreshingPicks] = useState(false);
  const [activeMood, setActiveMood] = useState("All");
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    setLoadError(false);

    const loadFull = async (hadFastContent: boolean) => {
      try {
        const full = await getPlayerHome();
        if (cancelled) return;
        setData((prev) =>
          prev && prev.quick_picks.length > 0 && full.quick_picks.length === 0
            ? { ...full, quick_picks: prev.quick_picks }
            : full
        );
        setLoading(false);
        setLoadError(false);

        if (!hasHomeContent(full) && !hadFastContent) {
          retryTimer = setTimeout(() => {
            if (!cancelled) {
              getPlayerHome({ forceRefresh: true })
                .then((later) => {
                  if (!cancelled && hasHomeContent(later)) {
                    setData(later);
                  }
                })
                .catch(() => {});
            }
          }, 1800);
        }
      } catch {
        if (cancelled) return;
        setLoading(false);
        if (!hadFastContent) {
          setLoadError(true);
          retryTimer = setTimeout(() => {
            if (!cancelled) setRetryNonce((n) => n + 1);
          }, 2500);
        }
      }
    };

    getPlayerHome({ fast: true })
      .then((res) => {
        if (cancelled) return;
        const hasFast = hasHomeContent(res);
        if (hasFast) {
          setData(res);
          setLoading(false);
        }
        if (res.shelves.length === 0 || !hasFast) {
          void loadFull(hasFast);
        }
      })
      .catch(() => {
        if (!cancelled) {
          void loadFull(false);
        }
      });

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [retryNonce]);

  const handleRefreshQuickPicks = useCallback(async () => {
    if (refreshingPicks) return;
    setRefreshingPicks(true);
    try {
      const fresh = await getPlayerHome({ forceRefresh: true });
      setData(fresh);
      setLoadError(false);
    } catch {
      // Ignore transient refresh failure
    } finally {
      setRefreshingPicks(false);
    }
  }, [refreshingPicks]);

  if (loading) {
    return (
      <div className="space-y-8 pt-2">
        <div className="flex gap-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-8 w-20 rounded-lg bg-[#1A1A1A] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {Array.from({ length: 9 }).map((_, idx) => (
            <div key={idx} className="h-14 rounded-md bg-[#121212] animate-pulse" />
          ))}
        </div>
        <div className="flex gap-4 overflow-hidden">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="w-[180px] shrink-0 space-y-2">
              <div className="aspect-square rounded-md bg-[#121212] animate-pulse" />
              <div className="h-4 w-32 rounded bg-[#121212] animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* YTM Mood Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {QUICK_MOODS.map((m) =>
          m.query ? (
            <Link
              key={m.label}
              href={`/search?q=${encodeURIComponent(m.query)}`}
              className="shrink-0 rounded-lg bg-white/10 hover:bg-white/20 px-3.5 py-1.5 text-sm font-medium text-white transition-colors"
            >
              {m.label}
            </Link>
          ) : (
            <button
              key={m.label}
              onClick={() => setActiveMood(m.label)}
              className={`shrink-0 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
                activeMood === m.label
                  ? "bg-white text-[#030303]"
                  : "bg-white/10 text-white hover:bg-white/20"
              }`}
            >
              {m.label}
            </button>
          )
        )}
      </div>

      {!hasHomeContent(data) && (
        <div className="rounded-xl bg-[#0F0F0F] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              {loadError ? "Waiting for moosik backend..." : "No home recommendations yet"}
            </h2>
            <p className="text-sm text-[#AAAAAA] mt-1">
              {loadError
                ? "The local server is still starting up. This page retries automatically."
                : "Play a track or import history in Settings to populate Quick picks and shelves."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRetryNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-2 self-start sm:self-auto shrink-0 rounded-full bg-white text-[#030303] px-4 py-2 text-xs font-semibold hover:bg-white/90 transition-colors"
          >
            <RotateCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Quick Picks (from local moosik listening history) */}
      {data && data.quick_picks.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Quick picks
            </h1>
            <div className="flex items-center gap-2">
              <button
                onClick={handleRefreshQuickPicks}
                disabled={refreshingPicks}
                aria-label="Refresh quick picks"
                title="Refresh quick picks"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 hover:bg-white/10 px-3 py-1.5 text-xs font-medium text-[#CCCCCC] hover:text-white transition-colors disabled:opacity-50"
              >
                <RotateCw className={`h-3.5 w-3.5 ${refreshingPicks ? "animate-spin" : ""}`} />
                Refresh
              </button>
              <button
                onClick={() => playList(data.quick_picks, 0)}
                className="rounded-full border border-white/20 hover:bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition-colors"
              >
                Play all
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-1">
            {data.quick_picks.slice(0, 12).map((track, idx) => {
              const active = currentTrack?.video_id === track.video_id;
              return (
                <button
                  key={`${track.video_id}-${idx}`}
                  onClick={() => playTrack(track)}
                  className={`group flex items-center gap-3 px-2 py-2 rounded-md text-left transition-colors ${
                    active ? "bg-[#212121]" : "hover:bg-white/[0.06]"
                  }`}
                >
                  <div className="relative h-12 w-12 shrink-0 rounded overflow-hidden bg-[#121212]">
                    {track.artwork_url ? (
                      <img
                        src={getArtworkSrc(track.artwork_url, { size: 160 })}
                        alt={track.title}
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-[#717171]">
                        <Music2 className="h-5 w-5" />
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
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white">
                      {track.title}
                    </p>
                    <p className="truncate text-xs text-[#AAAAAA] mt-0.5">
                      {track.artist}
                      {track.play_count ? ` · ${track.play_count} plays` : ""}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Your Library Playlists Shelf (when connected) */}
      {data && data.library_playlists.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold tracking-tight text-white">
              Your playlists
            </h2>
            <Link
              href="/library"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#AAAAAA] hover:text-white transition-colors"
            >
              See all <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex gap-5 overflow-x-auto pb-2">
            {data.library_playlists.slice(0, 12).map((pl) => (
              <Link
                key={pl.id}
                href={`/playlist/${encodeURIComponent(pl.id)}`}
                className="group w-[164px] sm:w-[184px] shrink-0 space-y-2.5"
              >
                <div className="aspect-square w-full overflow-hidden rounded-md bg-[#181818]">
                  {pl.thumbnail_url ? (
                    <img
                      src={getArtworkSrc(pl.thumbnail_url, { size: 240 })}
                      alt={pl.title}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover group-hover:brightness-75 transition-all"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-[#717171]">
                      <Music2 className="h-10 w-10" />
                    </div>
                  )}
                </div>
                <div>
                  <p className="truncate text-sm font-medium text-white group-hover:underline">
                    {pl.title}
                  </p>
                  <p className="truncate text-xs text-[#AAAAAA] mt-0.5">
                    Playlist · {pl.track_count} songs
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* YouTube Music Home Shelves */}
      {data?.shelves.map((shelf) => (
        <section key={shelf.title} className="space-y-4">
          <h2 className="text-xl font-bold tracking-tight text-white">
            {shelf.title}
          </h2>
          <div className="flex gap-5 overflow-x-auto pb-2">
            {shelf.items.map((item, idx) => (
              <YTMShelfCard
                key={`${shelf.title}-${item.browse_id || item.playlist_id || item.video_id || idx}`}
                item={item}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
