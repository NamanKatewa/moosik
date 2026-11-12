"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { TopTrackItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface StudioTracklistProps {
  tracks: TopTrackItem[];
  loading: boolean;
}

export default function StudioTracklist({ tracks, loading }: StudioTracklistProps) {
  const [search, setSearch] = useState("");

  if (loading) {
    return (
      <div className="h-[460px] rounded-2xl border border-chassis bg-surface p-6 animate-pulse" />
    );
  }

  if (!tracks.length) {
    return (
      <div className="flex h-[460px] items-center justify-center rounded-2xl border border-chassis bg-surface p-6 text-sm text-slate-500 font-mono">
        No track history logged for this period.
      </div>
    );
  }

  const filtered = tracks.filter(
    (t) =>
      t.track.toLowerCase().includes(search.toLowerCase()) ||
      t.artist.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-sm flex flex-col h-[520px]">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-chassis/60">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Studio Track Sheet</h2>
          <p className="text-xs text-slate-400">Top 50 songs across both platforms</p>
        </div>

        {/* Filter Input */}
        <div className="relative w-full sm:w-56">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tracks..."
            className="w-full rounded-lg border border-chassis bg-surface-elevated pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none font-mono"
          />
        </div>
      </div>

      {/* Tracklist Table */}
      <div className="flex-1 overflow-y-auto pr-1 mt-2">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-surface text-slate-500 font-mono border-b border-chassis/60 pb-2 z-10">
            <tr>
              <th className="pb-2.5 pl-2 font-normal w-10">#</th>
              <th className="pb-2.5 font-normal">Track & Artist</th>
              <th className="pb-2.5 text-center font-normal w-20">Source</th>
              <th className="pb-2.5 text-right font-normal w-20">Plays</th>
              <th className="pb-2.5 text-right pr-2 font-normal w-20">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chassis/30">
            {filtered.map((item, idx) => {
              const originalIndex = tracks.findIndex((t) => t.track === item.track && t.artist === item.artist) + 1;
              return (
                <tr
                  key={`${item.artist}-${item.track}`}
                  className="hover:bg-surface-elevated/70 transition-colors group"
                >
                  <td className="py-2.5 pl-2 font-mono text-slate-500 group-hover:text-indigo-400">
                    {originalIndex < 10 ? `0${originalIndex}` : originalIndex}
                  </td>
                  <td className="py-2.5 pr-3 max-w-[200px] sm:max-w-xs">
                    <p className="font-semibold text-white truncate text-sm">{item.track}</p>
                    <p className="text-[11px] text-slate-400 truncate">{item.artist}</p>
                  </td>
                  <td className="py-2.5 text-center">
                    <div className="inline-flex items-center gap-1.5 bg-canvas px-2 py-1 rounded border border-chassis/60">
                      {item.spotify_plays > 0 && (
                        <span
                          title={`${item.spotify_plays} Spotify streams`}
                          className="h-2 w-2 rounded-full bg-spotify"
                        />
                      )}
                      {item.youtube_plays > 0 && (
                        <span
                          title={`${item.youtube_plays} YouTube streams`}
                          className="h-2 w-2 rounded-full bg-youtube"
                        />
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 text-right font-mono text-slate-300">
                    {formatNumber(item.play_count)}
                  </td>
                  <td className="py-2.5 text-right pr-2 font-mono font-bold text-white">
                    {formatDuration(item.total_hours)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
