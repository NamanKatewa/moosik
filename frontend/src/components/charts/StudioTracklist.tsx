"use client";

import { useState } from "react";
import { Play, Search } from "lucide-react";
import { TopTrackItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";
import { usePlayer } from "@/components/player/PlayerContext";

interface StudioTracklistProps {
  tracks: TopTrackItem[];
  loading: boolean;
}

export default function StudioTracklist({ tracks, loading }: StudioTracklistProps) {
  const [search, setSearch] = useState("");
  const { playTrackByQuery, currentTrack } = usePlayer();

  if (loading) {
    return (
      <div className="h-[460px] rounded-xl bg-surface p-6 animate-pulse" />
    );
  }

  if (!tracks.length) {
    return (
      <div className="flex h-[460px] items-center justify-center rounded-xl bg-surface p-6 text-sm text-[#AAAAAA]">
        No track history logged for this period.
      </div>
    );
  }

  const filtered = tracks.filter(
    (t) =>
      t.track.toLowerCase().includes(search.toLowerCase()) ||
      t.artist.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="rounded-xl border border-white/10 bg-surface p-5 flex flex-col h-[500px]">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-white/10">
        <div>
          <h2 className="text-base font-semibold text-white">Top tracks</h2>
          <p className="text-xs text-[#AAAAAA]">Top 50 songs across Spotify and YouTube Music</p>
        </div>

        {/* Filter Input */}
        <div className="relative w-full sm:w-56">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#717171]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter tracks"
            className="w-full rounded-lg border border-white/10 bg-surface-elevated pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#717171] focus:border-white/30 focus:outline-none"
          />
        </div>
      </div>

      {/* Tracklist Table */}
      <div className="flex-1 overflow-y-auto pr-1 mt-2">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-surface text-[#AAAAAA] border-b border-white/10 pb-2 z-10">
            <tr>
              <th className="pb-2.5 pl-2 font-medium w-10">#</th>
              <th className="pb-2.5 font-medium">Track</th>
              <th className="pb-2.5 text-center font-medium w-20">Source</th>
              <th className="pb-2.5 text-right font-medium w-20">Plays</th>
              <th className="pb-2.5 text-right pr-2 font-medium w-20">Hours</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filtered.map((item) => {
              const originalIndex = tracks.findIndex((t) => t.track === item.track && t.artist === item.artist) + 1;
              const isPlayingThis =
                currentTrack?.title.toLowerCase() === item.track.toLowerCase() &&
                currentTrack?.artist.toLowerCase().includes(item.artist.toLowerCase());
              return (
                <tr
                  key={`${item.artist}-${item.track}`}
                  className={`transition-colors group ${
                    isPlayingThis ? "bg-surface-elevated" : "hover:bg-white/[0.04]"
                  }`}
                >
                  <td className="py-2.5 pl-2 tabular-nums text-[#717171]">
                    <button
                      onClick={() => playTrackByQuery(item.artist, item.track)}
                      aria-label={`Play ${item.track}`}
                      className="flex items-center justify-center w-6 h-6 rounded-full hover:bg-white/10 text-[#AAAAAA] hover:text-white"
                      title="Play in moosik"
                    >
                      <Play className="h-3.5 w-3.5 fill-current hidden group-hover:block" />
                      <span className="group-hover:hidden">
                        {originalIndex}
                      </span>
                    </button>
                  </td>
                  <td className="py-2.5 pr-3 max-w-[200px] sm:max-w-xs">
                    <button
                      onClick={() => playTrackByQuery(item.artist, item.track)}
                      className="block max-w-full truncate text-left font-medium text-white hover:underline text-sm"
                    >
                      {item.track}
                    </button>
                    <p className="text-xs text-[#AAAAAA] truncate">{item.artist}</p>
                  </td>
                  <td className="py-2.5 text-center">
                    <div className="inline-flex items-center gap-1.5 bg-canvas px-2 py-1 rounded border border-chassis/60">
                      {item.spotify_plays > 0 && (
                        <span
                          title={`${item.spotify_plays} Spotify streams`}
                          className="h-2 w-2 rounded-full bg-spotify"
                        />
                      )}
                      {item.youtube_plays > 0 && (
                        <span
                          title={`${item.youtube_plays} YouTube streams`}
                          className="h-2 w-2 rounded-full bg-youtube"
                        />
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 text-right font-mono text-slate-300">
                    {formatNumber(item.play_count)}
                  </td>
                  <td className="py-2.5 text-right pr-2 font-mono font-bold text-white">
                    {formatDuration(item.total_hours)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
