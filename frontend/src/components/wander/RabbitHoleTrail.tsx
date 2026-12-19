"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookmarkPlus,
  Disc3,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Undo2,
} from "lucide-react";
import {
  createYtmPlaylist,
  getArtworkSrc,
  PlayerTrackItem,
  RabbitHoleStep,
  stepRabbitHole,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

interface RabbitHoleTrailProps {
  initialSeed?: { track: string; artist: string; video_id?: string | null };
}

type Direction = "stay_close" | "side_street" | "go_new" | "surprise" | "forgotten";

const DIRECTION_OPTIONS: Array<{
  id: Direction;
  label: string;
  hint: string;
}> = [
  { id: "stay_close", label: "Stay Close", hint: "Same artist or tight match" },
  { id: "side_street", label: "Side Street", hint: "Related artist, similar feel" },
  { id: "go_new", label: "Go Somewhere New", hint: "Two hops out to a fresh artist" },
  { id: "surprise", label: "Surprise Me", hint: "Unexpected jump" },
  { id: "forgotten", label: "Forgotten Track", hint: "Old favorite you stopped playing" },
];

export default function RabbitHoleTrail({ initialSeed }: RabbitHoleTrailProps) {
  const { currentTrack, playTrack, playList, addToQueue, refreshSidebarLibrary } = usePlayer();

  const [activeSeed, setActiveSeed] = useState<{
    track: string;
    artist: string;
    video_id?: string | null;
    artwork_url?: string | null;
  } | null>(
    initialSeed
      ? { track: initialSeed.track, artist: initialSeed.artist, video_id: initialSeed.video_id }
      : currentTrack
      ? {
          track: currentTrack.title,
          artist: currentTrack.artist,
          video_id: currentTrack.video_id,
          artwork_url: currentTrack.artwork_url,
        }
      : null
  );
  const [trail, setTrail] = useState<RabbitHoleStep[]>([]);
  const [alternates, setAlternates] = useState<RabbitHoleStep[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingDir, setLoadingDir] = useState<Direction | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const activeTip = trail[trail.length - 1] || null;
  const effectiveSeed = activeSeed || (currentTrack
    ? {
        track: currentTrack.title,
        artist: currentTrack.artist,
        video_id: currentTrack.video_id,
        artwork_url: currentTrack.artwork_url,
      }
    : null);
  const nowPlayingChanged = Boolean(
    trail.length > 0 &&
      currentTrack &&
      effectiveSeed &&
      currentTrack.video_id !== effectiveSeed.video_id &&
      !trail.some((s) => s.track.video_id === currentTrack.video_id)
  );

  useEffect(() => {
    if (!currentTrack || trail.length > 0 || initialSeed) return;
    setActiveSeed({
      track: currentTrack.title,
      artist: currentTrack.artist,
      video_id: currentTrack.video_id,
      artwork_url: currentTrack.artwork_url,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.video_id]);

  const takeStep = async (
    direction: Direction,
    overrideSeed?: { track?: string; artist?: string; video_id?: string | null; resetTrail?: boolean }
  ) => {
    setLoading(true);
    setLoadingDir(direction);
    setErrorMsg(null);
    setSaveMsg(null);
    try {
      const currentTrail = overrideSeed?.resetTrail ? [] : trail;
      const tip = currentTrail[currentTrail.length - 1] || null;
      const seedT = overrideSeed?.track ?? tip?.track.title ?? effectiveSeed?.track;
      const seedA = overrideSeed?.artist ?? tip?.track.artist ?? effectiveSeed?.artist;
      const seedV = overrideSeed?.video_id ?? tip?.track.video_id ?? effectiveSeed?.video_id ?? undefined;
      if (!seedT && !seedA) {
        setErrorMsg("Play a song first to start a Rabbit Hole.");
        return;
      }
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
        const first = res.steps[0];
        const seenIds = new Set<string>([first.track.video_id]);
        const uniqueAlts: RabbitHoleStep[] = [];
        for (const s of res.steps.slice(1)) {
          if (!seenIds.has(s.track.video_id)) {
            seenIds.add(s.track.video_id);
            uniqueAlts.push(s);
          }
        }
        setTrail([...currentTrail, first]);
        setAlternates(uniqueAlts);
      } else {
        setErrorMsg("No matching next step found from here. Try another move or reset.");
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
    setActiveSeed({
      track: initialSeed.track,
      artist: initialSeed.artist,
      video_id: initialSeed.video_id,
    });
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
    if (trail.length === 0) {
      setTrail([alt]);
      setAlternates([]);
      return;
    }
    const oldTip = trail[trail.length - 1];
    const nextAlts: RabbitHoleStep[] = [];
    const seenIds = new Set<string>([alt.track.video_id]);
    if (oldTip && !seenIds.has(oldTip.track.video_id)) {
      seenIds.add(oldTip.track.video_id);
      nextAlts.push(oldTip);
    }
    for (const a of alternates) {
      if (!seenIds.has(a.track.video_id)) {
        seenIds.add(a.track.video_id);
        nextAlts.push(a);
      }
    }
    setTrail([...trail.slice(0, -1), alt]);
    setAlternates(nextAlts);
  };

  const handleResetToNowPlaying = () => {
    if (currentTrack) {
      setActiveSeed({
        track: currentTrack.title,
        artist: currentTrack.artist,
        video_id: currentTrack.video_id,
        artwork_url: currentTrack.artwork_url,
      });
    }
    setTrail([]);
    setAlternates([]);
    setErrorMsg(null);
    setSaveMsg(null);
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

  const handleSaveToPlaylist = async () => {
    if (trail.length === 0 || savingPlaylist) return;
    setSavingPlaylist(true);
    setSaveMsg(null);
    setErrorMsg(null);
    try {
      const seed = effectiveSeed?.track || trail[0].track.title;
      const title = `Rabbit Hole: ${seed}`.slice(0, 120);
      const description = `Rabbit Hole trail starting from ${seed}.`;
      const videoIds = trail.map((s) => s.track.video_id).filter(Boolean);
      const res = await createYtmPlaylist(title, description, videoIds, "PRIVATE");
      setSaveMsg(res.message || "Saved to playlist");
      void refreshSidebarLibrary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Couldn't save this trail to a playlist.");
    } finally {
      setSavingPlaylist(false);
    }
  };

  const moveGrid = (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
      {DIRECTION_OPTIONS.map((opt) => {
        const isSpinning = loadingDir === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={loading}
            onClick={() => void takeStep(opt.id)}
            className="rounded-xl border border-white/[0.08] bg-[#161616] hover:bg-[#202020] hover:border-white/20 px-4 py-3 text-left disabled:opacity-50 transition-colors space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-white truncate">{opt.label}</span>
              {isSpinning && <Loader2 className="h-3.5 w-3.5 animate-spin text-white shrink-0" />}
            </div>
            <p className="text-xs text-[#888888] leading-snug">{opt.hint}</p>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-white tracking-tight">
            Rabbit Hole
          </h2>
          <p className="text-sm text-[#AAAAAA] max-w-2xl">
            Start from the song that&apos;s playing now, then pick a move to add the next song. Each step builds a trail you can play or save.
          </p>
        </div>

        {trail.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTakeMeBack}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#181818] px-4 py-2 text-xs font-medium text-[#F1F1F1] hover:bg-[#242424] transition-colors"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo last step
            </button>
            <button
              type="button"
              onClick={handleQueueTrail}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-2 text-xs font-semibold hover:bg-white/90 transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play trail ({trail.length})
            </button>
            <button
              type="button"
              disabled={savingPlaylist}
              onClick={() => void handleSaveToPlaylist()}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#181818] px-4 py-2 text-xs font-medium text-[#F1F1F1] hover:bg-[#242424] disabled:opacity-50 transition-colors"
            >
              {savingPlaylist ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
              Save to playlist
            </button>
            <button
              type="button"
              onClick={handleResetToNowPlaying}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#181818] px-3.5 py-2 text-xs font-medium text-[#CCCCCC] hover:text-white hover:bg-[#242424] transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Start over
            </button>
          </div>
        )}
      </div>

      {/* Empty state if nothing is playing and no trail exists */}
      {!effectiveSeed && trail.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F0F0F] px-6 py-14 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.06] text-[#AAAAAA]">
            <Disc3 className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <p className="text-base font-semibold text-white">Play a song to start</p>
            <p className="text-sm text-[#717171] max-w-md mx-auto">
              Start playback in the player. The song you&apos;re listening to will appear here as your starting point.
            </p>
          </div>
        </div>
      ) : null}

      {/* Starting Seed Card (only shows moves here before the first step is taken) */}
      {effectiveSeed && trail.length === 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F0F0F] p-5 sm:p-6 space-y-5">
          <div className="flex items-center gap-4 min-w-0">
            {effectiveSeed.artwork_url ? (
              <img
                src={getArtworkSrc(effectiveSeed.artwork_url, { size: 160 })}
                alt={effectiveSeed.track}
                className="h-16 w-16 rounded-lg object-cover shrink-0 bg-[#181818]"
              />
            ) : (
              <div className="h-16 w-16 rounded-lg bg-[#181818] flex items-center justify-center text-[#717171] shrink-0">
                <Disc3 className="h-6 w-6" />
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#717171]">
                Starting point
              </p>
              <p className="text-lg font-semibold text-white truncate">
                {effectiveSeed.track}
              </p>
              <p className="text-sm text-[#AAAAAA] truncate">
                {effectiveSeed.artist}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-white">Choose the next song</p>
              <p className="text-xs text-[#717171]">Pick a direction. We&apos;ll add one connected song to your trail.</p>
            </div>
            {moveGrid}
          </div>
          {errorMsg && <p className="text-xs text-rose-400 pt-1">{errorMsg}</p>}
          {saveMsg && <p className="text-xs text-emerald-400 pt-1">{saveMsg}</p>}
        </div>
      )}

      {/* Active Trail */}
      {trail.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-medium uppercase tracking-wider text-[#717171]">
              Your trail
            </p>
            <p className="text-xs text-[#717171]">
              {trail.length} {trail.length === 1 ? "step" : "steps"}
            </p>
          </div>

          {nowPlayingChanged && currentTrack && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0F0F0F] px-4 py-3 text-xs">
              <span className="text-[#AAAAAA] truncate">
                Now playing changed to <span className="text-white font-medium">{currentTrack.title}</span>. Your trail is still here.
              </span>
              <button
                type="button"
                onClick={handleResetToNowPlaying}
                className="rounded-full bg-white text-[#030303] px-3.5 py-1.5 font-semibold hover:bg-white/90 transition-colors shrink-0"
              >
                Start a new trail from this song
              </button>
            </div>
          )}

          {trail.map((step, idx) => {
            const isCurrentTip = idx === trail.length - 1;
            const row = (
              <>
                <div className="flex items-center gap-4 min-w-0">
                  <span className="text-sm font-mono text-[#717171] tabular-nums w-6 shrink-0">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <button
                    type="button"
                    onClick={() => void playTrack(step.track)}
                    className="relative h-14 w-14 shrink-0 rounded-lg overflow-hidden bg-[#181818]"
                    aria-label={`Play ${step.track.title}`}
                  >
                    {step.track.artwork_url ? (
                      <img
                        src={getArtworkSrc(step.track.artwork_url, { size: 160 })}
                        alt={step.track.title}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-[#717171]">
                        <Disc3 className="h-5 w-5" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/55 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <Play className="h-5 w-5 text-white fill-current ml-0.5" />
                    </div>
                  </button>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-white truncate">
                        {step.track.title}
                      </span>
                      <span className="text-sm text-[#AAAAAA] truncate">
                        {step.track.artist}
                      </span>
                      <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-[#CCCCCC]">
                        {step.tag}
                      </span>
                    </div>
                    <p className="text-xs text-[#888888] leading-relaxed">{step.why}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pl-10 sm:pl-0">
                  <button
                    type="button"
                    onClick={() => void playTrack(step.track)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-2 text-xs font-semibold hover:bg-white/90 transition-colors"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play
                  </button>
                  <button
                    type="button"
                    onClick={() => addToQueue(step.track)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#181818] px-3.5 py-2 text-xs font-medium text-[#F1F1F1] hover:bg-[#242424] transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Queue
                  </button>
                </div>
              </>
            );

            if (!isCurrentTip) {
              return (
                <div
                  key={`${step.track.video_id}-${idx}`}
                  className="group rounded-2xl border border-white/[0.08] bg-[#0F0F0F] hover:bg-[#141414] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors"
                >
                  {row}
                </div>
              );
            }

            return (
              <div
                key={`${step.track.video_id}-${idx}`}
                className="rounded-2xl border border-white/20 bg-[#141414] overflow-hidden"
              >
                <div className="group p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  {row}
                </div>
                <div className="border-t border-white/[0.08] bg-[#101010] px-4 py-4 sm:px-5 sm:py-5 space-y-3">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-white">Pick the next move</p>
                    <p className="text-xs text-[#717171]">Choose a direction to add one connected song to this trail.</p>
                  </div>
                  {moveGrid}
                  {errorMsg && <p className="text-xs text-rose-400 pt-1">{errorMsg}</p>}
                  {saveMsg && <p className="text-xs text-emerald-400 pt-1">{saveMsg}</p>}
                </div>
              </div>
            );
          })}

          {alternates.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#0F0F0F] p-5 space-y-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-white">Other options for this step</p>
                <p className="text-xs text-[#717171]">Pick one of these instead if it fits better.</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {alternates.map((alt, idx) => (
                  <button
                    key={`${alt.track.video_id}-${idx}`}
                    type="button"
                    onClick={() => handleBranchPick(alt)}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#161616] hover:bg-[#1E1E1E] p-3 text-left transition-colors group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {alt.track.artwork_url ? (
                        <img
                          src={getArtworkSrc(alt.track.artwork_url, { size: 120 })}
                          alt={alt.track.title}
                          className="h-11 w-11 rounded-md object-cover shrink-0"
                        />
                      ) : (
                        <div className="h-11 w-11 rounded-md bg-[#212121] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          {alt.track.title} <span className="text-[#AAAAAA] font-normal">· {alt.track.artist}</span>
                        </p>
                        <p className="text-xs text-[#717171] truncate mt-0.5">{alt.why}</p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-[#717171] group-hover:text-white shrink-0 transition-colors" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
