"use client";

import { useEffect, useState } from "react";
import {
  Compass,
  Disc3,
  Eye,
  GitBranch,
  History,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  ArtistCreditsResponse,
  BlindFlightResponse,
  buildMomentMixtape,
  getArtistCredits,
  getArtworkSrc,
  getBlindFlight,
  getHistoryPlayground,
  HistoryPlaygroundResponse,
  MomentMixtapeResponse,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import MixtapeJCardModal from "./MixtapeJCardModal";

export default function CrateDigLab() {
  const { currentTrack, playTrack, playTrackByQuery, playList, addToQueue } = usePlayer();

  // Blind Taste Flight
  const [flight, setFlight] = useState<BlindFlightResponse | null>(null);
  const [loadingFlight, setLoadingFlight] = useState(false);
  const [flightError, setFlightError] = useState<string | null>(null);
  const [revealedSleeves, setRevealedSleeves] = useState<Record<string, boolean>>({});

  // Sonic Bridge A -> B
  const [bridgeA, setBridgeA] = useState(currentTrack?.title || "Blinding Lights");
  const [bridgeAArtist, setBridgeAArtist] = useState(currentTrack?.artist || "The Weeknd");
  const [bridgeB, setBridgeB] = useState("Midnight City");
  const [bridgeBArtist, setBridgeBArtist] = useState("M83");
  const [bridgeResult, setBridgeResult] = useState<MomentMixtapeResponse | null>(null);
  const [bridging, setBridging] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeModalOpen, setBridgeModalOpen] = useState(false);

  // Forgotten Gems + Blind Spots
  const [pgData, setPgData] = useState<HistoryPlaygroundResponse | null>(null);

  // Collaborator / Producer Rabbit Hole
  const [creditArtistInput, setCreditArtistInput] = useState(currentTrack?.artist || "");
  const [credits, setCredits] = useState<ArtistCreditsResponse | null>(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [creditsError, setCreditsError] = useState<string | null>(null);

  const loadBlindFlight = async () => {
    setLoadingFlight(true);
    setFlightError(null);
    setRevealedSleeves({});
    try {
      const res = await getBlindFlight(6);
      setFlight(res);
    } catch (err) {
      setFlightError(err instanceof Error ? err.message : "Could not pull white-label sleeves.");
    } finally {
      setLoadingFlight(false);
    }
  };

  useEffect(() => {
    void loadBlindFlight();
    getHistoryPlayground().then(setPgData).catch(() => {});
  }, []);

  const handleBuildBridge = async () => {
    if (!bridgeA.trim() || !bridgeB.trim()) return;
    setBridging(true);
    setBridgeError(null);
    try {
      const res = await buildMomentMixtape({
        seed_track: bridgeA.trim(),
        seed_artist: bridgeAArtist.trim(),
        bridge_target: { title: bridgeB.trim(), artist: bridgeBArtist.trim() },
      });
      setBridgeResult(res);
      if (!res.tracks?.length) {
        setBridgeError("No stepping-stone tracks could be built between those two songs.");
      }
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : "Could not build sonic bridge.");
    } finally {
      setBridging(false);
    }
  };

  const handleFetchCredits = async (artistOverride?: string) => {
    const target = (artistOverride ?? creditArtistInput).trim();
    if (!target) return;
    setCreditArtistInput(target);
    setLoadingCredits(true);
    setCreditsError(null);
    try {
      const res = await getArtistCredits(target);
      setCredits(res);
    } catch (err) {
      setCreditsError(err instanceof Error ? err.message : "Could not load MusicBrainz credits.");
    } finally {
      setLoadingCredits(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. Blind Taste Flight */}
      <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <Disc3 className="h-4 w-4 text-amber-400" />
              Blind Taste Flight
            </h2>
            <p className="text-xs text-[#AAAAAA]">
              Unheard recommendations wrapped in blank white-label sleeves. Listen first, reveal when you save or peek.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingFlight}
            onClick={() => void loadBlindFlight()}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingFlight ? "animate-spin" : ""}`} />
            New Sleeves
          </button>
        </div>

        {flightError && (
          <p className="text-xs font-mono text-rose-300">{flightError}</p>
        )}
        {loadingFlight && !flight ? (
          <div className="flex items-center gap-2 py-8 text-xs font-mono text-[#AAAAAA]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Pulling unmarked sleeves from crates...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {(flight?.items || []).map((item) => {
              const revealed = Boolean(revealedSleeves[item.sleeve_label]);
              const isCur = currentTrack?.video_id === item.track.video_id;
              return (
                <div
                  key={item.sleeve_label}
                  className="rounded-xl border border-white/10 bg-[#15161D] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    {revealed && item.track.artwork_url ? (
                      <img
                        src={getArtworkSrc(item.track.artwork_url, { size: 120 })}
                        alt={item.track.title}
                        className="h-12 w-12 rounded-lg object-cover shrink-0"
                      />
                    ) : (
                      <div className="h-12 w-12 rounded-full border-2 border-dashed border-white/25 bg-[#0A0B0E] flex items-center justify-center shrink-0">
                        <div className="h-3 w-3 rounded-full bg-amber-400/70" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-amber-300">
                        {item.sleeve_label}
                      </p>
                      {revealed ? (
                        <>
                          <p className="text-sm font-semibold text-white truncate">
                            {item.track.title}
                          </p>
                          <p className="text-xs text-[#AAAAAA] truncate">{item.track.artist}</p>
                        </>
                      ) : (
                        <>
                          <p className="text-sm font-semibold text-white/90">Mystery Pressing</p>
                          <p className="text-[11px] font-mono text-[#717171] truncate">{item.clue}</p>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void playTrack(item.track)}
                      className="inline-flex items-center gap-1 rounded-full bg-white text-black px-3 py-1 text-xs font-semibold hover:bg-white/90"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      {isCur ? "Playing" : "Spin"}
                    </button>
                    {!revealed ? (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedSleeves((prev) => ({ ...prev, [item.sleeve_label]: true }))
                        }
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs text-white hover:bg-white/10"
                      >
                        <Eye className="h-3 w-3" />
                        Reveal
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => addToQueue(item.track)}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-400/15 px-3 py-1 text-xs text-emerald-200 hover:bg-emerald-400/25"
                      >
                        <Plus className="h-3 w-3" />
                        Keep
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Sonic Bridge A -> B & MusicBrainz Collaborator Rabbit Hole */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Sonic Bridge */}
        <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-400" />
              Sonic Bridge (A to B)
            </h3>
            <p className="text-xs text-[#AAAAAA]">
              Pick two contrasting songs and generate 8 stepping stones between them.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="space-y-1.5">
              <span className="font-mono text-[10px] text-[#717171]">START TRACK</span>
              <input
                type="text"
                value={bridgeA}
                onChange={(e) => setBridgeA(e.target.value)}
                placeholder="Track A"
                className="w-full rounded-lg border border-white/10 bg-[#161616] px-2.5 py-1.5 text-white"
              />
              <input
                type="text"
                value={bridgeAArtist}
                onChange={(e) => setBridgeAArtist(e.target.value)}
                placeholder="Artist A"
                className="w-full rounded-lg border border-white/10 bg-[#161616] px-2.5 py-1.5 text-white"
              />
            </div>
            <div className="space-y-1.5">
              <span className="font-mono text-[10px] text-[#717171]">DESTINATION</span>
              <input
                type="text"
                value={bridgeB}
                onChange={(e) => setBridgeB(e.target.value)}
                placeholder="Track B"
                className="w-full rounded-lg border border-white/10 bg-[#161616] px-2.5 py-1.5 text-white"
              />
              <input
                type="text"
                value={bridgeBArtist}
                onChange={(e) => setBridgeBArtist(e.target.value)}
                placeholder="Artist B"
                className="w-full rounded-lg border border-white/10 bg-[#161616] px-2.5 py-1.5 text-white"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bridging}
              onClick={() => void handleBuildBridge()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-1.5 text-xs font-semibold hover:bg-white/90 disabled:opacity-50"
            >
              {bridging && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Build Bridge
            </button>
              <button
                type="button"
                onClick={() => {
                  setBridgeA(bridgeB);
                  setBridgeAArtist(bridgeBArtist);
                  setBridgeB(bridgeA);
                  setBridgeBArtist(bridgeAArtist);
                }}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-white hover:bg-white/10"
              >
                Swap A/B
              </button>
              {bridgeResult?.tracks?.length ? (
                <>
                  <button
                    type="button"
                    onClick={() => playList(bridgeResult.tracks, 0, false)}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-400 text-black px-3.5 py-1.5 text-xs font-semibold"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    Play Bridge
                  </button>
                  <button
                    type="button"
                    onClick={() => setBridgeModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white"
                  >
                    J-Card
                  </button>
                </>
              ) : null}
            </div>
            {bridgeError && <p className="text-xs font-mono text-rose-300">{bridgeError}</p>}
            {bridgeResult?.tracks?.length ? (
              <div className="max-h-44 overflow-y-auto divide-y divide-white/[0.06]">
                {bridgeResult.tracks.map((t, i) => (
                  <button
                    key={`${t.video_id}-${i}`}
                    type="button"
                    onClick={() => void playTrack(t)}
                    className="w-full py-1.5 flex items-center justify-between text-xs text-left hover:bg-white/[0.04] px-1.5 rounded"
                  >
                    <span className="text-white truncate">
                      <span className="font-mono text-[#717171] mr-2">{i + 1}.</span>
                      {t.title} <span className="text-[#AAAAAA]">· {t.artist}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
        </section>

        {/* Producer & Collaborator Rabbit Hole */}
        <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-emerald-400" />
              Collaborator & Lineage Graph
            </h3>
            <p className="text-xs text-[#AAAAAA]">
              Pull real MusicBrainz band members, collaborators, and side-projects for any artist.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={creditArtistInput}
              onChange={(e) => setCreditArtistInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !loadingCredits) void handleFetchCredits();
              }}
              placeholder="Enter artist (e.g. Frank Ocean, Tame Impala)"
              className="flex-1 rounded-lg border border-white/10 bg-[#161616] px-3 py-1.5 text-xs text-white"
            />
            <button
              type="button"
              disabled={loadingCredits}
              onClick={() => void handleFetchCredits()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-1.5 text-xs font-semibold hover:bg-white/90 disabled:opacity-50"
            >
              {loadingCredits && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Trace
            </button>
          </div>

          {!credits && !loadingCredits && pgData?.obsessions?.length ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] text-[#717171] mr-1">Try:</span>
              {pgData.obsessions.slice(0, 4).map((o) => (
                <button
                  key={o.artist}
                  type="button"
                  onClick={() => void handleFetchCredits(o.artist)}
                  className="rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/10 px-2.5 py-0.5 text-[11px] text-white/80"
                >
                  {o.artist}
                </button>
              ))}
            </div>
          ) : null}
          {creditsError && <p className="text-xs font-mono text-rose-300">{creditsError}</p>}

          {credits && (
            <div className="space-y-3">
              {credits.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {credits.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-white/80">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                {credits.relations.map((rel, i) => (
                  <div
                    key={`${rel.name}-${i}`}
                    className="rounded-lg border border-white/10 bg-[#15161D] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => void handleFetchCredits(rel.name)}
                        className="text-xs font-semibold text-white hover:underline truncate block text-left"
                      >
                        {rel.name}
                      </button>
                      <p className="font-mono text-[10px] text-amber-300 truncate">
                        {rel.relation}
                        {rel.attributes?.length ? ` (${rel.attributes.join(", ")})` : ""}
                      </p>
                    </div>
                    {rel.sample_track ? (
                      <button
                        type="button"
                        onClick={() => void playTrack(rel.sample_track!)}
                        className="shrink-0 rounded-full bg-white/10 hover:bg-white/20 p-1.5 text-white"
                        title={`Play ${rel.sample_track.title}`}
                      >
                        <Play className="h-3 w-3 fill-current" />
                      </button>
                    ) : null}
                  </div>
                ))}
                {credits.relations.length === 0 && (
                  <p className="text-xs text-[#717171]">
                    No direct artist relationships listed on MusicBrainz for this entry.
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 3. Unfinished Business (Forgotten Gems) + Taste Blind-Spot Map */}
      {pgData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-3">
            <div>
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <History className="h-4 w-4 text-amber-400" />
                Unfinished Business & Forgotten Gems
              </h3>
              <p className="text-xs text-[#AAAAAA]">
                Songs you used to replay heavily, untouched for months.
              </p>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {pgData.forgotten_gems.map((g) => (
                <button
                  key={`${g.track}-${g.artist}`}
                  type="button"
                  onClick={() => void playTrackByQuery(g.artist, g.track, g.artwork_url)}
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] hover:bg-white/[0.08] px-3 py-2 text-left flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{g.track}</p>
                    <p className="text-[11px] text-[#AAAAAA] truncate">{g.artist}</p>
                  </div>
                  <div className="text-right font-mono text-[10px] shrink-0">
                    <div className="text-amber-300">{g.plays} plays</div>
                    <div className="text-[#717171]">Last {g.last_played_at}</div>
                  </div>
                </button>
              ))}
              {pgData.forgotten_gems.length === 0 && (
                <p className="text-xs text-[#717171] py-4">
                  No older archive gaps detected yet.
                </p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 space-y-3">
            <div>
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Compass className="h-4 w-4 text-sky-400" />
                Taste Blind-Spot Map
              </h3>
              <p className="text-xs text-[#AAAAAA]">
                Scenes and decades with near-zero plays in your archive. Click any to sample.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {pgData.blind_spots.map((spot) => (
                <button
                  key={spot.bucket}
                  type="button"
                  onClick={() => void playTrackByQuery("", spot.seed_query)}
                  className="rounded-xl border border-white/10 bg-[#15161D] hover:border-sky-400/40 p-3 text-left transition-colors space-y-1"
                >
                  <p className="text-xs font-semibold text-white">{spot.bucket}</p>
                  <p className="text-[11px] font-mono text-sky-300/85">
                    {spot.reason || spot.genre}
                  </p>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {bridgeResult && (
        <MixtapeJCardModal
          open={bridgeModalOpen}
          onClose={() => setBridgeModalOpen(false)}
          seedTrack={{ title: bridgeA, artist: bridgeAArtist }}
          initialMixtape={bridgeResult}
        />
      )}
    </div>
  );
}
