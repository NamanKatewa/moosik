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
  Cell,
} from "recharts";
import { DayOfWeekActivity, HourlyActivity } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface SoundwaveActivityProps {
  hourly: HourlyActivity[];
  dayOfWeek: DayOfWeekActivity[];
  timezone: string;
  loading: boolean;
}

export default function SoundwaveActivity({
  hourly,
  dayOfWeek,
  timezone,
  loading,
}: SoundwaveActivityProps) {
  const [mode, setMode] = useState<"24h" | "weekly">("24h");

  if (loading) {
    return (
      <div className="h-72 rounded-2xl border border-chassis bg-surface p-6 animate-pulse" />
    );
  }

  const hourData = hourly.map((h) => {
    const label =
      h.hour === 0
        ? "12a"
        : h.hour < 12
        ? `${h.hour}a`
        : h.hour === 12
        ? "12p"
        : `${h.hour - 12}p`;
    return {
      label,
      rawHour: h.hour,
      plays: h.plays,
      minutes: Math.round(h.playtime_minutes),
    };
  });

  const dayData = dayOfWeek.map((d) => ({
    label: d.day_name.slice(0, 3),
    fullName: d.day_name,
    plays: d.plays,
    minutes: Math.round(d.playtime_minutes),
  }));

  const maxHourPlays = Math.max(...hourData.map((d) => d.plays), 1);
  const maxDayPlays = Math.max(...dayData.map((d) => d.plays), 1);

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Listening Rhythm</h2>
          <p className="text-xs text-slate-400">Activity mapped to {timezone}</p>
        </div>

        {/* Switcher */}
        <div className="inline-flex rounded-lg border border-chassis bg-surface-elevated p-0.5">
          <button
            onClick={() => setMode("24h")}
            className={`rounded-md px-2.5 py-1 text-xs font-mono transition-colors ${
              mode === "24h"
                ? "bg-slate-800 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            24h Wave
          </button>
          <button
            onClick={() => setMode("weekly")}
            className={`rounded-md px-2.5 py-1 text-xs font-mono transition-colors ${
              mode === "weekly"
                ? "bg-slate-800 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            7-Day
          </button>
        </div>
      </div>

      {/* Chart */}
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={mode === "24h" ? hourData : dayData}
            margin={{ top: 10, right: 10, left: -25, bottom: 0 }}
          >
            <CartesianGrid strokeDasharray="2 2" stroke="#1F2330" vertical={false} />
            <XAxis
              dataKey="label"
              stroke="#64748B"
              fontSize={10}
              fontFamily="var(--font-mono)"
              tickLine={false}
              interval={mode === "24h" ? 2 : 0}
            />
            <YAxis
              stroke="#64748B"
              fontSize={10}
              fontFamily="var(--font-mono)"
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const d = payload[0].payload;
                  return (
                    <div className="rounded-lg border border-chassis bg-surface-elevated p-3 shadow-xl font-mono text-xs">
                      <p className="font-bold text-white">{d.fullName || d.label}</p>
                      <p className="text-emerald-400 font-semibold mt-1">
                        {formatNumber(d.plays)} plays
                      </p>
                      <p className="text-slate-400">{formatNumber(d.minutes)} mins listened</p>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Bar dataKey="plays" radius={[3, 3, 0, 0]}>
              {(mode === "24h" ? hourData : dayData).map((entry, index) => {
                const max = mode === "24h" ? maxHourPlays : maxDayPlays;
                const ratio = entry.plays / max;
                const fill =
                  ratio > 0.75
                    ? "#10B981"
                    : ratio > 0.4
                    ? "#059669"
                    : "#047857";
                return <Cell key={`cell-${index}`} fill={fill} />;
              })}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
