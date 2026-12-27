"use client";

import { useState } from "react";
import { TopGenreItem } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

interface GenreFrequenciesProps {
  genres: TopGenreItem[];
  loading: boolean;
}

const RIBBON_SHADES = [
  "rgba(255,255,255,0.94)",
  "rgba(255,255,255,0.72)",
  "rgba(255,255,255,0.54)",
  "rgba(255,255,255,0.40)",
  "rgba(255,255,255,0.28)",
  "rgba(255,255,255,0.20)",
  "rgba(255,255,255,0.14)",
];

export default function GenreFrequencies({ genres, loading }: GenreFrequenciesProps) {
  const [activeGenre, setActiveGenre] = useState<string | null>(null);

  if (loading) {
    return <div className="h-44 rounded-xl bg-white/[0.04] animate-pulse" />;
  }

  if (!genres.length) {
    return (
      <div className="py-10 text-xs text-[#737373]">
        No genres enriched yet. Sync genres in Connections to map your sound.
      </div>
    );
  }

  const topGenres = genres.slice(0, 14);
  const ribbonGenres = topGenres.slice(0, 7);
  const totalTopPlays = ribbonGenres.reduce((sum, g) => sum + g.play_count, 0) || 1;
  const maxPlays = topGenres[0]?.play_count || 1;
  const focused = topGenres.find((g) => g.genre === activeGenre) ?? topGenres[0];
  const focusedShare = Math.round((focused.play_count / totalTopPlays) * 100);

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Your sound</h2>
          <p className="text-xs text-[#A3A3A3]">
            Hover a genre to inspect how much of your listening it holds
          </p>
        </div>

        <div className="text-right">
          <p className="text-sm font-medium text-white">{focused.genre}</p>
          <p className="text-xs font-mono text-[#A3A3A3] tabular-nums">
            {formatNumber(focused.play_count)} plays · {focused.artist_count} artists
            {ribbonGenres.some((r) => r.genre === focused.genre)
              ? ` · ${focusedShare}% of top genres`
              : ""}
          </p>
        </div>
      </div>

      {/* Proportional visual ribbon */}
      <div className="flex h-3 w-full gap-1 overflow-hidden rounded-full bg-white/[0.04]">
        {ribbonGenres.map((g, i) => {
          const sharePct = (g.play_count / totalTopPlays) * 100;
          const isFocused = focused.genre === g.genre;
          const isDimmed = activeGenre !== null && !isFocused;
          return (
            <button
              key={g.genre}
              type="button"
              onMouseEnter={() => setActiveGenre(g.genre)}
              onMouseLeave={() => setActiveGenre(null)}
              onFocus={() => setActiveGenre(g.genre)}
              onBlur={() => setActiveGenre(null)}
              aria-label={`${g.genre}: ${formatNumber(g.play_count)} plays`}
              style={{
                width: `${Math.max(2, sharePct)}%`,
                backgroundColor: RIBBON_SHADES[i] || RIBBON_SHADES[RIBBON_SHADES.length - 1],
                opacity: isDimmed ? 0.25 : 1,
              }}
              className="h-full first:rounded-l-full last:rounded-r-full transition-opacity duration-150 focus:outline-none"
            />
          );
        })}
      </div>

      {/* Interactive typographic constellation */}
      <div className="flex flex-wrap items-baseline gap-x-7 gap-y-3.5 leading-none pt-1">
        {topGenres.map((g, i) => {
          const weight = g.play_count / maxPlays;
          const isFocused = activeGenre === g.genre;
          const isDimmed = activeGenre !== null && !isFocused;
          const sizeClass =
            weight > 0.8
              ? "text-4xl sm:text-5xl font-bold"
              : weight > 0.55
              ? "text-3xl sm:text-4xl font-semibold"
              : weight > 0.3
              ? "text-2xl sm:text-3xl font-medium"
              : "text-lg sm:text-xl font-normal";
          const useSerif = i % 3 === 1;

          return (
            <button
              key={g.genre}
              type="button"
              onMouseEnter={() => setActiveGenre(g.genre)}
              onMouseLeave={() => setActiveGenre(null)}
              onFocus={() => setActiveGenre(g.genre)}
              onBlur={() => setActiveGenre(null)}
              className={`group inline-flex items-baseline gap-2 transition-all duration-150 focus:outline-none ${
                isDimmed ? "opacity-30" : "opacity-100"
              }`}
            >
              <span
                className={`tracking-[-0.025em] transition-colors duration-150 ${sizeClass} ${
                  isFocused
                    ? "text-white"
                    : weight > 0.55
                    ? "text-white/90"
                    : "text-white/65"
                } ${useSerif ? "italic font-normal" : ""}`}
                style={
                  useSerif
                    ? { fontFamily: "var(--font-poster-serif), Georgia, serif" }
                    : undefined
                }
              >
                {g.genre}
              </span>
              <span className="text-[11px] font-mono text-[#737373] tabular-nums">
                {formatNumber(g.play_count)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
