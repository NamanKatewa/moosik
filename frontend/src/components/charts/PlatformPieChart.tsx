"use client";

import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { SummaryStats } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface PlatformPieChartProps {
  stats: SummaryStats | null;
}

export default function PlatformPieChart({ stats }: PlatformPieChartProps) {
  if (!stats || (stats.spotify_hours === 0 && stats.youtube_hours === 0)) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-border bg-[#12131A] p-6 text-sm text-slate-500">
        No listening data available
      </div>
    );
  }

  const data = [
    {
      name: "Spotify",
      hours: stats.spotify_hours,
      plays: stats.spotify_plays,
      percent: stats.spotify_percent,
      color: "#1DB954",
    },
    {
      name: "YouTube Music",
      hours: stats.youtube_hours,
      plays: stats.youtube_plays,
      percent: stats.youtube_percent,
      color: "#FF0033",
    },
  ];

  return (
    <div className="rounded-xl border border-border bg-[#12131A] p-6 shadow-sm">
      <div className="mb-4">
        <h3 className="text-base font-semibold text-white">Platform Breakdown</h3>
        <p className="text-xs text-slate-400">Total listening time & play counts by service</p>
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              innerRadius={60}
              outerRadius={85}
              paddingAngle={4}
              dataKey="hours"
            >
              {data.map((entry, index) => (
                <Cell key={`cell-${index}`} fill={entry.color} stroke="#12131A" strokeWidth={2} />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const item = payload[0].payload;
                  return (
                    <div className="rounded-lg border border-border bg-[#181A24] p-3 shadow-lg">
                      <p className="text-xs font-semibold text-white">{item.name}</p>
                      <p className="text-xs text-slate-300">
                        {formatDuration(item.hours)} ({item.percent}%)
                      </p>
                      <p className="text-xs text-slate-500">{formatNumber(item.plays)} plays</p>
                    </div>
                  );
                }
                return null;
              }}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 border-t border-border/60 pt-4">
        <div className="flex items-center gap-2.5">
          <div className="h-3 w-3 rounded-full bg-spotify" />
          <div>
            <p className="text-xs font-semibold text-white">Spotify</p>
            <p className="text-xs text-slate-400">
              {formatDuration(stats.spotify_hours)} ({stats.spotify_percent}%)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="h-3 w-3 rounded-full bg-youtube" />
          <div>
            <p className="text-xs font-semibold text-white">YouTube Music</p>
            <p className="text-xs text-slate-400">
              {formatDuration(stats.youtube_hours)} ({stats.youtube_percent}%)
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
