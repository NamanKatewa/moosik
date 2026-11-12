"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  ListPlus,
  Lock,
  Music,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  createYtmPlaylist,
  generateStudioTracks,
  type StudioGenerateResponse,
  type StudioTrackRecommendation,
} from "@/lib/api";

const QUICK_VIBES = [
  { label: "Late Night Cyberpunk", prompt: "Atmospheric dark synthwave, analog basslines, neo-tokyo cyberpunk rainy drive aesthetic" },
  { label: "90s Golden Era Hip Hop", prompt: "Gritty 90s boom bap, soulful jazz samples, classic east coast flow and head-nodding drums" },
  { label: "Deep Focus Minimal Techno", prompt: "Subtle hypnotic minimal techno and microhouse for deep coding sprints, without distracting vocals" },
  { label: "Indie Sunset Roadtrip", prompt: "Nostalgic 2010s indie folk and dream pop, warm acoustic guitars, breezy uplifting melodies" },
  { label: "High Hype Gym Phonk", prompt: "Aggressive drift phonk, distorted 808 cowbells, intense workout motivation and heavy bass" },
  { label: "Acoustic Coffeehouse", prompt: "Intimate singer-songwriter acoustic ballads, fingerpicked guitars, mellow Sunday morning vibe" },
];

export default function StudioPage() {
  const [prompt, setPrompt] = useState("");
  const [trackCount, setTrackCount] = useState(25);
  const [generating, setGenerating] = useState(false);
  const [generatedData, setGeneratedData] = useState<StudioGenerateResponse | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());

  // Playlist Creation State
  const [playlistTitle, setPlaylistTitle] = useState("");
  const [playlistDesc, setPlaylistDesc] = useState("");
  const [privacy, setPrivacy] = useState<"PRIVATE" | "UNLISTED" | "PUBLIC">("PRIVATE");
  const [creating, setCreating] = useState(false);
  const [creationSuccess, setCreationSuccess] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleGenerate(vibePrompt?: string) {
    const text = vibePrompt || prompt;
    if (!text.trim()) {
      setErrorMsg("Please enter a vibe prompt or pick one of the quick suggestions.");
      return;
    }
    setGenerating(true);
    setErrorMsg(null);
    setCreationSuccess(null);
    try {
      const resp = await generateStudioTracks(text, trackCount);
      setGeneratedData(resp);
      
      // Auto-select all matched tracks
      const allSelected = new Set<number>();
      resp.recommendations.forEach((rec, idx) => {
        if (rec.matched_video_id) {
          allSelected.add(idx);
        }
      });
      setSelectedIndices(allSelected);

      // Auto-fill a clean title
      const shortTitle = text.slice(0, 30).trim();
      setPlaylistTitle(`[moosik] ${shortTitle}`);
      setPlaylistDesc(`Curated via Moosik AI Companion for: "${text}"`);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to generate playlist. Ensure agy.exe is operational.");
    } finally {
      setGenerating(false);
    }
  }

  function toggleTrackSelection(idx: number) {
    const next = new Set(selectedIndices);
    if (next.has(idx)) {
      next.delete(idx);
    } else {
      next.add(idx);
    }
    setSelectedIndices(next);
  }

  async function handlePushPlaylist() {
    if (!generatedData || selectedIndices.size === 0) return;
    if (!playlistTitle.trim()) {
      setErrorMsg("Please provide a title for the playlist.");
      return;
    }

    const videoIds: string[] = [];
    selectedIndices.forEach((idx) => {
      const rec = generatedData.recommendations[idx];
      if (rec?.matched_video_id) {
        videoIds.push(rec.matched_video_id);
      }
    });

    if (videoIds.length === 0) {
      setErrorMsg("None of the selected songs have resolved YouTube Music video IDs.");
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
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to create playlist on YouTube Music.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 sm:px-6 lg:px-8 text-slate-200">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-2 border-b border-chassis pb-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-indigo-400" />
            <h1 className="text-2xl font-bold tracking-tight text-white font-mono">
              AI Playlist Studio
            </h1>
          </div>
          <p className="text-sm text-slate-400">
            Describe any aesthetic, sonic era, or hyper-specific vibe. The local Antigravity AI curator will craft a custom tracklist and match official YouTube Music songs for you to preview and push.
          </p>
        </div>

        {/* Error Notification */}
        {errorMsg && (
          <div className="rounded-lg bg-red-950/40 border border-red-800/60 p-4 text-xs text-red-300 flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-red-400 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Success Notification */}
        {creationSuccess && (
          <div className="rounded-lg bg-emerald-950/40 border border-emerald-800/60 p-4 text-xs text-emerald-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{creationSuccess}</span>
            </div>
            <button onClick={() => setCreationSuccess(null)} className="text-emerald-400 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Prompt Input Box */}
        <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-xl space-y-4">
          <div>
            <label className="block text-xs font-mono font-semibold text-slate-300 mb-2">
              Prompt & Vibe Generator
            </label>
            <div className="relative">
              <textarea
                rows={3}
                placeholder="e.g. Melancholic 80s synth-pop for driving through empty city streets in the rain, heavy drums, echoing vocals..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full bg-surface-elevated border border-chassis rounded-xl p-4 text-white text-sm focus:outline-none focus:border-indigo-500 placeholder:text-slate-600 font-sans"
              />
            </div>
          </div>

          {/* Quick Suggestion Chips */}
          <div className="space-y-2">
            <span className="text-[11px] font-mono text-slate-500 uppercase tracking-wider">Quick Inspo</span>
            <div className="flex flex-wrap gap-2">
              {QUICK_VIBES.map((v) => (
                <button
                  key={v.label}
                  onClick={() => {
                    setPrompt(v.prompt);
                    handleGenerate(v.prompt);
                  }}
                  className="rounded-lg bg-surface-elevated border border-chassis hover:border-indigo-500/50 hover:bg-surface-hover px-3 py-1.5 text-xs text-slate-300 transition-colors flex items-center gap-1.5"
                >
                  <Wand2 className="h-3 w-3 text-indigo-400" />
                  <span>{v.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Controls & Generate Trigger */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pt-3 border-t border-chassis gap-4">
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono text-slate-400">Track Count:</span>
              <div className="flex gap-1.5 bg-surface-elevated p-1 rounded-lg border border-chassis text-xs font-mono">
                {[15, 25, 40, 50].map((num) => (
                  <button
                    key={num}
                    onClick={() => setTrackCount(num)}
                    className={`px-2.5 py-1 rounded transition-colors ${
                      trackCount === num
                        ? "bg-indigo-600 text-white font-semibold"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={() => handleGenerate()}
              disabled={generating || !prompt.trim()}
              className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium px-6 py-2.5 rounded-xl text-xs transition-colors shadow-lg shadow-indigo-600/20"
            >
              {generating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              <span>{generating ? "Curating & Resolving Audio..." : "Generate Tracklist"}</span>
            </button>
          </div>
        </div>

        {/* Results Studio Area */}
        {generatedData && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-xl space-y-6">
              {/* Push Action Bar */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-chassis pb-6">
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-white font-mono flex items-center gap-2">
                    <span>Generated Tracklist</span>
                    <span className="rounded bg-indigo-500/10 border border-indigo-500/20 px-2 py-0.5 text-xs font-mono text-indigo-400">
                      {selectedIndices.size} of {generatedData.generated_tracks_count} selected
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400">
                    Review each song, verify matches, and customize playlist metadata before saving to YouTube Music.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={playlistTitle}
                    onChange={(e) => setPlaylistTitle(e.target.value)}
                    placeholder="Playlist Title"
                    className="bg-surface-elevated border border-chassis rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-indigo-500 w-48 sm:w-56"
                  />

                  <select
                    value={privacy}
                    onChange={(e: any) => setPrivacy(e.target.value)}
                    className="bg-surface-elevated border border-chassis rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
                  >
                    <option value="PRIVATE">Private (Recommended)</option>
                    <option value="UNLISTED">Unlisted</option>
                    <option value="PUBLIC">Public</option>
                  </select>

                  <button
                    onClick={handlePushPlaylist}
                    disabled={creating || selectedIndices.size === 0}
                    className="flex items-center gap-2 bg-youtube hover:bg-youtube-glow disabled:opacity-40 text-white font-medium px-4 py-2 rounded-lg text-xs transition-colors shadow-lg shadow-red-600/20"
                  >
                    {creating ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ListPlus className="h-3.5 w-3.5" />}
                    <span>Push to YouTube Music</span>
                  </button>
                </div>
              </div>

              {/* Tracks Review Table */}
              <div className="space-y-2">
                {generatedData.recommendations.map((rec, idx) => {
                  const isSelected = selectedIndices.has(idx);
                  const isMatched = Boolean(rec.matched_video_id);

                  return (
                    <div
                      key={idx}
                      onClick={() => isMatched && toggleTrackSelection(idx)}
                      className={`flex items-center justify-between p-3 rounded-xl border text-xs transition-colors ${
                        !isMatched
                          ? "bg-surface-elevated/40 border-chassis opacity-50 cursor-not-allowed"
                          : isSelected
                          ? "bg-surface-elevated border-indigo-500/40 hover:border-indigo-500 cursor-pointer"
                          : "bg-surface border-chassis hover:border-slate-600 cursor-pointer"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={!isMatched}
                          onChange={() => toggleTrackSelection(idx)}
                          className="rounded bg-surface border-chassis text-indigo-500 focus:ring-0"
                        />

                        {rec.thumbnail_url ? (
                          <img
                            src={rec.thumbnail_url}
                            alt={rec.title}
                            className="h-10 w-10 shrink-0 rounded-lg object-cover bg-surface border border-chassis"
                          />
                        ) : (
                          <div className="h-10 w-10 shrink-0 rounded-lg bg-surface-elevated border border-chassis flex items-center justify-center">
                            <Music className="h-4 w-4 text-slate-500" />
                          </div>
                        )}

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white truncate">{rec.title}</span>
                            <span className="text-slate-400 truncate">&ndash; {rec.artist}</span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-1 italic">
                            &ldquo;{rec.reason}&rdquo;
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0 pl-3 font-mono text-[11px]">
                        {rec.duration_seconds && (
                          <span className="text-slate-400 flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {Math.floor(rec.duration_seconds / 60)}:{String(rec.duration_seconds % 60).padStart(2, "0")}
                          </span>
                        )}

                        {isMatched ? (
                          <span className="rounded bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-emerald-400">
                            Matched
                          </span>
                        ) : (
                          <span className="rounded bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-amber-400">
                            Not Found
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
