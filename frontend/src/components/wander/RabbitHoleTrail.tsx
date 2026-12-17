"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Compass,
  Disc3,
  History,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Undo2,
} from "lucide-react";
import {
  getArtworkSrc,
  PlayerTrackItem,
  RabbitHoleStep,
  stepRabbitHole,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import MixtapeJCardModal from "./MixtapeJCardModal";

interface RabbitHoleTrailProps {
  initialSeed?: { track: string; artist: string; video_id?: string | null };
}

type Direction = "stay_close" | "side_street" | "go_new" | "surprise" | "forgotten";

const DIRECTION_OPTIONS: Array<{ id: Direction; label: string; hint: string }> = [
  { id: "stay_close", label: "Stay Close", hint: "More of the sound you already love" },
  { id: "side_street", label: "Side Street", hint: "Related artist or neighboring genre" },
  { id: "go_new", label: "Go Somewhere New", hint: "Bolder pick with a thread back" },
  { id: "surprise", label: "Surprise Me", hint: "Wildcard jump" },
  { id: "forgotten", label: "Something Forgotten", hint: "Dust off a track from your archive" },
];

export default function RabbitHoleTrail({ initialSeed }: RabbitHoleTrailProps) {
  const { currentTrack, playTrack, playList, addToQueue } = usePlayer();

  const [seedTrackInput, setSeedTrackInput] = useState(
    initialSeed?.track || currentTrack?.title || ""
  );
  const [seedArtistInput, setSeedArtistInput] = useState(
    initialSeed?.artist || currentTrack?.artist || ""
  );
  const [trail, setTrail] = useState<RabbitHoleStep[]>([]);
  const [alternates, setAlternates] = useState<RabbitHoleStep[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingDir, setLoadingDir] = useState<Direction | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mixtapeOpen, setMixtapeOpen] = useState(false);

  const activeTip = trail[trail.length - 1] || null;

  const takeStep = async (
    direction: Direction,
    overrideSeed?: { track?: string; artist?: string; video_id?: string | null; resetTrail?: boolean }
  ) => {
    setLoading(true);
    setLoadingDir(direction);
    setErrorMsg(null);
    try {
      const currentTrail = overrideSeed?.resetTrail ? [] : trail;
      const tip = currentTrail[currentTrail.length - 1] || null;
      const seedT = overrideSeed?.track ?? tip?.track.title ?? seedTrackInput.trim();
      const seedA = overrideSeed?.artist ?? tip?.track.artist ?? seedArtistInput.trim();
      const seedV = overrideSeed?.video_id ?? tip?.track.video_id ?? undefined;
      const exclude = currentTrail.map(
        (s) => `${s.track.artist.toLowerCase()}::${s.track.title.toLowerCase()}`
      );
      const res = await stepRabbitHole({
        seed_track: seedT || undefined,
        seed_artist: seedA || undefined,
        seed_video_id: seedV || undefined,
        direction,
        exclude_keys: exclude,
      });
      if (res.steps.length > 0) {
        setTrail([...currentTrail, res.steps[0]]);
        setAlternates(res.steps.slice(1));
        if (!seedTrackInput && res.seed.track) setSeedTrackInput(res.seed.track);
        if (!seedArtistInput && res.seed.artist) setSeedArtistInput(res.seed.artist);
      } else {
        setErrorMsg("No matching next step found from here. Try another direction or reset.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load the next step.");
    } finally {
      setLoading(false);
      setLoadingDir(null);
    }
  };

  useEffect(() => {
    if (!initialSeed) return;
    setSeedTrackInput(initialSeed.track || "");
    setSeedArtistInput(initialSeed.artist || "");
    setTrail([]);
    setAlternates([]);
    void takeStep("side_street", {
      track: initialSeed.track,
      artist: initialSeed.artist,
      video_id: initialSeed.video_id,
      resetTrail: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSeed]);

  const handleBranchPick = (alt: RabbitHoleStep) => {
    setTrail((prev) => {
      if (prev.length === 0) return [alt];
      const oldTip = prev[prev.length - 1];
      setAlternates((alts) => [oldTip, ...alts.filter((a) => a.track.video_id !== alt.track.video_id)]);
      return [...prev.slice(0, -1), alt];
    });
  };

  const handleTakeMeBack = () => {
    setTrail((prev) => prev.slice(0, -1));
    setAlternates([]);
  };

  const handleQueueTrail = () => {
    const tracks: PlayerTrackItem[] = trail.map((s) => s.track);
    if (tracks.length > 0) {
      playList(tracks, 0, false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white tracking-tight">
            Musical Rabbit Hole
          </h2>
          <p className="text-xs text-[#AAAAAA]">
            Start from a track, artist, or whatever is playing now and wander step by step.
          </p>
        </div>

        {trail.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTakeMeBack}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-white hover:bg-white/10"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Take me back
            </button>
            <button
              type="button"
              onClick={handleQueueTrail}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-3.5 py-1.5 text-xs font-semibold hover:bg-white/90"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play Trail ({trail.length})
            </button>
            <button
              type="button"
              onClick={() => setMixtapeOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/15 px-3.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-400/25"
            >
              <Disc3 className="h-3.5 w-3.5" />
              Save as Mixtape
            </button>
            <button
              type="button"
              onClick={() => {
                setTrail([]);
                setAlternates([]);
              }}
              className="inline-flex items-center gap-1 rounded-full p-1.5 text-[#AAAAAA] hover:text-white hover:bg-white/10"
              title="Reset trail"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Seed Setup Bar */}
      <div className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={seedTrackInput}
            onChange={(e) => setSeedTrackInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !loading) void takeStep("side_street");
            }}
            placeholder="Starting song (leave blank to pick from top history)"
            className="sm:col-span-5 rounded-lg border border-white/10 bg-[#161616] px-3 py-2 text-xs text-white placeholder-[#717171] focus:border-white/30 focus:outline-none"
          />
          <input
            type="text"
            value={seedArtistInput}
            onChange={(e) => setSeedArtistInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !loading) void takeStep("side_street");
            }}
            placeholder="Artist name"
            className="sm:col-span-4 rounded-lg border border-white/10 bg-[#161616] px-3 py-2 text-xs text-white placeholder-[#717171] focus:border-white/30 focus:outline-none"
          />
          {currentTrack && (
            <button
              type="button"
              onClick={() => {
                setSeedTrackInput(currentTrack.title);
                setSeedArtistInput(currentTrack.artist);
                setTrail([]);
                void takeStep("side_street", {
                  track: currentTrack.title,
                  artist: currentTrack.artist,
                  video_id: currentTrack.video_id,
                  resetTrail: true,
                });
              }}
              className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-400/20"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Use Now Playing
            </button>
          )}
        </div>

        {/* Direction controls */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {DIRECTION_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={loading}
              onClick={() => void takeStep(opt.id)}
              title={opt.hint}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 transition-colors"
            >
              {loadingDir === opt.id ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
              ) : opt.id === "forgotten" ? (
                <History className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <Compass className="h-3.5 w-3.5 text-sky-300" />
              )}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
        {errorMsg && (
          <p className="text-xs text-rose-300 font-mono pt-1">{errorMsg}</p>
        )}
      </div>

      {/* Interactive Trail */}
      {trail.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#0B0C10] p-8 text-center space-y-2">
          <p className="text-sm text-white">Pick a direction above to take the first step.</p>
          <p className="text-xs text-[#717171]">
            Every step shows why it appeared and lets you fork, backtrack, or turn the path into a mixtape.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {trail.map((step, idx) => (
            <div
              key={`${step.track.video_id}-${idx}`}
              className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="font-mono text-xs text-[#717171] pt-1 w-6 shrink-0">
                  {String(idx + 1).padStart(2, "0")}
                </div>
                {step.track.artwork_url && (
                  <img
                    src={getArtworkSrc(step.track.artwork_url, { size: 120 })}
                    alt={step.track.title}
                    className="h-12 w-12 rounded-lg object-cover shrink-0"
                  />
                )}
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-amber-300">
                      {step.tag}
                    </span>
                    <span className="text-sm font-semibold text-white truncate">
                      {step.track.title}
                    </span>
                    <span className="text-xs text-[#AAAAAA] truncate">
                      by {step.track.artist}
                    </span>
                  </div>
                  <p className="text-xs text-white/75 leading-relaxed">{step.why}</p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 pl-9 sm:pl-0">
                <button
                  type="button"
                  onClick={() => void playTrack(step.track)}
                  className="inline-flex items-center gap-1 rounded-full bg-white text-black px-3 py-1.5 text-xs font-semibold hover:bg-white/90"
                >
                  <Play className="h-3 w-3 fill-current" />
                  Play
                </button>
                <button
                  type="button"
                  onClick={() => addToQueue(step.track)}
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-white hover:bg-white/10"
                >
                  <Plus className="h-3 w-3" />
                  Queue
                </button>
              </div>
            </div>
          ))}

          {alternates.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#121319] p-4 space-y-2.5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#AAAAAA]">
                Or fork onto a side branch instead
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {alternates.map((alt) => (
                  <button
                    key={alt.track.video_id}
                    type="button"
                    onClick={() => handleBranchPick(alt)}
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/35 hover:bg-white/[0.07] p-3 text-left transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        {alt.track.title} · {alt.track.artist}
                      </p>
                      <p className="text-[11px] text-white/60 truncate mt-0.5">{alt.why}</p>
                    </div>
                    <ArrowRight className="h-4 w-4 text-amber-300 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTip && (
        <MixtapeJCardModal
          open={mixtapeOpen}
          onClose={() => setMixtapeOpen(false)}
          seedTrack={{
            title: activeTip.track.title,
            artist: activeTip.track.artist,
            video_id: activeTip.track.video_id,
            artwork_url: activeTip.track.artwork_url,
          }}
        />
      )}
    </div>
  );
}
