"use client";

import { useEffect, useState } from "react";
import {
  BehaviorResponse,
  getBehaviorStats,
  getSummaryStats,
  getTopArtists,
  getTopGenres,
  getTopTracks,
  getTrends,
  SummaryStats,
  TopArtistItem,
  TopGenreItem,
  TopTrackItem,
  TrendItem,
} from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";
import PlatformTimeline from "@/components/charts/PlatformTimeline";
import SoundwaveActivity from "@/components/charts/SoundwaveActivity";
import TopArtistsCrate from "@/components/charts/TopArtistsCrate";
import GenreFrequencies from "@/components/charts/GenreFrequencies";
import StudioTracklist from "@/components/charts/StudioTracklist";

const TIMEFRAMES = [
  { label: "4 Weeks", value: "4w" },
  { label: "6 Months", value: "6m" },
  { label: "1 Year", value: "1y" },
  { label: "All Time", value: "all" },
];

export default function StatsPanel() {
  const [timeframe, setTimeframe] = useState("all");
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<SummaryStats | null>(null);
  const [artists, setArtists] = useState<TopArtistItem[]>([]);
  const [tracks, setTracks] = useState<TopTrackItem[]>([]);
  const [genres, setGenres] = useState<TopGenreItem[]>([]);
  const [behavior, setBehavior] = useState<BehaviorResponse | null>(null);
  const [trends, setTrends] = useState<TrendItem[]>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      getSummaryStats(timeframe),
      getTopArtists(timeframe, 50),
      getTopTracks(timeframe, 50),
      getTopGenres(timeframe, 20),
      getBehaviorStats(timeframe),
      getTrends(timeframe),
    ])
      .then(([sum, art, trk, gen, beh, trd]) => {
        if (!active) return;
        setSummary(sum);
        setArtists(art);
        setTracks(trk);
        setGenres(gen);
        setBehavior(beh);
        setTrends(trd);
      })
      .catch((err) => console.error("Stats fetch error:", err))
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [timeframe]);

  return (
    <div className="space-y-6">
      {/* Header & Timeframe */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Listening stats</h2>
          <p className="text-xs text-[#AAAAAA]">
            Combined history from Spotify exports, Google Takeout, and live moosik plays
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-white/10 bg-[#0F0F0F] p-1">
          {TIMEFRAMES.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setTimeframe(opt.value)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                timeframe === opt.value
                  ? "bg-white text-[#030303]"
                  : "text-[#AAAAAA] hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Flat 4-metric strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/10 rounded-xl border border-white/10 bg-[#0F0F0F]">
        <div className="p-4">
          <p className="text-xs text-[#AAAAAA]">Listening time</p>
          <p className="mt-1 text-xl font-semibold text-white tabular-nums">
            {loading || !summary ? "—" : formatDuration(summary.total_playtime_hours)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#717171] tabular-nums">
            {summary ? `${formatNumber(Math.round(summary.total_playtime_minutes))} mins` : ""}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#AAAAAA]">Qualified plays</p>
          <p className="mt-1 text-xl font-semibold text-white tabular-nums">
            {loading || !summary ? "—" : formatNumber(summary.total_plays)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#717171] tabular-nums">
            {summary ? `${formatNumber(summary.total_streams)} logged rows` : ""}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#AAAAAA]">Unique artists</p>
          <p className="mt-1 text-xl font-semibold text-white tabular-nums">
            {loading || !summary ? "—" : formatNumber(summary.unique_artists)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#717171] tabular-nums">
            {summary ? `${formatNumber(summary.unique_tracks)} tracks` : ""}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-[#AAAAAA]">Platform split</p>
          <p className="mt-1 text-xl font-semibold text-white tabular-nums">
            {loading || !summary ? "—" : `${summary.spotify_percent}% / ${summary.youtube_percent}%`}
          </p>
          <p className="mt-0.5 text-[11px] text-[#717171]">Spotify / YouTube Music</p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <PlatformTimeline trends={trends} loading={loading} />
        <SoundwaveActivity
          hourly={behavior?.hourly || []}
          dayOfWeek={behavior?.day_of_week || []}
          timezone={Intl.DateTimeFormat().resolvedOptions().timeZone || "local"}
          loading={loading}
        />
      </div>

      {/* Artists & Tracks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <TopArtistsCrate artists={artists} loading={loading} />
        <StudioTracklist tracks={tracks} loading={loading} />
      </div>

      <GenreFrequencies genres={genres} loading={loading} />
    </div>
  );
}
