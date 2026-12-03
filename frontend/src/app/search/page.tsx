"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PlayerSearchResponse, searchPlayer } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMShelfCard, YTMTrackRow } from "@/components/ytm/YTMItems";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "songs", label: "Songs" },
  { id: "videos", label: "Videos" },
  { id: "albums", label: "Albums" },
  { id: "playlists", label: "Playlists" },
  { id: "artists", label: "Artists" },
];

function SearchResultsInner() {
  const searchParams = useSearchParams();
  const query = searchParams?.get("q")?.trim() || "";
  const { playList } = usePlayer();

  const [filter, setFilter] = useState("all");
  const [results, setResults] = useState<PlayerSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!query) {
      setResults(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    searchPlayer(query, filter, 25)
      .then((res) => {
        if (!cancelled) setResults(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, filter]);

  if (!query) {
    return (
      <div className="py-16 text-center text-sm text-[#AAAAAA]">
        Type a song, artist, album, or playlist in the search bar above.
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
              filter === f.id
                ? "bg-white text-[#030303]"
                : "bg-white/10 text-white hover:bg-white/20"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-14 rounded-md bg-[#121212] animate-pulse" />
          ))}
        </div>
      ) : results ? (
        <div className="space-y-10">
          {results.songs.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold text-white">Songs</h2>
              <div className="divide-y divide-white/[0.06]">
                {results.songs.map((t, idx) => (
                  <YTMTrackRow
                    key={`song-${t.video_id}-${idx}`}
                    track={t}
                    onPlay={() => playList(results.songs, idx)}
                  />
                ))}
              </div>
            </section>
          )}

          {results.videos.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold text-white">Videos</h2>
              <div className="divide-y divide-white/[0.06]">
                {results.videos.map((t, idx) => (
                  <YTMTrackRow
                    key={`vid-${t.video_id}-${idx}`}
                    track={t}
                    onPlay={() => playList(results.videos, idx)}
                  />
                ))}
              </div>
            </section>
          )}

          {results.albums.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-bold text-white">Albums</h2>
              <div className="flex gap-5 overflow-x-auto pb-2">
                {results.albums.map((a, idx) => (
                  <YTMShelfCard key={`alb-${idx}`} item={a} />
                ))}
              </div>
            </section>
          )}

          {results.playlists.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-bold text-white">Playlists</h2>
              <div className="flex gap-5 overflow-x-auto pb-2">
                {results.playlists.map((p, idx) => (
                  <YTMShelfCard key={`pl-${idx}`} item={p} />
                ))}
              </div>
            </section>
          )}

          {results.artists.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-bold text-white">Artists</h2>
              <div className="flex gap-5 overflow-x-auto pb-2">
                {results.artists.map((a, idx) => (
                  <YTMShelfCard key={`art-${idx}`} item={a} />
                ))}
              </div>
            </section>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="py-16 text-sm text-[#AAAAAA]">Searching...</div>}>
      <SearchResultsInner />
    </Suspense>
  );
}
