"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Compass,
  Crown,
  Disc3,
  Flame,
  HelpCircle,
  MapPin,
  Music2,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import { getArtworkSrc, WrappedResponse } from "@/lib/api";
import { ActiveAudioSample } from "@/components/wrapped/WrappedDossier";
import ArtistTradingCard from "@/components/wrapped/ArtistTradingCard";
import ArtistSprintChart from "@/components/wrapped/ArtistSprintChart";

interface WrappedStoryDeckProps {
  data: WrappedResponse;
  activeSample: ActiveAudioSample | null;
  onPlaySample: (sample: ActiveAudioSample) => void;
  onSwitchToDossier: () => void;
}

const AGE_BUCKETS = [
  { label: "Under 21", test: (age: number) => age < 21 },
  { label: "21 – 27", test: (age: number) => age >= 21 && age <= 27 },
  { label: "28 – 35", test: (age: number) => age >= 28 && age <= 35 },
  { label: "36+", test: (age: number) => age >= 36 },
];

export default function WrappedStoryDeck({
  data,
  activeSample,
  onPlaySample,
  onSwitchToDossier,
}: WrappedStoryDeckProps) {
  const chapters = useMemo(() => {
    const list = [
      { id: "opener", label: "Overview" },
      ...(data.intro_track ? [{ id: "intro-track", label: "First Track" }] : []),
      ...(data.top_song_quiz.options.length > 0 ? [{ id: "quiz", label: "Song Quiz" }] : []),
      ...(data.top_artists.length > 0 ? [{ id: "top-artist", label: "Top Artist" }] : []),
      ...(data.artist_sprint.timeline.length > 1 ? [{ id: "sprint", label: "Artist Sprint" }] : []),
      ...(data.listening_age ? [{ id: "age", label: "Listening Age" }] : []),
      ...(data.top_genres.length > 0 ? [{ id: "genres", label: "Top Genres" }] : []),
      { id: "persona", label: "Persona" },
      { id: "finale", label: "Summary" },
    ];
    return list;
  }, [data]);

  const [step, setStep] = useState(0);
  const [quizGuess, setQuizGuess] = useState<string | null>(null);
  const [ageGuessLabel, setAgeGuessLabel] = useState<string | null>(null);

  useEffect(() => {
    setStep(0);
    setQuizGuess(null);
    setAgeGuessLabel(null);
  }, [data.year]);

  const goNext = useCallback(() => {
    setStep((s) => Math.min(chapters.length - 1, s + 1));
  }, [chapters.length]);

  const goPrev = useCallback(() => {
    setStep((s) => Math.max(0, s - 1));
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") goNext();
      if (e.key === "ArrowLeft") goPrev();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [goNext, goPrev]);

  const currentChapter = chapters[step] || chapters[0];
  const topArtist = data.top_artists[0];
  const topTrack = data.top_songs_journey[0];

  return (
    <div className="rounded-2xl border border-chassis bg-[#0B0D13] overflow-hidden shadow-2xl">
      {/* Segmented Story Progress Header */}
      <div className="border-b border-chassis/70 bg-surface px-4 py-3 sm:px-6">
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${chapters.length}, minmax(0, 1fr))` }}>
          {chapters.map((ch, idx) => (
            <button
              key={ch.id}
              onClick={() => setStep(idx)}
              title={ch.label}
              aria-label={`Jump to slide ${idx + 1}: ${ch.label}`}
              className="group py-1 text-left"
            >
              <div
                className={`h-1.5 w-full rounded-full transition-colors ${
                  idx < step
                    ? "bg-indigo-400"
                    : idx === step
                    ? "bg-white"
                    : "bg-chassis group-hover:bg-slate-600"
                }`}
              />
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 font-mono text-xs text-slate-400">
            <span className="rounded border border-chassis bg-surface-elevated px-2 py-0.5 text-white font-semibold tabular-nums">
              {step + 1} / {chapters.length}
            </span>
            <span>{currentChapter.label}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setStep(0)}
              className="inline-flex items-center gap-1 rounded-lg border border-chassis bg-surface-elevated px-2.5 py-1 text-xs text-slate-300 hover:text-white transition-colors"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden sm:inline">Restart</span>
            </button>
            <button
              onClick={onSwitchToDossier}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 transition-colors"
            >
              View Full Dossier
            </button>
          </div>
        </div>
      </div>

      {/* Story Canvas */}
      <div className="relative min-h-[470px] p-6 sm:p-10 flex flex-col justify-between bg-[radial-gradient(ellipse_at_top_right,rgba(99,102,241,0.10),transparent_55%)]">
        {/* CHAPTER 1: OVERVIEW */}
        {currentChapter.id === "opener" && (
          <div className="my-auto max-w-3xl space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-chassis bg-surface px-3 py-1 font-mono text-xs text-slate-300">
              <Disc3 className="h-3.5 w-3.5 text-indigo-400" />
              <span>{data.year} Archive · Spotify + YouTube Music</span>
            </div>

            <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.12]">
              {data.ai_persona.year_headline}
            </h2>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="rounded-xl border border-chassis bg-surface/90 p-4">
                <p className="font-mono text-xs text-slate-400">Hours Played</p>
                <p className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                  {data.freshness.total_hours.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border border-chassis bg-surface/90 p-4">
                <p className="font-mono text-xs text-slate-400">Qualified Plays</p>
                <p className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                  {data.freshness.qualified_plays.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border border-chassis bg-surface/90 p-4">
                <p className="font-mono text-xs text-slate-400">Unique Artists</p>
                <p className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                  {data.freshness.unique_artists.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border border-chassis bg-surface/90 p-4">
                <p className="font-mono text-xs text-slate-400">Unique Tracks</p>
                <p className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                  {data.freshness.unique_tracks.toLocaleString()}
                </p>
              </div>
            </div>

            {data.freshness.gap_note && (
              <p className="text-xs font-mono text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3.5 py-2 inline-block">
                {data.freshness.gap_note}
              </p>
            )}
          </div>
        )}

        {/* CHAPTER 2: INTRO TRACK */}
        {currentChapter.id === "intro-track" && data.intro_track && (
          <div className="my-auto grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
            <div className="md:col-span-5 flex justify-center">
              <div className="relative h-56 w-56 sm:h-64 sm:w-64 overflow-hidden rounded-2xl border border-chassis bg-surface-elevated shadow-2xl">
                {data.intro_track.artwork_url ? (
                  <img
                    src={getArtworkSrc(data.intro_track.artwork_url, { highRes: true })}
                    alt={data.intro_track.track}
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-500">
                    <Music2 className="h-14 w-14" />
                  </div>
                )}
              </div>
            </div>

            <div className="md:col-span-7 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-lg border border-chassis bg-surface px-3 py-1 font-mono text-xs text-slate-300">
                <Calendar className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  First qualified play of {data.year} ·{" "}
                  {new Date(data.intro_track.played_at).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>

              <div>
                <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                  {data.intro_track.track}
                </h2>
                <p className="mt-1 text-lg text-slate-300">
                  {data.intro_track.artist}
                  {data.intro_track.album ? ` · ${data.intro_track.album}` : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <span
                  className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium ${
                    data.intro_track.platform === "spotify"
                      ? "bg-spotify/15 text-spotify border border-spotify/30"
                      : "bg-youtube/15 text-youtube border border-youtube/30"
                  }`}
                >
                  Opened on {data.intro_track.platform === "spotify" ? "Spotify" : "YouTube Music"}
                </span>

                <button
                  onClick={() =>
                    onPlaySample({
                      title: data.intro_track!.track,
                      subtitle: data.intro_track!.artist,
                      previewUrl: data.intro_track!.preview_url || "",
                      artworkUrl: data.intro_track!.artwork_url,
                      badge: `${data.year} Opener`,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Play
                </button>
              </div>
            </div>
          </div>
        )}

        {/* CHAPTER 3: INTERACTIVE TOP SONG QUIZ */}
        {currentChapter.id === "quiz" && (
          <div className="my-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
                  <HelpCircle className="h-6 w-6 text-amber-400" />
                  Which track took #1 in {data.year}?
                </h2>
                <p className="mt-1 text-sm text-slate-400">
                  Pick from your top five contenders before revealing exact play counts.
                </p>
              </div>

              {!quizGuess && (
                <button
                  onClick={() => setQuizGuess("__REVEALED__")}
                  className="rounded-lg border border-chassis bg-surface-elevated px-3 py-1.5 text-xs text-slate-300 hover:text-white transition-colors"
                >
                  Reveal Answer
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.top_song_quiz.options.map((opt) => {
                const isWinner =
                  opt.track === data.top_song_quiz.winner_track &&
                  opt.artist === data.top_song_quiz.winner_artist;
                const pickedThis = quizGuess === `${opt.track}::${opt.artist}`;
                const revealed = quizGuess !== null;

                let cardStyle = "border-chassis bg-surface hover:border-slate-500";
                if (revealed && isWinner) {
                  cardStyle = "border-amber-400/70 bg-amber-400/10";
                } else if (revealed && pickedThis && !isWinner) {
                  cardStyle = "border-rose-500/60 bg-rose-500/10";
                } else if (revealed) {
                  cardStyle = "border-chassis/60 bg-surface/60 opacity-75";
                }

                return (
                  <button
                    key={`${opt.track}-${opt.artist}`}
                    onClick={() => setQuizGuess(`${opt.track}::${opt.artist}`)}
                    disabled={revealed}
                    className={`flex items-center gap-3.5 rounded-xl border p-3.5 text-left transition-all ${cardStyle}`}
                  >
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-chassis bg-surface-elevated">
                      {opt.artwork_url ? (
                        <img
                          src={getArtworkSrc(opt.artwork_url, { size: 160 })}
                          alt={opt.track}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-500">
                          <Music2 className="h-5 w-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white">{opt.track}</p>
                      <p className="truncate text-xs text-slate-400">{opt.artist}</p>
                      {revealed && (
                        <p className="mt-1 font-mono text-xs font-semibold text-slate-200 tabular-nums">
                          {opt.play_count} plays {isWinner ? "· #1" : ""}
                        </p>
                      )}
                    </div>
                    {revealed && isWinner && <CheckCircle2 className="h-5 w-5 shrink-0 text-amber-400" />}
                    {revealed && pickedThis && !isWinner && <XCircle className="h-5 w-5 shrink-0 text-rose-400" />}
                  </button>
                );
              })}
            </div>

            {quizGuess && topTrack && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-3">
                <div className="text-sm text-slate-200">
                  <span className="font-bold text-amber-300">{topTrack.track}</span> by {topTrack.artist} led{" "}
                  {data.year} with{" "}
                  <span className="font-mono font-bold text-white">{topTrack.play_count} plays</span> (
                  {Math.round(topTrack.total_minutes)} mins).
                  {topTrack.peak_month ? ` Peaked in ${topTrack.peak_month}.` : ""}
                </div>
                <button
                  onClick={() =>
                    onPlaySample({
                      title: topTrack.track,
                      subtitle: topTrack.artist,
                      previewUrl: topTrack.preview_url || "",
                      artworkUrl: topTrack.artwork_url,
                      badge: "#1 Track",
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Play #1 track
                </button>
              </div>
            )}
          </div>
        )}

        {/* CHAPTER 4: TOP ARTIST CARD SPOTLIGHT */}
        {currentChapter.id === "top-artist" && topArtist && (
          <div className="my-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5">
              <ArtistTradingCard artist={topArtist} />
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="inline-flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-1 font-mono text-xs text-amber-300">
                <Crown className="h-3.5 w-3.5" />
                <span>Your #1 Artist of {data.year}</span>
              </div>

              <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                {topArtist.artist} stayed at the top for {Math.round(topArtist.total_minutes).toLocaleString()} minutes.
              </h2>

              <p className="text-sm text-slate-300 leading-relaxed">
                Across {topArtist.active_days} active days and {topArtist.distinct_tracks} distinct tracks,{" "}
                <span className="text-white font-semibold">{topArtist.signature_track || "their top cut"}</span> led
                with {topArtist.signature_track_plays} plays.
              </p>

              <div className="space-y-2 pt-2">
                <p className="font-mono text-xs text-slate-400">Runners-up in your Top 5</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {data.top_artists.slice(1, 5).map((a) => (
                    <div
                      key={a.artist}
                      className="flex items-center justify-between rounded-xl border border-chassis bg-surface px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-slate-500">#{a.rank}</span>
                        <span className="truncate font-semibold text-white">{a.artist}</span>
                      </div>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {Math.round(a.total_minutes)}m
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* CHAPTER 5: ARTIST SPRINT */}
        {currentChapter.id === "sprint" && (
          <div className="my-auto">
            <ArtistSprintChart sprint={data.artist_sprint} />
          </div>
        )}

        {/* CHAPTER 6: LISTENING AGE 2.0 */}
        {currentChapter.id === "age" && data.listening_age && (
          <div className="my-auto space-y-6">
            <div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                Listening Age {data.year}
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Calculated from the weighted release years of your top 100 played tracks.
              </p>
            </div>

            {!ageGuessLabel ? (
              <div className="space-y-4 rounded-2xl border border-chassis bg-surface p-6 max-w-xl">
                <p className="text-sm font-medium text-slate-200">
                  Guess the age your listening taste points toward before revealing:
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {AGE_BUCKETS.map((b) => (
                    <button
                      key={b.label}
                      onClick={() => setAgeGuessLabel(b.label)}
                      className="rounded-xl border border-chassis bg-surface-elevated px-4 py-3 font-mono text-sm font-semibold text-white hover:border-indigo-400 hover:bg-indigo-500/10 transition-colors"
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                <div className="md:col-span-5 rounded-2xl border border-indigo-500/35 bg-surface p-6">
                  <div className="font-mono text-xs text-indigo-300">{data.listening_age.era_label}</div>
                  <div className="mt-2 font-mono text-6xl font-extrabold text-white tabular-nums">
                    {data.listening_age.listening_age}
                  </div>
                  <p className="mt-2 text-xs text-slate-400">
                    Weighted average release year:{" "}
                    <span className="font-mono font-semibold text-white">
                      {data.listening_age.weighted_release_year}
                    </span>
                    {data.listening_age.previous_year && data.listening_age.previous_year_age != null && (
                      <>
                        {" · "}
                        {data.listening_age.previous_year}: {data.listening_age.previous_year_age}
                      </>
                    )}
                  </p>
                  <p className="mt-3 text-xs font-mono text-emerald-300">
                    Your guess: {ageGuessLabel}
                  </p>
                </div>

                <div className="md:col-span-7 space-y-3">
                  {data.listening_age.decades.map((d) => (
                    <div key={d.decade} className="space-y-1">
                      <div className="flex justify-between font-mono text-xs">
                        <span className="text-slate-200 font-semibold">{d.decade}</span>
                        <span className="text-slate-400 tabular-nums">
                          {d.percent}% ({d.plays} plays)
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-surface-elevated border border-chassis overflow-hidden">
                        <div
                          style={{ width: `${Math.max(3, d.percent)}%` }}
                          className="h-full rounded-full bg-indigo-400"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* CHAPTER 7: TOP 5 GENRES */}
        {currentChapter.id === "genres" && (
          <div className="my-auto space-y-5">
            <div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                Your Top 5 Genres
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Click any genre to play a representative track from that sound.
              </p>
            </div>

            <div className="space-y-3">
              {data.top_genres.map((g) => {
                const isPlayingThis = Boolean(
                  activeSample && g.sample_track && activeSample.title === g.sample_track
                );

                return (
                  <div
                    key={g.genre}
                    className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-4 rounded-xl border p-4 transition-colors ${
                      isPlayingThis
                        ? "border-white/30 bg-white/[0.06]"
                        : "border-chassis bg-surface"
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0 flex-1">
                      <span className="font-mono text-lg font-bold text-slate-500 w-7 shrink-0">
                        0{g.rank}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-base font-bold text-white truncate">{g.genre}</h3>
                          <span className="font-mono text-xs text-slate-400 tabular-nums">
                            {g.share_percent}%
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 font-mono">
                          {g.play_count.toLocaleString()} plays · {g.artist_count} artists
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
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-white hover:border-white/30 transition-colors shrink-0"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>{isPlayingThis ? "Playing" : "Play"}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* CHAPTER 8: AI PERSONA */}
        {currentChapter.id === "persona" && (
          <div className="my-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-2xl border border-indigo-500/30 bg-surface p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs text-indigo-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Sound Status
                </span>
                <span className="rounded bg-surface-elevated border border-chassis px-2 py-0.5 font-mono text-[10px] text-slate-400">
                  source: {data.ai_persona.source}
                </span>
              </div>

              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {data.ai_persona.sound_status_title}
              </h2>
              <p className="text-sm font-medium text-indigo-200">{data.ai_persona.sound_status_tagline}</p>
              <p className="text-sm text-slate-300 leading-relaxed">
                {data.ai_persona.sound_status_description}
              </p>

              <ul className="space-y-1.5 pt-2 border-t border-chassis/60">
                {data.ai_persona.sound_status_proofs.map((proof, idx) => (
                  <li key={idx} className="text-xs font-mono text-slate-300 flex items-start gap-2">
                    <span className="text-indigo-400">•</span>
                    <span>{proof}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-5 flex flex-col gap-5">
              <div className="rounded-2xl border border-chassis bg-surface p-5 space-y-2.5">
                <div className="flex items-center gap-2 font-mono text-xs text-amber-300">
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Listening Place</span>
                </div>
                <h3 className="text-lg font-bold text-white">{data.ai_persona.listening_place_title}</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {data.ai_persona.listening_place_scene}
                </p>
              </div>

              <div className="rounded-2xl border border-chassis bg-surface p-5 space-y-2">
                <div className="flex items-center gap-2 font-mono text-xs text-emerald-300">
                  <Compass className="h-3.5 w-3.5" />
                  <span>Club & Role</span>
                </div>
                <h3 className="text-lg font-bold text-white">
                  {data.ai_persona.club_name} · {data.ai_persona.club_role}
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {data.ai_persona.club_description}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* CHAPTER 9: FINALE */}
        {currentChapter.id === "finale" && (
          <div className="my-auto max-w-2xl space-y-6">
            <div className="inline-flex items-center gap-2 rounded-lg border border-chassis bg-surface px-3 py-1 font-mono text-xs text-slate-300">
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              <span>{data.year} Wrap Complete</span>
            </div>

            <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
              Your albums, receipts, archive days, and 2020–2026 timeline await in the full dossier.
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-xs">
              <div className="rounded-xl border border-chassis bg-surface p-4">
                <p className="text-slate-500">#1 Artist</p>
                <p className="mt-1 text-sm font-bold text-white truncate">
                  {topArtist?.artist || "—"}
                </p>
              </div>
              <div className="rounded-xl border border-chassis bg-surface p-4">
                <p className="text-slate-500">#1 Track</p>
                <p className="mt-1 text-sm font-bold text-white truncate">
                  {topTrack?.track || "—"}
                </p>
              </div>
              <div className="rounded-xl border border-chassis bg-surface p-4">
                <p className="text-slate-500">Top Album</p>
                <p className="mt-1 text-sm font-bold text-white truncate">
                  {data.top_albums[0]?.album || "—"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                onClick={onSwitchToDossier}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-black hover:bg-slate-200 transition-colors"
              >
                Open Full Dossier & Receipts
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                onClick={() => setStep(0)}
                className="inline-flex items-center gap-2 rounded-xl border border-chassis bg-surface-elevated px-4 py-2.5 text-xs font-medium text-slate-200 hover:text-white transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Replay Story
              </button>
            </div>
          </div>
        )}

        {/* Bottom Prev / Next Nav */}
        <div className="mt-8 pt-4 border-t border-chassis/60 flex items-center justify-between gap-4">
          <button
            onClick={goPrev}
            disabled={step === 0}
            className="inline-flex items-center gap-2 rounded-xl border border-chassis bg-surface-elevated px-4 py-2 text-xs font-medium text-slate-200 hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Previous
          </button>

          <span className="font-mono text-[11px] text-slate-500 hidden sm:inline">
            Use Arrow Left / Right keys to step
          </span>

          {step < chapters.length - 1 ? (
            <button
              onClick={goNext}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors"
            >
              Next: {chapters[step + 1].label}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              onClick={onSwitchToDossier}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-black hover:bg-slate-200 transition-colors"
            >
              Open Dossier
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
