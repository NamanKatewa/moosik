"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Disc3, Download, Loader2, Music2, Play, RotateCcw, X } from "lucide-react";
import {
  buildMomentMixtape,
  createYtmPlaylist,
  getArtworkSrc,
  MomentMixtapeResponse,
  PlayerTrackItem,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

interface MixtapeJCardModalProps {
  open: boolean;
  onClose: () => void;
  seedTrack: { title: string; artist: string; video_id?: string | null; artwork_url?: string | null };
  initialMixtape?: MomentMixtapeResponse | null;
}

const NUDGES: Array<{ id: "balanced" | "softer" | "familiar" | "new"; label: string }> = [
  { id: "balanced", label: "This Moment" },
  { id: "softer", label: "Softer" },
  { id: "familiar", label: "More Familiar" },
  { id: "new", label: "Go Somewhere New" },
];

function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function fitCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}...`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}...`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const MIXTAPE_CACHE_TTL_MS = 10 * 60 * 1000;
const MIXTAPE_CACHE_MAX = 24;
const mixtapeCache = new Map<string, { data: MomentMixtapeResponse; ts: number }>();

function setMixtapeCache(key: string, data: MomentMixtapeResponse): void {
  mixtapeCache.set(key, { data, ts: Date.now() });
  if (mixtapeCache.size > MIXTAPE_CACHE_MAX) {
    const oldest = mixtapeCache.keys().next().value;
    if (oldest !== undefined) mixtapeCache.delete(oldest);
  }
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export default function MixtapeJCardModal({
  open,
  onClose,
  seedTrack,
  initialMixtape = null,
}: MixtapeJCardModalProps) {
  const { playList, playTrack, refreshSidebarLibrary } = usePlayer();
  const [mixtape, setMixtape] = useState<MomentMixtapeResponse | null>(initialMixtape);
  const [titleDraft, setTitleDraft] = useState(initialMixtape?.title || `Moment Mix: ${seedTrack.title}`);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [activeNudge, setActiveNudge] = useState<"balanced" | "softer" | "familiar" | "new">("balanced");
  const autoTriggeredRef = useRef(false);

  const cacheKeyFor = useCallback(
    (nudge: "balanced" | "softer" | "familiar" | "new") =>
      `${seedTrack.video_id || `${seedTrack.title}::${seedTrack.artist}`}::${nudge}`,
    [seedTrack.video_id, seedTrack.title, seedTrack.artist]
  );

  const generateWithNudge = useCallback(
    async (nudge: "balanced" | "softer" | "familiar" | "new", forceRefresh = false) => {
      setActiveNudge(nudge);
      setErrorMsg(null);
      setSavedMsg(null);
      setSavedError(null);

      const key = cacheKeyFor(nudge);
      const cached = !forceRefresh ? mixtapeCache.get(key) : undefined;
      if (cached && Date.now() - cached.ts < MIXTAPE_CACHE_TTL_MS) {
        setMixtape(cached.data);
        setTitleDraft(cached.data.title);
        return;
      }

      setLoading(true);
      try {
        const res = await buildMomentMixtape({
          seed_track: seedTrack.title,
          seed_artist: seedTrack.artist,
          seed_video_id: seedTrack.video_id || undefined,
          nudge,
        }, forceRefresh);
        setMixtapeCache(key, res);
        setMixtape(res);
        setTitleDraft(res.title);
      } catch {
        setErrorMsg("Couldn't put this mix together right now. Give it another shot.");
      } finally {
        setLoading(false);
      }
    },
    [cacheKeyFor, seedTrack.title, seedTrack.artist, seedTrack.video_id]
  );

  // Auto-build "This Moment" as soon as the modal opens without an existing tape
  useEffect(() => {
    if (!open) {
      autoTriggeredRef.current = false;
      return;
    }
    if (!mixtape && !initialMixtape && !loading && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void generateWithNudge("balanced");
    }
  }, [open, mixtape, initialMixtape, loading, generateWithNudge]);

  const totalDur = useMemo(() => {
    const tracks = mixtape?.tracks ?? [];
    const totalSec = tracks.reduce((acc, t) => acc + (t.duration_seconds || 0), 0);
    return totalSec > 0 ? formatDuration(totalSec) : mixtape?.total_duration_text || "0:00";
  }, [mixtape]);

  if (!open) return null;

  const handleRemoveTrack = (indexInFullList: number) => {
    if (!mixtape || mixtape.tracks.length <= 1) return;
    const nextTracks = mixtape.tracks.filter((_, idx) => idx !== indexInFullList);
    const updated = { ...mixtape, tracks: nextTracks };
    setMixtape(updated);
    setMixtapeCache(cacheKeyFor(activeNudge), updated);
  };

  const handleSaveToLibrary = async () => {
    if (!mixtape?.tracks?.length || saving) return;
    setSaving(true);
    setSavedMsg(null);
    setSavedError(null);
    try {
      const videoIds = mixtape.tracks.map((t) => t.video_id).filter(Boolean);
      const res = await createYtmPlaylist(
        titleDraft.trim() || mixtape.title,
        mixtape.subtitle,
        videoIds,
        "PRIVATE"
      );
      setSavedMsg(res.message || "Saved to library");
      void refreshSidebarLibrary();
    } catch {
      setSavedError("Couldn't save this mix to your library right now.");
    } finally {
      setSaving(false);
    }
  };

  const handleExportPng = async () => {
    if (!mixtape || exporting) return;
    setExporting(true);
    try {
      const tracks = mixtape.tracks;
      const rowH = 68;
      const canvasW = 820;
      const padX = 44;
      const padY = 44;
      const headerH = 96;
      const listTop = padY + headerH + 20;
      const canvasH = listTop + tracks.length * rowH + padY - 8;

      const canvas = document.createElement("canvas");
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Deep #030303 base + ambient blurred cover wash (matching Room + modal backdrop)
      ctx.fillStyle = "#030303";
      ctx.fillRect(0, 0, canvasW, canvasH);

      const coverUrl = seedTrack.artwork_url
        ? getArtworkSrc(seedTrack.artwork_url, { size: 480 })
        : null;
      const trackArtUrls = tracks.map((t, idx) => {
        const rawArt =
          t.artwork_url ||
          (idx === 0 || (seedTrack.video_id && t.video_id === seedTrack.video_id)
            ? seedTrack.artwork_url
            : null);
        return rawArt ? getArtworkSrc(rawArt, { size: 120 }) || null : null;
      });
      const [coverImg, ...trackImgs] = await Promise.all([
        coverUrl ? loadCorsImage(coverUrl) : Promise.resolve(null),
        ...trackArtUrls.map((u) => (u ? loadCorsImage(u) : Promise.resolve(null))),
      ]);
      const headerCover = coverImg ?? trackImgs.find((im) => im !== null) ?? null;

      if (headerCover) {
        ctx.save();
        ctx.filter = "blur(72px) saturate(1.55)";
        ctx.globalAlpha = 0.58;
        ctx.drawImage(headerCover, -80, -80, canvasW + 160, canvasH + 160);
        ctx.restore();
      }

      const scrim = ctx.createLinearGradient(0, 0, 0, canvasH);
      scrim.addColorStop(0, "rgba(3,3,3,0.42)");
      scrim.addColorStop(1, "rgba(3,3,3,0.78)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, canvasW, canvasH);

      // Header: 76x76 seed cover + title + subtitle/duration directly on the blurred backdrop
      const artX = padX;
      const artY = padY;
      const artSize = 76;
      ctx.save();
      drawRoundedRect(ctx, artX, artY, artSize, artSize, 12);
      ctx.clip();
      if (headerCover) {
        ctx.drawImage(headerCover, artX, artY, artSize, artSize);
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.10)";
        ctx.fillRect(artX, artY, artSize, artSize);
      }
      ctx.restore();
      ctx.save();
      drawRoundedRect(ctx, artX, artY, artSize, artSize, 12);
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      const metaX = artX + artSize + 20;
      const metaMaxW = canvasW - padX - metaX;
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "700 24px system-ui, -apple-system, sans-serif";
      ctx.fillText(fitCanvasText(ctx, titleDraft || mixtape.title, metaMaxW), metaX, artY + 34);

      ctx.fillStyle = "rgba(255,255,255,0.70)";
      ctx.font = "400 15px system-ui, -apple-system, sans-serif";
      const subLine = `${mixtape.subtitle}  •  ${tracks.length} tracks, ${totalDur}`;
      ctx.fillText(fitCanvasText(ctx, subLine, metaMaxW), metaX, artY + 60);

      // Subtle divider below header
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, padY + headerH);
      ctx.lineTo(canvasW - padX, padY + headerH);
      ctx.stroke();

      // Track rows directly on the blurred backdrop
      tracks.forEach((t, idx) => {
        const rowY = listTop + idx * rowH;
        ctx.fillStyle = "rgba(255,255,255,0.48)";
        ctx.font = "500 14px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(idx + 1), padX + 10, rowY + 36);
        ctx.textAlign = "left";

        const thumbX = padX + 34;
        const thumbY = rowY + 9;
        const thumbSize = 46;
        const rowImg = trackImgs[idx];
        ctx.save();
        drawRoundedRect(ctx, thumbX, thumbY, thumbSize, thumbSize, 8);
        ctx.clip();
        if (rowImg) {
          ctx.drawImage(rowImg, thumbX, thumbY, thumbSize, thumbSize);
        } else {
          ctx.fillStyle = "rgba(255,255,255,0.10)";
          ctx.fillRect(thumbX, thumbY, thumbSize, thumbSize);
        }
        ctx.restore();

        const textX = thumbX + thumbSize + 16;
        const textMaxW = canvasW - padX - 72 - textX;
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "600 17px system-ui, -apple-system, sans-serif";
        ctx.fillText(fitCanvasText(ctx, t.title, textMaxW), textX, rowY + 28);

        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.font = "400 14px system-ui, -apple-system, sans-serif";
        ctx.fillText(fitCanvasText(ctx, t.artist, textMaxW), textX, rowY + 49);

        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.font = "500 14px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(t.duration_text || "", canvasW - padX, rowY + 36);
        ctx.textAlign = "left";
      });

      const link = document.createElement("a");
      link.download = `${(titleDraft || "moosik-mix").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    } finally {
      setExporting(false);
    }
  };

  const seedThumb = seedTrack.artwork_url ? getArtworkSrc(seedTrack.artwork_url, { size: 160 }) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-xl max-h-[88vh] overflow-hidden rounded-2xl border border-white/15 bg-[#0B0B0E]/92 backdrop-blur-2xl shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle ambient artwork glow behind top of modal */}
        {seedThumb && (
          <img
            src={seedThumb}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 inset-x-0 h-56 w-full object-cover opacity-20 blur-3xl saturate-150"
          />
        )}

        {/* Top Bar */}
        <div className="relative z-10 flex items-center justify-between border-b border-white/10 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Disc3 className="h-4 w-4 text-white/80 shrink-0" />
            <span className="text-xs font-semibold uppercase tracking-wider text-white/90 truncate">
              Mixtape
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mixtape"
            className="rounded-full p-1.5 text-white/60 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative z-10 flex-1 overflow-y-auto p-5 space-y-5">
          {/* Segmented mood switcher matching NowPlayingSheet */}
          <div className="flex justify-center sm:justify-start">
            <div
              role="tablist"
              aria-label="Mixtape mood"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-full bg-white/[0.08] border border-white/10 p-1 text-xs font-medium backdrop-blur-md"
            >
              {NUDGES.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  role="tab"
                  aria-selected={activeNudge === n.id}
                  disabled={loading}
                  onClick={() => void generateWithNudge(n.id)}
                  className={`px-3 py-1 rounded-full transition-colors duration-200 disabled:opacity-50 ${
                    activeNudge === n.id
                      ? "bg-white text-[#030303] font-semibold shadow-sm"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  {n.label}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && !loading && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-5 py-8 text-center">
              <Disc3 className="h-6 w-6 text-white/30" />
              <p className="text-sm text-white/70">{errorMsg}</p>
              <button
                type="button"
                onClick={() => void generateWithNudge(activeNudge)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 hover:bg-white/20 px-4 py-2 text-xs font-medium text-white/90 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Try again
              </button>
            </div>
          )}

          {loading && (
            <div className="flex items-center justify-center gap-2.5 py-16 text-sm text-white/70">
              <Loader2 className="h-4 w-4 animate-spin text-white" />
              Sequencing tracks...
            </div>
          )}

          {mixtape && !loading && (
            <>
              {/* Native Glass Mix Card */}
              <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 space-y-4">
                <div className="flex items-center gap-3.5 pb-3.5 border-b border-white/10">
                  <div className="h-14 w-14 rounded-lg overflow-hidden bg-white/10 border border-white/10 shrink-0 flex items-center justify-center">
                    {seedThumb ? (
                      <img src={seedThumb} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <Music2 className="h-5 w-5 text-white/40" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <input
                      type="text"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      aria-label="Mixtape title"
                      className="w-full bg-transparent text-base font-bold tracking-tight text-white focus:outline-none border-b border-transparent focus:border-white/25"
                    />
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-white/55">
                      <span className="truncate">{mixtape.subtitle}</span>
                      <span aria-hidden="true" className="text-white/30">•</span>
                      <span className="text-white/75 font-medium">
                        {mixtape.tracks.length} tracks, {totalDur}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Sequenced Tracklist */}
                <div className="space-y-1">
                  {mixtape.tracks.map((t: PlayerTrackItem, idx: number) => {
                    const effectiveArt =
                      t.artwork_url ||
                      (idx === 0 || (seedTrack.video_id && t.video_id === seedTrack.video_id)
                        ? seedTrack.artwork_url
                        : null);
                    const thumb = effectiveArt ? getArtworkSrc(effectiveArt, { size: 96 }) : null;
                    return (
                      <div
                        key={`${t.video_id}-${idx}`}
                        className="group flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-white/[0.07] transition-colors"
                      >
                        <span className="w-5 text-center text-[11px] font-medium text-white/40 shrink-0">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => void playTrack(t)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                          title="Play track"
                        >
                          <div className="relative h-9 w-9 rounded-md overflow-hidden bg-white/10 shrink-0 flex items-center justify-center">
                            {thumb ? (
                              <img src={thumb} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <Music2 className="h-3.5 w-3.5 text-white/40" />
                            )}
                            <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <Play className="h-3.5 w-3.5 fill-white text-white" />
                            </span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-white truncate">{t.title}</div>
                            <div className="text-[11px] text-white/55 truncate">{t.artist}</div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] text-white/45 tabular-nums">
                            {t.duration_text || ""}
                          </span>
                          {mixtape.tracks.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTrack(idx)}
                              aria-label={`Remove ${t.title}`}
                              className="opacity-0 group-hover:opacity-100 rounded-full p-1 text-white/40 hover:bg-white/10 hover:text-white transition-all"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playList(mixtape.tracks, 0, false);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-2 text-xs font-semibold hover:bg-white/90 transition-colors"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleExportPng()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-50 transition-colors"
                  >
                    {exporting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    Export PNG
                  </button>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveToLibrary()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/20 disabled:opacity-50 transition-colors"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Save to playlist
                </button>
              </div>
              {(savedMsg || savedError) && (
                <p className="text-xs text-white/60">{savedMsg || savedError}</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
