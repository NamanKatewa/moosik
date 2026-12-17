"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Compass, Loader2, Play, Plus, RefreshCw } from "lucide-react";
import { getArtworkSrc, getWatchQueue, PlayerTrackItem, RabbitHoleStep, stepRabbitHole } from "@/lib/api";

interface CompactWanderCardProps {
  track: PlayerTrackItem;
  onPlay: (t: PlayerTrackItem) => void;
  onQueue: (t: PlayerTrackItem) => void;
}

const COMPACT_WANDER_CACHE_MAX = 32;
const compactWanderCache = new Map<
  string,
  { step: RabbitHoleStep | null; slider: number; seenKeys: string[] }
>();

function setCompactWanderCache(
  key: string,
  value: { step: RabbitHoleStep; slider: number; seenKeys: string[] }
): void {
  compactWanderCache.set(key, value);
  if (compactWanderCache.size > COMPACT_WANDER_CACHE_MAX) {
    const oldest = compactWanderCache.keys().next().value;
    if (oldest !== undefined) compactWanderCache.delete(oldest);
  }
}

function usableStep(step: RabbitHoleStep | null): step is RabbitHoleStep {
  return Boolean(step?.track?.video_id && step.track.title && step.track.artist);
}

function stepWhy(step: RabbitHoleStep, seed: PlayerTrackItem): string {
  const why = String(step.why || "").trim();
  if (why) return why;
  return `Connected through ${seed.title} and ${seed.artist}'s musical orbit.`;
}

