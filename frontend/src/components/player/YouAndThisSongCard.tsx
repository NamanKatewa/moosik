"use client";

import { useEffect, useState } from "react";
import { Clock, Disc3, History, Play, X } from "lucide-react";
import { getTrackStory, PlayerTrackItem, TrackStoryResponse } from "@/lib/api";

interface YouAndThisSongCardProps {
  track: PlayerTrackItem;
  onPlayQuery?: (artist: string, track: string) => void;
}

function formatHour12(hour: number): string {
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

export default function YouAndThisSongCard({ track, onPlayQuery }: YouAndThisSongCardProps) {
  const [story, setStory] = useState<TrackStoryResponse | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setExpanded(false);
    setStory(null);
    getTrackStory(track.title, track.artist, track.video_id)
      .then((res) => {
        if (!cancelled) setStory(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [track.video_id, track.title, track.artist]);

  if (!story) return null;

  return (
    <div className="relative flex flex-col items-center">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
          expanded
            ? "border-white/30 bg-white text-[#030303] font-semibold"
            : "border-white/10 bg-white/[0.08] hover:bg-white/[0.14] text-white/85"
        }`}
      >
        <History className={`h-3.5 w-3.5 shrink-0 ${expanded ? "text-[#030303]" : "text-white/70"}`} />
        <span className="truncate max-w-[320px] sm:max-w-[440px]">{story.headline}</span>
      </button>

      {expanded && (
        <div className="absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-[330px] sm:w-[370px] rounded-2xl border border-white/15 bg-[#0B0B0E]/92 backdrop-blur-2xl p-4 text-left shadow-2xl z-40">
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/10">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
                You & This Song
              </p>
              <p className="text-sm font-semibold text-white truncate mt-0.5">
                {track.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="rounded-full p-1 text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              aria-label="Close card"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {story.found ? (
            <div className="mt-3 space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-white/[0.05] border border-white/[0.08] px-3 py-2.5">
                  <div className="text-[11px] text-[#AAAAAA]">Plays</div>
                  <div className="text-base font-semibold text-white tabular-nums mt-0.5">
                    {story.play_count}
                  </div>
                </div>
                <div className="rounded-xl bg-white/[0.05] border border-white/[0.08] px-3 py-2.5">
                  <div className="text-[11px] text-[#AAAAAA]">Finish rate</div>
                  <div className="text-base font-semibold text-white tabular-nums mt-0.5">
                    {story.completion_rate ?? 100}%
                  </div>
                </div>
                <div className="rounded-xl bg-white/[0.05] border border-white/[0.08] px-3 py-2.5">
                  <div className="text-[11px] text-[#AAAAAA]">Time</div>
                  <div className="text-base font-semibold text-white tabular-nums mt-0.5">
                    {Math.round(story.total_minutes)}m
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-[#AAAAAA] px-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-white/50" />
                  {story.peak_hour !== null
                    ? `Usually ${formatHour12(story.peak_hour)} · ${story.time_of_day_label}`
                    : "Played across the day"}
                </span>
                {story.artist_total_plays > 0 && (
                  <span className="tabular-nums text-white/60">
                    {story.artist_total_plays} artist plays
                  </span>
                )}
              </div>

              {story.companion_track && (
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.04] p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#AAAAAA]">
                      Often played beside ({story.companion_track.co_plays}x)
                    </div>
                    <div className="text-xs font-medium text-white truncate mt-0.5">
                      {story.companion_track.track} · {story.companion_track.artist}
                    </div>
                  </div>
                  {onPlayQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setExpanded(false);
                        onPlayQuery(story.companion_track!.artist, story.companion_track!.track);
                      }}
                      className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white text-[#030303] px-3 py-1.5 text-[11px] font-semibold hover:bg-white/90 transition-colors"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Play
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-2 text-xs text-[#AAAAAA]">
              <p className="text-white/85">
                No prior plays of this exact track in your imported archive yet.
              </p>
              {story.artist_total_plays > 0 && (
                <p className="inline-flex items-center gap-1.5 text-white/65 tabular-nums">
                  <Disc3 className="h-3.5 w-3.5" />
                  {story.artist_total_plays} logged plays for {track.artist}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
