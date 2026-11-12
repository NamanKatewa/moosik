"use client";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { TopGenreItem } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface TopGenresChartProps {
  genres: TopGenreItem[];
  loading: boolean;
}

export default function TopGenresChart({ genres, loading }: TopGenresChartProps) {
  if (loading) {
    return (
      <div className="h-80 rounded-xl border border-border bg-[#12131A] p-6 animate-pulse" />
    );
  }

  if (!genres.length) {
    return (
      <div className="flex h-80 flex-col items-center justify-center rounded-xl border border-border bg-[#12131A] p-6 text-center text-sm text-slate-500">
        <p>No genres enriched yet.</p>
        <p className="mt-1 text-xs text-slate-600">
          MusicBrainz background sync populates genres for your top artists automatically.
        </p>
      </div>
    );
  }

  const chartData = genres.slice(0, 10).map((g) => ({
    name: g.genre,
    plays: g.play_count,
    artists: g.artist_count,
  }));

  return (
    <div className="rounded-xl border border-border bg-[#12131A] p-6 shadow-sm">
      <div className="mb-4">
        <h3 className="text-base font-semibold text-white">Top Genres</h3>
        <p className="text-xs text-slate-400">Enriched via MusicBrainz for your top artists</p>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            layout="vertical"
            data={chartData}
            margin={{ top: 5, right: 30, left: 40, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#232635" horizontal={false} />
            <XAxis type="number" stroke="#64748B" fontSize={11} tickLine={false} />
            <YAxis
              dataKey="name"
              type="category"
              stroke="#94A3B8"
              fontSize={11}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const d = payload[0].payload;
                  return (
                    <div className="rounded-lg border border-border bg-[#181A24] p-3 shadow-lg">
                      <p className="text-xs font-bold text-white">{d.name}</p>
                      <p className="text-xs text-purple-400 font-semibold mt-1">
                        {formatNumber(d.plays)} streams
                      </p>
                      <p className="text-xs text-slate-400">
                        {d.artists} artist{d.artists === 1 ? "" : "s"}
                      </p>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Bar dataKey="plays" fill="#A855F7" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