export default function CompactWanderCard({ track, onPlay, onQueue }: CompactWanderCardProps) {
  const cachedInit = compactWanderCache.get(track.video_id);
  const [slider, setSlider] = useState(cachedInit?.slider ?? 45);
  const [step, setStep] = useState<RabbitHoleStep | null>(cachedInit?.step ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seenKeys, setSeenKeys] = useState<string[]>(cachedInit?.seenKeys ?? []);
  const debounceRef = useRef<number | null>(null);
  const seenRef = useRef<string[]>([]);
  seenRef.current = seenKeys;

  const fetchNext = useCallback(
    async (val: number, currentSeen: string[]) => {
      setLoading(true);
      setError(null);
      try {
        let picked: RabbitHoleStep | null = null;

        try {
          const res = await stepRabbitHole({
            seed_track: track.title,
            seed_artist: track.artist,
            seed_video_id: track.video_id,
            closer_weirder: val,
            exclude_keys: currentSeen,
          });
          picked = res.steps.find(usableStep) ?? null;
        } catch {
          picked = null;
        }

        if (!picked) {
          try {
            const watch = await getWatchQueue(track.video_id, 20);
            const seedArtist = track.artist.trim().toLowerCase();
            const seenSet = new Set(currentSeen.map((key) => key.toLowerCase()));
            const candidates = (watch.tracks || []).filter((candidate) => {
              const key = `${candidate.artist.toLowerCase()}::${candidate.title.toLowerCase()}`;
              return (
                Boolean(candidate.video_id && candidate.video_id !== track.video_id) &&
                !seenSet.has(key.toLowerCase()) &&
                key.toLowerCase() !== `${seedArtist}::${track.title.trim().toLowerCase()}`
              );
            });
            const sameArtist = (candidate: PlayerTrackItem) =>
              candidate.artist.trim().toLowerCase() === seedArtist;
            let choice: PlayerTrackItem | undefined;
            if (val <= 33) {
              choice = candidates.find(sameArtist) ?? candidates[0];
            } else if (val <= 68) {
              choice = candidates.find((candidate) => !sameArtist(candidate)) ?? candidates[0];
            } else {
              choice = [...candidates].reverse().find((candidate) => !sameArtist(candidate)) ?? candidates[0];
            }
            if (choice) {
              const tag = val <= 33 ? "Stay Close" : val <= 68 ? "Side Street" : "Go Weird";
              const why =
                val <= 33
                  ? `Right inside ${track.artist}'s orbit, pulled from this track's radio.`
                  : val <= 68
                    ? `A nearby pick from ${track.title}'s radio, one lane away from ${track.artist}.`
                    : `Further down the radio tail from ${track.title}, outside ${track.artist}'s usual lane.`;
              picked = { track: choice, why, tag };
            }
          } catch {
            picked = null;
          }
        }

        if (!usableStep(picked)) {
          setStep(null);
          setError("Couldn't find a connection from this track yet. Try again.");
          compactWanderCache.delete(track.video_id);
          return;
        }

        setStep(picked);
        const key = `${picked.track.artist.toLowerCase()}::${picked.track.title.toLowerCase()}`;
        const nextSeen = [...currentSeen.slice(-14), key];
        setSeenKeys(nextSeen);
        setCompactWanderCache(track.video_id, {
          step: picked,
          slider: val,
          seenKeys: nextSeen,
        });
      } finally {
        setLoading(false);
      }
    },
    [track.title, track.artist, track.video_id]
  );

  useEffect(() => {
    const cached = compactWanderCache.get(track.video_id);
    if (cached && usableStep(cached.step)) {
      setSlider(cached.slider);
      setStep(cached.step);
      setSeenKeys(cached.seenKeys);
      setError(null);
    } else {
      compactWanderCache.delete(track.video_id);
      setSeenKeys([]);
      setStep(null);
      void fetchNext(slider, []);
    }
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.video_id]);

  const handleSliderChange = (nextVal: number) => {
    setSlider(nextVal);
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void fetchNext(nextVal, seenRef.current);
    }, 260);
  };

  return (
    <div className="mx-1 mb-4 rounded-xl border border-white/10 bg-white/[0.04] p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/80">
          <Compass className="h-3.5 w-3.5 text-white/70" />
          Wander from here
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchNext(slider, seenKeys)}
          aria-label="Another recommendation"
          title="Another"
          className="p-1 text-white/60 hover:text-white disabled:opacity-40 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Closer / Weirder slider */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-white/55">
          <span>Closer</span>
          <span className="text-white/80 font-medium">
            {slider <= 33 ? "Stay Close" : slider <= 68 ? "Side Street" : "Go Weird"}
          </span>
          <span>Weirder</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={slider}
          onChange={(e) => handleSliderChange(Number(e.target.value))}
          aria-label="Recommendation distance from closer to weirder"
          className="w-full h-1 accent-white cursor-pointer"
        />
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-white/60">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Finding a connection from {track.artist}...
        </div>
      ) : step ? (
        <div className="space-y-2.5">
          <div className="flex items-center gap-3">
            {step.track.artwork_url && (
              <img
                src={getArtworkSrc(step.track.artwork_url, { size: 120 })}
                alt={step.track.title}
                className="h-11 w-11 rounded-md object-cover shrink-0 border border-white/10"
              />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white truncate">{step.track.title}</p>
              <p className="text-xs text-white/65 truncate">{step.track.artist}</p>
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5">
            {step.tag && (
              <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">
                {step.tag}
              </p>
            )}
            <p className="text-[11px] leading-relaxed text-white/75">{stepWhy(step, track)}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPlay(step.track)}
              className="inline-flex items-center gap-1 rounded-full bg-white text-[#030303] px-3 py-1 text-[11px] font-semibold hover:bg-white/90 transition-colors"
            >
              <Play className="h-3 w-3 fill-current" />
              Play
            </button>
            <button
              type="button"
              onClick={() => onQueue(step.track)}
              className="inline-flex items-center gap-1 rounded-full bg-white/10 text-white px-3 py-1 text-[11px] font-medium hover:bg-white/15 transition-colors"
            >
              <Plus className="h-3 w-3" />
              Queue
            </button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-white/50">
          {error || "Tap Another to pull a connection from this track."}
        </p>
      )}
    </div>
  );
}
