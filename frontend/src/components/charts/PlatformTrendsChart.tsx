"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { TrendItem } from "@/lib/api";
import { formatDuration } from "@/lib/utils";

interface PlatformTrendsChartProps {
  trends: TrendItem[];
  loading: boolean;
}

export default function PlatformTrendsChart({ trends, loading }: PlatformTrendsChartProps) {
  if (loading) {
    return (
      <div className="h-80 rounded-xl border border-border bg-[#12131A] p-6 animate-pulse" />
    );
  }

  if (!trends.length) {
    return (
      <div className="flex h-80 items-center justify-center rounded-xl border border-border bg-[#12131A] p-6 text-sm text-slate-500">
        No monthly trends available yet.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-[#12131A] p-6 shadow-sm">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h3 className="text-base font-semibold text-white">Listening Trends Over Time</h3>
          <p className="text-xs text-slate-400">Monthly hours split between Spotify and YouTube Music</p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-spotify" /> Spotify
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-youtube" /> YouTube Music
          </span>
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={trends} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
            <defs>
              <linearGradient id="spotifyGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#1DB954" stopOpacity={0.4} />
                <stop offset="95%" stopColor="#1DB954" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="youtubeGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#FF0033" stopOpacity={0.4} />
                <stop offset="95%" stopColor="#FF0033" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#232635" vertical={false} />
            <XAxis dataKey="period" stroke="#64748B" fontSize={11} tickLine={false} />
            <YAxis
              stroke="#64748B"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => `${v}h`}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const d = payload[0].payload as TrendItem;
                  return (
                    <div className="rounded-lg border border-border bg-[#181A24] p-3 shadow-lg">
                      <p className="text-xs font-bold text-white">{d.period}</p>
                      <p className="text-xs text-slate-300 mt-1">
                        Total: {formatDuration(d.total_hours)}
                      </p>
                      <div className="mt-2 space-y-1 text-[11px]">
                        <p className="text-[#1DB954]">
                          Spotify: {formatDuration(d.spotify_hours)} ({d.spotify_plays} plays)
                        </p>
                        <p className="text-[#FF0033]">
                          YouTube: {formatDuration(d.youtube_hours)} ({d.youtube_plays} plays)
                        </p>
                      </div>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Area
              type="monotone"
              dataKey="spotify_hours"
              stroke="#1DB954"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#spotifyGrad)"
            />
            <Area
              type="monotone"
              dataKey="youtube_hours"
              stroke="#FF0033"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#youtubeGrad)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
