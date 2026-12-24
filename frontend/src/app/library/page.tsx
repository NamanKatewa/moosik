"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Heart, Loader2, Music2, Play, Plus, Sparkles } from "lucide-react";
import {
  findDeepCut,
  getArtworkSrc,
  getLikedSongs,
  getPlayerHistory,
  getPlayerHome,
  PlayerHomeResponse,
  PlayerTrackItem,
  withoutLikedMusicPlaylists,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMTrackRow } from "@/components/ytm/YTMItems";

export default function LibraryPage() {
  const { currentTrack, playList, playTrack, openNewPlaylistModal, libraryPlaylists } = usePlayer();
  const [home, setHome] = useState<PlayerHomeResponse | null>(null);
  const [liked, setLiked] = useState<PlayerTrackItem[]>([]);
  const [history, setHistory] = useState<PlayerTrackItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const historySentinelRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<"playlists" | "history">("playlists");
  const [loading, setLoading] = useState(true);
  const [retryNonce, setRetryNonce] = useState(0);
  const [findingDeepCut, setFindingDeepCut] = useState(false);
  const [deepCutNote, setDeepCutNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingHistory(true);
    getPlayerHistory(50, 0)
      .then((histRes) => {
        if (!cancelled) {
          setHistory(histRes);
          setHasMoreHistory(histRes.length >= 50);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.video_id]);

  const handleLoadMoreHistory = useCallback(async () => {
    if (loadingMoreHistory || !hasMoreHistory) return;
    setLoadingMoreHistory(true);
    try {
      const more = await getPlayerHistory(50, history.length);
      setHistory((prev) => [...prev, ...more]);
      setHasMoreHistory(more.length >= 50);
    } catch {} finally {
      setLoadingMoreHistory(false);
    }
  }, [loadingMoreHistory, hasMoreHistory, history.length]);

  useEffect(() => {
    if (tab !== "history" || !hasMoreHistory) return;
    const el = historySentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void handleLoadMoreHistory();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tab, hasMoreHistory, handleLoadMoreHistory]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    getPlayerHome()
      .then(async (res) => {
        if (cancelled) return;
        setHome(res);
        setLoading(false);
        if (res.is_authenticated) {
          try {
            // Share the player startup request and show the same liked track window.
            const likedRes = (await getLikedSongs(500)).slice(0, 100);
            if (!cancelled) setLiked(likedRes);
          } catch {}
          setLoadingHistory(true);
          try {
            const histRes = await getPlayerHistory(50);
            if (!cancelled) setHistory(histRes);
          } catch {} finally {
            if (!cancelled) setLoadingHistory(false);
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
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

  // Liked Music is a special auto playlist surfaced separately; keep it out
  // of the generic playlist grid.
  const displayedPlaylists = withoutLikedMusicPlaylists(
    libraryPlaylists.length > 0 ? libraryPlaylists : (home?.library_playlists || [])
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-white">Library</h1>

        <div className="flex flex-wrap items-center gap-2">
          {(liked.length > 0 || history.length > 0) && (
            <button
              type="button"
              disabled={findingDeepCut}
              onClick={async () => {
                setFindingDeepCut(true);
                setDeepCutNote(null);
                try {
                  const pool = liked.length > 0 ? liked : history;
                  const res = await findDeepCut(pool);
                  if (res.found && res.queue.length > 0) {
                    playList(res.queue, 0, false);
                    setDeepCutNote(
                      `Playing ${res.deep_cut?.title || "a forgotten song"}${res.reason ? ` · ${res.reason.replace(/\s+in your vault\.?$/i, "")}` : ""}`
                    );
                  }
                } catch {
                } finally {
                  setFindingDeepCut(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-2 text-xs font-medium text-white/90 hover:text-white disabled:opacity-50 transition-all duration-200"
            >
              {findingDeepCut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>Hidden pick</span>
            </button>
          )}
          {home?.is_authenticated && tab === "playlists" && (
            <button
              type="button"
              onClick={() => openNewPlaylistModal()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] backdrop-blur-md px-4 py-2 text-xs font-medium text-white/90 hover:text-white transition-all duration-200"
            >
              <Plus className="h-4 w-4" />
              <span>New playlist</span>
            </button>
          )}
          <div className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.08] border border-white/10 p-1 text-xs font-medium backdrop-blur-md">
            {(
              [
                { id: "playlists", label: "Playlists" },
                { id: "history", label: "History" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`rounded-full px-3.5 py-1.5 transition-colors duration-200 ${
                  tab === item.id
                    ? "bg-white text-[#030303] font-semibold shadow-sm"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {deepCutNote && (
        <div className="rounded-xl border border-white/10 bg-white/[0.05] backdrop-blur-md px-4 py-2.5 text-xs text-white/80">
          {deepCutNote}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <div className="aspect-square rounded-md bg-[#121212] animate-pulse" />
              <div className="h-4 w-28 rounded bg-[#121212] animate-pulse" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {tab === "playlists" && (
            <div className="space-y-6">
              {!home?.is_authenticated ? (
                <div className="rounded-xl bg-[#0F0F0F] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-white">
                      Connect YouTube Music to bring your shelves over
                    </h2>
                    <p className="text-sm text-[#AAAAAA] mt-1">
                      Sign in or paste your browser headers in Settings to load your playlists and Liked Music.
                    </p>
                  </div>
                  <Link
                    href="/settings?tab=connections"
                    className="shrink-0 rounded-full bg-white text-[#030303] px-5 py-2 text-sm font-semibold hover:bg-white/90 transition-colors"
                  >
                    Connect in Settings
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                  {/* Liked Music Card */}
                  <Link
                    href="/playlist/LM"
                    className="group space-y-2.5"
                  >
                    <div className="aspect-square w-full rounded-md bg-[#1A1A1A] flex items-center justify-center group-hover:bg-[#242424] transition-colors">
                      <Heart className="h-12 w-12 text-white fill-current" />
                    </div>
                    <div>
                      <p className="truncate text-sm font-medium text-white group-hover:underline">
                        Liked Music
                      </p>
                      <p className="text-xs text-[#AAAAAA]">Auto playlist</p>
                    </div>
                  </Link>

                  {displayedPlaylists.map((pl) => (
                    <Link
                      key={pl.id}
                      href={`/playlist/${encodeURIComponent(pl.id)}`}
                      className="group space-y-2.5"
                    >
                      <div className="relative aspect-square w-full overflow-hidden rounded-md bg-[#181818]">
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
                            <div className="pointer-events-none absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/75 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-lg">
                          <Play className="h-4 w-4 fill-current ml-0.5" />
                        </div>
                      </div>
                        )}
                        <div className="pointer-events-none absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/75 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-lg">
                          <Play className="h-4 w-4 fill-current ml-0.5" />
                        </div>
                      </div>
                      <div>
                        <p className="truncate text-sm font-medium text-white group-hover:underline">
                          {pl.title}
                        </p>
                        <p className="truncate text-xs text-[#AAAAAA] mt-0.5">
                          Playlist · {pl.track_count} songs
                        </p>
                        <div className="pointer-events-none absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/75 text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-lg">
                          <Play className="h-4 w-4 fill-current ml-0.5" />
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "history" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-[#AAAAAA]">
                  Recently played tracks
                </p>
                {history.length > 0 && (
                  <button
                    onClick={() => playList(history, 0)}
                    className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play all
                  </button>
                )}
              </div>
              {loadingHistory ? (
                <div className="space-y-2">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="h-14 rounded-lg bg-[#121212] animate-pulse" />
                  ))}
                </div>
              ) : history.length === 0 ? (
                <p className="text-sm text-[#AAAAAA]">Nothing played yet. Put a record on.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {history.map((t, idx) => (
                    <YTMTrackRow
                      key={`hist-${t.video_id}-${idx}`}
                      track={t}
                      index={idx}
                      onPlay={() => playList(history, idx)}
                    />
                  ))}
                  {hasMoreHistory && (
                    <div ref={historySentinelRef} className="py-4 text-center text-xs text-white/50">
                      {loadingMoreHistory ? "Loading more..." : ""}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
