"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ListPlus,
  Music,
  Play,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  createYtmPlaylist,
  generateStudioTracks,
  getArtworkSrc,
  type PlayerTrackItem,
  type StudioGenerateResponse,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

const QUICK_VIBES = [
  {
    label: "Late Night Cyberpunk",
    prompt: "Atmospheric dark synthwave, analog basslines, neo-tokyo rainy drive aesthetic",
  },
  {
    label: "90s Boom Bap",
    prompt: "Gritty 90s boom bap, soulful jazz samples, classic east coast flow",
  },
  {
    label: "Deep Focus Techno",
    prompt: "Hypnotic minimal techno and microhouse for coding sprints, without distracting vocals",
  },
  {
    label: "Indie Sunset Drive",
    prompt: "Nostalgic 2010s indie folk and dream pop, warm guitars, breezy melodies",
  },
  {
    label: "Acoustic Morning",
    prompt: "Intimate singer-songwriter acoustic ballads, fingerpicked guitars, mellow morning vibe",
  },
];

export default function StudioPanel() {
  const { playTrack, playTrackByQuery, playList, refreshSidebarLibrary } = usePlayer();

  const [prompt, setPrompt] = useState("");
  const [trackCount, setTrackCount] = useState(25);
  const [useHistory, setUseHistory] = useState(true);
  const [adventurousness, setAdventurousness] = useState(50);
  const [generating, setGenerating] = useState(false);
  const [generatedData, setGeneratedData] = useState<StudioGenerateResponse | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());

  const [playlistTitle, setPlaylistTitle] = useState("");
  const [playlistDesc, setPlaylistDesc] = useState("");
  const [privacy, setPrivacy] = useState<"PRIVATE" | "UNLISTED" | "PUBLIC">("PRIVATE");
  const [creating, setCreating] = useState(false);
  const [creationSuccess, setCreationSuccess] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleGenerate(vibePrompt?: string) {
    const text = vibePrompt || prompt;
    if (!text.trim()) {
      setErrorMsg("Enter a vibe prompt or pick a quick preset.");
      return;
    }
    setGenerating(true);
    setErrorMsg(null);
    setCreationSuccess(null);
    try {
      const resp = await generateStudioTracks(text, trackCount, {
        use_history: useHistory,
        adventurousness,
      });
      setGeneratedData(resp);

      const matched = new Set<number>();
      resp.recommendations.forEach((rec, idx) => {
        if (rec.matched_video_id) matched.add(idx);
      });
      setSelectedIndices(matched);

      setPlaylistTitle(`[moosik] ${text.slice(0, 32).trim()}`);
      setPlaylistDesc(`Curated in moosik for: "${text}"`);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to generate playlist. Check local agy CLI.");
    } finally {
      setGenerating(false);
    }
  }

  function toggleSelection(idx: number) {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }

  function handlePlayAll() {
    if (!generatedData) return;
    const queue: PlayerTrackItem[] = [];
    generatedData.recommendations.forEach((rec, idx) => {
      if (rec.matched_video_id && (selectedIndices.size === 0 || selectedIndices.has(idx))) {
        queue.push({
          video_id: rec.matched_video_id,
          title: rec.title,
          artist: rec.artist,
          duration_seconds: rec.duration_seconds,
          artwork_url: rec.thumbnail_url,
          source: "ytm",
        });
      }
    });
    if (queue.length > 0) {
      playList(queue, 0);
    }
  }

  async function handlePushPlaylist() {
    if (!generatedData || selectedIndices.size === 0) return;
    if (!playlistTitle.trim()) {
      setErrorMsg("Enter a playlist title.");
      return;
    }

    const videoIds: string[] = [];
    selectedIndices.forEach((idx) => {
      const rec = generatedData.recommendations[idx];
      if (rec?.matched_video_id) videoIds.push(rec.matched_video_id);
    });
    if (videoIds.length === 0) {
      setErrorMsg("None of the selected tracks resolved to a YouTube Music video ID.");
      return;
    }

    setCreating(true);
    setErrorMsg(null);
    try {
      const resp = await createYtmPlaylist(
        playlistTitle.trim(),
        playlistDesc.trim(),
        videoIds,
        privacy
      );
      setCreationSuccess(resp.message);
      await refreshSidebarLibrary();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to create playlist on YouTube Music.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-lg font-semibold text-white">AI playlist generator</h2>
        <p className="text-xs text-[#AAAAAA]">
          Describe a mood or scene. Local AI builds a tracklist matched on YouTube Music ready to play or save.
        </p>
      </div>

      {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
      {creationSuccess && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{creationSuccess}</span>
        </div>
      )}

      {/* Prompt Form */}
      <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-5 space-y-4">
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe a vibe, genre mix, era, or setting..."
          className="w-full rounded-lg border border-white/10 bg-[#030303] p-3 text-sm text-white placeholder-[#717171] focus:border-white/30 focus:outline-none"
        />

        <div className="flex flex-wrap gap-2">
          {QUICK_VIBES.map((v) => (
            <button
              key={v.label}
              onClick={() => {
                setPrompt(v.prompt);
                handleGenerate(v.prompt);
              }}
              className="rounded-full border border-white/10 bg-[#1A1A1A] px-3 py-1 text-xs text-[#F1F1F1] hover:bg-[#272727] transition-colors"
            >
              {v.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/10">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[#AAAAAA]">Tracks</span>
              <div className="inline-flex rounded-lg border border-white/10 bg-[#030303] p-0.5">
                {[15, 25, 40, 50].map((num) => (
                  <button
                    key={num}
                    onClick={() => setTrackCount(num)}
                    className={`rounded-md px-2.5 py-1 text-xs font-mono transition-colors ${
                      trackCount === num ? "bg-white text-[#030303] font-semibold" : "text-[#AAAAAA] hover:text-white"
                    }`}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-[#AAAAAA] cursor-pointer">
              <input
                type="checkbox"
                checked={useHistory}
                onChange={(e) => setUseHistory(e.target.checked)}
                className="accent-amber-400"
              />
              <span>Ground in my history</span>
            </label>

            <div className="flex items-center gap-2">
              <span className="text-[#AAAAAA]">
                {adventurousness <= 30 ? "Comfort Zone" : adventurousness <= 70 ? "Side Street" : "Deep Crate Dig"}
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={adventurousness}
                onChange={(e) => setAdventurousness(Number(e.target.value))}
                aria-label="Adventurousness"
                className="w-24 h-1 accent-amber-400 cursor-pointer"
              />
            </div>
          </div>

          <button
            onClick={() => handleGenerate()}
            disabled={generating || !prompt.trim()}
            className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
          >
            {generating ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {generating ? "Generating..." : "Generate playlist"}
          </button>
        </div>
      </div>

      {/* Results */}
      {generatedData && (
        <div className="rounded-xl border border-white/10 bg-[#0F0F0F] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-white/10">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-white">
                {selectedIndices.size} of {generatedData.generated_tracks_count} selected
              </span>
              <button
                onClick={handlePlayAll}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-xs text-white hover:bg-white/10 transition-colors"
              >
                <Play className="h-3 w-3 fill-current" />
                Play all
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={playlistTitle}
                onChange={(e) => setPlaylistTitle(e.target.value)}
                placeholder="Playlist title"
                className="rounded-lg border border-white/10 bg-[#030303] px-3 py-1.5 text-xs text-white focus:border-white/30 focus:outline-none w-48"
              />
              <select
                value={privacy}
                onChange={(e) => setPrivacy(e.target.value as typeof privacy)}
                className="rounded-lg border border-white/10 bg-[#030303] px-2.5 py-1.5 text-xs text-white focus:border-white/30 focus:outline-none"
              >
                <option value="PRIVATE">Private</option>
                <option value="UNLISTED">Unlisted</option>
                <option value="PUBLIC">Public</option>
              </select>
              <button
                onClick={handlePushPlaylist}
                disabled={creating || selectedIndices.size === 0}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
              >
                {creating ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ListPlus className="h-3.5 w-3.5" />
                )}
                Save to YTM
              </button>
            </div>
          </div>

          <div className="divide-y divide-white/[0.06]">
            {generatedData.recommendations.map((rec, idx) => {
              const isSelected = selectedIndices.has(idx);
              const isMatched = Boolean(rec.matched_video_id);

              return (
                <div
                  key={idx}
                  onClick={() => isMatched && toggleSelection(idx)}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors ${
                    isMatched ? "hover:bg-white/[0.04] cursor-pointer" : "opacity-50"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={!isMatched}
                      onChange={() => toggleSelection(idx)}
                      onClick={(e) => e.stopPropagation()}
                      className="rounded border-white/20 bg-transparent text-white focus:ring-0"
                    />

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (rec.matched_video_id) {
                          playTrack({
                            video_id: rec.matched_video_id,
                            title: rec.title,
                            artist: rec.artist,
                            duration_seconds: rec.duration_seconds,
                            artwork_url: rec.thumbnail_url,
                            source: "ytm",
                          });
                        } else {
                          playTrackByQuery(rec.artist, rec.title, rec.thumbnail_url);
                        }
                      }}
                      aria-label={`Play ${rec.title}`}
                      className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-[#1A1A1A] group"
                    >
                      {rec.thumbnail_url ? (
                        <img
                          src={getArtworkSrc(rec.thumbnail_url, { size: 160 })}
                          alt={rec.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#717171]">
                          <Music className="h-4 w-4" />
                        </div>
                      )}
                      <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Play className="h-4 w-4 text-white fill-current" />
                      </span>
                    </button>

                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">
                        {rec.title} <span className="text-[#AAAAAA] font-normal">· {rec.artist}</span>
                      </p>
                      <p className="truncate text-[11px] text-[#717171]">{rec.reason}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-[#AAAAAA]">
                    {rec.duration_seconds && (
                      <span>
                        {Math.floor(rec.duration_seconds / 60)}:
                        {String(rec.duration_seconds % 60).padStart(2, "0")}
                      </span>
                    )}
                    <span className={isMatched ? "text-emerald-400" : "text-[#717171]"}>
                      {isMatched ? "Matched" : "Unmatched"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
