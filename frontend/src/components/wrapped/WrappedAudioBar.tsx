"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Volume2, X } from "lucide-react";

export interface ActiveAudioSample {
  title: string;
  subtitle: string;
  previewUrl: string;
  artworkUrl?: string;
  badge?: string;
}

interface WrappedAudioBarProps {
  sample: ActiveAudioSample | null;
  onClose: () => void;
}

export default function WrappedAudioBar({ sample, onClose }: WrappedAudioBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(30);

  useEffect(() => {
    if (!sample) return;
    const el = audioRef.current;
    if (!el) return;

    setProgress(0);
    el.src = sample.previewUrl;
    el.load();
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }, [sample]);

  if (!sample) return null;

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.play().then(() => setPlaying(true)).catch(() => {});
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    if (!el) return;
    const nextTime = Number(e.target.value);
    el.currentTime = nextTime;
    setProgress(nextTime);
  };

  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

  return (
    <div className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 rounded-2xl border border-indigo-500/30 bg-[#11141D]/95 p-3 shadow-2xl backdrop-blur-md">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 30)}
        onEnded={() => setPlaying(false)}
      />

      <div className="flex items-center gap-3">
        {/* Artwork or Vinyl Stub */}
        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-chassis bg-surface-elevated">
          {sample.artworkUrl ? (
            <img
              src={sample.artworkUrl}
              alt={sample.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-indigo-400">
              <Volume2 className="h-5 w-5" />
            </div>
          )}
        </div>

        {/* Metadata & Scrubber */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {sample.badge && (
              <span className="shrink-0 rounded bg-indigo-500/15 border border-indigo-500/30 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                {sample.badge}
              </span>
            )}
            <p className="truncate text-sm font-semibold text-white">{sample.title}</p>
          </div>
          <p className="truncate text-xs text-slate-400">{sample.subtitle}</p>

          <div className="mt-1.5 flex items-center gap-2">
            <div className="relative flex-1 h-1.5 rounded-full bg-chassis overflow-hidden">
              <div
                style={{ width: `${pct}%` }}
                className="h-full bg-indigo-400 transition-all duration-150"
              />
              <input
                type="range"
                min={0}
                max={duration || 30}
                step={0.2}
                value={progress}
                onChange={handleSeek}
                aria-label="Audio sample progress"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
            <span className="font-mono text-[10px] text-slate-400 tabular-nums w-9 text-right">
              {Math.floor(progress)}s
            </span>
          </div>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={togglePlay}
            aria-label={playing ? "Pause audio sample" : "Play audio sample"}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
          </button>
          <button
            onClick={() => {
              audioRef.current?.pause();
              setPlaying(false);
              onClose();
            }}
            aria-label="Close audio preview"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-chassis bg-surface text-slate-400 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
