"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudLightning,
  CloudMoon,
  CloudRain,
  Loader2,
  Music2,
  Play,
  Sun,
  Wind,
} from "lucide-react";
import { createYtmPlaylist, getArtworkSrc, getListeningWeather, ListeningWeatherResponse } from "@/lib/api";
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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseYm(ym: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!year || month < 1 || month > 12) return null;
  return { year, month };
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

function formatMonthLabel(ym: string): string {
  const parsed = parseYm(ym);
  if (!parsed) return ym || "Month";
  return `${MONTH_NAMES[parsed.month - 1]} ${parsed.year}`;
}

function formatDayLabel(dateStr: string): string {
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr || "Day";
  const d = new Date(parsed.year, parsed.month - 1, parsed.day);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

function formatPeriodLabel(scope: "month" | "day", target: string | null | undefined): string {
  if (!target) return "Archive";
  return scope === "day" ? formatDayLabel(target) : formatMonthLabel(target);
}

function usePopoverDismiss(open: boolean, ref: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, ref, onClose]);
}

function MonthPicker({
  value,
  availableMonths,
  onChange,
}: {
  value: string;
  availableMonths: Array<{ ym: string; plays: number }>;
  onChange: (ym: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  usePopoverDismiss(open, rootRef, () => setOpen(false));

  const monthPlayMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of availableMonths) map.set(m.ym, m.plays);
    return map;
  }, [availableMonths]);

  const years = useMemo(() => {
    const set = new Set<number>();
    for (const m of availableMonths) {
      const p = parseYm(m.ym);
      if (p) set.add(p.year);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [availableMonths]);

  const parsedValue = parseYm(value);
  const [viewYear, setViewYear] = useState<number>(() => parsedValue?.year || years[years.length - 1] || new Date().getFullYear());

  useEffect(() => {
    if (open && parsedValue) setViewYear(parsedValue.year);
  }, [open, parsedValue?.year]);

  const yearIdx = years.indexOf(viewYear);
  const canPrevYear = yearIdx > 0;
  const canNextYear = yearIdx >= 0 && yearIdx < years.length - 1;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Choose month"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex h-[34px] min-w-[168px] items-center justify-between gap-2.5 rounded-full border border-white/10 bg-white/[0.08] px-3.5 text-xs font-medium text-white backdrop-blur-md hover:bg-white/[0.12] focus:border-white/30 focus:outline-none transition-colors"
      >
        <span className="inline-flex items-center gap-2 truncate">
          <CalendarDays className="h-3.5 w-3.5 text-white/65 shrink-0" />
          <span className="truncate">{formatMonthLabel(value)}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 text-white/65 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select month"
          className="absolute right-0 z-30 mt-2 w-[276px] rounded-2xl border border-white/10 bg-[#121212] p-3.5 shadow-[0_18px_50px_rgba(0,0,0,0.65)]"
        >
          <div className="flex items-center justify-between mb-3 px-0.5">
            <button
              type="button"
              disabled={!canPrevYear}
              onClick={() => canPrevYear && setViewYear(years[yearIdx - 1])}
              aria-label="Previous year"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-25 disabled:hover:bg-transparent transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold text-white tabular-nums">{viewYear}</span>
            <button
              type="button"
              disabled={!canNextYear}
              onClick={() => canNextYear && setViewYear(years[yearIdx + 1])}
              aria-label="Next year"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-25 disabled:hover:bg-transparent transition-colors"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {SHORT_MONTHS.map((label, i) => {
              const ym = `${viewYear}-${pad2(i + 1)}`;
              const plays = monthPlayMap.get(ym) ?? 0;
              const selected = value === ym;
              const available = plays > 0;
              return (
                <button
                  key={ym}
                  type="button"
                  disabled={!available}
                  onClick={() => {
                    onChange(ym);
                    setOpen(false);
                  }}
                  title={available ? `${MONTH_NAMES[i]} ${viewYear} · ${plays} plays` : `No plays in ${MONTH_NAMES[i]} ${viewYear}`}
                  className={`flex flex-col items-center justify-center rounded-xl py-2 px-1 transition-colors ${
                    selected
                      ? "bg-white text-[#030303] font-semibold"
                      : available
                      ? "bg-white/[0.04] text-white hover:bg-white/[0.12]"
                      : "text-white/20 cursor-not-allowed"
                  }`}
                >
                  <span className="text-xs leading-tight">{label}</span>
                  <span
                    className={`mt-0.5 text-[10px] tabular-nums leading-none ${
                      selected ? "text-[#030303]/65" : available ? "text-[#8A8A8A]" : "text-transparent"
                    }`}
                  >
                    {available ? `${plays}` : "0"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function DatePicker({
  value,
  notableDays,
  onChange,
}: {
  value: string;
  notableDays: Array<{ date: string; plays: number }>;
  onChange: (dateStr: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  usePopoverDismiss(open, rootRef, () => setOpen(false));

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

  const notableMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of notableDays) map.set(d.date, d.plays);
    return map;
  }, [notableDays]);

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
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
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
              const notablePlays = notableMap.get(cell.dateStr);
              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => {
                    onChange(cell.dateStr);
                    setOpen(false);
                  }}
                  title={notablePlays ? `${formatDayLabel(cell.dateStr)} · ${notablePlays} plays` : formatDayLabel(cell.dateStr)}
                  className={`relative flex h-8 w-8 mx-auto items-center justify-center rounded-lg text-xs tabular-nums transition-colors ${
                    selected
                      ? "bg-white text-[#030303] font-semibold"
                      : isToday
                      ? "border border-white/25 text-white hover:bg-white/10"
                      : "text-[#D7D7D7] hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {cell.day}
                  {notablePlays && !selected && (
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
                      key={d.date}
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

function TrackCover({ src, alt }: { src: string | null | undefined; alt: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-white/[0.06] text-white/40">
        <Music2 className="h-4 w-4" />
      </div>
    );
  }
  return (
    <img
      src={getArtworkSrc(src, { size: 120 })}
      alt={alt}
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
}

export default function ListeningWeather() {
  const { playTrackByQuery, playList, refreshSidebarLibrary } = usePlayer();
  const [scope, setScope] = useState<"month" | "day">("month");
  const [target, setTarget] = useState<string>("");
  const [data, setData] = useState<ListeningWeatherResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    getListeningWeather(scope, target || undefined)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          if (!target && res.target) setTarget(res.target);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Could not load weather forecast.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scope, target, reloadKey]);

  // Soft animated atmospheric sky canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let cssW = canvas.clientWidth || 640;
    let cssH = canvas.clientHeight || 320;
    const applySize = () => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      cssW = canvas.clientWidth || 640;
      cssH = canvas.clientHeight || 320;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    applySize();
    const ro = new ResizeObserver(applySize);
    ro.observe(canvas);

    const particles = Array.from({ length: 56 }, (_, i) => ({
      x: ((i * 97) % 1000) / 1000,
      y: ((i * 53) % 1000) / 1000,
      speed: 0.35 + ((i * 19) % 100) / 140,
      size: 1 + ((i * 11) % 3),
      phase: i * 1.73,
    }));

    let raf = 0;
    let lastBoltAt = performance.now() - 3400;
    let boltAlpha = 0;
    let boltX = 0.65;
    let meteorProgress = 2;
    let meteorStartX = 0.72;
    let meteorStartY = 0.08;
    let lastMeteorAt = performance.now() - 1800;

    const render = (now: number) => {
      const w = cssW;
      const h = cssH;
      const t = now * 0.001;

      const grad = ctx.createLinearGradient(0, 0, w * 0.25, h);
      grad.addColorStop(0, data.palette.sky_top);
      grad.addColorStop(1, data.palette.sky_bottom);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Ambient drifting glow specific to the condition
      const glowX = w * (0.7 + Math.sin(t * 0.25) * 0.06);
      const glowY = h * (0.24 + Math.cos(t * 0.2) * 0.04);
      const rg = ctx.createRadialGradient(glowX, glowY, 12, glowX, glowY, w * 0.6);
      rg.addColorStop(0, `${data.palette.glow}66`);
      rg.addColorStop(0.45, `${data.palette.glow}22`);
      rg.addColorStop(1, "transparent");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);

      const pType = data.palette.particle;

      if (pType === "rain") {
        // Slanted rain streaks at varying depth
        ctx.lineCap = "round";
        for (const p of particles) {
          p.y = (p.y + p.speed * 0.022) % 1.05;
          p.x = (p.x - p.speed * 0.0055 + 1.05) % 1.05;
          const x0 = p.x * w;
          const y0 = p.y * h;
          const len = 12 + p.size * 8;
          ctx.strokeStyle = `rgba(186, 230, 253, ${(0.18 + p.size * 0.09).toFixed(2)})`;
          ctx.lineWidth = p.size > 2 ? 1.4 : 0.9;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 - len * 0.26, y0 + len);
          ctx.stroke();
        }
      } else if (pType === "sunbeams") {
        // Soft diagonal golden shafts + warm floating motes
        ctx.save();
        for (let b = 0; b < 5; b++) {
          const bx = w * (0.1 + b * 0.22 + Math.sin(t * 0.35 + b * 1.1) * 0.055);
          const beamW = w * (0.09 + (b % 2) * 0.045);
          const beamGrad = ctx.createLinearGradient(bx, 0, bx - w * 0.2, h);
          beamGrad.addColorStop(0, "rgba(251, 191, 36, 0.24)");
          beamGrad.addColorStop(0.55, "rgba(251, 191, 36, 0.09)");
          beamGrad.addColorStop(1, "transparent");
          ctx.fillStyle = beamGrad;
          ctx.beginPath();
          ctx.moveTo(bx - beamW * 0.5, 0);
          ctx.lineTo(bx + beamW * 0.5, 0);
          ctx.lineTo(bx - w * 0.2 + beamW, h);
          ctx.lineTo(bx - w * 0.2 - beamW, h);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        for (const p of particles) {
          p.x = (p.x + p.speed * 0.0014) % 1;
          p.y = (p.y - p.speed * 0.0007 + 1) % 1;
          const a = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.8 + p.phase));
          ctx.fillStyle = `rgba(253, 224, 71, ${a.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (pType === "breeze") {
        // Gentle horizontal wind ribbons + drifting emerald motes
        ctx.lineCap = "round";
        for (let r = 0; r < 6; r++) {
          const baseY = h * (0.14 + r * 0.14);
          const phase = t * (0.85 + r * 0.12) + r * 1.2;
          ctx.strokeStyle = `rgba(110, 231, 183, ${(0.14 + (r % 2) * 0.07).toFixed(2)})`;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          for (let s = 0; s <= 12; s++) {
            const x = (s / 12) * w;
            const y = baseY + Math.sin(phase + s * 0.55) * (9 + r * 2);
            if (s === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        for (const p of particles) {
          p.x = (p.x + p.speed * 0.0032) % 1;
          const yOff = Math.sin(t * 1.4 + p.phase) * 7;
          ctx.fillStyle = "rgba(167, 243, 208, 0.48)";
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h + yOff, p.size * 1.0, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (pType === "lightning") {
        // Moody storm rain + occasional jagged lightning bolt and soft sky flash
        ctx.lineCap = "round";
        for (const p of particles) {
          p.y = (p.y + p.speed * 0.025) % 1.05;
          p.x = (p.x - p.speed * 0.006 + 1.05) % 1.05;
          ctx.strokeStyle = "rgba(251, 113, 133, 0.24)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(p.x * w, p.y * h);
          ctx.lineTo(p.x * w - 5, p.y * h + 16);
          ctx.stroke();
        }

        if (now - lastBoltAt > 2600 && Math.random() < 0.035) {
          lastBoltAt = now;
          boltAlpha = 0.92;
          boltX = 0.3 + Math.random() * 0.5;
        }
        if (boltAlpha > 0.02) {
          ctx.fillStyle = `rgba(255, 241, 242, ${(boltAlpha * 0.14).toFixed(3)})`;
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = `rgba(255, 241, 242, ${(boltAlpha * 0.85).toFixed(3)})`;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          let bx = w * boltX;
          let by = 0;
          ctx.moveTo(bx, by);
          for (let seg = 1; seg <= 6; seg++) {
            bx += Math.sin(lastBoltAt + seg * 2.9) * 28;
            by = (seg / 6) * h * 0.72;
            ctx.lineTo(bx, by);
          }
          ctx.stroke();
          boltAlpha *= 0.89;
        }
      } else {
        // Stars / Late-Night Haze: drifting twinkling starfield + occasional shooting star
        for (const p of particles) {
          p.x = (p.x + p.speed * 0.00028) % 1;
          const twinkle = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * (1.2 + p.speed) + p.phase));
          ctx.fillStyle = `rgba(224, 231, 255, ${twinkle.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * 0.95, 0, Math.PI * 2);
          ctx.fill();
        }

        if (meteorProgress >= 1 && now - lastMeteorAt > 3600 && Math.random() < 0.02) {
          lastMeteorAt = now;
          meteorProgress = 0;
          meteorStartX = 0.45 + Math.random() * 0.45;
          meteorStartY = 0.05 + Math.random() * 0.28;
        }
        if (meteorProgress < 1) {
          meteorProgress += 0.028;
          const mx = (meteorStartX - meteorProgress * 0.28) * w;
          const my = (meteorStartY + meteorProgress * 0.26) * h;
          const tailX = mx + 72;
          const tailY = my - 46;
          const alpha = Math.sin(Math.min(1, meteorProgress) * Math.PI) * 0.85;
          const mGrad = ctx.createLinearGradient(mx, my, tailX, tailY);
          mGrad.addColorStop(0, `rgba(224, 231, 255, ${alpha.toFixed(2)})`);
          mGrad.addColorStop(1, "transparent");
          ctx.strokeStyle = mGrad;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();
        }
      }

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [data]);

  useEffect(() => {
    setSaveMsg(null);
  }, [scope, target, data?.target]);

  const featuredTrackItems = useMemo(() => {
    if (!data?.featured_tracks?.length) return [];
    return data.featured_tracks
      .filter((t) => Boolean(t.title) && Boolean(t.artist))
      .map((t) => ({
        video_id: t.video_id || "",
        title: t.title,
        artist: t.artist,
        artwork_url: t.artwork_url ?? null,
        source: "weather",
      }));
  }, [data]);

  const handlePlayAll = () => {
    const playable = featuredTrackItems.filter((t) => t.video_id);
    if (playable.length > 0) {
      playList(playable, 0, false);
      return;
    }
    const first = featuredTrackItems[0];
    if (first) void playTrackByQuery(first.artist, first.title, first.artwork_url);
  };

  const handleSaveToPlaylist = async () => {
    if (!data || savingPlaylist) return;
    const videoIds = featuredTrackItems.map((t) => t.video_id).filter(Boolean);
    if (videoIds.length === 0) {
      setSaveMsg("No playable tracks to save for this period.");
      return;
    }
    setSavingPlaylist(true);
    setSaveMsg(null);
    try {
      const label = data.scope === "day" ? "Day" : "Month";
      const targetLabel = formatPeriodLabel(data.scope as "month" | "day", data.target) || "Recent";
      const title = `Weather: ${targetLabel}`.slice(0, 120);
      const description = `${label} listening weather for ${targetLabel}. ${data.title}`.slice(0, 300);
      const res = await createYtmPlaylist(title, description, videoIds, "PRIVATE");
      setSaveMsg(res.message || "Saved to playlist");
      void refreshSidebarLibrary();
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : "Couldn't save this playlist.");
    } finally {
      setSavingPlaylist(false);
    }
  };

  const ConditionIcon =
    data?.condition === "storm"
      ? CloudLightning
      : data?.condition === "haze"
      ? CloudMoon
      : data?.condition === "prism"
      ? CloudRain
      : data?.condition === "golden"
      ? Sun
      : Wind;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-white tracking-tight">Listening Weather</h2>
          <p className="text-sm text-[#AAAAAA] max-w-2xl">
            Pick a day or month to see the mood of your listening, then play or save the tracks that defined it.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex h-[34px] items-center gap-0.5 rounded-full bg-white/[0.08] border border-white/10 p-1 text-xs font-medium backdrop-blur-md">
            {(["month", "day"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setScope(s);
                  setTarget("");
                }}
                className={`h-full rounded-full px-3.5 transition-colors duration-200 ${
                  scope === s
                    ? "bg-white text-[#030303] font-semibold shadow-sm"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {s === "month" ? "Month" : "Day"}
              </button>
            ))}
          </div>

          {data && scope === "month" && data.available_months.length > 0 ? (
            <MonthPicker
              value={target || data.target || data.available_months[0]?.ym || ""}
              availableMonths={data.available_months}
              onChange={setTarget}
            />
          ) : data && scope === "day" ? (
            <DatePicker
              value={target || data.target || ""}
              notableDays={data.notable_days}
              onChange={setTarget}
            />
          ) : (
            <div className="h-[34px] w-[168px] rounded-full bg-white/[0.08] border border-white/10 animate-pulse" />
          )}
        </div>
      </div>

      {loading && !data ? (
        <div className="h-80 rounded-xl bg-[#0F0F0F] animate-pulse" />
      ) : errorMsg && !data ? (
        <div className="h-56 rounded-xl border border-white/[0.08] bg-[#0F0F0F] flex flex-col items-center justify-center gap-3 text-xs text-[#AAAAAA]">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
          >
            Retry
          </button>
        </div>
      ) : data ? (
        <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#0F0F0F]">
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
          {loading && (
            <div className="pointer-events-none absolute right-4 top-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-3 py-1 text-[11px] font-medium text-white/90">
              <Loader2 className="h-3 w-3 animate-spin" />
              Updating forecast
            </div>
          )}
          <div
            className={`relative z-10 p-6 sm:p-8 bg-gradient-to-t from-black/60 via-black/20 to-transparent space-y-6 transition-opacity duration-200 ${
              loading ? "opacity-55 pointer-events-none" : "opacity-100"
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-3 max-w-2xl">
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/55 px-3 py-1 text-[11px] font-medium text-white/90">
                  <ConditionIcon className="h-3.5 w-3.5 text-white/80" />
                  <span>{formatPeriodLabel(data.scope as "month" | "day", data.target)}{data.top_genre ? ` · ${data.top_genre}` : ""}</span>
                </div>
                <div className="space-y-2">
                  <h3 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                    {data.title}
                  </h3>
                  <p className="text-sm text-white/80 leading-relaxed">{data.summary}</p>
                </div>

                {!data.empty && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handlePlayAll}
                      disabled={featuredTrackItems.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-2 text-xs font-semibold hover:bg-white/90 disabled:opacity-50 transition-colors"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Play featured tracks
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveToPlaylist()}
                      disabled={savingPlaylist || featuredTrackItems.filter((t) => t.video_id).length === 0}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs font-medium text-white hover:bg-black/60 disabled:opacity-50 transition-colors"
                    >
                      {savingPlaylist ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                      Save to playlist
                    </button>
                    {saveMsg && <span className="text-xs text-white/75">{saveMsg}</span>}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs shrink-0">
                {[
                  { label: "Repeat plays", val: `${data.metrics.repeat_pct}%` },
                  { label: "After 10 PM", val: `${data.metrics.late_night_pct}%` },
                  { label: "Variety", val: `${data.metrics.variety_pct}%` },
                  { label: "Listening time", val: `${data.metrics.hours}h` },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-white/10 bg-black/55 px-3.5 py-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-white/55">{m.label}</div>
                    <div className="text-base font-bold text-white tabular-nums mt-0.5">{m.val}</div>
                  </div>
                ))}
              </div>
            </div>

            {!data.empty && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                <div className="rounded-xl border border-white/10 bg-black/55 p-4 space-y-2.5">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-white/60">
                    Tracks Driving This Forecast
                  </p>
                  <div className="space-y-1">
                    {data.featured_tracks.map((t) => (
                      <button
                        key={`${t.title}-${t.artist}`}
                        type="button"
                        onClick={() => void playTrackByQuery(t.artist, t.title, t.artwork_url)}
                        className="w-full flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-white/10 transition-colors text-left group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative h-10 w-10 rounded overflow-hidden bg-white/10 shrink-0">
                            <TrackCover src={t.artwork_url} alt={t.title} />
                            <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                              <Play className="h-3.5 w-3.5 text-white fill-current ml-0.5" />
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-white truncate">
                              {t.title}
                            </p>
                            <p className="text-xs text-white/65 truncate">{t.artist}</p>
                          </div>
                        </div>
                        <span className="text-xs tabular-nums text-white/60 shrink-0">
                          {t.plays}x
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/55 p-4 space-y-2.5">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-white/60">
                    Anchor Artists in the Air
                  </p>
                  <div className="space-y-1.5">
                    {data.featured_artists.map((a) => (
                      <button
                        key={a.artist}
                        type="button"
                        onClick={() => void playTrackByQuery(a.artist, "")}
                        className="w-full flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.04] hover:bg-white/10 px-3 py-2 text-left transition-colors group"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate group-hover:underline">{a.artist}</p>
                          {a.genres.length > 0 && (
                            <p className="text-[11px] text-white/55 truncate">
                              {a.genres.join(" · ")}
                            </p>
                          )}
                        </div>
                        <span className="text-xs tabular-nums text-white/75 shrink-0">
                          {a.plays} plays
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
