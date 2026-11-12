"use client";

import { TopTrackItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";

interface TopTracksTableProps {
  tracks: TopTrackItem[];
  loading: boolean;
}

export default function TopTracksTable({ tracks, loading }: TopTracksTableProps) {
  if (loading) {
    return (
      <div className="h-96 rounded-xl border border-border bg-[#12131A] p-6 animate-pulse" />
    );
  }

  if (!tracks.length) {
    return (
      <div className="flex h-96 items-center justify-center rounded-xl border border-border bg-[#12131A] p-6 text-sm text-slate-500">
        No track data found for this timeframe.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-[#12131A] p-6 shadow-sm">
      <div className="mb-4">
        <h3 className="text-base font-semibold text-white">Top 50 Tracks</h3>
        <p className="text-xs text-slate-400">Most played songs across both platforms</p>
      </div>

      <div className="max-h-[420px] overflow-y-auto pr-1">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-[#12131A] text-xs font-semibold text-slate-400 border-b border-border">
            <tr>
              <th className="pb-3 pl-2 w-12">#</th>
              <th className="pb-3">Title & Artist</th>
              <th className="pb-3 text-center w-24">Platform</th>
              <th className="pb-3 text-right w-20">Plays</th>
              <th className="pb-3 text-right pr-2 w-24">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {tracks.map((track, idx) => (
              <tr key={idx} className="hover:bg-slate-800/30 transition-colors group">
                <td className="py-3 pl-2 font-mono text-xs text-slate-500 group-hover:text-slate-300">
                  {idx + 1}
                </td>
                <td className="py-3">
                  <p className="font-medium text-white truncate max-w-xs sm:max-w-md">
                    {track.track}
                  </p>
                  <p className="text-xs text-slate-400 truncate max-w-xs">{track.artist}</p>
                </td>
                <td className="py-3 text-center">
                  <div className="inline-flex items-center gap-1.5">
                    {track.spotify_plays > 0 && (
                      <span
                        title={`${track.spotify_plays} Spotify plays`}
                        className="inline-block h-2 w-2 rounded-full bg-spotify"
                      />
                    )}
                    {track.youtube_plays > 0 && (
                      <span
                        title={`${track.youtube_plays} YouTube plays`}
                        className="inline-block h-2 w-2 rounded-full bg-youtube"
                      />
                    )}
                  </div>
                </td>
                <td className="py-3 text-right font-mono text-xs text-slate-300">
                  {formatNumber(track.play_count)}
                </td>
                <td className="py-3 text-right pr-2 font-mono text-xs font-semibold text-indigo-400">
                  {formatDuration(track.total_hours)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
