"use client";

import { useState } from "react";
import { Calendar, Disc3, Flame, Music2, Sparkles } from "lucide-react";
import { getArtworkSrc, WrappedArtistCard } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface ArtistTradingCardProps {
  artist: WrappedArtistCard;
}

const RANK_ACCENTS: Record<number, { border: string; badge: string; bar: string; sheen: string }> = {
  1: {
    border: "border-amber-400/40 hover:border-amber-400/70",
    badge: "bg-amber-400/15 text-amber-300 border-amber-400/35",
    bar: "bg-amber-400",
    sheen: "rgba(251, 191, 36, 0.14)",
  },
  2: {
    border: "border-indigo-400/35 hover:border-indigo-400/65",
    badge: "bg-indigo-500/15 text-indigo-300 border-indigo-400/30",
    bar: "bg-indigo-400",
    sheen: "rgba(129, 140, 248, 0.14)",
  },
  3: {
    border: "border-emerald-400/30 hover:border-emerald-400/60",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
    bar: "bg-emerald-400",
    sheen: "rgba(52, 211, 153, 0.12)",
  },
  4: {
    border: "border-chassis hover:border-slate-500/60",
    badge: "bg-surface-elevated text-slate-300 border-chassis",
    bar: "bg-sky-400",
    sheen: "rgba(56, 189, 248, 0.10)",
  },
  5: {
    border: "border-chassis hover:border-slate-500/60",
    badge: "bg-surface-elevated text-slate-300 border-chassis",
    bar: "bg-rose-400",
    sheen: "rgba(251, 113, 133, 0.10)",
  },
};

export default function ArtistTradingCard({ artist }: ArtistTradingCardProps) {
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const accent = RANK_ACCENTS[artist.rank] || RANK_ACCENTS[5];

  const totalPlatform = (artist.spotify_plays + artist.youtube_plays) || 1;
  const spPct = (artist.spotify_plays / totalPlatform) * 100;
  const ytPct = (artist.youtube_plays / totalPlatform) * 100;

  const firstStreamLabel = artist.first_streamed_at
    ? new Date(artist.first_streamed_at).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Unknown";

  return (
    <div
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setPointer({
          x: ((e.clientX - rect.left) / rect.width) * 100,
          y: ((e.clientY - rect.top) / rect.height) * 100,
        });
      }}
      onMouseLeave={() => setPointer(null)}
      className={`group relative overflow-hidden rounded-2xl border bg-[#0E1118] p-5 transition-all duration-300 hover:-translate-y-0.5 ${accent.border}`}
    >
      {/* Pointer-tracked foil sheen */}
      {pointer && (
        <div
          className="pointer-events-none absolute inset-0 transition-opacity duration-200"
          style={{
            background: `radial-gradient(280px circle at ${pointer.x}% ${pointer.y}%, ${accent.sheen}, transparent 65%)`,
          }}
        />
      )}

      {/* Top Strip: Rank + Listening Power */}
      <div className="relative flex items-center justify-between gap-2 pb-4 border-b border-chassis/70">
        <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-xs font-bold ${accent.badge}`}>
          <span>#{artist.rank < 10 ? `0${artist.rank}` : artist.rank}</span>
        </span>

        <div className="text-right">
          <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
            Listening Power
          </div>
          <div className="font-mono text-sm font-bold text-white tabular-nums">
            {artist.listening_power} <span className="text-slate-500 text-xs">/ 1000</span>
          </div>
        </div>
      </div>

      {/* Artwork & Identity */}
      <div className="relative mt-4 flex items-center gap-4">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-chassis bg-surface-elevated">
          {artist.artwork_url ? (
            <img
              src={getArtworkSrc(artist.artwork_url, { size: 160 })}
              alt={artist.artist}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center font-mono text-lg font-bold text-slate-400">
              {artist.artist.slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg font-bold text-white tracking-tight">{artist.artist}</h3>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {artist.genres.length > 0 ? (
              artist.genres.slice(0, 2).map((g) => (
                <span
                  key={g}
                  className="rounded bg-surface-elevated border border-chassis px-1.5 py-0.5 text-[10px] font-medium text-slate-300"
                >
                  {g}
                </span>
              ))
            ) : (
              <span className="text-[11px] text-slate-500">Heavy rotation</span>
            )}
          </div>
        </div>
      </div>

      {/* Power Progress Bar */}
      <div className="relative mt-4">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas border border-chassis">
          <div
            style={{ width: `${Math.min(100, (artist.listening_power / 1000) * 100)}%` }}
            className={`h-full transition-all duration-700 ${accent.bar}`}
          />
        </div>
      </div>

      {/* Stats Grid */}
      <div className="relative mt-4 grid grid-cols-3 gap-2 rounded-xl border border-chassis/70 bg-surface/80 p-3 font-mono">
        <div>
          <p className="text-[10px] text-slate-500 uppercase">Time</p>
          <p className="text-sm font-bold text-white tabular-nums">
            {Math.round(artist.total_minutes).toLocaleString()}m
          </p>
        </div>
        <div>
          <p className="text-[10px] text-slate-500 uppercase">Days Active</p>
          <p className="text-sm font-bold text-white tabular-nums">{artist.active_days}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-500 uppercase">Tracks</p>
          <p className="text-sm font-bold text-white tabular-nums">{artist.distinct_tracks}</p>
        </div>
      </div>

      {/* Signature Track & Discovery Footer */}
      <div className="relative mt-3.5 space-y-2 text-xs">
        {artist.signature_track && (
          <div className="flex items-center justify-between gap-2 text-slate-300">
            <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
              <Music2 className="h-3.5 w-3.5" />
              Signature
            </span>
            <span className="truncate font-medium text-white">
              {artist.signature_track}{" "}
              <span className="font-mono text-[11px] text-slate-400">({artist.signature_track_plays}x)</span>
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 text-slate-300">
          <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
            <Calendar className="h-3.5 w-3.5" />
            First Played
          </span>
          <span className="font-mono text-[11px] text-slate-300">{firstStreamLabel}</span>
        </div>
      </div>

      {/* Platform Split Micro-Rail */}
      <div className="relative mt-4 pt-3 border-t border-chassis/60 flex items-center justify-between gap-3">
        <div className="flex-1 h-1.5 rounded-full bg-canvas overflow-hidden flex">
          {artist.spotify_plays > 0 && (
            <div style={{ width: `${spPct}%` }} className="bg-spotify h-full" />
          )}
          {artist.youtube_plays > 0 && (
            <div style={{ width: `${ytPct}%` }} className="bg-youtube h-full" />
          )}
        </div>
        <div className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
          {formatNumber(artist.play_count)} plays
        </div>
      </div>
    </div>
  );
}
