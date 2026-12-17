"use client";

import { useEffect, useRef, useState } from "react";
import { CloudLightning, CloudMoon, CloudRain, Loader2, Play, Sun, Wind } from "lucide-react";
import { getArtworkSrc, getListeningWeather, ListeningWeatherResponse } from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

export default function ListeningWeather() {
  const { playTrackByQuery } = usePlayer();
  const [scope, setScope] = useState<"month" | "day">("month");
  const [target, setTarget] = useState<string>("");
  const [data, setData] = useState<ListeningWeatherResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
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

    const particles = Array.from({ length: 48 }, (_, i) => ({
      x: (i * 97) % 1000 / 1000,
      y: (i * 53) % 1000 / 1000,
      speed: 0.25 + ((i * 19) % 100) / 150,
      size: 1 + ((i * 11) % 3),
    }));

    let raf = 0;
    const render = (now: number) => {
      const w = cssW;
      const h = cssH;

      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, data.palette.sky_top);
      grad.addColorStop(1, data.palette.sky_bottom);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Ambient atmospheric glow
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0012);
      const rg = ctx.createRadialGradient(w * 0.72, h * 0.26, 10, w * 0.72, h * 0.26, w * 0.55);
      rg.addColorStop(0, `${data.palette.glow}38`);
      rg.addColorStop(1, "transparent");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);

      const pType = data.palette.particle;
      ctx.fillStyle = `${data.palette.glow}88`;
      ctx.strokeStyle = `${data.palette.glow}55`;

      for (const p of particles) {
        if (pType === "rain") {
          p.y = (p.y + p.speed * 0.018) % 1;
          p.x = (p.x - p.speed * 0.004 + 1) % 1;
          ctx.beginPath();
          ctx.moveTo(p.x * w, p.y * h);
          ctx.lineTo(p.x * w - 4, p.y * h + 14);
          ctx.lineWidth = 1;
          ctx.stroke();
        } else if (pType === "sunbeams" || pType === "breeze") {
          p.x = (p.x + p.speed * 0.0015) % 1;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * 1.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const alpha = 0.25 + 0.55 * Math.abs(Math.sin(now * 0.0015 + p.x * 12));
          ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.size * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (pType === "lightning" && pulse > 0.97) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
        ctx.fillRect(0, 0, w, h);
      }

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [data]);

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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white tracking-tight">Listening Weather</h2>
          <p className="text-xs text-[#AAAAAA]">
            A day or month translated into repeat density, late-night drift, and variety.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-white/10 bg-[#121212] p-0.5 text-xs">
            {(["month", "day"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setScope(s);
                  setTarget("");
                }}
                className={`rounded-full px-3 py-1 font-medium capitalize transition-colors ${
                  scope === s ? "bg-white text-black" : "text-[#AAAAAA] hover:text-white"
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          {data && scope === "month" && data.available_months.length > 0 && (
            <select
              value={target || data.target || ""}
              onChange={(e) => setTarget(e.target.value)}
              aria-label="Choose month"
              className="rounded-lg border border-white/15 bg-[#121212] px-3 py-1.5 font-mono text-xs text-white focus:outline-none"
            >
              {data.available_months.map((m) => (
                <option key={m.ym} value={m.ym}>
                  {m.ym} ({m.plays} plays)
                </option>
              ))}
            </select>
          )}

          {data && scope === "day" && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={target || data.target || ""}
                onChange={(e) => setTarget(e.target.value)}
                className="rounded-lg border border-white/15 bg-[#121212] px-3 py-1.5 font-mono text-xs text-white focus:outline-none"
              />
              {data.notable_days.slice(0, 2).map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setTarget(d.date)}
                  className="hidden md:inline-flex rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-[11px] text-white/80 hover:bg-white/10"
                >
                  {d.date}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {loading && !data ? (
        <div className="h-72 rounded-2xl border border-white/10 bg-[#0F0F0F] flex items-center justify-center text-xs font-mono text-[#AAAAAA] gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Reading atmospheric archive...
        </div>
      ) : errorMsg && !data ? (
        <div className="h-56 rounded-2xl border border-rose-500/25 bg-[#0F0F0F] flex flex-col items-center justify-center gap-3 text-xs font-mono text-rose-300">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-white hover:bg-white/15"
          >
            Retry
          </button>
        </div>
      ) : data ? (
        <div className="relative overflow-hidden rounded-2xl border border-white/15 bg-[#0B0C10]">
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
          <div className="relative z-10 p-6 sm:p-8 bg-gradient-to-t from-black/75 via-black/35 to-black/20 space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/40 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-white/90">
                  <ConditionIcon className="h-3.5 w-3.5 text-amber-300" />
                  <span>{data.target || "Archive"} · {data.top_genre || "Forecast"}</span>
                </div>
                <h3 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  {data.title}
                </h3>
                <p className="text-sm text-white/80 leading-relaxed">{data.summary}</p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-xs shrink-0">
                {[
                  { label: "Repeat", val: `${data.metrics.repeat_pct}%` },
                  { label: "After 10PM", val: `${data.metrics.late_night_pct}%` },
                  { label: "Variety", val: `${data.metrics.variety_pct}%` },
                  { label: "Volume", val: `${data.metrics.hours}h` },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-white/15 bg-black/45 px-3 py-2.5 backdrop-blur-md">
                    <div className="text-[10px] uppercase text-white/55">{m.label}</div>
                    <div className="text-base font-bold text-white mt-0.5">{m.val}</div>
                  </div>
                ))}
              </div>
            </div>

            {!data.empty && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                <div className="rounded-xl border border-white/10 bg-black/45 p-4 backdrop-blur-md space-y-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-white/60">
                    Tracks Driving This Forecast
                  </p>
                  <div className="space-y-2">
                    {data.featured_tracks.map((t) => (
                      <button
                        key={`${t.title}-${t.artist}`}
                        type="button"
                        onClick={() => void playTrackByQuery(t.artist, t.title, t.artwork_url)}
                        className="w-full flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-white/10 transition-colors text-left group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {t.artwork_url ? (
                            <img
                              src={getArtworkSrc(t.artwork_url, { size: 96 })}
                              alt={t.title}
                              className="h-9 w-9 rounded object-cover shrink-0"
                            />
                          ) : (
                            <div className="h-9 w-9 rounded bg-white/10 flex items-center justify-center shrink-0">
                              <Play className="h-3.5 w-3.5 text-white/70" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate group-hover:underline">
                              {t.title}
                            </p>
                            <p className="text-[11px] text-white/65 truncate">{t.artist}</p>
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-white/60 shrink-0">
                          {t.plays}x
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/45 p-4 backdrop-blur-md space-y-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-white/60">
                    Anchor Artists in the Air
                  </p>
                  <div className="space-y-2">
                    {data.featured_artists.map((a) => (
                      <button
                        key={a.artist}
                        type="button"
                        onClick={() => void playTrackByQuery(a.artist, "")}
                        className="w-full flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.03] hover:bg-white/10 px-3 py-2 text-left transition-colors group"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate group-hover:underline">{a.artist}</p>
                          {a.genres.length > 0 && (
                            <p className="text-[10px] font-mono text-white/55 truncate">
                              {a.genres.join(" · ")}
                            </p>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-amber-300 shrink-0">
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
