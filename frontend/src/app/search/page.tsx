"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PlayerSearchResponse, searchPlayer } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { YTMShelfCard } from "@/components/ytm/YTMItems";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "songs", label: "Songs" },
  { id: "albums", label: "Albums" },
  { id: "playlists", label: "Playlists" },
  { id: "artists", label: "Artists" },
];

function SearchResultsInner() {
  const searchParams = useSearchParams();
  const query = searchParams?.get("q")?.trim() || "";
  const { playTrack, playList } = usePlayer();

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
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-md p-12 text-center text-sm text-white/60">
        Type a song, artist, album, or playlist in the search bar above.
      </div>
    );
  }

  const hasAnyResults =
    Boolean(results) &&
    (results!.artists.length > 0 ||
      results!.songs.length > 0 ||
      results!.albums.length > 0 ||
      results!.playlists.length > 0);

  return (
    <div className="space-y-10">
      <div className="inline-flex flex-wrap items-center gap-0.5 rounded-full bg-white/[0.08] border border-white/10 p-1 text-xs font-medium backdrop-blur-md">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-full px-4 py-1.5 transition-colors duration-200 ${
              filter === f.id
                ? "bg-white text-[#030303] font-semibold shadow-sm"
                : "text-white/70 hover:text-white"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6">
          {Array.from({ length: filter === "all" ? 5 : 10 }).map((_, idx) => (
            <div key={idx} className="space-y-2.5">
              <div className="aspect-square rounded-xl bg-white/[0.06] animate-pulse" />
              <div className="h-4 w-3/4 rounded bg-white/[0.05] animate-pulse" />
            </div>
          ))}
        </div>
      ) : results && hasAnyResults ? (
        <div className="space-y-10">
          {results.artists.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-2xl font-bold tracking-tight text-white">Artists</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
                {(filter === "all" ? results.artists.slice(0, 5) : results.artists).map((a, idx) => (
                  <YTMShelfCard key={`art-${idx}`} item={a} />
                ))}
              </div>
            </section>
          )}

          {results.songs.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-bold tracking-tight text-white">Songs</h2>
                <button
                  type="button"
                  onClick={() => playList(results.songs, 0)}
                  className="rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-1.5 text-xs font-medium text-white/90 hover:text-white transition-all duration-200"
                >
                  Play all
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
                {(filter === "all" ? results.songs.slice(0, 5) : results.songs).map((t, idx) => (
                  <YTMShelfCard
                    key={`song-${t.video_id}-${idx}`}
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

          {results.albums.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-2xl font-bold tracking-tight text-white">Albums</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
                {(filter === "all" ? results.albums.slice(0, 5) : results.albums).map((a, idx) => (
                  <YTMShelfCard key={`alb-${idx}`} item={a} />
                ))}
              </div>
            </section>
          )}

          {results.playlists.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-2xl font-bold tracking-tight text-white">Playlists</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6 w-full [&>*]:w-full">
                {(filter === "all" ? results.playlists.slice(0, 5) : results.playlists).map((p, idx) => (
                  <YTMShelfCard key={`pl-${idx}`} item={p} />
                ))}
              </div>
            </section>
          )}
        </div>
      ) : results ? (
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-md p-10 text-center text-sm text-white/60">
          No results found for &ldquo;{query}&rdquo;.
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
