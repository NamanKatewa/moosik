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

interface PlatformTimelineProps {
  trends: TrendItem[];
  loading: boolean;
}

export default function PlatformTimeline({ trends, loading }: PlatformTimelineProps) {
  if (loading) {
    return (
      <div className="h-72 rounded-2xl border border-chassis bg-surface p-6 animate-pulse" />
    );
  }

  if (!trends.length) {
    return (
      <div className="flex h-72 items-center justify-center rounded-2xl border border-chassis bg-surface p-6 text-xs text-slate-500 font-mono">
        No monthly timeline history available.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-sm">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Timeline Trends</h2>
          <p className="text-xs text-slate-400">Monthly listening hours split across platforms</p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono">
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="h-2 w-2 rounded-full bg-spotify" /> Spotify
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="h-2 w-2 rounded-full bg-youtube" /> YouTube Music
          </span>
        </div>
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={trends} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
            <defs>
              <linearGradient id="spGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#1DB954" stopOpacity={0.35} />
                <stop offset="95%" stopColor="#1DB954" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="ytGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#FF1E44" stopOpacity={0.35} />
                <stop offset="95%" stopColor="#FF1E44" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="2 2" stroke="#1F2330" vertical={false} />
            <XAxis
              dataKey="period"
              stroke="#64748B"
              fontSize={10}
              fontFamily="var(--font-mono)"
              tickLine={false}
            />
            <YAxis
              stroke="#64748B"
              fontSize={10}
              fontFamily="var(--font-mono)"
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => `${v}h`}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const d = payload[0].payload as TrendItem;
                  return (
                    <div className="rounded-lg border border-chassis bg-surface-elevated p-3 shadow-xl font-mono text-xs">
                      <p className="font-bold text-white">{d.period}</p>
                      <p className="text-slate-300 mt-1 font-semibold">
                        Total: {formatDuration(d.total_hours)}
                      </p>
                      <div className="mt-2 space-y-1 text-[11px]">
                        <p className="text-spotify">
                          Spotify: {formatDuration(d.spotify_hours)} ({d.spotify_plays} plays)
                        </p>
                        <p className="text-youtube">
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
              fill="url(#spGrad)"
            />
            <Area
              type="monotone"
              dataKey="youtube_hours"
              stroke="#FF1E44"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#ytGrad)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
