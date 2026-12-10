"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Heart, Music2, Play, Plus } from "lucide-react";
import {
  getArtworkSrc,
  getLikedSongs,
  getPlayerHome,
  PlayerHomeResponse,
  PlayerTrackItem,
  withoutLikedMusicPlaylists,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMTrackRow } from "@/components/ytm/YTMItems";

export default function LibraryPage() {
  const { playList, playTrack, openNewPlaylistModal, libraryPlaylists } = usePlayer();
  const [home, setHome] = useState<PlayerHomeResponse | null>(null);
  const [liked, setLiked] = useState<PlayerTrackItem[]>([]);
  const [tab, setTab] = useState<"playlists" | "liked" | "history">("playlists");
  const [loading, setLoading] = useState(true);
  const [retryNonce, setRetryNonce] = useState(0);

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
          {home?.is_authenticated && tab === "playlists" && (
            <button
              type="button"
              onClick={() => openNewPlaylistModal()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#212121] hover:bg-[#303030] border border-white/10 px-3.5 py-1.5 text-sm font-medium text-white transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>New playlist</span>
            </button>
          )}
          {(
            [
              { id: "playlists", label: "Playlists" },
              { id: "liked", label: "Liked Music" },
              { id: "history", label: "Your History" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
                tab === item.id
                  ? "bg-white text-[#030303]"
                  : "bg-white/10 text-white hover:bg-white/20"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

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
                      Connect YouTube Music to sync your playlists
                    </h2>
                    <p className="text-sm text-[#AAAAAA] mt-1">
                      Paste your browser headers in Settings to load your private playlists and Liked Music.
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
              )}
            </div>
          )}

          {tab === "liked" && (
            <div className="space-y-4">
              {!home?.is_authenticated ? (
                <p className="text-sm text-[#AAAAAA]">
                  Connect YouTube Music in{" "}
                  <Link href="/settings?tab=connections" className="text-white underline">
                    Settings
                  </Link>{" "}
                  to view your Liked Music.
                </p>
              ) : liked.length === 0 ? (
                <p className="text-sm text-[#AAAAAA]">No liked tracks found.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <p className="text-sm text-[#AAAAAA]">{liked.length} tracks</p>
                    <button
                      onClick={() => playList(liked, 0)}
                      className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Play all
                    </button>
                  </div>
                  <div className="divide-y divide-white/[0.06]">
                    {liked.map((t, idx) => (
                      <YTMTrackRow
                        key={`${t.video_id}-${idx}`}
                        track={t}
                        index={idx}
                        onPlay={() => playList(liked, idx)}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === "history" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-[#AAAAAA]">
                  Most played tracks from your local moosik database
                </p>
                {home && home.quick_picks.length > 0 && (
                  <button
                    onClick={() => playList(home.quick_picks, 0)}
                    className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play all
                  </button>
                )}
              </div>
              <div className="divide-y divide-white/[0.06]">
                {home?.quick_picks.map((t, idx) => (
                  <YTMTrackRow
                    key={`hist-${t.video_id}-${idx}`}
                    track={t}
                    index={idx}
                    onPlay={() => playTrack(t)}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
