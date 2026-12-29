"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Music2, Play, RotateCw } from "lucide-react";
import { getArtworkSrc, getPlayerHome, peekPlayerHome, PlayerHomeResponse } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMShelfCard } from "@/components/ytm/YTMItems";
import { useHomeSectionPaging } from "@/components/home/useHomeSectionPaging";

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
  const [data, setData] = useState<PlayerHomeResponse | null>(() => peekPlayerHome());
  const [loading, setLoading] = useState(() => !peekPlayerHome());
  const [loadError, setLoadError] = useState(false);
  const [refreshingPicks, setRefreshingPicks] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  useHomeSectionPaging(rootRef);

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

    let warmupPoll: ReturnType<typeof setInterval> | null = null;
    const cachedHome = peekPlayerHome();
    if (!cachedHome || !cachedHome.ytm_shelves_ready) {
      warmupPoll = setInterval(() => {
        getPlayerHome({ fast: true, forceRefresh: true })
          .then((res) => {
            if (cancelled) return;
            setData((current) => ({
              ...res,
              quick_picks: current?.quick_picks?.length ? current.quick_picks : res.quick_picks,
            }));
            if (res.ytm_shelves_ready) {
              if (warmupPoll) clearInterval(warmupPoll);
            }
          })
          .catch(() => {});
      }, 2000);
    }

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (warmupPoll) clearInterval(warmupPoll);
    };
  }, [retryNonce]);

  const handleRefreshQuickPicks = useCallback(async () => {
    if (refreshingPicks) return;
    setRefreshingPicks(true);
    try {
      const fresh = await getPlayerHome({ forceRefresh: true });
      // A cold backend answers with DB-only shelves while it warms the YouTube
      // Music ones in the background. Never let that partial feed wipe what is
      // already on screen, and start polling again so the full shelves land.
      setData((prev) =>
        prev
          ? {
              ...fresh,
              quick_picks: fresh.quick_picks.length ? fresh.quick_picks : prev.quick_picks,
              library_playlists: fresh.library_playlists.length
                ? fresh.library_playlists
                : prev.library_playlists,
              shelves:
                fresh.shelves.length >= prev.shelves.length
                  ? fresh.shelves
                  : prev.shelves,
            }
          : fresh
      );
      setLoadError(false);
      if (!fresh.ytm_shelves_ready) {
        setRetryNonce((n) => n + 1);
      }
    } catch {
      // Ignore transient refresh failure
    } finally {
      setRefreshingPicks(false);
    }
  }, [refreshingPicks]);

  if (loading) {
    return (
      <div ref={rootRef} className="space-y-8 pt-2">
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
    <div ref={rootRef} className="space-y-12 text-[15px]">
      {!hasHomeContent(data) && (
        <div className="rounded-xl bg-[#0F0F0F] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              {loadError ? "Waiting for moosik to wake up..." : "Nothing queued up yet"}
            </h2>
            <p className="text-sm text-[#AAAAAA] mt-1">
              {loadError
                ? "The local engine is still starting. This page retries on its own."
                : "Play something you actually want to hear, or import your history in Settings to shape Quick picks."}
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
        <section data-home-shelf className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-3xl font-bold tracking-tight text-white">
              Quick picks
            </h1>
            <div className="flex items-center gap-2">
              <button
                onClick={handleRefreshQuickPicks}
                disabled={refreshingPicks}
                aria-label="Refresh quick picks"
                title="Refresh quick picks"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 hover:bg-white/10 text-[#CCCCCC] hover:text-white transition-colors disabled:opacity-50"
              >
                <RotateCw className={`h-4 w-4 ${refreshingPicks ? "animate-spin" : ""}`} />
              </button>
              <button
                onClick={() => playList(data.quick_picks, 0)}
                aria-label="Play all quick picks"
                title="Play all"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 hover:bg-white/10 text-white transition-colors"
              >
                <Play className="h-4 w-4 fill-current ml-0.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-1">
            {data.quick_picks.slice(0, 12).map((track, idx) => {
              const active = currentTrack?.video_id === track.video_id;
              return (
                <div
                  key={`${track.video_id}-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => playTrack(track)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      playTrack(track);
                    }
                  }}
                  className={`group flex items-center gap-3 px-2 py-2 rounded-md text-left transition-colors cursor-pointer ${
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
                      {(track.artists?.length ? track.artists : [{ name: track.artist, id: track.artist_id }]).map((a, i, arr) => (
                        <span key={`${a.id || a.name}-${i}`}>
                          {a.id ? (
                            <Link
                              href={`/channel/${encodeURIComponent(a.id)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="hover:text-white hover:underline"
                            >
                              {a.name}
                            </Link>
                          ) : (
                            <Link
                              href={`/search?q=${encodeURIComponent(a.name)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="hover:text-white hover:underline"
                            >
                              {a.name}
                            </Link>
                          )}
                          {i < arr.length - 1 ? ", " : ""}
                        </span>
                      ))}
                      {track.play_count ? ` • ${track.play_count} plays` : ""}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}



      {/* YouTube Music Home Shelves */}
      {data?.shelves.map((shelf) => (
        <section key={shelf.title} data-home-shelf className="space-y-4">
          <h2 className="text-2xl font-bold tracking-tight text-white">
            {shelf.title}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-6">
            {shelf.items.map((item, idx) => (
              <YTMShelfCard
                key={`${shelf.title}-${item.browse_id || item.playlist_id || item.video_id || "item"}-${idx}`}
                item={item}
                fluid
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
