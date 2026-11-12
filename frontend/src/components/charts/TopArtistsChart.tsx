"use client";

import { useState } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { TopArtistItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface TopArtistsChartProps {
  artists: TopArtistItem[];
  loading: boolean;
}

export default function TopArtistsChart({ artists, loading }: TopArtistsChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "list">("chart");

  if (loading) {
    return (
      <div className="h-96 rounded-xl border border-border bg-[#12131A] p-6 animate-pulse" />
    );
  }

  if (!artists.length) {
    return (
      <div className="flex h-96 items-center justify-center rounded-xl border border-border bg-[#12131A] p-6 text-sm text-slate-500">
        No artist data found for this timeframe.
      </div>
    );
  }

  const chartData = artists.slice(0, 10).map((a) => ({
    name: a.artist.length > 16 ? a.artist.slice(0, 15) + "…" : a.artist,
    fullName: a.artist,
    hours: a.total_hours,
    plays: a.play_count,
    spotifyPlays: a.spotify_plays,
    youtubePlays: a.youtube_plays,
  }));

  return (
    <div className="rounded-xl border border-border bg-[#12131A] p-6 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h3 className="text-base font-semibold text-white">Top 50 Artists</h3>
          <p className="text-xs text-slate-400">Ranked by total listening hours across platforms</p>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-[#090A0F] p-0.5">
          <button
            onClick={() => setViewMode("chart")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "chart" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Chart
          </button>
          <button
            onClick={() => setViewMode("list")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "list" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            All 50
          </button>
        </div>
      </div>

      {viewMode === "chart" ? (
        <div className="h-80 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 25 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#232635" vertical={false} />
              <XAxis
                dataKey="name"
                stroke="#64748B"
                fontSize={11}
                tickLine={false}
                interval={0}
                angle={-25}
                textAnchor="end"
              />
              <YAxis
                stroke="#64748B"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val) => `${val}h`}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const d = payload[0].payload;
                    return (
                      <div className="rounded-lg border border-border bg-[#181A24] p-3 shadow-lg">
                        <p className="text-xs font-bold text-white">{d.fullName}</p>
                        <p className="text-xs text-indigo-400 font-semibold mt-1">
                          {formatDuration(d.hours)}
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          {formatNumber(d.plays)} total plays
                        </p>
                        <div className="mt-2 flex gap-3 text-[11px] text-slate-400">
                          <span className="flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full bg-spotify" />
                            {d.spotifyPlays} Spotify
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full bg-youtube" />
                            {d.youtubePlays} YouTube
                          </span>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar dataKey="hours" fill="#6366F1" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="max-h-80 overflow-y-auto space-y-2 pr-2">
          {artists.map((item, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between rounded-lg border border-border/50 bg-[#161722] p-3 hover:border-slate-700 transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-6 w-6 items-center justify-center rounded bg-slate-800 text-xs font-semibold text-slate-300">
                  {idx + 1}
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">{item.artist}</p>
                  {item.genres && item.genres.length > 0 && (
                    <p className="text-[11px] text-slate-400">
                      {item.genres.slice(0, 3).join(", ")}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm font-bold text-indigo-400">{formatDuration(item.total_hours)}</p>
                <p className="text-[11px] text-slate-400">{formatNumber(item.play_count)} plays</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
