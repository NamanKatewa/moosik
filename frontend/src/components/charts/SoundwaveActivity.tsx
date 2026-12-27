"use client";

import { useState } from "react";
import { DayOfWeekActivity, HourlyActivity } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface SoundwaveActivityProps {
  hourly: HourlyActivity[];
  dayOfWeek: DayOfWeekActivity[];
  timezone: string;
  loading: boolean;
}

function formatHour(hour: number): string {
  if (hour === 0) return "12am";
  if (hour === 12) return "12pm";
  return hour < 12 ? `${hour}am` : `${hour - 12}pm`;
}

export default function SoundwaveActivity({
  hourly,
  dayOfWeek,
  timezone,
  loading,
}: SoundwaveActivityProps) {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  if (loading) {
    return <div className="h-72 rounded-xl bg-white/[0.04] animate-pulse" />;
  }

  const fullHours: HourlyActivity[] = Array.from({ length: 24 }, (_, hour) => {
    const found = hourly.find((h) => h.hour === hour);
    return found || { hour, plays: 0, playtime_minutes: 0 };
  });

  const maxHourPlays = Math.max(...fullHours.map((h) => h.plays), 1);
  const peakHourEntry = fullHours.reduce(
    (best, cur) => (cur.plays > best.plays ? cur : best),
    fullHours[0]
  );

  const activeHourEntry =
    hoveredHour !== null ? fullHours[hoveredHour] : peakHourEntry;

  const maxDayPlays = Math.max(...dayOfWeek.map((d) => d.plays), 1);
  const peakDay = dayOfWeek.reduce(
    (best, cur) => (cur.plays > best.plays ? cur : best),
    dayOfWeek[0] || { day_name: "", plays: 0, playtime_minutes: 0 }
  );

  // Radial 24-hour clock geometry
  const cx = 160;
  const cy = 160;
  const innerR = 64;
  const maxSpokeLen = 72;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
      {/* Left: 24-hour listening dial */}
      <div className="lg:col-span-6 flex flex-col sm:flex-row items-center gap-8">
        <div className="relative shrink-0">
          <svg
            viewBox="0 0 320 320"
            className="h-64 w-64 sm:h-72 sm:w-72"
            role="img"
            aria-label="24-hour listening clock"
          >
            {/* Subtle guide rings */}
            <circle
              cx={cx}
              cy={cy}
              r={innerR}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1"
            />
            <circle
              cx={cx}
              cy={cy}
              r={innerR + maxSpokeLen}
              fill="none"
              stroke="rgba(255,255,255,0.05)"
              strokeWidth="1"
              strokeDasharray="2 5"
            />

            {/* Cardinal clock labels */}
            {[
              { label: "12a", hour: 0 },
              { label: "6a", hour: 6 },
              { label: "12p", hour: 12 },
              { label: "6p", hour: 18 },
            ].map(({ label, hour }) => {
              const angle = ((hour / 24) * 360 - 90) * (Math.PI / 180);
              const lr = innerR + maxSpokeLen + 18;
              return (
                <text
                  key={label}
                  x={cx + Math.cos(angle) * lr}
                  y={cy + Math.sin(angle) * lr + 4}
                  textAnchor="middle"
                  className="fill-white/40 text-[10px] font-mono"
                >
                  {label}
                </text>
              );
            })}

            {/* 24 radial spokes */}
            {fullHours.map((h) => {
              const angle = ((h.hour / 24) * 360 - 90) * (Math.PI / 180);
              const ratio = h.plays / maxHourPlays;
              const spokeLen = Math.max(4, ratio * maxSpokeLen);
              const x1 = cx + Math.cos(angle) * innerR;
              const y1 = cy + Math.sin(angle) * innerR;
              const x2 = cx + Math.cos(angle) * (innerR + spokeLen);
              const y2 = cy + Math.sin(angle) * (innerR + spokeLen);

              const isPeak = h.hour === peakHourEntry.hour && h.plays > 0;
              const isHovered = hoveredHour === h.hour;
              const strokeOpacity = isHovered
                ? 1
                : isPeak
                ? 0.98
                : Math.max(0.16, 0.16 + ratio * 0.68);

              return (
                <g
                  key={h.hour}
                  onMouseEnter={() => setHoveredHour(h.hour)}
                  onMouseLeave={() => setHoveredHour(null)}
                  className="cursor-pointer"
                >
                  {/* Wider invisible hit target */}
                  <line
                    x1={x1}
                    y1={y1}
                    x2={cx + Math.cos(angle) * (innerR + maxSpokeLen + 8)}
                    y2={cy + Math.sin(angle) * (innerR + maxSpokeLen + 8)}
                    stroke="transparent"
                    strokeWidth="14"
                  />
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={`rgba(255,255,255,${strokeOpacity.toFixed(2)})`}
                    strokeWidth={isHovered || isPeak ? 8 : 6}
                    strokeLinecap="round"
                    className="transition-all duration-150"
                  />
                </g>
              );
            })}
          </svg>

          {/* Center live readout */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <p className="text-[10px] text-white/45">
              {hoveredHour !== null ? "Selected" : "Peak hour"}
            </p>
            <p className="mt-0.5 text-xl font-bold tracking-tight text-white tabular-nums">
              {formatHour(activeHourEntry.hour)}
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-white/60 tabular-nums">
              {formatNumber(activeHourEntry.plays)} plays
            </p>
          </div>
        </div>

        <div className="space-y-2 text-center sm:text-left">
          <h2 className="text-lg font-semibold text-white tracking-tight">When you listen</h2>
          <p className="text-xs leading-relaxed text-[#A3A3A3] max-w-[28ch]">
            Hover any hour around the dial to see how your day sounds. Mapped to {timezone}.
          </p>
        </div>
      </div>

      {/* Right: 7-day visual intensity bars */}
      <div className="lg:col-span-6 space-y-5">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-medium text-white">Across the week</h3>
          {peakDay?.day_name && peakDay.plays > 0 && (
            <p className="text-xs text-[#A3A3A3]">
              Loudest on <span className="text-white">{peakDay.day_name}</span>
            </p>
          )}
        </div>

        <div className="grid grid-cols-7 gap-2.5 items-end h-44 pt-4">
          {dayOfWeek.map((d) => {
            const ratio = d.plays / maxDayPlays;
            const heightPct = Math.max(8, Math.round(ratio * 100));
            const isPeak = d.day_name === peakDay.day_name && d.plays > 0;

            return (
              <div
                key={d.day_name}
                title={`${d.day_name}: ${formatNumber(d.plays)} plays (${Math.round(
                  d.playtime_minutes
                )} mins)`}
                className="group flex flex-col items-center justify-end gap-2.5 h-full"
              >
                <span className="text-[10px] font-mono text-white/50 opacity-0 group-hover:opacity-100 tabular-nums transition-opacity">
                  {formatNumber(d.plays)}
                </span>
                <div className="w-full flex-1 flex items-end">
                  <div
                    style={{ height: `${heightPct}%` }}
                    className={`w-full rounded-lg transition-all duration-300 ${
                      isPeak
                        ? "bg-white"
                        : ratio > 0.55
                        ? "bg-white/60 group-hover:bg-white/80"
                        : "bg-white/22 group-hover:bg-white/45"
                    }`}
                  />
                </div>
                <span
                  className={`text-[11px] font-medium ${
                    isPeak ? "text-white" : "text-[#737373] group-hover:text-white/80"
                  }`}
                >
                  {d.day_name.slice(0, 3)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
