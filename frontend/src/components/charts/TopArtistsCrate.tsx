"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { TopArtistItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface TopArtistsCrateProps {
  artists: TopArtistItem[];
  loading: boolean;
}

export default function TopArtistsCrate({ artists, loading }: TopArtistsCrateProps) {
  const [search, setSearch] = useState("");

  if (loading) {
    return (
      <div className="h-[460px] rounded-2xl border border-chassis bg-surface p-6 animate-pulse" />
    );
  }

  if (!artists.length) {
    return (
      <div className="flex h-[460px] items-center justify-center rounded-2xl border border-chassis bg-surface p-6 text-sm text-slate-500 font-mono">
        No artist telemetry logged for this period.
      </div>
    );
  }

  const filtered = artists.filter((a) =>
    a.artist.toLowerCase().includes(search.toLowerCase())
  );

  const maxHours = artists[0]?.total_hours || 1;

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-sm flex flex-col h-[520px]">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-chassis/60">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Top Artists Crate</h2>
          <p className="text-xs text-slate-400">Ranked by cumulative playtime across platforms</p>
        </div>

        {/* Filter Input */}
        <div className="relative w-full sm:w-56">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search artists..."
            className="w-full rounded-lg border border-chassis bg-surface-elevated pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none font-mono"
          />
        </div>
      </div>

      {/* Artists Scroll List */}
      <div className="flex-1 overflow-y-auto divide-y divide-chassis/40 pr-2 mt-2 space-y-1">
        {filtered.map((item, idx) => {
          const originalRank = artists.findIndex((a) => a.artist === item.artist) + 1;
          const pct = Math.max(4, Math.round((item.total_hours / maxHours) * 100));

          return (
            <div
              key={item.artist}
              className="py-3 px-2 rounded-lg hover:bg-surface-elevated/70 transition-colors group flex items-center justify-between gap-4"
            >
              {/* Left: Rank & Artist */}
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span className="font-mono text-xs text-slate-500 w-6 shrink-0 group-hover:text-indigo-400 transition-colors">
                  {originalRank < 10 ? `0${originalRank}` : originalRank}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-white truncate">{item.artist}</p>
                    {item.genres && item.genres.length > 0 && (
                      <span className="hidden sm:inline-block rounded bg-purple-500/10 border border-purple-500/20 px-1.5 py-0.5 text-[10px] text-purple-300 font-mono truncate">
                        {item.genres[0]}
                      </span>
                    )}
                  </div>

                  {/* Playtime Progress Meter */}
                  <div className="mt-1.5 flex items-center gap-3">
                    <div className="h-1.5 w-36 sm:w-48 rounded-full bg-canvas overflow-hidden border border-chassis/60 flex">
                      {item.spotify_plays > 0 && (
                        <div
                          style={{
                            width: `${(item.spotify_plays / (item.play_count || 1)) * 100}%`,
                          }}
                          className="bg-spotify h-full"
                          title={`${item.spotify_plays} Spotify plays`}
                        />
                      )}
                      {item.youtube_plays > 0 && (
                        <div
                          style={{
                            width: `${(item.youtube_plays / (item.play_count || 1)) * 100}%`,
                          }}
                          className="bg-youtube h-full"
                          title={`${item.youtube_plays} YouTube plays`}
                        />
                      )}
                    </div>

                    <span className="text-[11px] font-mono text-slate-500">
                      {formatNumber(item.play_count)} plays
                    </span>
                  </div>
                </div>
              </div>

              {/* Right: Hours readout */}
              <div className="text-right shrink-0">
                <p className="font-mono text-sm font-bold text-white">
                  {formatDuration(item.total_hours)}
                </p>
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500 justify-end">
                  {item.spotify_plays > 0 && (
                    <span className="text-spotify">{item.spotify_plays}sp</span>
                  )}
                  {item.youtube_plays > 0 && (
                    <span className="text-youtube">{item.youtube_plays}yt</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
