"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { UploadCloud, RefreshCw, Radio } from "lucide-react";
import SonicMasthead from "@/components/dashboard/SonicMasthead";
import TimeframeSelector from "@/components/dashboard/TimeframeSelector";
import TopArtistsCrate from "@/components/charts/TopArtistsCrate";
import StudioTracklist from "@/components/charts/StudioTracklist";
import SoundwaveActivity from "@/components/charts/SoundwaveActivity";
import GenreFrequencies from "@/components/charts/GenreFrequencies";
import PlatformTimeline from "@/components/charts/PlatformTimeline";
import {
  BehaviorResponse,
  SummaryStats,
  TopArtistItem,
  TopGenreItem,
  TopTrackItem,
  TrendItem,
  getBehaviorStats,
  getSummaryStats,
  getTopArtists,
  getTopGenres,
  getTopTracks,
  getTrends,
} from "@/lib/api";

export default function DashboardPage() {
  const [timeframe, setTimeframe] = useState<string>("all");
  const [loading, setLoading] = useState<boolean>(true);
  const [stats, setStats] = useState<SummaryStats | null>(null);
  const [topArtists, setTopArtists] = useState<TopArtistItem[]>([]);
  const [topTracks, setTopTracks] = useState<TopTrackItem[]>([]);
  const [topGenres, setTopGenres] = useState<TopGenreItem[]>([]);
  const [behavior, setBehavior] = useState<BehaviorResponse>({
    hourly: [],
    day_of_week: [],
    timezone: "Asia/Kolkata",
  });
  const [trends, setTrends] = useState<TrendItem[]>([]);

  const loadData = async (tf: string) => {
    setLoading(true);
    try {
      const [s, a, t, g, b, tr] = await Promise.all([
        getSummaryStats(tf),
        getTopArtists(tf, 50),
        getTopTracks(tf, 50),
        getTopGenres(tf, 20),
        getBehaviorStats(tf, "Asia/Kolkata"),
        getTrends(tf),
      ]);
      setStats(s);
      setTopArtists(a);
      setTopTracks(t);
      setTopGenres(g);
      setBehavior(b);
      setTrends(tr);
    } catch (err) {
      console.error("Failed to load dashboard data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(timeframe);
  }, [timeframe]);

  const isEmpty = stats && stats.total_streams === 0;

  return (
    <div className="space-y-8">
      {/* Studio Header & Console Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-indigo-500 animate-pulse" />
            <span className="font-mono text-xs uppercase tracking-wider text-slate-400">
              Live Studio Session
            </span>
          </div>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Music Telemetry
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <TimeframeSelector current={timeframe} onChange={setTimeframe} />
          <button
            onClick={() => loadData(timeframe)}
            title="Refresh analytics"
            className="rounded-lg border border-chassis bg-surface p-2 text-slate-400 hover:text-white transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Hero: The Sonic Masthead */}
      <SonicMasthead stats={stats} loading={loading} />

      {/* Empty State Banner if no data ingested yet */}
      {isEmpty && !loading && (
        <div className="rounded-2xl border border-dashed border-chassis bg-surface/50 p-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
            <Radio className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-white">No listening telemetry found</h2>
          <p className="mt-2 max-w-md mx-auto text-xs text-slate-400 leading-relaxed font-mono">
            Feed your Spotify export JSONs or Google Takeout watch-history to generate your unified cross-platform soundboard.
          </p>
          <div className="mt-6">
            <Link
              href="/upload"
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md hover:bg-indigo-500 transition-colors font-mono"
            >
              <UploadCloud className="h-4 w-4" />
              Open Import Bay
            </Link>
          </div>
        </div>
      )}

      {/* Main Studio Two-Column Grid */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        {/* Left Column: Artists & Tracks (7 of 12 cols) */}
        <div className="lg:col-span-7 space-y-8">
          <TopArtistsCrate artists={topArtists} loading={loading} />
          <StudioTracklist tracks={topTracks} loading={loading} />
        </div>

        {/* Right Column: Telemetry Visualizers (5 of 12 cols) */}
        <div className="lg:col-span-5 space-y-8">
          <SoundwaveActivity
            hourly={behavior.hourly}
            dayOfWeek={behavior.day_of_week}
            timezone={behavior.timezone}
            loading={loading}
          />
          <GenreFrequencies genres={topGenres} loading={loading} />
          <PlatformTimeline trends={trends} loading={loading} />
        </div>
      </div>
    </div>
  );
}
