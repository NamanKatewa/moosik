"use client";

import { useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { getArtworkSrc, TopArtistItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";
import type { ArtistMediaInfo } from "@/components/settings/StatsPanel";

interface TopArtistsCrateProps {
  artists: TopArtistItem[];
  loading: boolean;
  artistInfoMap?: Record<string, ArtistMediaInfo>;
}

export default function TopArtistsCrate({
  artists,
  loading,
  artistInfoMap = {},
}: TopArtistsCrateProps) {
  const [search, setSearch] = useState("");

  if (loading) {
    return <div className="h-[460px] rounded-xl bg-white/[0.04] animate-pulse" />;
  }

  if (!artists.length) {
    return (
      <div className="flex h-[240px] items-center justify-center text-xs text-[#737373]">
        No artist history logged for this period.
      </div>
    );
  }

  const filtered = artists.filter((a) =>
    a.artist.toLowerCase().includes(search.toLowerCase())
  );

  const maxHours = artists[0]?.total_hours || 1;

  return (
    <div className="flex flex-col h-[520px]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-4 border-b border-white/[0.08]">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Top artists</h2>
          <p className="text-xs text-[#A3A3A3]">Ranked by listening time</p>
        </div>

        <div className="relative w-full sm:w-48">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#737373]" />
          <input
            type="text"
            aria-label="Filter artists"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter artists"
            className="w-full rounded-full border border-white/12 bg-white/[0.03] pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#737373] focus:border-white/35 focus:outline-none transition-colors"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06] pr-1">
        {filtered.map((item) => {
          const originalRank = artists.findIndex((a) => a.artist === item.artist) + 1;
          const pct = Math.max(4, Math.round((item.total_hours / maxHours) * 100));
          const info = artistInfoMap[item.artist];
          const href = info?.browse_id
            ? `/channel/${encodeURIComponent(info.browse_id)}`
            : null;

          const rowContent = (
            <>
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span
                  className={`font-mono text-xs w-5 shrink-0 tabular-nums ${
                    originalRank <= 3 ? "text-white font-semibold" : "text-[#737373]"
                  }`}
                >
                  {originalRank}
                </span>

                <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-white/[0.06] flex items-center justify-center text-xs font-medium text-white/40">
                  {info?.artwork_url ? (
                    <img
                      src={getArtworkSrc(info.artwork_url, { size: 160 })}
                      alt={item.artist}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    item.artist.slice(0, 1).toUpperCase()
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <p className="text-sm font-medium text-white truncate group-hover:underline underline-offset-2">
                      {item.artist}
                    </p>
                    {item.genres && item.genres.length > 0 && (
                      <span className="hidden sm:inline text-[11px] text-[#737373] truncate max-w-[130px]">
                        {item.genres[0]}
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 h-[2px] w-28 sm:w-40 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      style={{ width: `${pct}%` }}
                      className="bg-white/75 h-full rounded-full"
                    />
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <p className="text-xs font-semibold text-white tabular-nums">
                  {formatDuration(item.total_hours)}
                </p>
                <p className="text-[11px] text-[#737373] tabular-nums">
                  {formatNumber(item.play_count)} plays
                </p>
              </div>
            </>
          );

          return href ? (
            <Link
              key={item.artist}
              href={href}
              className="group py-2.5 px-1.5 rounded-lg hover:bg-white/[0.04] transition-colors flex items-center justify-between gap-4"
            >
              {rowContent}
            </Link>
          ) : (
            <div
              key={item.artist}
              className="py-2.5 px-1.5 rounded-lg hover:bg-white/[0.04] transition-colors flex items-center justify-between gap-4"
            >
              {rowContent}
            </div>
          );
        })}
      </div>
    </div>
  );
}
