"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Compass,
  Disc3,
  Flame,
  HelpCircle,
  Loader2,
  MapPin,
  Music2,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { exportWrappedPlaylist, getArtworkSrc, WrappedResponse } from "@/lib/api";
import { formatNumber } from "@/lib/utils";
import ArtistTradingCard from "@/components/wrapped/ArtistTradingCard";
import ArtistSprintChart from "@/components/wrapped/ArtistSprintChart";
import ListeningReceipt from "@/components/wrapped/ListeningReceipt";

export interface ActiveAudioSample {
  title: string;
  subtitle: string;
  previewUrl: string;
  artworkUrl?: string;
  badge?: string;
}

interface WrappedDossierProps {
  data: WrappedResponse;
  activeSample: ActiveAudioSample | null;
  onPlaySample: (sample: ActiveAudioSample) => void;
  onRegenerateAi: () => void;
  aiRefreshing: boolean;
  onSelectYear: (year: number) => void;
}

export default function WrappedDossier({
  data,
  activeSample,
  onPlaySample,
  onRegenerateAi,
  aiRefreshing,
  onSelectYear,
}: WrappedDossierProps) {
  const [quizGuess, setQuizGuess] = useState<string | null>(null);
  const [ageRevealed, setAgeRevealed] = useState(false);
  const [ageGuessInput, setAgeGuessInput] = useState("");
  const [showAllAlbums, setShowAllAlbums] = useState(false);

  const [playlistTitle, setPlaylistTitle] = useState(`moosik Wrapped ${data.year} · Top 25`);
  const [privacyStatus, setPrivacyStatus] = useState<"PRIVATE" | "UNLISTED" | "PUBLIC">("PRIVATE");
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{
    ok: boolean;
    message: string;
    playlistId?: string;
  } | null>(null);

  const handleExport = async () => {
    setExporting(true);
    setExportResult(null);
    try {
      const res = await exportWrappedPlaylist(data.year, playlistTitle.trim() || undefined, 25, privacyStatus);
      setExportResult({
        ok: res.success,
        message: res.message,
        playlistId: res.playlist_id,
      });
    } catch (err) {
      setExportResult({
        ok: false,
        message: err instanceof Error ? err.message : "Playlist export failed",
      });
    } finally {
      setExporting(false);
    }
  };

  const leadArtist = data.top_artists[0];
  const supportingArtists = data.top_artists.slice(1);
  const displayedAlbums = showAllAlbums ? data.top_albums : data.top_albums.slice(0, 6);

  return (
    <div className="space-y-10">
      {/* 1. Freshness & Coverage Strip */}
      {data.freshness.is_partial_year && data.freshness.gap_note && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              {data.freshness.gap_note} Enriched artwork & release years loaded for{" "}
              <span className="font-mono font-semibold text-white">
                {data.freshness.enriched_tracks_count}/{data.freshness.total_top_tracks_considered}
              </span>{" "}
              top tracks.
            </span>
          </div>
          <span className="font-mono text-[11px] text-amber-300/90 shrink-0">
            SPT {data.freshness.spotify_hours}h · YTM {data.freshness.youtube_hours}h
          </span>
        </div>
      )}

      {/* 2. Headline Summary Strip */}
      <section className="rounded-2xl border border-chassis bg-surface p-6 sm:p-7">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight leading-tight">
              {data.ai_persona.year_headline}
            </h2>
            <p className="text-sm text-slate-400">
              Merged telemetry across {formatNumber(data.freshness.qualified_plays)} qualified plays (
              {formatNumber(data.freshness.total_streams)} raw streams) in {data.year}.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono shrink-0">
            <div className="rounded-xl border border-chassis bg-surface-elevated px-4 py-3">
              <p className="text-[11px] text-slate-500">Hours</p>
              <p className="mt-0.5 text-lg font-bold text-white tabular-nums">
                {data.freshness.total_hours.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-chassis bg-surface-elevated px-4 py-3">
              <p className="text-[11px] text-slate-500">Minutes</p>
              <p className="mt-0.5 text-lg font-bold text-white tabular-nums">
                {Math.round(data.freshness.total_minutes).toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-chassis bg-surface-elevated px-4 py-3">
              <p className="text-[11px] text-slate-500">Artists</p>
              <p className="mt-0.5 text-lg font-bold text-white tabular-nums">
                {data.freshness.unique_artists.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-chassis bg-surface-elevated px-4 py-3">
              <p className="text-[11px] text-slate-500">Tracks</p>
              <p className="mt-0.5 text-lg font-bold text-white tabular-nums">
                {data.freshness.unique_tracks.toLocaleString()}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Asymmetric Opening Pair: Intro Track (5 cols) + Top Song Quiz (7 cols) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {data.intro_track && (
          <div className="lg:col-span-5 rounded-2xl border border-chassis bg-surface p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 pb-4 border-b border-chassis/60">
                <h3 className="text-base font-bold text-white">Year Opener</h3>
                <span className="font-mono text-xs text-slate-400">
                  {new Date(data.intro_track.played_at).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              </div>

              <div className="mt-5 flex items-center gap-4">
                <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-chassis bg-surface-elevated">
                  {data.intro_track.artwork_url ? (
                    <img
                      src={getArtworkSrc(data.intro_track.artwork_url, { size: 240 })}
                      alt={data.intro_track.track}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-500">
                      <Disc3 className="h-8 w-8" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-bold text-white">{data.intro_track.track}</p>
                  <p className="truncate text-sm text-slate-300">{data.intro_track.artist}</p>
                  {data.intro_track.album && (
                    <p className="truncate text-xs text-slate-500 mt-0.5">{data.intro_track.album}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-chassis/60 flex items-center justify-between gap-3">
              <span
                className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                  data.intro_track.platform === "spotify"
                    ? "bg-spotify/15 text-spotify"
                    : "bg-youtube/15 text-youtube"
                }`}
              >
                {data.intro_track.platform === "spotify" ? "Spotify" : "YouTube Music"}
              </span>

              <button
                onClick={() =>
                  onPlaySample({
                    title: data.intro_track!.track,
                    subtitle: data.intro_track!.artist,
                    previewUrl: data.intro_track!.preview_url || "",
                    artworkUrl: data.intro_track!.artwork_url,
                    badge: "Opener",
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-white hover:border-white/30 transition-colors"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Play
              </button>
            </div>
          </div>
        )}

        {/* Top Song Quiz */}
        <div
          className={`${
            data.intro_track ? "lg:col-span-7" : "lg:col-span-12"
          } rounded-2xl border border-chassis bg-surface p-6`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-chassis/60">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-amber-400" />
              <h3 className="text-base font-bold text-white">Top Song Quiz</h3>
            </div>
            {quizGuess ? (
              <button
                onClick={() => setQuizGuess(null)}
                className="font-mono text-xs text-slate-400 hover:text-white transition-colors"
              >
                Reset quiz
              </button>
            ) : (
              <button
                onClick={() => setQuizGuess("__REVEALED__")}
                className="font-mono text-xs text-indigo-300 hover:text-indigo-200 transition-colors"
              >
                Reveal winner
              </button>
            )}
          </div>

          <p className="mt-3 text-xs text-slate-400">
            Tap your guess among the top 5 tracks of {data.year} to unlock counts.
          </p>

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {data.top_song_quiz.options.map((opt) => {
              const isWinner =
                opt.track === data.top_song_quiz.winner_track &&
                opt.artist === data.top_song_quiz.winner_artist;
              const picked = quizGuess === `${opt.track}::${opt.artist}`;
              const revealed = quizGuess !== null;

              return (
                <button
                  key={`${opt.track}-${opt.artist}`}
                  onClick={() => setQuizGuess(`${opt.track}::${opt.artist}`)}
                  disabled={revealed}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                    revealed && isWinner
                      ? "border-amber-400/60 bg-amber-400/10"
                      : revealed && picked && !isWinner
                      ? "border-rose-500/60 bg-rose-500/10"
                      : "border-chassis bg-surface-elevated hover:border-slate-500"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">{opt.track}</p>
                    <p className="truncate text-xs text-slate-400">{opt.artist}</p>
                  </div>

                  {revealed ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-xs font-bold text-slate-200 tabular-nums">
                        {opt.play_count}x
                      </span>
                      {isWinner ? (
                        <CheckCircle2 className="h-4 w-4 text-amber-400" />
                      ) : picked ? (
                        <XCircle className="h-4 w-4 text-rose-400" />
                      ) : null}
                    </div>
                  ) : (
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">Pick</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. Top 3 Song Journey */}
      {data.top_songs_journey.length > 0 && (
        <section className="rounded-2xl border border-chassis bg-surface p-6">
          <div className="pb-4 border-b border-chassis/60">
            <h3 className="text-lg font-bold text-white tracking-tight">Top 3 Song Journey</h3>
            <p className="text-xs text-slate-400">
              Cross-year discovery date, peak obsession month, and dual-platform split
            </p>
          </div>

          <div className="mt-5 divide-y divide-chassis/60">
            {data.top_songs_journey.map((song) => {
              const totalP = song.spotify_plays + song.youtube_plays || 1;
              const spPct = (song.spotify_plays / totalP) * 100;
              const ytPct = (song.youtube_plays / totalP) * 100;
              const isPlayingThis = Boolean(
                activeSample && activeSample.title === song.track && activeSample.subtitle === song.artist
              );

              return (
                <div
                  key={`${song.rank}-${song.track}`}
                  className="py-4 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    <span
                      className={`font-mono text-2xl font-extrabold w-9 shrink-0 tabular-nums ${
                        song.rank === 1 ? "text-amber-400" : "text-slate-500"
                      }`}
                    >
                      0{song.rank}
                    </span>

                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-chassis bg-surface-elevated">
                      {song.artwork_url ? (
                        <img
                          src={getArtworkSrc(song.artwork_url, { size: 160 })}
                          alt={song.track}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-500">
                          <Music2 className="h-6 w-6" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="truncate text-base font-bold text-white">{song.track}</h4>
                        {song.release_year && (
                          <span className="rounded bg-surface-elevated border border-chassis px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                            {song.release_year}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-300">
                        {song.artist}
                        {song.album ? ` · ${song.album}` : ""}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
                        {song.first_discovered_at && (
                          <span>
                            First heard{" "}
                            {new Date(song.first_discovered_at).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </span>
                        )}
                        {song.peak_month && (
                          <span>
                            Peak {song.peak_month} ({song.peak_month_plays}x)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between md:justify-end gap-5 shrink-0">
                    <div className="w-28 space-y-1 text-right font-mono">
                      <div className="text-sm font-bold text-white tabular-nums">
                        {song.play_count} plays · {Math.round(song.total_minutes)}m
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-canvas overflow-hidden flex">
                        {song.spotify_plays > 0 && (
                          <div style={{ width: `${spPct}%` }} className="bg-spotify h-full" />
                        )}
                        {song.youtube_plays > 0 && (
                          <div style={{ width: `${ytPct}%` }} className="bg-youtube h-full" />
                        )}
                      </div>
                    </div>

                    <button
                      onClick={() =>
                        onPlaySample({
                          title: song.track,
                          subtitle: song.artist,
                          previewUrl: song.preview_url || "",
                          artworkUrl: song.artwork_url,
                          badge: `#${song.rank} Track`,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        isPlayingThis
                          ? "border-white/30 bg-white/15 text-white"
                          : "border-white/15 bg-surface-elevated text-slate-200 hover:border-white/30"
                      }`}
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      {isPlayingThis ? "Playing" : "Play"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Top 5 Collector Cards: #1 Spotlight + 2x2 Supporting Cards */}
      {leadArtist && (
        <section className="space-y-4">
          <div>
            <h3 className="text-lg font-bold text-white tracking-tight">Top Artist Collector Cards</h3>
            <p className="text-xs text-slate-400">
              Listening Power scores balance minutes played, active days, and catalog depth
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-5">
              <ArtistTradingCard artist={leadArtist} />
            </div>
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {supportingArtists.map((artist) => (
                <ArtistTradingCard key={artist.artist} artist={artist} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 6. Top Artist Sprint */}
      <ArtistSprintChart sprint={data.artist_sprint} />

      {/* 7. Listening Age 2.0 + Era Chart + Top 5 Genres Soundboard */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {data.listening_age && (
          <div className="lg:col-span-6 rounded-2xl border border-chassis bg-surface p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 pb-4 border-b border-chassis/60">
                <div>
                  <h3 className="text-lg font-bold text-white tracking-tight">Listening Age</h3>
                  <p className="text-xs text-slate-400">
                    Weighted across {data.listening_age.sample_size_plays.toLocaleString()} plays with verified release years
                  </p>
                </div>
                {!ageRevealed && (
                  <button
                    onClick={() => setAgeRevealed(true)}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors"
                  >
                    Reveal
                  </button>
                )}
              </div>

              {!ageRevealed ? (
                <div className="mt-5 space-y-4 rounded-xl border border-chassis bg-surface-elevated p-5">
                  <label className="block text-xs font-medium text-slate-300">
                    Take a guess at your {data.year} musical age before unveiling:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={13}
                      max={80}
                      placeholder="e.g. 24"
                      value={ageGuessInput}
                      onChange={(e) => setAgeGuessInput(e.target.value)}
                      className="w-28 rounded-lg border border-chassis bg-canvas px-3 py-2 font-mono text-sm text-white focus:border-indigo-400 focus:outline-none"
                    />
                    <button
                      onClick={() => setAgeRevealed(true)}
                      className="rounded-lg bg-white px-4 py-2 text-xs font-bold text-black hover:bg-slate-200 transition-colors"
                    >
                      Lock Guess & Reveal
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-5 space-y-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-4">
                    <div className="flex items-baseline gap-3">
                      <span className="font-mono text-5xl font-extrabold text-white tabular-nums">
                        {data.listening_age.listening_age}
                      </span>
                      <span className="text-sm font-semibold text-indigo-300">
                        {data.listening_age.era_label}
                      </span>
                    </div>

                    {data.listening_age.previous_year && data.listening_age.previous_year_age != null && (
                      <span className="rounded-lg border border-chassis bg-surface-elevated px-2.5 py-1 font-mono text-xs text-slate-300">
                        vs {data.listening_age.previous_year}: {data.listening_age.previous_year_age}
                        {data.listening_age.age_delta !== undefined && data.listening_age.age_delta !== 0
                          ? ` (${data.listening_age.age_delta > 0 ? `+${data.listening_age.age_delta}` : data.listening_age.age_delta})`
                          : ""}
                      </span>
                    )}
                  </div>

                  {ageGuessInput && (
                    <p className="font-mono text-xs text-emerald-300">
                      You guessed {ageGuessInput} — off by{" "}
                      {Math.abs(Number(ageGuessInput) - data.listening_age.listening_age)} years.
                    </p>
                  )}

                  <div className="h-[190px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={data.listening_age.decades}
                        margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                      >
                        <CartesianGrid stroke="#1F2330" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="decade" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis
                          stroke="#64748b"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          tickFormatter={(v) => `${v}%`}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "#101218",
                            borderColor: "#1F2330",
                            borderRadius: "10px",
                            fontSize: "12px",
                            fontFamily: "var(--font-mono)",
                          }}
                          formatter={(value: number) => [`${value}%`, "Share"]}
                        />
                        <Bar dataKey="percent" fill="#818CF8" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>

            {ageRevealed && (data.listening_age.oldest_standout || data.listening_age.newest_standout) && (
              <div className="mt-4 pt-3 border-t border-chassis/60 grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px] text-slate-400">
                {data.listening_age.oldest_standout && (
                  <div className="truncate">Oldest: {data.listening_age.oldest_standout}</div>
                )}
                {data.listening_age.newest_standout && (
                  <div className="truncate">Newest: {data.listening_age.newest_standout}</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Top 5 Genres Soundboard */}
        <div
          className={`${
            data.listening_age ? "lg:col-span-6" : "lg:col-span-12"
          } rounded-2xl border border-chassis bg-surface p-6`}
        >
          <div className="pb-4 border-b border-chassis/60">
            <h3 className="text-lg font-bold text-white tracking-tight">Top 5 Genres</h3>
            <p className="text-xs text-slate-400">
              Play a representative track from each genre&apos;s top contributors
            </p>
          </div>

          <div className="mt-5 space-y-3">
            {data.top_genres.map((g) => {
              const isPlayingThis = Boolean(
                activeSample && g.sample_track && activeSample.title === g.sample_track
              );

              return (
                <div
                  key={g.genre}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    isPlayingThis
                      ? "border-white/30 bg-white/[0.06]"
                      : "border-chassis bg-surface-elevated"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-sm font-bold text-slate-500 w-5 shrink-0">
                        0{g.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="truncate text-sm font-bold text-white">{g.genre}</h4>
                          <span className="font-mono text-xs text-indigo-300 tabular-nums">
                            {g.share_percent}%
                          </span>
                        </div>
                        <p className="truncate font-mono text-[11px] text-slate-400">
                          {formatNumber(g.play_count)} plays · {g.artist_count} artists
                          {g.sample_track ? ` · ${g.sample_track}` : ""}
                        </p>
                      </div>
                    </div>

                    {g.sample_track && (
                      <button
                        onClick={() =>
                          onPlaySample({
                            title: g.sample_track!,
                            subtitle: g.sample_artist || g.genre,
                            previewUrl: g.sample_preview_url || "",
                            artworkUrl: g.sample_artwork_url,
                            badge: g.genre,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-canvas px-2.5 py-1.5 text-xs font-medium text-white hover:border-white/30 transition-colors shrink-0"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        {isPlayingThis ? "Playing" : "Play"}
                      </button>
                    )}
                  </div>

                  <div className="mt-2.5 h-1.5 w-full rounded-full bg-canvas overflow-hidden">
                    <div
                      style={{ width: `${Math.max(4, g.share_percent)}%` }}
                      className="h-full bg-indigo-400"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. Top Album Crate */}
      {data.top_albums.length > 0 && (
        <section className="rounded-2xl border border-chassis bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-chassis/60">
            <div>
              <h3 className="text-lg font-bold text-white tracking-tight">Top Album Crate</h3>
              <p className="text-xs text-slate-400">
                Merged Spotify album metadata with enriched YouTube Music album lookups
              </p>
            </div>
            {data.top_albums.length > 6 && (
              <button
                onClick={() => setShowAllAlbums((s) => !s)}
                className="font-mono text-xs text-indigo-300 hover:text-white transition-colors"
              >
                {showAllAlbums ? "Show Top 6" : `Show All ${data.top_albums.length}`}
              </button>
            )}
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayedAlbums.map((alb) => (
              <div
                key={`${alb.rank}-${alb.album}-${alb.artist}`}
                className="flex items-center gap-3.5 rounded-xl border border-chassis bg-surface-elevated p-3.5"
              >
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-chassis bg-canvas">
                  {alb.artwork_url ? (
                    <img
                      src={getArtworkSrc(alb.artwork_url, { size: 160 })}
                      alt={alb.album}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-500">
                      <Disc3 className="h-6 w-6" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-500">#{alb.rank}</span>
                    <p className="truncate text-sm font-bold text-white">{alb.album}</p>
                  </div>
                  <p className="truncate text-xs text-slate-400">
                    {alb.artist}
                    {alb.release_year ? ` · ${alb.release_year}` : ""}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-slate-300 tabular-nums">
                    {alb.play_count} plays · {Math.round(alb.total_minutes)}m
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 9. AI Sound Status, Listening Place & Club */}
      <section className="rounded-2xl border border-chassis bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-chassis/60">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-indigo-400" />
            <div>
              <h3 className="text-lg font-bold text-white tracking-tight">Sound Identity & Club</h3>
              <p className="text-xs text-slate-400">
                Generated locally via <span className="font-mono text-slate-300">{data.ai_persona.source}</span>{" "}
                from your {data.year} listening behavior
              </p>
            </div>
          </div>

          <button
            onClick={onRegenerateAi}
            disabled={aiRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-chassis bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-400 disabled:opacity-50 transition-colors"
          >
            {aiRefreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-indigo-400" />
            )}
            Regenerate with agy
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 rounded-xl border border-indigo-500/25 bg-[#0B0D13] p-5 space-y-3">
            <div className="font-mono text-xs text-indigo-300">Sound Status</div>
            <h4 className="text-2xl font-extrabold text-white tracking-tight">
              {data.ai_persona.sound_status_title}
            </h4>
            <p className="text-sm text-indigo-200 font-medium">{data.ai_persona.sound_status_tagline}</p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {data.ai_persona.sound_status_description}
            </p>
            <ul className="space-y-1.5 pt-2 border-t border-chassis/50">
              {data.ai_persona.sound_status_proofs.map((p, i) => (
                <li key={i} className="font-mono text-[11px] text-slate-300 flex items-start gap-2">
                  <span className="text-indigo-400">•</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-6 flex flex-col gap-4">
            <div className="rounded-xl border border-chassis bg-surface-elevated p-5 space-y-2 flex-1">
              <div className="flex items-center gap-1.5 font-mono text-xs text-amber-300">
                <MapPin className="h-3.5 w-3.5" />
                Listening Place
              </div>
              <h4 className="text-lg font-bold text-white">{data.ai_persona.listening_place_title}</h4>
              <p className="text-xs text-slate-300 leading-relaxed">{data.ai_persona.listening_place_scene}</p>
              <p className="text-[11px] font-mono text-slate-400 pt-1">{data.ai_persona.listening_place_why}</p>
            </div>

            <div className="rounded-xl border border-chassis bg-surface-elevated p-5 space-y-2">
              <div className="flex items-center gap-1.5 font-mono text-xs text-emerald-300">
                <Compass className="h-3.5 w-3.5" />
                Club Assignment
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-lg font-bold text-white">{data.ai_persona.club_name}</h4>
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  {data.ai_persona.club_role}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{data.ai_persona.club_description}</p>
            </div>
          </div>
        </div>
      </section>

      {/* 10. Listening Archive Standout Days */}
      {data.standout_days.length > 0 && (
        <section className="rounded-2xl border border-chassis bg-surface p-6">
          <div className="pb-4 border-b border-chassis/60">
            <h3 className="text-lg font-bold text-white tracking-tight">Listening Archive</h3>
            <p className="text-xs text-slate-400">Standout single-day surges across {data.year}</p>
          </div>

          <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
            {data.standout_days.map((day) => (
              <div
                key={`${day.label}-${day.date_str}`}
                className="rounded-xl border border-chassis bg-surface-elevated p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                    <Flame className="h-3.5 w-3.5" />
                    {day.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">{day.date_str}</span>
                </div>

                <div className="font-mono text-2xl font-bold text-white tabular-nums">
                  {day.plays} plays{" "}
                  <span className="text-sm font-normal text-slate-400">({Math.round(day.minutes)}m)</span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{day.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 11. Listening Receipts */}
      <ListeningReceipt receipts={data.receipts} year={data.year} freshness={data.freshness} />

      {/* 12. Time Machine (2020–2026) */}
      {data.time_machine.length > 0 && (
        <section className="rounded-2xl border border-chassis bg-surface p-6">
          <div className="pb-4 border-b border-chassis/60">
            <h3 className="text-lg font-bold text-white tracking-tight">Archive Time Machine</h3>
            <p className="text-xs text-slate-400">
              Select any year to switch the full Wrapped experience and compare eras
            </p>
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {data.time_machine.map((tm) => {
              const isCurrent = tm.year === data.year;
              return (
                <button
                  key={tm.year}
                  onClick={() => onSelectYear(tm.year)}
                  className={`rounded-xl border p-4 text-left transition-all ${
                    isCurrent
                      ? "border-indigo-400 bg-indigo-500/10"
                      : "border-chassis bg-surface-elevated hover:border-slate-500"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xl font-extrabold text-white">{tm.year}</span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {tm.total_hours}h
                    </span>
                  </div>

                  <div className="mt-3 space-y-1 text-xs">
                    <p className="truncate text-white font-semibold">{tm.top_artist || "—"}</p>
                    <p className="truncate text-slate-400">{tm.top_track || "—"}</p>
                  </div>

                  <div className="mt-3 pt-2 border-t border-chassis/60 flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
                    <span>{tm.top_genre || "Mixed"}</span>
                    <span>
                      {tm.spotify_plays > 0 ? `S:${formatNumber(tm.spotify_plays)}` : ""}
                      {tm.youtube_plays > 0 ? ` Y:${formatNumber(tm.youtube_plays)}` : ""}
                    </span>
                  </div>

                  {tm.gap_note && (
                    <p className="mt-1.5 text-[10px] font-mono text-amber-300/90 truncate" title={tm.gap_note}>
                      {tm.gap_note}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 13. Manual Export to YouTube Music */}
      <section className="rounded-2xl border border-chassis bg-surface p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-white tracking-tight">
              Export {data.year} Top 25 to YouTube Music
            </h3>
            <p className="text-xs text-slate-400">
              Creates a playlist on your connected YouTube Music account only when you click Export.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <input
              type="text"
              value={playlistTitle}
              onChange={(e) => setPlaylistTitle(e.target.value)}
              aria-label="Playlist title"
              className="rounded-lg border border-chassis bg-canvas px-3 py-2 text-xs text-white focus:border-indigo-400 focus:outline-none min-w-[220px]"
            />
            <select
              value={privacyStatus}
              onChange={(e) => setPrivacyStatus(e.target.value as typeof privacyStatus)}
              aria-label="Playlist privacy"
              className="rounded-lg border border-chassis bg-canvas px-3 py-2 font-mono text-xs text-slate-200 focus:border-indigo-400 focus:outline-none"
            >
              <option value="PRIVATE">PRIVATE</option>
              <option value="UNLISTED">UNLISTED</option>
              <option value="PUBLIC">PUBLIC</option>
            </select>
            <button
              onClick={handleExport}
              disabled={exporting}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-youtube px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {exporting ? "Exporting..." : "Export Top 25"}
            </button>
          </div>
        </div>

        {exportResult && (
          <div
            className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              exportResult.ok
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/30 bg-rose-500/10 text-rose-200"
            }`}
          >
            <span>{exportResult.message}</span>
            {exportResult.ok && exportResult.playlistId && (
              <a
                href={`https://music.youtube.com/playlist?list=${exportResult.playlistId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono font-semibold text-white underline"
              >
                Open in YouTube Music
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
