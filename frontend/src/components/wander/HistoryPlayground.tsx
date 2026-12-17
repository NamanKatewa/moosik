"use client";

import { useEffect, useRef, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  Gamepad2,
  Loader2,
  Play,
  Shuffle,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  createEraClash,
  EraClashResponse,
  getHistoryPlayground,
  getReliveDay,
  getVaultTrivia,
  HistoryPlaygroundResponse,
  PlayerTrackItem,
  ReliveDayResponse,
  VaultTriviaRound,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

export default function HistoryPlayground() {
  const { playTrackByQuery, playList } = usePlayer();
  const [pgData, setPgData] = useState<HistoryPlaygroundResponse | null>(null);
  const [reliveData, setReliveData] = useState<ReliveDayResponse | null>(null);
  const [triviaRounds, setTriviaRounds] = useState<VaultTriviaRound[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedDate, setSelectedDate] = useState<string>("");
  const [calendarYear, setCalendarYear] = useState<number | undefined>(undefined);

  // Era Clash state
  const [sliceAKind, setSliceAKind] = useState("year");
  const [sliceAVal, setSliceAVal] = useState("2023");
  const [sliceBKind, setSliceBKind] = useState("year");
  const [sliceBVal, setSliceBVal] = useState("2026");
  const [clashData, setClashData] = useState<EraClashResponse | null>(null);
  const [clashing, setClashing] = useState(false);
  const [clashError, setClashError] = useState<string | null>(null);

  // Trivia state
  const [triviaIdx, setTriviaIdx] = useState(0);
  const [triviaPick, setTriviaPick] = useState<string | null>(null);
  const [triviaScore, setTriviaScore] = useState(0);
  const audioClipRef = useRef<HTMLAudioElement | null>(null);
  const audioStopTimerRef = useRef<number | null>(null);
  const reliveSectionRef = useRef<HTMLElement | null>(null);

  const stopSnippet = () => {
    if (audioStopTimerRef.current !== null) {
      window.clearTimeout(audioStopTimerRef.current);
      audioStopTimerRef.current = null;
    }
    if (audioClipRef.current) {
      audioClipRef.current.pause();
      audioClipRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopSnippet();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getHistoryPlayground(calendarYear),
      getReliveDay(selectedDate || undefined),
      getVaultTrivia(6),
    ])
      .then(([pg, rel, tr]) => {
        if (cancelled) return;
        setPgData(pg);
        setReliveData(rel);
        if (!selectedDate && rel.date) setSelectedDate(rel.date);
        setTriviaRounds(tr.rounds || []);
        if (pg.calendar?.available_years?.length >= 2) {
          setSliceAVal(String(pg.calendar.available_years[pg.calendar.available_years.length - 1]));
          setSliceBVal(String(pg.calendar.available_years[0]));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadReliveDate = async (dateStr: string, scrollToSection: boolean = false) => {
    setSelectedDate(dateStr);
    if (scrollToSection) {
      reliveSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    try {
      const rel = await getReliveDay(dateStr);
      setReliveData(rel);
    } catch {}
  };

  const loadCalendarYear = async (yr: number) => {
    setCalendarYear(yr);
    try {
      const pg = await getHistoryPlayground(yr);
      setPgData(pg);
    } catch {}
  };

  const handleBuildClash = async () => {
    setClashing(true);
    setClashError(null);
    try {
      const res = await createEraClash(
        { kind: sliceAKind, value: sliceAVal },
        { kind: sliceBKind, value: sliceBVal },
        6
      );
      setClashData(res);
      if (!res.tracks?.length) {
        setClashError("No matching tracks found for one or both slices.");
      }
    } catch (err) {
      setClashError(err instanceof Error ? err.message : "Could not build era clash.");
    } finally {
      setClashing(false);
    }
  };

  const handlePlayReliveDay = () => {
    if (!reliveData?.streams?.length) return;
    const playable: PlayerTrackItem[] = [];
    const seen = new Set<string>();
    for (const s of reliveData.streams) {
      if (!s.video_id) continue;
      if (seen.has(s.video_id)) continue;
      seen.add(s.video_id);
      playable.push({
        video_id: s.video_id,
        title: s.track,
        artist: s.artist,
        album: s.album || undefined,
        duration_seconds: s.duration_seconds,
        artwork_url: s.artwork_url || undefined,
        artists: [],
        is_explicit: false,
        source: "history",
      });
    }
    if (playable.length > 0) {
      playList(playable, 0, false);
    } else if (reliveData.streams[0]) {
      void playTrackByQuery(reliveData.streams[0].artist, reliveData.streams[0].track);
    }
  };

  const playSnippet = (url: string) => {
    try {
      stopSnippet();
      const a = new Audio(url);
      audioClipRef.current = a;
      const startPlayback = () => {
        try {
          if (Number.isFinite(a.duration) && a.duration > 6) {
            a.currentTime = 4;
          }
        } catch {}
        void a.play().catch(() => {});
        audioStopTimerRef.current = window.setTimeout(() => {
          a.pause();
        }, 1900);
      };
      a.addEventListener("loadedmetadata", startPlayback, { once: true });
      a.load();
    } catch {}
  };

  if (loading && !pgData) {
    return (
      <div className="h-72 rounded-2xl border border-white/10 bg-[#0F0F0F] flex items-center justify-center text-xs font-mono text-[#AAAAAA] gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        Mining your listening vault...
      </div>
    );
  }

  const currentRound = triviaRounds[triviaIdx] || null;
  const maxCalHours = Math.max(...(pgData?.calendar.days.map((d) => d.hours) || [1]), 0.5);

  return (
    <div className="space-y-8">
      {/* 1. Re-live That Day */}
      <section ref={reliveSectionRef} className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white tracking-tight flex items-center gap-2">
              <Clock className="h-4 w-4 text-sky-400" />
              Re-live That Day
            </h2>
            <p className="text-xs text-[#AAAAAA]">
              Jump to any calendar date and replay the exact chronological stream sequence.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => void loadReliveDate(e.target.value)}
              className="rounded-lg border border-white/15 bg-[#161616] px-3 py-1.5 font-mono text-xs text-white"
            />
            {reliveData?.streams?.length ? (
              <button
                type="button"
                onClick={handlePlayReliveDay}
                className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-3.5 py-1.5 text-xs font-semibold hover:bg-white/90"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Play Day
              </button>
            ) : null}
          </div>
        </div>

        {reliveData?.quick_jumps?.length ? (
          <div className="flex flex-wrap gap-2">
            {reliveData.quick_jumps.map((q) => (
              <button
                key={`${q.label}-${q.date}`}
                type="button"
                onClick={() => void loadReliveDate(q.date)}
                className={`rounded-full border px-3 py-1 text-xs font-mono transition-colors ${
                  selectedDate === q.date
                    ? "border-sky-400 bg-sky-400/15 text-sky-200"
                    : "border-white/10 bg-white/[0.04] text-white/75 hover:bg-white/10"
                }`}
              >
                {q.label}: {q.date} ({q.plays})
              </button>
            ))}
          </div>
        ) : null}

        {reliveData?.summary && (
          <div className="flex flex-wrap gap-4 font-mono text-xs text-[#AAAAAA] border-y border-white/10 py-2.5">
            <span>{reliveData.summary.hours} hrs</span>
            <span>{reliveData.summary.qualified_plays} full plays / {reliveData.summary.total_streams} streams</span>
            <span>Spotify {reliveData.summary.spotify_count} · YouTube {reliveData.summary.youtube_count}</span>
          </div>
        )}

        <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.06] pr-1">
          {(reliveData?.streams || []).slice(0, 80).map((s, i) => (
            <button
              key={`${s.local_dt}-${i}`}
              type="button"
              onClick={() => void playTrackByQuery(s.artist, s.track, s.artwork_url)}
              className="w-full py-2 px-2 hover:bg-white/[0.05] rounded flex items-center justify-between gap-3 text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-mono text-[11px] text-[#717171] w-11 shrink-0">
                  {s.local_time}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">{s.track}</p>
                  <p className="text-[11px] text-[#AAAAAA] truncate">{s.artist}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                {!s.is_qualified_play && (
                  <span className="rounded bg-rose-500/15 text-rose-300 px-1.5 py-0.5">
                    Skip &lt;30s
                  </span>
                )}
                <span className={s.platform === "spotify" ? "text-emerald-400" : "text-rose-400"}>
                  {s.platform === "spotify" ? "SPT" : "YTM"}
                </span>
              </div>
            </button>
          ))}
          {(!reliveData || reliveData.streams.length === 0) && (
            <p className="py-6 text-center text-xs font-mono text-[#717171]">
              No streams logged on this date.
            </p>
          )}
        </div>
      </section>

      {/* 2. Era Clash + Vault Trivia */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Era Clash */}
        <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <Shuffle className="h-4 w-4 text-amber-400" />
              Era Clash Mixer
            </h3>
            <p className="text-xs text-[#AAAAAA]">
              Interleave two slices of your history into a beat-matchable back-and-forth queue.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#161616] p-3">
              <div className="font-mono text-[10px] uppercase text-amber-300">Side A</div>
              <select
                value={sliceAKind}
                onChange={(e) => {
                  const k = e.target.value;
                  setSliceAKind(k);
                  const years = pgData?.calendar?.available_years || [];
                  setSliceAVal(
                    k === "platform"
                      ? "spotify"
                      : k === "time_of_day"
                      ? "night"
                      : String(years[years.length - 1] || 2023)
                  );
                }}
                className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 text-white"
              >
                <option value="year">Year</option>
                <option value="platform">Platform</option>
                <option value="time_of_day">Time of Day</option>
              </select>
              {sliceAKind === "platform" ? (
                <select
                  value={sliceAVal}
                  onChange={(e) => setSliceAVal(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                >
                  <option value="spotify">Spotify</option>
                  <option value="youtube">YouTube Music</option>
                </select>
              ) : sliceAKind === "time_of_day" ? (
                <select
                  value={sliceAVal}
                  onChange={(e) => setSliceAVal(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                >
                  <option value="night">Late Night (10 PM - 5 AM)</option>
                  <option value="morning">Morning (5 AM - 12 PM)</option>
                  <option value="afternoon">Afternoon (12 PM - 5 PM)</option>
                  <option value="evening">Evening (5 PM - 10 PM)</option>
                </select>
              ) : pgData?.calendar?.available_years?.length ? (
                <select
                  value={sliceAVal}
                  onChange={(e) => setSliceAVal(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                >
                  {pgData.calendar.available_years.map((yr) => (
                    <option key={yr} value={String(yr)}>{yr}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={sliceAVal}
                  onChange={(e) => setSliceAVal(e.target.value)}
                  placeholder="2023"
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                />
              )}
            </div>

            <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#161616] p-3">
              <div className="font-mono text-[10px] uppercase text-sky-300">Side B</div>
              <select
                value={sliceBKind}
                onChange={(e) => {
                  const k = e.target.value;
                  setSliceBKind(k);
                  const years = pgData?.calendar?.available_years || [];
                  setSliceBVal(
                    k === "platform"
                      ? "youtube"
                      : k === "time_of_day"
                      ? "day"
                      : String(years[0] || 2026)
                  );
                }}
                className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 text-white"
              >
                <option value="year">Year</option>
                <option value="platform">Platform</option>
                <option value="time_of_day">Time of Day</option>
              </select>
              {sliceBKind === "platform" ? (
                <select
                  value={sliceBVal}
                  onChange={(e) => setSliceBVal(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                >
                  <option value="youtube">YouTube Music</option>
                  <option value="spotify">Spotify</option>
                </select>
              ) : sliceBKind === "time_of_day" ? (
                <select
                  value={sliceBVal}
                  onChange={(e) => setSliceBVal(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                >
                  <option value="day">Daytime (5 AM - 10 PM)</option>
                  <option value="night">Late Night (10 PM - 5 AM)</option>
                  <option value="morning">Morning (5 AM - 12 PM)</option>
                  <option value="afternoon">Afternoon (12 PM - 5 PM)</option>
                  <option value="evening">Evening (5 PM - 10 PM)</option>
                </select>
              ) : pgData?.calendar?.available_years?.length ? (
                <select
                  value={sliceBVal}
                  onChange={(e) => setSliceBVal(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                >
                  {pgData.calendar.available_years.map((yr) => (
                    <option key={yr} value={String(yr)}>{yr}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={sliceBVal}
                  onChange={(e) => setSliceBVal(e.target.value)}
                  placeholder="2026"
                  className="w-full rounded border border-white/10 bg-[#0F0F0F] px-2 py-1 font-mono text-white"
                />
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={clashing}
              onClick={() => void handleBuildClash()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-1.5 text-xs font-semibold hover:bg-white/90 disabled:opacity-50"
            >
              {clashing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Build Clash Queue
            </button>
            {clashData?.tracks?.length ? (
              <button
                type="button"
                onClick={() => playList(clashData.tracks, 0, false)}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-400/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/25"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Play ({clashData.tracks.length})
              </button>
            ) : null}
          </div>
          {clashError && <p className="text-xs font-mono text-rose-300">{clashError}</p>}

          {clashData?.items?.length ? (
            <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
              {clashData.items.map((it, idx) => (
                <div
                  key={`${it.track.video_id}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                        it.side === "A"
                          ? "bg-amber-400/15 text-amber-300"
                          : "bg-sky-400/15 text-sky-300"
                      }`}
                    >
                      {it.side}
                    </span>
                    <span className="text-white truncate">{it.track.title}</span>
                    <span className="text-[#AAAAAA] truncate">· {it.track.artist}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        {/* Personal Vault Trivia */}
        <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Gamepad2 className="h-4 w-4 text-emerald-400" />
                Personal Vault Trivia
              </h3>
              <p className="text-xs text-[#AAAAAA]">
                Quick rounds generated from your own listening log and synced lyrics.
              </p>
            </div>
            {triviaRounds.length > 0 && (
              <span className="font-mono text-xs text-emerald-300">
                Score {triviaScore}/{triviaRounds.length}
              </span>
            )}
          </div>

          {currentRound ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#717171]">
                <span>Round {triviaIdx + 1} of {triviaRounds.length}</span>
                <span>{currentRound.kind.replace("_", " ")}</span>
              </div>
              <p className="text-sm font-medium text-white leading-snug">{currentRound.prompt}</p>

              {currentRound.preview_url && (
                <button
                  type="button"
                  onClick={() => playSnippet(currentRound.preview_url!)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs text-white hover:bg-white/15"
                >
                  <Volume2 className="h-3.5 w-3.5 text-amber-300" />
                  Play 1.8s Clip
                </button>
              )}

              <div className="grid grid-cols-1 gap-2">
                {currentRound.options.map((opt) => {
                  const chosen = triviaPick === opt;
                  const isCorrect = opt === currentRound.answer;
                  const revealed = triviaPick !== null;
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={revealed}
                      onClick={() => {
                        setTriviaPick(opt);
                        if (opt === currentRound.answer) setTriviaScore((s) => s + 1);
                      }}
                      className={`rounded-xl border px-3 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                        !revealed
                          ? "border-white/10 bg-[#161616] text-white hover:border-white/30"
                          : isCorrect
                          ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                          : chosen
                          ? "border-rose-400/50 bg-rose-500/15 text-rose-200"
                          : "border-white/5 bg-[#121212] text-[#717171]"
                      }`}
                    >
                      <span className="truncate">{opt}</span>
                      {revealed && isCorrect && <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />}
                      {revealed && chosen && !isCorrect && <XCircle className="h-4 w-4 text-rose-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {triviaPick !== null && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/40 p-3 text-xs">
                  <span className="text-white/80">{currentRound.fact}</span>
                  {triviaIdx + 1 < triviaRounds.length ? (
                    <button
                      type="button"
                      onClick={() => {
                        stopSnippet();
                        setTriviaIdx((i) => i + 1);
                        setTriviaPick(null);
                      }}
                      className="shrink-0 rounded-full bg-white text-black px-3 py-1 font-semibold"
                    >
                      Next
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        stopSnippet();
                        setTriviaIdx(0);
                        setTriviaPick(null);
                        setTriviaScore(0);
                      }}
                      className="shrink-0 rounded-full bg-amber-400 text-black px-3 py-1 font-semibold"
                    >
                      Replay
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-[#717171] py-6">
              More plays and metadata enrichment unlock personal trivia rounds.
            </p>
          )}
        </section>
      </div>

      {/* 3. 2 AM vs 2 PM Split-Brain */}
      {pgData && pgData.split_brain.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-white">2 AM vs. 2 PM Split-Brain</h3>
            <p className="text-xs text-[#AAAAAA]">
              Artists that over-index in one time of day compared to the rest of your clock.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {pgData.split_brain.map((w) => (
              <div key={w.window} className="rounded-xl border border-white/10 bg-[#15161C] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-white">{w.label}</p>
                    <p className="font-mono text-[10px] text-[#717171]">{w.span}</p>
                  </div>
                  <span className="font-mono text-xs text-amber-300">{w.share_pct}%</span>
                </div>
                {w.top_genre && (
                  <span className="inline-block rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-white/80">
                    {w.top_genre}
                  </span>
                )}
                <div className="space-y-1.5">
                  {w.signature_artists.map((a) => (
                    <button
                      key={a.artist}
                      type="button"
                      onClick={() => void playTrackByQuery(a.artist, "")}
                      className="w-full flex items-center justify-between gap-2 text-xs rounded px-1.5 py-0.5 hover:bg-white/[0.06] text-left transition-colors"
                    >
                      <span className="text-white truncate">{a.artist}</span>
                      <span className="font-mono text-[10px] text-emerald-300 shrink-0">
                        {a.lift}x
                      </span>
                    </button>
                  ))}
                  {w.signature_artists.length === 0 && (
                    <p className="text-[11px] text-[#717171]">Steady mix across hours.</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Obsession Spikes vs Lifers + Gateway Tracks */}
      {pgData && pgData.obsessions.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <Flame className="h-4 w-4 text-rose-400" />
              Obsession Spikes vs. Lifers
            </h3>
            <p className="text-xs text-[#AAAAAA]">
              Artists you binged in a fever vs. steady lifers, tagged with the very first Gateway Track you played.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pgData.obsessions.slice(0, 10).map((obs) => {
              const maxP = Math.max(...obs.timeline.map((t) => t.plays), 1);
              return (
                <div key={obs.artist} className="rounded-xl border border-white/10 bg-[#15161C] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{obs.artist}</p>
                      <p className="font-mono text-[10px] text-[#AAAAAA]">
                        {obs.total_plays} plays · Peak {obs.peak_month} ({obs.peak_plays})
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                        obs.archetype === "Fever Spike"
                          ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                          : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      }`}
                    >
                      {obs.archetype}
                    </span>
                  </div>

                  {/* Mini sparkbars */}
                  <div className="flex items-end gap-0.5 h-8 pt-1">
                    {obs.timeline.map((pt) => (
                      <div
                        key={pt.ym}
                        title={`${pt.ym}: ${pt.plays} plays`}
                        className="flex-1 rounded-t bg-white/40 hover:bg-amber-400 transition-colors"
                        style={{ height: `${Math.max(12, Math.round((pt.plays / maxP) * 100))}%` }}
                      />
                    ))}
                  </div>

                  {obs.gateway && (
                    <button
                      type="button"
                      onClick={() => void playTrackByQuery(obs.artist, obs.gateway!.track)}
                      className="w-full text-left rounded-lg bg-black/35 hover:bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-mono text-white/75 truncate"
                    >
                      Gateway ({obs.gateway.first_played_at}): <span className="text-white">{obs.gateway.track}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Loyalty vs False Starts + Genre-Colored Sonics Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {pgData && (
          <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
            <h3 className="text-base font-semibold text-white">Never-Skip vs. False Starts</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                  100% Finish Loyalty
                </p>
                {pgData.loyalty.never_skip.slice(0, 6).map((t) => (
                  <button
                    key={`ns-${t.track}-${t.artist}`}
                    type="button"
                    onClick={() => void playTrackByQuery(t.artist, t.track, t.artwork_url)}
                    className="w-full rounded-lg border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] px-3 py-2 text-left flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{t.track}</p>
                      <p className="text-[10px] text-[#AAAAAA] truncate">{t.artist}</p>
                    </div>
                    <span className="font-mono text-[10px] text-emerald-300 shrink-0">
                      {t.rate_pct}% ({t.qualified_plays})
                    </span>
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-rose-400">
                  False-Start Hall of Shame
                </p>
                {pgData.loyalty.false_starts.slice(0, 6).map((t) => (
                  <button
                    key={`fs-${t.track}-${t.artist}`}
                    type="button"
                    onClick={() => void playTrackByQuery(t.artist, t.track, t.artwork_url)}
                    className="w-full rounded-lg border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] px-3 py-2 text-left flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{t.track}</p>
                      <p className="text-[10px] text-[#AAAAAA] truncate">{t.artist}</p>
                    </div>
                    <span className="font-mono text-[10px] text-rose-300 shrink-0">
                      {t.rate_pct}% skipped
                    </span>
                  </button>
                ))}
                {pgData.loyalty.false_starts.length === 0 && (
                  <p className="text-xs text-[#717171]">No heavy false-starts logged yet.</p>
                )}
              </div>
            </div>
          </section>
        )}

        {pgData && (
          <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-amber-400" />
                  Sonics Calendar ({pgData.calendar.year})
                </h3>
                <p className="text-xs text-[#AAAAAA]">
                  Colored by each day&apos;s dominant genre. Click any day to re-live it.
                </p>
              </div>
              {pgData.calendar.available_years.length > 1 && (
                <select
                  value={pgData.calendar.year}
                  onChange={(e) => void loadCalendarYear(Number(e.target.value))}
                  className="rounded-lg border border-white/15 bg-[#161616] px-2.5 py-1 font-mono text-xs text-white"
                >
                  {pgData.calendar.available_years.map((yr) => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {pgData.calendar.days.map((d) => {
                const alpha = 0.25 + Math.min(0.75, (d.hours / maxCalHours) * 0.75);
                const isSelectedDay = selectedDate === d.date;
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => void loadReliveDate(d.date, true)}
                    title={`${d.date}: ${d.hours}h (${d.plays} plays) · ${d.primary_genre || "Mixed"}`}
                    className={`h-3.5 w-3.5 rounded-[3px] transition-transform hover:scale-125 ${
                      isSelectedDay ? "ring-2 ring-white scale-125" : ""
                    }`}
                    style={{
                      backgroundColor: `hsla(${d.hue}, 80%, 56%, ${alpha.toFixed(2)})`,
                    }}
                  />
                );
              })}
              {pgData.calendar.days.length === 0 && (
                <p className="text-xs text-[#717171]">No days logged for this year.</p>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
