"use client";

import { Clock, Play, Users, Music, Radio } from "lucide-react";
import { SummaryStats } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface StatCardsProps {
  stats: SummaryStats | null;
  loading: boolean;
}

export default function StatCards({ stats, loading }: StatCardsProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-28 rounded-xl border border-border bg-[#12131A] p-5 animate-pulse"
          />
        ))}
      </div>
    );
  }

  const items = [
    {
      title: "Total Listening Time",
      value: stats ? formatDuration(stats.total_playtime_hours) : "0h",
      subtext: stats ? `${formatNumber(Math.round(stats.total_playtime_minutes))} total minutes` : "0 minutes",
      icon: Clock,
      color: "text-indigo-400",
      bgColor: "bg-indigo-500/10",
    },
    {
      title: "Plays & Streams",
      value: stats ? formatNumber(stats.total_plays) : "0",
      subtext: stats ? `${formatNumber(stats.total_streams)} total logged rows` : "0 streams",
      icon: Play,
      color: "text-emerald-400",
      bgColor: "bg-emerald-500/10",
    },
    {
      title: "Music Variety",
      value: stats ? `${formatNumber(stats.unique_artists)} Artists` : "0",
      subtext: stats ? `Across ${formatNumber(stats.unique_tracks)} unique songs` : "0 tracks",
      icon: Users,
      color: "text-purple-400",
      bgColor: "bg-purple-500/10",
    },
    {
      title: "Platform Split",
      value: stats ? `${stats.spotify_percent}% Spotify` : "0%",
      subtext: stats ? `${stats.youtube_percent}% YouTube Music` : "0%",
      icon: Radio,
      color: "text-rose-400",
      bgColor: "bg-rose-500/10",
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item, idx) => {
        const Icon = item.icon;
        return (
          <div
            key={idx}
            className="flex items-start justify-between rounded-xl border border-border bg-[#12131A] p-5 shadow-sm hover:border-slate-700 transition-colors"
          >
            <div>
              <p className="text-xs font-medium text-slate-400">{item.title}</p>
              <h3 className="mt-1 text-2xl font-bold tracking-tight text-white">{item.value}</h3>
              <p className="mt-1 text-xs text-slate-500">{item.subtext}</p>
            </div>
            <div className={`rounded-lg p-2.5 ${item.bgColor}`}>
              <Icon className={`h-5 w-5 ${item.color}`} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
