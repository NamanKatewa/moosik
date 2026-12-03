"use client";

import { TopGenreItem } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface GenreFrequenciesProps {
  genres: TopGenreItem[];
  loading: boolean;
}

export default function GenreFrequencies({ genres, loading }: GenreFrequenciesProps) {
  if (loading) {
    return (
      <div className="h-72 rounded-2xl border border-chassis bg-surface p-6 animate-pulse" />
    );
  }

  if (!genres.length) {
    return (
      <div className="flex h-72 flex-col items-center justify-center rounded-2xl border border-chassis bg-surface p-6 text-center text-xs text-slate-500 font-mono">
        <p>No genres enriched yet.</p>
        <p className="mt-1 text-slate-600">
          MusicBrainz background sync populates genres for your top artists automatically.
        </p>
      </div>
    );
  }

  const maxPlays = genres[0]?.play_count || 1;

  return (
    <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-5 flex flex-col justify-between">
      <div className="mb-4">
        <h2 className="text-base font-semibold text-white tracking-tight">Genre spectrum</h2>
        <p className="text-xs text-[#AAAAAA]">Enriched via MusicBrainz tags for your top artists</p>
      </div>

      <div className="space-y-2.5 overflow-y-auto max-h-56 pr-1">
        {genres.slice(0, 8).map((g) => {
          const pct = Math.max(5, Math.round((g.play_count / maxPlays) * 100));
          return (
            <div key={g.genre} className="space-y-1">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="font-medium text-white">{g.genre}</span>
                <span className="text-[#AAAAAA]">
                  {formatNumber(g.play_count)} streams{" "}
                  <span className="text-[#717171]">({g.artist_count} artists)</span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  style={{ width: `${pct}%` }}
                  className="h-full bg-white/75 rounded-full"
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
