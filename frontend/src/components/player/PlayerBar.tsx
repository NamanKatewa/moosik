"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
import {
  createAudioBandsScratch,
  ensureAudioAnalyser,
  sampleAudioBands,
} from "@/lib/audioAnalyser";
import { usePlayer, usePlayerProgress } from "./PlayerContext";
import TrackArtwork from "./TrackArtwork";

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

type Rgb = { r: number; g: number; b: number };
const DEFAULT_ACCENT: Rgb = { r: 255, g: 60, b: 60 };

function clampChannel(v: number) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function mixWithWhite(color: Rgb, amount: number): Rgb {
  return {
    r: clampChannel(color.r + (255 - color.r) * amount),
    g: clampChannel(color.g + (255 - color.g) * amount),
    b: clampChannel(color.b + (255 - color.b) * amount),
  };
}

function toRgba({ r, g, b }: Rgb, a: number) {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const tt = Math.max(0, Math.min(1, t));
  return {
    r: clampChannel(a.r + (b.r - a.r) * tt),
    g: clampChannel(a.g + (b.g - a.g) * tt),
    b: clampChannel(a.b + (b.b - a.b) * tt),
  };
}

function extractPaletteFromImageData(data: Uint8ClampedArray): Rgb[] {
  const candidates: Array<{ color: Rgb; score: number }> = [];
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha < 40) continue;
    const rr = data[i];
    const gg = data[i + 1];
    const bb = data[i + 2];
    const max = Math.max(rr, gg, bb);
    const min = Math.min(rr, gg, bb);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const brightness = (rr + gg + bb) / 3 / 255;
    const vividScore = saturation * 0.75 + Math.max(0, 1 - Math.abs(brightness - 0.55) * 1.8) * 0.25;
    const weight = 0.25 + vividScore * 1.6;
    r += rr * weight;
    g += gg * weight;
    b += bb * weight;
    count += weight;

    if (saturation > 0.12 && brightness > 0.1 && brightness < 0.95) {
      candidates.push({
        color: { r: rr, g: gg, b: bb },
        score: saturation * 0.8 + (0.2 + brightness * 0.8) * 0.2,
      });
    }
  }

  if (count <= 0) return [DEFAULT_ACCENT];
  const avg = { r: r / count, g: g / count, b: b / count };
  candidates.sort((a, b) => b.score - a.score);
  const picked: Rgb[] = [];
  for (const c of candidates) {
    if (picked.length >= 4) break;
    const tooClose = picked.some((p) => {
      const dr = p.r - c.color.r;
      const dg = p.g - c.color.g;
      const db = p.b - c.color.b;
      return Math.sqrt(dr * dr + dg * dg + db * db) < 42;
    });
    if (!tooClose) picked.push(c.color);
  }
  if (picked.length === 0) picked.push(avg);

  const normalized = picked.map((c) => {
    const blended = {
      r: clampChannel(avg.r * 0.25 + c.r * 0.75),
      g: clampChannel(avg.g * 0.25 + c.g * 0.75),
      b: clampChannel(avg.b * 0.25 + c.b * 0.75),
    };
    const lift = Math.max(blended.r, blended.g, blended.b) < 80 ? 0.28 : 0.04;
    return mixWithWhite(blended, lift);
  });
  if (normalized.length === 1) normalized.push(mixWithWhite(normalized[0], 0.28));
  return normalized;
}

function useVisualizerPalette(
  artworkUrl?: string | null,
  visualizerVideoElement?: HTMLVideoElement | null,
  active?: boolean
): Rgb[] {
  const [palette, setPalette] = useState<Rgb[]>([DEFAULT_ACCENT]);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    const canvas = document.createElement("canvas");
    const size = 24;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const sampleVideo = () => {
      const video = visualizerVideoElement;
      if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return false;
      }
      try {
        ctx.drawImage(video, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        if (!cancelled) setPalette(extractPaletteFromImageData(data));
        return true;
      } catch {
        return false;
      }
    };

    const sampleArtwork = () => {
      if (!artworkUrl) {
        if (!cancelled) setPalette([DEFAULT_ACCENT]);
        return;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        if (cancelled) return;
        try {
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          const data = ctx.getImageData(0, 0, size, size).data;
          setPalette(extractPaletteFromImageData(data));
        } catch {
          setPalette([DEFAULT_ACCENT]);
        }
      };
      img.onerror = () => {
        if (!cancelled) setPalette([DEFAULT_ACCENT]);
      };
      img.src = artworkUrl;
    };

    // Prefer the actual active visualizer source (video/canvas-video) when present.
    if (!sampleVideo()) {
      sampleArtwork();
    }

    // When a video is the active visualizer source, keep sampling so colors stay dynamic with the video.
    const interval = window.setInterval(() => {
      if (cancelled) return;
      if (!sampleVideo()) {
        // No active video frame available; keep artwork palette.
      }
    }, 900);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [active, artworkUrl, visualizerVideoElement]);

  return palette;
}

