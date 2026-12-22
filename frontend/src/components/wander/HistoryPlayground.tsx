"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Music2,
  Play,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  createEraClash,
  EraClashResponse,
  getArtworkSrc,
  getHistoryPlayground,
  getReliveDay,
  getVaultTrivia,
  HistoryPlaygroundResponse,
  PlayerTrackItem,
  ReliveDayResponse,
  VaultTriviaRound,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const TIME_WINDOWS = [
  { id: "night", label: "Late night" },
  { id: "morning", label: "Morning" },
  { id: "afternoon", label: "Afternoon" },
  { id: "evening", label: "Evening" },
];

const WINDOW_GRADIENTS: Record<string, string> = {
  night: "from-indigo-500/20 via-slate-900/20 to-transparent",
  morning: "from-amber-400/20 via-orange-900/10 to-transparent",
  afternoon: "from-sky-400/20 via-cyan-900/10 to-transparent",
  evening: "from-rose-400/20 via-purple-900/10 to-transparent",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseDateParts(dateStr: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function formatDayLabel(dateStr: string): string {
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr || "Pick a date";
  const d = new Date(parsed.year, parsed.month - 1, parsed.day);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function CoverTile({
  url,
  alt,
  className = "h-full w-full",
  iconClass = "h-5 w-5",
}: {
  url?: string | null;
  alt: string;
  className?: string;
  iconClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);
  if (url && !failed) {
    return (
      <img
        src={getArtworkSrc(url, { size: 320 })}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`${className} object-cover`}
      />
    );
  }
  return (
    <div className={`${className} flex items-center justify-center bg-white/[0.05] text-white/30`}>
      <Music2 className={iconClass} />
    </div>
  );
}

function SparkArea({
  points,
  accent = "rgba(255,255,255,0.8)",
}: {
  points: Array<{ ym: string; plays: number }>;
  accent?: string;
}) {
  if (points.length === 0) return null;
  const max = Math.max(...points.map((p) => p.plays), 1);
  const w = 180;
  const h = 44;
  const step = points.length > 1 ? w / (points.length - 1) : w;
  const coords = points.map((p, i) => ({
    x: points.length > 1 ? i * step : w / 2,
    y: h - 3 - (p.plays / max) * (h - 8),
  }));
  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${h} L${coords[0].x.toFixed(1)},${h} Z`;
  const peak = coords.reduce((best, c) => (c.y < best.y ? c : best), coords[0]);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-11 overflow-visible" preserveAspectRatio="none">
      <path d={areaPath} fill={accent} fillOpacity={0.14} />
      <path d={linePath} fill="none" stroke={accent} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={peak.x} cy={peak.y} r={2.8} fill="#FFFFFF" />
    </svg>
  );
}

function CustomDatePicker({
  value,
  activeDates,
  notableDays = [],
  onChange,
}: {
  value: string;
  activeDates: Map<string, { plays: number; hue: number }>;
  notableDays?: Array<{ date: string; plays: number; label: string }>;
  onChange: (dateStr: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const parsed = parseDateParts(value);
  const today = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }, []);
  const [viewYear, setViewYear] = useState<number>(() => parsed?.year || new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => (parsed ? parsed.month - 1 : new Date().getMonth()));

  useEffect(() => {
    if (open && parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month - 1);
    }
  }, [open, parsed?.year, parsed?.month]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ dateStr: string; day: number } | null> = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        dateStr: `${viewYear}-${pad2(viewMonth + 1)}-${pad2(d)}`,
        day: d,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Choose day"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex h-[34px] min-w-[184px] items-center justify-between gap-2.5 rounded-full border border-white/10 bg-white/[0.08] px-3.5 text-xs font-medium text-white backdrop-blur-md hover:bg-white/[0.12] focus:border-white/30 focus:outline-none transition-colors"
      >
        <span className="inline-flex items-center gap-2 truncate">
          <CalendarDays className="h-3.5 w-3.5 text-white/65 shrink-0" />
          <span className="truncate">{formatDayLabel(value)}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 text-white/65 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select date"
          className="absolute right-0 z-30 mt-2 w-[292px] rounded-2xl border border-white/10 bg-[#121212] p-3.5 shadow-[0_18px_50px_rgba(0,0,0,0.65)] space-y-3"
        >
          <div className="flex items-center justify-between px-0.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold text-white">
              {MONTH_NAMES[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((wd) => (
              <span key={wd} className="text-[10px] font-medium uppercase tracking-wider text-[#717171] py-1">
                {wd}
              </span>
            ))}
            {calendarCells.map((cell, idx) => {
              if (!cell) return <span key={`empty-${idx}`} />;
              const selected = value === cell.dateStr;
              const isToday = today === cell.dateStr;
              const meta = activeDates.get(cell.dateStr);
              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => {
                    onChange(cell.dateStr);
                    setOpen(false);
                  }}
                  title={
                    meta
                      ? `${formatDayLabel(cell.dateStr)} · ${meta.plays} plays`
                      : formatDayLabel(cell.dateStr)
                  }
                  className={`relative flex h-8 w-8 mx-auto items-center justify-center rounded-lg text-xs tabular-nums transition-colors ${
                    selected
                      ? "bg-white text-[#030303] font-semibold"
                      : isToday
                      ? "border border-white/25 text-white hover:bg-white/10"
                      : meta
                      ? "text-[#D7D7D7] hover:bg-white/10 hover:text-white"
                      : "text-white/35 hover:bg-white/[0.06] hover:text-white/75"
                  }`}
                >
                  {cell.day}
                  {meta && !selected && (
                    <span className="absolute bottom-1 h-1 w-1 rounded-full bg-white/70" />
                  )}
                </button>
              );
            })}
          </div>

          {notableDays.length > 0 && (
            <div className="border-t border-white/[0.08] pt-2.5 space-y-1.5">
              <p className="text-[10px] font-medium uppercase tracking-wider text-[#717171] px-0.5">
                Notable days
              </p>
              <div className="flex flex-wrap gap-1.5">
                {notableDays.slice(0, 3).map((d) => {
                  const active = value === d.date;
                  return (
                    <button
                      key={`${d.label}-${d.date}`}
                      type="button"
                      onClick={() => {
                        onChange(d.date);
                        setOpen(false);
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                        active
                          ? "bg-white text-[#030303] font-semibold"
                          : "border border-white/10 bg-white/[0.04] text-[#AAAAAA] hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      {formatDayLabel(d.date)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function HistoryPlayground() {
  const { playTrackByQuery, playList } = usePlayer();
  const [pgData, setPgData] = useState<HistoryPlaygroundResponse | null>(null);
  const [reliveData, setReliveData] = useState<ReliveDayResponse | null>(null);
  const [triviaRounds, setTriviaRounds] = useState<VaultTriviaRound[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedDate, setSelectedDate] = useState<string>("");
  const [calendarYear, setCalendarYear] = useState<number | undefined>(undefined);
  const [showTimeline, setShowTimeline] = useState(false);

  // Compare two times (shared mode: years or time of day)
  const [sliceMode, setSliceMode] = useState<"year" | "time_of_day">("time_of_day");
  const [sliceAVal, setSliceAVal] = useState("night");
  const [sliceBVal, setSliceBVal] = useState("afternoon");
  const [clashData, setClashData] = useState<EraClashResponse | null>(null);
  const [clashing, setClashing] = useState(false);
  const [clashError, setClashError] = useState<string | null>(null);

  // Quiz state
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
        const years = pg.calendar?.available_years || [];
        if (years.length >= 2) {
          setSliceMode("year");
          setSliceAVal(String(years[years.length - 1]));
          setSliceBVal(String(years[0]));
        } else {
          setSliceMode("time_of_day");
          setSliceAVal("night");
          setSliceBVal("afternoon");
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

  const dayCovers = useMemo(() => {
    const out: Array<{ track: string; artist: string; artwork_url: string | null; count: number; local_time: string }> = [];
    const index = new Map<string, number>();
    for (const s of reliveData?.streams || []) {
      if (!s.is_qualified_play) continue;
      const key = `${s.artist.toLowerCase()}||${s.track.toLowerCase()}`;
      const existing = index.get(key);
      if (existing !== undefined) {
        out[existing].count += 1;
        if (!out[existing].artwork_url && s.artwork_url) out[existing].artwork_url = s.artwork_url;
      } else {
        index.set(key, out.length);
        out.push({
          track: s.track,
          artist: s.artist,
          artwork_url: s.artwork_url || null,
          count: 1,
          local_time: s.local_time,
        });
      }
    }
    return out.slice(0, 14);
  }, [reliveData]);

  const activeDateMap = useMemo(() => {
    const map = new Map<string, { plays: number; hue: number }>();
    for (const d of pgData?.calendar.days || []) {
      map.set(d.date, { plays: d.plays, hue: d.hue });
    }
    return map;
  }, [pgData]);

  const calendarLegend = useMemo(() => {
    const counts = new Map<string, { hue: number; count: number }>();
    for (const d of pgData?.calendar.days || []) {
      if (!d.primary_genre) continue;
      const prev = counts.get(d.primary_genre);
      if (prev) prev.count += 1;
      else counts.set(d.primary_genre, { hue: d.hue, count: 1 });
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 6)
      .map(([genre, meta]) => ({ genre, hue: meta.hue }));
  }, [pgData]);

  const calendarMonths = useMemo(() => {
    const days = pgData?.calendar.days || [];
    const byMonth = new Map<number, Map<number, (typeof days)[number]>>();
    for (const d of days) {
      const p = parseDateParts(d.date);
      if (!p) continue;
      let m = byMonth.get(p.month);
      if (!m) {
        m = new Map();
        byMonth.set(p.month, m);
      }
      m.set(p.day, d);
    }
    const year = pgData?.calendar.year || new Date().getFullYear();
    return Array.from({ length: 12 }, (_, idx) => {
      const month = idx + 1;
      const firstDow = new Date(year, idx, 1).getDay();
      const totalDays = new Date(year, idx + 1, 0).getDate();
      const map = byMonth.get(month) || new Map();
      return {
        month,
        name: SHORT_MONTHS[idx],
        firstDow,
        totalDays,
        days: map,
        hasActivity: map.size > 0,
      };
    });
  }, [pgData]);

  const loadReliveDate = async (dateStr: string, scrollToSection = false) => {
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
        { kind: sliceMode, value: sliceAVal },
        { kind: sliceMode, value: sliceBVal },
        6
      );
      setClashData(res);
      if (!res.tracks?.length) {
        setClashError("No songs found for one or both choices.");
      }
    } catch (err) {
      setClashError(err instanceof Error ? err.message : "Could not build mix.");
    } finally {
      setClashing(false);
    }
  };

  const handlePlayReliveDay = () => {
    if (!reliveData?.streams?.length) return;
    const playable: PlayerTrackItem[] = [];
    const seen = new Set<string>();
    for (const s of reliveData.streams) {
      if (!s.video_id || seen.has(s.video_id)) continue;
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
          if (Number.isFinite(a.duration) && a.duration > 10) {
            a.currentTime = 4;
          }
        } catch {}
        void a.play().catch(() => {});
        audioStopTimerRef.current = window.setTimeout(() => {
          a.pause();
        }, 5000);
      };
      a.addEventListener("loadedmetadata", startPlayback, { once: true });
      a.load();
    } catch {}
  };

  if (loading && !pgData) {
    return (
      <div className="space-y-6">
        <div className="h-72 rounded-2xl border border-white/10 bg-white/[0.03] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-64 rounded-2xl border border-white/10 bg-white/[0.03] animate-pulse" />
          <div className="h-64 rounded-2xl border border-white/10 bg-white/[0.03] animate-pulse" />
        </div>
      </div>
    );
  }

  const currentRound = triviaRounds[triviaIdx] || null;
  const maxCalHours = Math.max(...(pgData?.calendar.days.map((d) => d.hours) || [1]), 0.5);
  const availableYears = pgData?.calendar?.available_years || [];

  return (
    <div className="space-y-6">
      {/* 1. On this day — cover gallery first, timeline on demand */}
      <section
        ref={reliveSectionRef}
        className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white tracking-tight">On this day</h2>
            <p className="text-xs text-white/55 mt-0.5">
              Pick a date to see and replay what you listened to.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CustomDatePicker
              value={selectedDate}
              activeDates={activeDateMap}
              notableDays={reliveData?.quick_jumps || []}
              onChange={(d) => void loadReliveDate(d)}
            />
            {reliveData?.streams?.length ? (
              <button
                type="button"
                onClick={handlePlayReliveDay}
                className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Play day
              </button>
            ) : null}
          </div>
        </div>

        {reliveData?.quick_jumps?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {reliveData.quick_jumps.map((q) => {
              const active = selectedDate === q.date;
              return (
                <button
                  key={`${q.label}-${q.date}`}
                  type="button"
                  onClick={() => void loadReliveDate(q.date)}
                  title={formatDayLabel(q.date)}
                  className={`rounded-full px-3 py-1.5 text-xs transition-colors ${
                    active
                      ? "bg-white text-[#030303] font-semibold"
                      : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                  }`}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {dayCovers.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-3">
            {dayCovers.map((c) => (
              <div key={`${c.artist}-${c.track}`} className="group space-y-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => void playTrackByQuery(c.artist, c.track, c.artwork_url)}
                  className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.05] block"
                  aria-label={`Play ${c.track}`}
                >
                  <CoverTile url={c.artwork_url} alt={c.track} />
                  <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#030303]">
                      <Play className="h-4 w-4 fill-current ml-0.5" />
                    </span>
                  </div>
                  {c.count > 1 && (
                    <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 backdrop-blur-md px-1.5 py-0.5 text-[10px] font-medium text-white tabular-nums">
                      {c.count}×
                    </span>
                  )}
                </button>
                <div className="min-w-0 px-0.5">
                  <button
                    type="button"
                    onClick={() => void playTrackByQuery(c.artist, c.track, c.artwork_url)}
                    className="block w-full truncate text-left text-xs font-medium text-white hover:underline"
                  >
                    {c.track}
                  </button>
                  <Link
                    href={`/channel/${encodeURIComponent(c.artist)}`}
                    className="block truncate text-[11px] text-white/50 hover:text-white hover:underline"
                  >
                    {c.artist}
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-xs text-white/40">
            Nothing played on this date.
          </p>
        )}

        {reliveData?.streams?.length ? (
          <div className="pt-1 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setShowTimeline((v) => !v)}
              className="inline-flex items-center gap-1.5 py-1 text-xs text-white/55 hover:text-white transition-colors"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showTimeline ? "rotate-180" : ""}`} />
              {showTimeline ? "Hide timeline" : `Show full timeline (${reliveData.streams.length})`}
            </button>
            {showTimeline && (
              <div className="mt-2 max-h-64 overflow-y-auto divide-y divide-white/[0.06] pr-1">
                {reliveData.streams.slice(0, 200).map((s, i) => (
                  <div
                    key={`${s.local_dt}-${i}`}
                    className="group flex items-center justify-between gap-3 py-1.5 px-1.5 rounded-lg hover:bg-white/[0.05] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="font-mono text-[11px] text-white/35 w-11 shrink-0 tabular-nums">
                        {s.local_time}
                      </span>
                      <button
                        type="button"
                        onClick={() => void playTrackByQuery(s.artist, s.track, s.artwork_url)}
                        className="truncate text-xs font-medium text-white hover:underline text-left"
                      >
                        {s.track}
                      </button>
                      <Link
                        href={`/channel/${encodeURIComponent(s.artist)}`}
                        className="truncate text-xs text-white/45 hover:text-white hover:underline"
                      >
                        {s.artist}
                      </Link>
                    </div>
                    {!s.is_qualified_play && (
                      <span className="shrink-0 text-[10px] text-white/40">Skipped</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* 2. Year in color — big visual calendar */}
      {pgData && (
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">Year in color</h3>
              <p className="text-xs text-white/55 mt-0.5">
                Every day colored by what you played most. Click any square to see that day.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {calendarLegend.length > 0 && (
                <div className="hidden xl:flex items-center gap-3 text-[11px] text-white/55">
                  {calendarLegend.map((item) => (
                    <span key={item.genre} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-[2px]"
                        style={{ backgroundColor: `hsl(${item.hue}, 72%, 58%)` }}
                      />
                      {item.genre}
                    </span>
                  ))}
                </div>
              )}
              {availableYears.length > 1 && (
                <div className="inline-flex rounded-full bg-white/[0.06] p-0.5 text-xs">
                  {availableYears.map((yr) => (
                    <button
                      key={`cal-yr-${yr}`}
                      type="button"
                      onClick={() => void loadCalendarYear(yr)}
                      className={`rounded-full px-3 py-1 tabular-nums transition-colors ${
                        pgData.calendar.year === yr
                          ? "bg-white text-[#030303] font-semibold"
                          : "text-white/65 hover:text-white"
                      }`}
                    >
                      {yr}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-5 gap-y-4">
            {calendarMonths.map((m) => (
              <div key={m.month} className={m.hasActivity ? "space-y-2" : "space-y-2 opacity-30"}>
                <p className="text-[11px] font-semibold text-white/75">{m.name}</p>
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: m.firstDow }).map((_, i) => (
                    <span key={`p-${m.month}-${i}`} className="aspect-square" />
                  ))}
                  {Array.from({ length: m.totalDays }).map((_, i) => {
                    const dayNum = i + 1;
                    const entry = m.days.get(dayNum);
                    const dateStr = `${pgData.calendar.year}-${pad2(m.month)}-${pad2(dayNum)}`;
                    if (!entry) {
                      return (
                        <span
                          key={dateStr}
                          className="aspect-square rounded-[3px] bg-white/[0.05]"
                        />
                      );
                    }
                    const alpha = 0.32 + Math.min(0.68, (entry.hours / maxCalHours) * 0.68);
                    const isSelectedDay = selectedDate === dateStr;
                    return (
                      <button
                        key={dateStr}
                        type="button"
                        onClick={() => void loadReliveDate(dateStr, true)}
                        title={`${formatDayLabel(dateStr)} · ${entry.primary_genre || "Mixed"}`}
                        className={`aspect-square rounded-[3px] transition-transform hover:scale-125 ${
                          isSelectedDay ? "ring-1 ring-white scale-125" : ""
                        }`}
                        style={{
                          backgroundColor: `hsla(${entry.hue}, 74%, 60%, ${alpha.toFixed(2)})`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Always finish vs quick skips — cover art grids with completion bars */}
      {pgData && (
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">Always finish vs. quick skips</h3>
            <p className="text-xs text-white/55 mt-0.5">
              Songs you usually play all the way through next to ones you tend to skip early.
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/80">
                Always finish
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {pgData.loyalty.never_skip.slice(0, 4).map((t) => (
                  <div key={`ns-${t.track}-${t.artist}`} className="group space-y-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => void playTrackByQuery(t.artist, t.track, t.artwork_url)}
                      className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.05] block"
                    >
                      <CoverTile url={t.artwork_url} alt={t.track} />
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                        <div
                          className="h-full bg-emerald-400"
                          style={{ width: `${Math.min(100, t.rate_pct)}%` }}
                        />
                      </div>
                      <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Play className="h-5 w-5 text-white fill-current ml-0.5" />
                      </div>
                    </button>
                    <p className="truncate text-xs font-medium text-white">{t.track}</p>
                    <Link
                      href={`/channel/${encodeURIComponent(t.artist)}`}
                      className="block truncate text-[11px] text-white/50 hover:text-white hover:underline"
                    >
                      {t.artist}
                    </Link>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-300/80">
                Quick skips
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {pgData.loyalty.false_starts.slice(0, 4).map((t) => (
                  <div key={`fs-${t.track}-${t.artist}`} className="group space-y-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => void playTrackByQuery(t.artist, t.track, t.artwork_url)}
                      className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.05] block"
                    >
                      <CoverTile url={t.artwork_url} alt={t.track} />
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                        <div
                          className="h-full bg-rose-400"
                          style={{ width: `${Math.min(100, t.rate_pct)}%` }}
                        />
                      </div>
                      <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Play className="h-5 w-5 text-white fill-current ml-0.5" />
                      </div>
                    </button>
                    <p className="truncate text-xs font-medium text-white">{t.track}</p>
                    <Link
                      href={`/channel/${encodeURIComponent(t.artist)}`}
                      className="block truncate text-[11px] text-white/50 hover:text-white hover:underline"
                    >
                      {t.artist}
                    </Link>
                  </div>
                ))}
                {pgData.loyalty.false_starts.length === 0 && (
                  <p className="col-span-4 py-4 text-xs text-white/40">No frequent skips yet.</p>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 4. Phases & favorites — smooth curve visual cards with first song art */}
      {pgData && pgData.obsessions.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">Phases & favorites</h3>
            <p className="text-xs text-white/55 mt-0.5">
              Artists you binged for a stretch compared to ones you keep coming back to.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {pgData.obsessions.slice(0, 8).map((obs) => {
              const isPhase = obs.archetype === "Fever Spike";
              return (
                <div
                  key={obs.artist}
                  className="rounded-2xl bg-white/[0.04] hover:bg-white/[0.06] p-4 space-y-3 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/channel/${encodeURIComponent(obs.artist)}`}
                      className="text-sm font-semibold text-white truncate hover:underline"
                    >
                      {obs.artist}
                    </Link>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        isPhase ? "bg-white text-[#030303]" : "bg-white/10 text-white/75"
                      }`}
                    >
                      {isPhase ? "Phase" : "Favorite"}
                    </span>
                  </div>

                  <SparkArea
                    points={obs.timeline}
                    accent={isPhase ? "rgba(255,255,255,0.9)" : "rgba(167,243,208,0.85)"}
                  />

                  {obs.gateway && (
                    <button
                      type="button"
                      onClick={() => void playTrackByQuery(obs.artist, obs.gateway!.track, obs.gateway?.artwork_url)}
                      className="w-full flex items-center gap-2.5 pt-1 text-left group"
                    >
                      <div className="h-8 w-8 shrink-0 rounded-md overflow-hidden bg-white/[0.06]">
                        <CoverTile url={obs.gateway.artwork_url} alt={obs.gateway.track} iconClass="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] text-white/40">First song</p>
                        <p className="text-xs text-white/85 group-hover:underline truncate">
                          {obs.gateway.track}
                        </p>
                      </div>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Morning to night — 4 atmospheric cards */}
      {pgData && pgData.split_brain.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">Morning to night</h3>
            <p className="text-xs text-white/55 mt-0.5">
              Who you listen to most during different parts of the day.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {pgData.split_brain.map((w) => (
              <div
                key={w.window}
                className={`rounded-2xl bg-gradient-to-b ${WINDOW_GRADIENTS[w.window] || "from-white/10 to-transparent"} border border-white/[0.06] p-4 space-y-3`}
              >
                <div className="flex items-baseline justify-between">
                  <p className="text-sm font-semibold text-white">{w.label}</p>
                  <span className="text-xs font-medium text-white/70 tabular-nums">{w.share_pct}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-white/80"
                    style={{ width: `${Math.min(100, Math.max(4, w.share_pct))}%` }}
                  />
                </div>
                <div className="space-y-1 pt-1">
                  {w.signature_artists.slice(0, 4).map((a) => (
                    <Link
                      key={a.artist}
                      href={`/channel/${encodeURIComponent(a.artist)}`}
                      className="block truncate text-xs text-white/80 hover:text-white hover:underline py-0.5"
                    >
                      {a.artist}
                    </Link>
                  ))}
                  {w.signature_artists.length === 0 && (
                    <p className="text-[11px] text-white/40">Even mix of artists.</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 6. Compare two times + Song quiz */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">Mix two sides</h3>
              <p className="text-xs text-white/55 mt-0.5">
                Pick two periods to alternate songs from each in one playlist.
              </p>
            </div>
            {availableYears.length >= 2 && (
              <div className="inline-flex rounded-full bg-white/[0.06] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setSliceMode("time_of_day");
                    setSliceAVal("night");
                    setSliceBVal("afternoon");
                    setClashData(null);
                  }}
                  className={`rounded-full px-3 py-1 transition-colors ${
                    sliceMode === "time_of_day" ? "bg-white text-[#030303] font-semibold" : "text-white/65 hover:text-white"
                  }`}
                >
                  Time of day
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSliceMode("year");
                    setSliceAVal(String(availableYears[availableYears.length - 1]));
                    setSliceBVal(String(availableYears[0]));
                    setClashData(null);
                  }}
                  className={`rounded-full px-3 py-1 transition-colors ${
                    sliceMode === "year" ? "bg-white text-[#030303] font-semibold" : "text-white/65 hover:text-white"
                  }`}
                >
                  Year
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start gap-4 text-xs">
            <div className="flex-1 space-y-2">
              <p className="text-[11px] font-medium text-white/45">First side</p>
              <div className="flex flex-wrap gap-1.5">
                {sliceMode === "year"
                  ? availableYears.map((yr) => (
                      <button
                        key={`a-${yr}`}
                        type="button"
                        onClick={() => setSliceAVal(String(yr))}
                        className={`rounded-full px-3 py-1 tabular-nums transition-colors ${
                          sliceAVal === String(yr)
                            ? "bg-white text-[#030303] font-semibold"
                            : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                        }`}
                      >
                        {yr}
                      </button>
                    ))
                  : TIME_WINDOWS.map((w) => (
                      <button
                        key={`a-${w.id}`}
                        type="button"
                        onClick={() => setSliceAVal(w.id)}
                        className={`rounded-full px-3 py-1 transition-colors ${
                          sliceAVal === w.id
                            ? "bg-white text-[#030303] font-semibold"
                            : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
              </div>
            </div>

            <span className="hidden sm:inline-flex self-center pt-5 text-[11px] font-medium text-white/30">
              vs
            </span>

            <div className="flex-1 space-y-2">
              <p className="text-[11px] font-medium text-white/45">Second side</p>
              <div className="flex flex-wrap gap-1.5">
                {sliceMode === "year"
                  ? availableYears.map((yr) => (
                      <button
                        key={`b-${yr}`}
                        type="button"
                        onClick={() => setSliceBVal(String(yr))}
                        className={`rounded-full px-3 py-1 tabular-nums transition-colors ${
                          sliceBVal === String(yr)
                            ? "bg-white text-[#030303] font-semibold"
                            : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                        }`}
                      >
                        {yr}
                      </button>
                    ))
                  : TIME_WINDOWS.map((w) => (
                      <button
                        key={`b-${w.id}`}
                        type="button"
                        onClick={() => setSliceBVal(w.id)}
                        className={`rounded-full px-3 py-1 transition-colors ${
                          sliceBVal === w.id
                            ? "bg-white text-[#030303] font-semibold"
                            : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={clashing || sliceAVal === sliceBVal}
              onClick={() => void handleBuildClash()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 disabled:opacity-45 transition-colors"
            >
              {clashing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Build mix
            </button>
            {clashData?.tracks?.length ? (
              <button
                type="button"
                onClick={() => playList(clashData.tracks, 0, false)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Play ({clashData.tracks.length})
              </button>
            ) : null}
          </div>
          {clashError && <p className="text-xs text-rose-400">{clashError}</p>}

          {clashData?.items?.length ? (
            <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.06] pr-1">
              {clashData.items.slice(0, 12).map((it, idx) => {
                const sideVal = it.side === "A" ? sliceAVal : sliceBVal;
                const sideLabel =
                  sliceMode === "time_of_day"
                    ? TIME_WINDOWS.find((w) => w.id === sideVal)?.label || sideVal
                    : sideVal;
                return (
                  <div
                    key={`${it.track.video_id}-${idx}`}
                    className="group flex items-center justify-between gap-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => playList(clashData.tracks, idx, false)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <div className="relative h-9 w-9 shrink-0 rounded-md overflow-hidden bg-white/[0.05]">
                        <CoverTile url={it.track.artwork_url} alt={it.track.title} iconClass="h-4 w-4" />
                        <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Play className="h-3.5 w-3.5 text-white fill-current ml-0.5" />
                        </div>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-white truncate">{it.track.title}</p>
                        <p className="text-[11px] text-white/50 truncate">{it.track.artist}</p>
                      </div>
                    </button>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                        it.side === "A"
                          ? "bg-white text-[#030303]"
                          : "bg-white/10 text-white/75"
                      }`}
                    >
                      {sideLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-white">Song quiz</h3>
              <p className="text-xs text-white/55 mt-0.5">
                Guess songs and moments from your own listening history.
              </p>
            </div>
            {triviaRounds.length > 0 && (
              <span className="text-xs font-mono text-white/75 tabular-nums">
                {triviaScore}/{triviaRounds.length}
              </span>
            )}
          </div>

          {currentRound ? (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.12em] text-white/40">
                <span>Question {triviaIdx + 1} of {triviaRounds.length}</span>
              </div>
              <p className="text-sm font-medium text-white leading-snug">{currentRound.prompt}</p>

              {currentRound.preview_url && (
                <button
                  type="button"
                  onClick={() => playSnippet(currentRound.preview_url!)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs text-white transition-colors"
                >
                  <Volume2 className="h-3.5 w-3.5 text-white/70" />
                  Play clip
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
                      className={`rounded-xl px-3.5 py-2.5 text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                        !revealed
                          ? "bg-white/[0.06] text-white hover:bg-white/[0.12]"
                          : isCorrect
                          ? "bg-emerald-500/20 text-emerald-200"
                          : chosen
                          ? "bg-rose-500/20 text-rose-200"
                          : "bg-white/[0.03] text-white/35"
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
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.08] text-xs">
                  <span className="text-white/70">{currentRound.fact}</span>
                  {triviaIdx + 1 < triviaRounds.length ? (
                    <button
                      type="button"
                      onClick={() => {
                        stopSnippet();
                        setTriviaIdx((i) => i + 1);
                        setTriviaPick(null);
                      }}
                      className="shrink-0 rounded-full bg-white text-[#030303] px-3.5 py-1 font-semibold hover:bg-white/90 transition-colors"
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
                      className="shrink-0 rounded-full bg-white text-[#030303] px-3.5 py-1 font-semibold hover:bg-white/90 transition-colors"
                    >
                      Play again
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-white/40 py-6">
              Play a few more songs to unlock the quiz.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
