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
import { DayOfWeekActivity, HourlyActivity } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface ListeningBehaviorChartProps {
  hourly: HourlyActivity[];
  dayOfWeek: DayOfWeekActivity[];
  timezone: string;
  loading: boolean;
}

export default function ListeningBehaviorChart({
  hourly,
  dayOfWeek,
  timezone,
  loading,
}: ListeningBehaviorChartProps) {
  const [tab, setTab] = useState<"hourly" | "daily">("hourly");

  if (loading) {
    return (
      <div className="h-80 rounded-xl border border-border bg-[#12131A] p-6 animate-pulse" />
    );
  }

  const hourData = hourly.map((h) => {
    const hourLabel =
      h.hour === 0
        ? "12 AM"
        : h.hour < 12
        ? `${h.hour} AM`
        : h.hour === 12
        ? "12 PM"
        : `${h.hour - 12} PM`;
    return {
      label: hourLabel,
      rawHour: h.hour,
      plays: h.plays,
      minutes: h.playtime_minutes,
    };
  });

  const dayData = dayOfWeek.map((d) => ({
    label: d.day_name.slice(0, 3),
    fullName: d.day_name,
    plays: d.plays,
    minutes: d.playtime_minutes,
  }));

  return (
    <div className="rounded-xl border border-border bg-[#12131A] p-6 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h3 className="text-base font-semibold text-white">Listening Behavior</h3>
          <p className="text-xs text-slate-400">Activity patterns aligned to {timezone}</p>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-[#090A0F] p-0.5">
          <button
            onClick={() => setTab("hourly")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              tab === "hourly" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Time of Day
          </button>
          <button
            onClick={() => setTab("daily")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              tab === "daily" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Day of Week
          </button>
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={tab === "hourly" ? hourData : dayData}
            margin={{ top: 10, right: 10, left: -20, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#232635" vertical={false} />
            <XAxis
              dataKey="label"
              stroke="#64748B"
              fontSize={11}
              tickLine={false}
              interval={tab === "hourly" ? 2 : 0}
            />
            <YAxis stroke="#64748B" fontSize={11} tickLine={false} axisLine={false} />
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const d = payload[0].payload;
                  return (
                    <div className="rounded-lg border border-border bg-[#181A24] p-3 shadow-lg">
                      <p className="text-xs font-bold text-white">
                        {d.fullName || d.label}
                      </p>
                      <p className="text-xs text-emerald-400 font-semibold mt-1">
                        {formatNumber(d.plays)} plays
                      </p>
                      <p className="text-xs text-slate-400">
                        {formatNumber(Math.round(d.minutes))} minutes listened
                      </p>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Bar dataKey="plays" fill="#10B981" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