function PlayerSeekBar({
  onSeek,
  translucent,
}: {
  onSeek: (sec: number) => void;
  translucent: boolean;
}) {
  const { progress, duration } = usePlayerProgress();
  const { audioElement, isPlaying, currentTrack, visualizerVideoElement } = usePlayer();
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  const artworkSrc = currentTrack?.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { size: 64 }) ?? null
    : null;
  const palette = useVisualizerPalette(artworkSrc, visualizerVideoElement, Boolean(currentTrack));
  const accent = palette[0] ?? DEFAULT_ACCENT;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const bandsRef = useRef(createAudioBandsScratch());
  const rafRef = useRef<number>(0);
  const smoothRef = useRef({ vocal: 0, energy: 0 });
  const pctRef = useRef(pct);
  const isPlayingRef = useRef(isPlaying);
  const audioElementRef = useRef(audioElement);
  const paletteRef = useRef(palette);
  const displayPaletteRef = useRef<Rgb[]>(palette);

  pctRef.current = pct;
  isPlayingRef.current = isPlaying;
  audioElementRef.current = audioElement;
  paletteRef.current = palette;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.floor(rect.width * dpr));
      const nextH = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
    };

    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);
    window.addEventListener("resize", resize);

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return () => {
        ro?.disconnect();
        window.removeEventListener("resize", resize);
      };
    }

    const draw = (now: number) => {
      resize();
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const dpr = window.devicePixelRatio || 1;
      const playing = isPlayingRef.current;
      const audio = audioElementRef.current;
      const progressX = (pctRef.current / 100) * w;

      // Sample vocals (high + a touch of mid) for a subtle reactive feel.
      let vocal = 0;
      let energy = 0;
      if (playing && !reduceMotion) {
        if (audio) ensureAudioAnalyser(audio);
        const bands = sampleAudioBands(audio, playing, now, bandsRef.current);
        // Favor vocal/upper harmonics, but keep a little body so it moves on most tracks.
        const rawVocal = bands.high * 0.75 + bands.mid * 0.25;
        // When not truly live (embed fallback pulse), keep it extra subtle.
        vocal = bands.live ? rawVocal : rawVocal * 0.35;
        energy = bands.live ? bands.energy : bands.energy * 0.35;
      }

      // Smooth the motion so it feels like a soft trail, not jitter.
      const smoothing = playing ? 0.18 : 0.12;
      smoothRef.current.vocal += (vocal - smoothRef.current.vocal) * smoothing;
      smoothRef.current.energy += (energy - smoothRef.current.energy) * smoothing;
      const sv = smoothRef.current.vocal;
      const se = smoothRef.current.energy;

      const targetPal = paletteRef.current.length > 0 ? paletteRef.current : [DEFAULT_ACCENT];
      // Smooth palette transitions (video/artwork samples can change) to avoid color jumps.
      const display = displayPaletteRef.current;
      const maxLen = Math.max(display.length, targetPal.length);
      const nextDisplay: Rgb[] = [];
      for (let i = 0; i < maxLen; i++) {
        const from = display[i] ?? display[display.length - 1] ?? DEFAULT_ACCENT;
        const to = targetPal[i % targetPal.length] ?? DEFAULT_ACCENT;
        nextDisplay.push(mixRgb(from, to, 0.035));
      }
      // Keep palette size stable-ish.
      displayPaletteRef.current = nextDisplay.slice(0, Math.max(2, targetPal.length));

      const pal = displayPaletteRef.current;
      // Dynamic color: drift through artwork palette over time (and a bit with energy) so it feels alive during the song.
      const tColor = (now * 0.00016 + se * 0.28) % pal.length;
      const i0 = Math.floor(tColor) % pal.length;
      const i1 = (i0 + 1) % pal.length;
      const frac = tColor - Math.floor(tColor);
      const eased = frac * frac * (3 - 2 * frac);
      const accent = mixRgb(pal[i0], pal[i1], eased);
      const accentSoft = mixWithWhite(accent, 0.35);
      const accentGlow = mixWithWhite(accent, 0.62);

      // Draw a subtle wave over the filled portion of the bar (full trail from start to playhead).
      if (progressX > 2 && (playing || sv > 0.01)) {
        const midY = h * 0.62;
        const wavelength = 54 * dpr;
        const speed = now * 0.0018;
        const startX = 0;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(startX, midY);
        for (let x = startX; x <= progressX; x += 2 * dpr) {
          const t = x / wavelength + speed;
          const progressRatio = progressX > 0 ? x / progressX : 0;
          // More reactive near the playhead, calmer near the start.
          const reactive = Math.pow(progressRatio, 1.8);
          const amp = (0.35 + sv * 5.2 * reactive) * dpr;
          const headTaper = Math.min(1, (progressX - x) / (36 * dpr)); // soften right at the head
          const tailFade = Math.min(1, x / Math.max(28 * dpr, progressX * 0.08)); // fade in from start
          const y = midY + Math.sin(t * Math.PI * 2) * amp * headTaper * tailFade;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(progressX, midY);
        ctx.closePath();

        const grad = ctx.createLinearGradient(startX, 0, progressX, 0);
        grad.addColorStop(0, toRgba(accent, 0));
        grad.addColorStop(0.3, toRgba(accentSoft, 0.015 + sv * 0.02));
        grad.addColorStop(0.72, toRgba(accentSoft, 0.04 + sv * 0.1));
        grad.addColorStop(1, toRgba(accentGlow, 0.12 + sv * 0.24));
        ctx.fillStyle = grad;
        ctx.fill();

        // A thin bright wave line for definition.
        ctx.beginPath();
        for (let x = startX; x <= progressX; x += 2 * dpr) {
          const t = x / wavelength + speed;
          const progressRatio = progressX > 0 ? x / progressX : 0;
          const reactive = Math.pow(progressRatio, 1.8);
          const amp = (0.35 + sv * 5.2 * reactive) * dpr;
          const headTaper = Math.min(1, (progressX - x) / (36 * dpr));
          const tailFade = Math.min(1, x / Math.max(28 * dpr, progressX * 0.08));
          const y = midY + Math.sin(t * Math.PI * 2) * amp * headTaper * tailFade;
          if (x === startX) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = toRgba(accentGlow, 0.06 + sv * 0.26);
        ctx.lineWidth = 1 * dpr;
        ctx.stroke();
        ctx.restore();
      }

      // Comet trail glow spanning the full played bar (fades in from start, brightest at playhead).
      if (trailRef.current) {
        const trailOpacity = playing ? 0.14 + sv * 0.28 : 0;
        trailRef.current.style.width = "100%";
        trailRef.current.style.opacity = `${trailOpacity}`;
        trailRef.current.style.background = `linear-gradient(90deg, ${toRgba(accent, 0)} 0%, ${toRgba(accent, 0.02 + sv * 0.04)} 20%, ${toRgba(accentSoft, 0.10 + sv * 0.10)} 60%, ${toRgba(accentSoft, 0.24 + sv * 0.18)} 88%, ${toRgba(accentGlow, 0.55 + sv * 0.22)} 100%)`;
      }
      if (glowRef.current) {
        const glowSize = 14 + sv * 10;
        const glowOpacity = playing ? 0.32 + sv * 0.38 : 0;
        glowRef.current.style.width = `${glowSize}px`;
        glowRef.current.style.height = `${glowSize}px`;
        glowRef.current.style.opacity = `${glowOpacity}`;
        glowRef.current.style.background = `radial-gradient(circle, ${toRgba(accentGlow, 0.82)} 0%, ${toRgba(accentSoft, 0.38)} 40%, ${toRgba(accent, 0)} 75%)`;
        glowRef.current.style.boxShadow = `0 0 ${16 + sv * 20}px ${8 + sv * 12}px ${toRgba(accent, 0.22 + sv * 0.26)}`;
      }
      if (fillRef.current) {
        fillRef.current.style.backgroundColor = `rgb(${accent.r}, ${accent.g}, ${accent.b})`;
      }

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafRef.current);
      ro?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <div className="group absolute -top-[3px] inset-x-0 h-[6px] cursor-pointer flex items-center">
      {/* Vocal-reactive wave canvas (sits around the seek line) */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 -top-[14px] h-[24px] w-full"
      />

      <div
        className={`w-full h-[2px] group-hover:h-[4px] transition-all relative overflow-visible ${
          translucent ? "bg-white/25" : "bg-white/15"
        }`}
      >
        <div
          ref={fillRef}
          style={{ width: `${pct}%`, backgroundColor: `rgb(${accent.r}, ${accent.g}, ${accent.b})` }}
          className="h-full relative"
        >
          {/* Comet trail: soft glow trailing behind the playhead */}
          <div
            ref={trailRef}
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 h-[14px] rounded-full"
            style={{
              background:
                "linear-gradient(90deg, rgba(255,60,60,0) 0%, rgba(255,90,90,0.35) 45%, rgba(255,220,220,0.7) 100%)",
              filter: "blur(6px)",
              opacity: 0,
              width: "100%",
            }}
          />
          {/* Bright comet head glow */}
          <div
            ref={glowRef}
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 rounded-full"
            style={{
              transform: "translate(50%, -50%)",
              opacity: 0,
              width: 16,
              height: 16,
              background: "radial-gradient(circle, rgba(255,235,235,0.75) 0%, rgba(255,160,160,0.28) 40%, rgba(255,120,120,0) 75%)",
              filter: "blur(5px)",
            }}
          />
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={duration || 100}
        step={0.5}
        value={progress}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Seek track position"
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
    </div>
  );
}

function PlayerTimeDisplay({ translucent }: { translucent: boolean }) {
  const { progress, duration } = usePlayerProgress();
  return (
    <span
      className={`hidden md:inline-block text-xs tabular-nums ml-1 ${
        translucent ? "text-white/80" : "text-[#AAAAAA]"
      }`}
    >
      {formatSec(progress)} / {formatSec(duration)}
    </span>
  );
}

export default function PlayerBar() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    videoBuffering,
    resolvingQuery,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    nowPlayingOpen,
    likedIds,
    dislikedIds,
    playbackError,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setNowPlayingOpen,
    toggleLike,
    toggleDislike,
  } = usePlayer();

  if (!currentTrack && !resolvingQuery) return null;

  if (!currentTrack && resolvingQuery) {
    return (
      <div data-player-bar className="fixed bottom-0 inset-x-0 z-50 h-[72px] bg-[#212121] border-t border-white/10 px-4 flex items-center justify-center gap-3 text-xs text-[#AAAAAA]">
        <Loader2 className="h-4 w-4 animate-spin text-white" />
        <span>Loading {resolvingQuery}...</span>
      </div>
    );
  }

  if (!currentTrack) return null;

  const isLiked = likedIds.has(currentTrack.video_id);
  const isDisliked = dislikedIds.has(currentTrack.video_id);
  // Blend the bar into the visualizer whenever artwork/visualizer backdrop is present.
  const fullVisualizer = Boolean(currentTrack?.artwork_url) || nowPlayingOpen;
  const subtleText = fullVisualizer ? "text-white/75" : "text-[#AAAAAA]";

  return (
    <div
      data-player-bar
      className={`fixed bottom-0 inset-x-0 z-50 h-[72px] select-none transition-colors duration-200 cursor-pointer ${
        fullVisualizer
          ? "bg-[#030303]/[0.42] backdrop-blur-md border-t border-white/15 shadow-[0_-4px_24px_rgba(0,0,0,0.28)]"
          : "bg-[#212121] border-t border-white/10"
      }`}
      onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
      role="button"
      tabIndex={0}
      aria-label={nowPlayingOpen ? "Close Now Playing" : "Open Now Playing"}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setNowPlayingOpen(!nowPlayingOpen);
        }
      }}
    >
      {/* Top-edge full-width seek bar */}
      <div onClick={(e) => e.stopPropagation()}>
        <PlayerSeekBar onSeek={seek} translucent={fullVisualizer} />
      </div>

      <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-4">
        {/* Left: Transport controls & time */}
        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); prevTrack(); }}
            aria-label="Previous track"
            className="p-2 text-white/85 hover:text-white transition-colors"
          >
            <SkipBack className="h-5 w-5 fill-current" />
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); togglePlay(); }}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors"
          >
            {isPlaying ? (
              <Pause className="h-6 w-6 fill-current" />
            ) : (isBuffering || videoBuffering) ? (
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            ) : (
              <Play className="h-6 w-6 fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); nextTrack(); }}
            aria-label="Next track"
            className="p-2 text-white/85 hover:text-white transition-colors"
          >
            <SkipForward className="h-5 w-5 fill-current" />
          </button>

          <PlayerTimeDisplay translucent={fullVisualizer} />
        </div>

        {/* Center: Artwork, title, artist, rating */}
        <div className="flex items-center gap-3 min-w-0 max-w-xl flex-1 justify-center">
          <TrackArtwork
            trackId={currentTrack.video_id}
            src={currentTrack.artwork_url ? getArtworkSrc(currentTrack.artwork_url, { size: 160 }) ?? null : null}
            alt={currentTrack.title}
            className="relative h-11 w-11 shrink-0 rounded bg-[#121212] ring-1 ring-white/10"
          />

          <div key={currentTrack.video_id} className="track-meta-enter min-w-0 flex-1 max-w-xs sm:max-w-sm">
            <p className="block w-full text-left truncate text-sm font-medium text-white">
              {currentTrack.title}
            </p>
            <div className={`flex items-center gap-1.5 text-xs truncate ${subtleText}`} onClick={(e) => e.stopPropagation()}>
              <span className="truncate">
                {(currentTrack.artists?.length ? currentTrack.artists : [{ name: currentTrack.artist, id: currentTrack.artist_id }]).map((a, i, arr) => (
                  <span key={`${a.id || a.name}-${i}`}>
                    {a.id ? (
                      <Link href={`/channel/${encodeURIComponent(a.id)}`} className="hover:text-white hover:underline">
                        {a.name}
                      </Link>
                    ) : (
                      <span>{a.name}</span>
                    )}
                    {i < arr.length - 1 ? ", " : ""}
                  </span>
                ))}
              </span>
              {currentTrack.album && (
                <>
                  <span>·</span>
                  {currentTrack.album_id ? (
                    <Link
                      href={`/album/${encodeURIComponent(currentTrack.album_id)}`}
                      className="truncate hover:text-white hover:underline"
                    >
                      {currentTrack.album}
                    </Link>
                  ) : (
                    <span className="truncate">{currentTrack.album}</span>
                  )}
                </>
              )}
            </div>
            {playbackError && (
              <p className="text-[11px] text-red-400 truncate" title={playbackError}>
                {playbackError}
              </p>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-0.5 shrink-0">
            <button
              onClick={(e) => { e.stopPropagation(); toggleLike(currentTrack.video_id); }}
              aria-label={isLiked ? "Remove like" : "Like track"}
              aria-pressed={isLiked}
              title={isLiked ? "Liked" : "Like"}
              className={`inline-flex h-8 w-8 items-center justify-center transition-all duration-150 active:scale-90 ${
                isLiked
                  ? "text-white"
                  : `${subtleText} hover:text-white`
              }`}
            >
              <ThumbsUp className={`h-4 w-4 ${isLiked ? "fill-current" : ""}`} strokeWidth={isLiked ? 2.5 : 2} />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); toggleDislike(currentTrack.video_id); }}
              aria-label={isDisliked ? "Remove dislike" : "Dislike track"}
              aria-pressed={isDisliked}
              title={isDisliked ? "Disliked" : "Dislike"}
              className={`inline-flex h-8 w-8 items-center justify-center transition-all duration-150 active:scale-90 ${
                isDisliked
                  ? "text-white"
                  : `${subtleText} hover:text-white`
              }`}
            >
              <ThumbsDown className={`h-4 w-4 ${isDisliked ? "fill-current" : ""}`} strokeWidth={isDisliked ? 2.5 : 2} />
            </button>
          </div>
        </div>

        {/* Right: Volume, Repeat, Shuffle */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1.5 px-1">
            <button
              onClick={(e) => { e.stopPropagation(); toggleMute(); }}
              aria-label={isMuted ? "Unmute" : "Mute"}
              className={`p-1.5 ${subtleText} hover:text-white transition-colors`}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              onClick={(e) => e.stopPropagation()}
              aria-label="Volume"
              className="w-16 accent-white cursor-pointer h-1"
            />
          </div>

          <button
            onClick={(e) => { e.stopPropagation(); cycleRepeat(); }}
            aria-label={`Repeat: ${repeatMode}`}
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              repeatMode !== "off" ? "text-white" : `${subtleText} hover:text-white`
            }`}
            title={`Repeat (${repeatMode})`}
          >
            {repeatMode === "one" ? (
              <Repeat1 className="h-4 w-4" strokeWidth={2.75} />
            ) : (
              <Repeat className="h-4 w-4" strokeWidth={repeatMode !== "off" ? 2.75 : 2} />
            )}
          </button>

          <button
            onClick={(e) => { e.stopPropagation(); toggleShuffle(); }}
            aria-label="Toggle shuffle"
            aria-pressed={shuffle}
            className={`hidden sm:inline-flex p-2 rounded-full hover:bg-white/15 transition-colors ${
              shuffle ? "text-white" : `${subtleText} hover:text-white`
            }`}
            title="Shuffle"
          >
            <Shuffle className="h-4 w-4" strokeWidth={shuffle ? 2.75 : 2} />
          </button>
        </div>
      </div>
    </div>
  );
}
