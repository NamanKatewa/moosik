"use client";

import { SummaryStats } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface SonicMastheadProps {
  stats: SummaryStats | null;
  loading: boolean;
}

export default function SonicMasthead({ stats, loading }: SonicMastheadProps) {
  if (loading) {
    return (
      <div className="h-44 w-full rounded-2xl border border-chassis bg-surface p-6 animate-pulse" />
    );
  }

  if (!stats || stats.total_streams === 0) {
    return null;
  }

  const spotifyRatio = stats.total_playtime_hours > 0
    ? (stats.spotify_hours / stats.total_playtime_hours) * 100
    : 50;
  const ytRatio = 100 - spotifyRatio;

  // Format date range
  let dateRangeText = "Complete export archive";
  if (stats.earliest_stream && stats.latest_stream) {
    const start = new Date(stats.earliest_stream).toLocaleDateString(undefined, {
      month: "short",
      year: "numeric",
    });
    const end = new Date(stats.latest_stream).toLocaleDateString(undefined, {
      month: "short",
      year: "numeric",
    });
    dateRangeText = `${start} – ${end}`;
  }

  return (
    <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 shadow-sm">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
        {/* Left Section: Cumulative Playtime & Telemetry */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-mono text-xs text-slate-400 tracking-wide uppercase">
              {dateRangeText}
            </span>
          </div>

          <div>
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-4xl sm:text-6xl font-bold tracking-tight text-white">
                {stats.total_playtime_hours.toLocaleString(undefined, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
              </span>
              <span className="font-mono text-lg sm:text-xl text-slate-400">hours</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Equivalent to {formatNumber(Math.round(stats.total_playtime_minutes))} minutes of music playback
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-y-2 gap-x-6 pt-2 font-mono text-xs border-t border-chassis/60 text-slate-400">
            <div>
              <span className="text-white font-semibold">{formatNumber(stats.total_plays)}</span> plays
              <span className="text-slate-600 ml-1">(&ge;30s)</span>
            </div>
            <div className="h-3 w-px bg-chassis" />
            <div>
              <span className="text-white font-semibold">{formatNumber(stats.unique_artists)}</span> artists
            </div>
            <div className="h-3 w-px bg-chassis" />
            <div>
              <span className="text-white font-semibold">{formatNumber(stats.unique_tracks)}</span> unique songs
            </div>
          </div>
        </div>

        {/* Right Section: Platform Balance Rail */}
        <div className="lg:col-span-5 rounded-xl border border-chassis bg-surface-elevated p-5 space-y-4">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-400">Platform Balance</span>
            <span className="text-slate-500">
              {stats.spotify_hours >= stats.youtube_hours
                ? `${(stats.spotify_hours / (stats.youtube_hours || 1)).toFixed(1)}x Spotify dominant`
                : `${(stats.youtube_hours / (stats.spotify_hours || 1)).toFixed(1)}x YouTube dominant`}
            </span>
          </div>

          {/* Bi-Color Balance Rail */}
          <div className="h-3.5 w-full rounded-full bg-canvas border border-chassis overflow-hidden flex">
            <div
              style={{ width: `${spotifyRatio}%` }}
              className="bg-spotify transition-all duration-500 h-full"
              title={`Spotify: ${spotifyRatio.toFixed(1)}%`}
            />
            <div
              style={{ width: `${ytRatio}%` }}
              className="bg-youtube transition-all duration-500 h-full"
              title={`YouTube Music: ${ytRatio.toFixed(1)}%`}
            />
          </div>

          {/* Platform Readouts */}
          <div className="grid grid-cols-2 gap-4 pt-1 font-mono">
            <div className="flex items-start gap-2">
              <span className="mt-1 h-2 w-2 rounded-full bg-spotify shrink-0" />
              <div>
                <p className="text-xs font-semibold text-white">Spotify</p>
                <p className="text-sm font-bold text-slate-200">
                  {formatDuration(stats.spotify_hours)}
                </p>
                <p className="text-[11px] text-slate-500">
                  {stats.spotify_percent}% ({formatNumber(stats.spotify_plays)} plays)
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2">
              <span className="mt-1 h-2 w-2 rounded-full bg-youtube shrink-0" />
              <div>
                <p className="text-xs font-semibold text-white">YouTube Music</p>
                <p className="text-sm font-bold text-slate-200">
                  {formatDuration(stats.youtube_hours)}
                </p>
                <p className="text-[11px] text-slate-500">
                  {stats.youtube_percent}% ({formatNumber(stats.youtube_plays)} plays)
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
