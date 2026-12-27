"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceDot,
} from "recharts";
import { TrendItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface PlatformTimelineProps {
  trends: TrendItem[];
  loading: boolean;
  timeframe?: string;
}

const MONTH_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatPeriodLabel(period: string, short: boolean = false): string {
  const ym = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (ym) {
    const year = ym[1];
    const idx = Number(ym[2]) - 1;
    if (idx >= 0 && idx < 12) {
      return short ? `${MONTH_SHORT[idx]} '${year.slice(2)}` : `${MONTH_FULL[idx]} ${year}`;
    }
  }
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period.trim());
  if (ymd) {
    const idx = Number(ymd[2]) - 1;
    const day = Number(ymd[3]);
    if (idx >= 0 && idx < 12) {
      return short ? `${MONTH_SHORT[idx]} ${day}` : `${MONTH_FULL[idx]} ${day}, ${ymd[1]}`;
    }
  }
  return period;
}

export default function PlatformTimeline({
  trends,
  loading,
  timeframe = "all",
}: PlatformTimelineProps) {
  if (loading) {
    return <div className="h-64 rounded-xl bg-white/[0.04] animate-pulse" />;
  }

  if (!trends.length) {
    return (
      <div className="flex h-64 items-center justify-center text-xs text-[#737373]">
        No listening history available yet.
      </div>
    );
  }

  const isFourWeeks = timeframe === "4w";
  const showPeakCallout = !isFourWeeks && trends.length >= 2;

  const peakMonth = trends.reduce(
    (best, cur) => (cur.total_hours > best.total_hours ? cur : best),
    trends[0]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Over time</h2>
          <p className="text-xs text-[#A3A3A3]">
            {isFourWeeks ? "Recent listening hours" : "Monthly listening hours"}
          </p>
        </div>

        {showPeakCallout && peakMonth && (
          <p className="text-xs text-[#A3A3A3]">
            Peak: <span className="text-white">{formatPeriodLabel(peakMonth.period, false)}</span>{" "}
            <span className="text-white/70 tabular-nums">
              ({formatDuration(peakMonth.total_hours)})
            </span>
          </p>
        )}
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={trends} margin={{ top: 16, right: 12, left: -24, bottom: 0 }}>
            <defs>
              <linearGradient id="totalListeningGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.3} />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="2 4" stroke="rgba(255,255,255,0.08)" vertical={false} />
            <XAxis
              dataKey="period"
              stroke="#737373"
              fontSize={10}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => formatPeriodLabel(String(v), true)}
            />
            <YAxis
              stroke="#737373"
              fontSize={10}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => `${v}h`}
            />
            <Tooltip
              cursor={{ stroke: "rgba(255,255,255,0.22)", strokeWidth: 1 }}
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const d = payload[0].payload as TrendItem;
                  const totalPlays = (d.spotify_plays || 0) + (d.youtube_plays || 0);
                  return (
                    <div className="rounded-lg border border-white/15 bg-[#121212]/95 backdrop-blur-md px-3 py-2.5 shadow-2xl text-xs">
                      <p className="font-semibold text-white">
                        {formatPeriodLabel(d.period, false)}
                      </p>
                      <p className="mt-1 text-[#F1F1F1] tabular-nums">
                        {formatDuration(d.total_hours)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#A3A3A3] tabular-nums">
                        {formatNumber(totalPlays)} plays
                      </p>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Area
              type="monotone"
              dataKey="total_hours"
              stroke="#FFFFFF"
              strokeWidth={1.75}
              fillOpacity={1}
              fill="url(#totalListeningGrad)"
            />
            {showPeakCallout && peakMonth && (
              <ReferenceDot
                x={peakMonth.period}
                y={peakMonth.total_hours}
                r={4}
                fill="#FFFFFF"
                stroke="#030303"
                strokeWidth={2}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
