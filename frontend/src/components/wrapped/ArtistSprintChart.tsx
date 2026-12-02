"use client";

import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { WrappedArtistSprint } from "@/lib/api";

interface ArtistSprintChartProps {
  sprint: WrappedArtistSprint;
}

const SPRINT_COLORS = ["#FBBF24", "#818CF8", "#1DB954", "#FF1E44", "#38BDF8"];

export default function ArtistSprintChart({ sprint }: ArtistSprintChartProps) {
  const totalPoints = sprint.timeline.length;
  const [visibleMonths, setVisibleMonths] = useState<number>(totalPoints);
  const [animating, setAnimating] = useState<boolean>(false);

  useEffect(() => {
    setVisibleMonths(sprint.timeline.length);
    setAnimating(false);
  }, [sprint]);

  useEffect(() => {
    if (!animating) return;
    if (visibleMonths >= totalPoints) {
      setAnimating(false);
      return;
    }
    const timer = setTimeout(() => {
      setVisibleMonths((prev) => Math.min(totalPoints, prev + 1));
    }, 650);
    return () => clearTimeout(timer);
  }, [animating, visibleMonths, totalPoints]);

  if (!sprint.artists.length || !totalPoints) {
    return null;
  }

  const slicedTimeline = sprint.timeline.slice(0, Math.max(1, visibleMonths));
  const chartData = slicedTimeline.map((pt) => {
    const row: Record<string, string | number> = { month: pt.month };
    sprint.artists.forEach((a) => {
      row[a] = Math.round(pt.cumulative_minutes[a] ?? 0);
    });
    return row;
  });

  const latestPoint = slicedTimeline[slicedTimeline.length - 1];
  const sortedStandings = [...sprint.artists].sort(
    (a, b) => (latestPoint.cumulative_minutes[b] ?? 0) - (latestPoint.cumulative_minutes[a] ?? 0)
  );

  const startRace = () => {
    setVisibleMonths(1);
    setAnimating(true);
  };

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-chassis/60">
        <div>
          <h3 className="text-lg font-bold text-white tracking-tight">Top Artist Sprint</h3>
          <p className="text-xs text-slate-400">
            Cumulative listening minutes month by month as your top 5 raced for #1
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => (animating ? setAnimating(false) : startRace())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 transition-colors"
          >
            {animating ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause Race
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Replay Race
              </>
            )}
          </button>
          {visibleMonths < totalPoints && (
            <button
              onClick={() => {
                setAnimating(false);
                setVisibleMonths(totalPoints);
              }}
              title="Show full year"
              className="rounded-lg border border-chassis bg-surface-elevated p-1.5 text-slate-400 hover:text-white transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Month Scrub Pills */}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {sprint.timeline.map((pt, idx) => {
          const active = idx + 1 === visibleMonths;
          return (
            <button
              key={pt.month}
              onClick={() => {
                setAnimating(false);
                setVisibleMonths(idx + 1);
              }}
              className={`rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors ${
                active
                  ? "bg-white text-black font-bold"
                  : idx + 1 < visibleMonths
                  ? "bg-surface-elevated text-slate-300 border border-chassis hover:border-slate-500"
                  : "bg-canvas text-slate-600 border border-chassis/40 hover:text-slate-400"
              }`}
            >
              {pt.month}
            </button>
          );
        })}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 items-center">
        {/* Line Chart */}
        <div className="lg:col-span-8 h-[270px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 14, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#1F2330" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="month"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => `${v}m`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#101218",
                  borderColor: "#1F2330",
                  borderRadius: "10px",
                  fontSize: "12px",
                  fontFamily: "var(--font-mono)",
                }}
              />
              {sprint.artists.map((artist, idx) => (
                <Line
                  key={artist}
                  type="monotone"
                  dataKey={artist}
                  stroke={SPRINT_COLORS[idx % SPRINT_COLORS.length]}
                  strokeWidth={idx === 0 ? 3 : 2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Live Standings at selected month */}
        <div className="lg:col-span-4 space-y-2.5 rounded-xl border border-chassis bg-surface-elevated p-4">
          <div className="flex items-center justify-between text-xs font-mono text-slate-400 pb-2 border-b border-chassis/60">
            <span>Standings in {latestPoint.month}</span>
            <span>Cum. mins</span>
          </div>
          {sortedStandings.map((artist, sIdx) => {
            const origIdx = sprint.artists.indexOf(artist);
            const color = SPRINT_COLORS[origIdx % SPRINT_COLORS.length];
            const mins = Math.round(latestPoint.cumulative_minutes[artist] ?? 0);
            const mPlays = latestPoint.monthly_plays[artist] ?? 0;
            return (
              <div key={artist} className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-slate-500 w-4">{sIdx + 1}.</span>
                  <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                  <span className="truncate font-medium text-white">{artist}</span>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  <span className="text-slate-200 font-semibold">{mins.toLocaleString()}m</span>
                  <span className="text-slate-500 ml-1.5 text-[10px]">(+{mPlays})</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
