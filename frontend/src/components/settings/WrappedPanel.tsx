"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Layers, Loader2, PlaySquare, RefreshCw } from "lucide-react";
import {
  enrichWrappedYear,
  generateWrappedAi,
  getWrappedReport,
  WrappedResponse,
} from "@/lib/api";
import WrappedStoryDeck from "@/components/wrapped/WrappedStoryDeck";
import WrappedDossier, { ActiveAudioSample } from "@/components/wrapped/WrappedDossier";
import { usePlayer } from "@/components/player/PlayerContext";

export default function WrappedPanel() {
  const { playTrackByQuery, currentTrack } = usePlayer();
  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<"story" | "dossier">("story");
  const [data, setData] = useState<WrappedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [aiRefreshing, setAiRefreshing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const loadWrapped = useCallback(async (yr?: number, refresh: boolean = false) => {
    setLoading(true);
    setError(null);
    try {
      const resp = await getWrappedReport(yr, refresh);
      setData(resp);
      setSelectedYear(resp.year);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Wrapped report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWrapped(undefined, false);
  }, [loadWrapped]);

  const activeSample: ActiveAudioSample | null = useMemo(() => {
    if (!currentTrack) return null;
    return {
      title: currentTrack.title,
      subtitle: currentTrack.artist,
      previewUrl: "",
      artworkUrl: currentTrack.artwork_url || undefined,
    };
  }, [currentTrack]);

  const handlePlaySample = useCallback(
    (sample: ActiveAudioSample) => {
      playTrackByQuery(sample.subtitle, sample.title, sample.artworkUrl || null);
    },
    [playTrackByQuery]
  );

  const handleSelectYear = (yr: number) => {
    setStatusNote(null);
    setSelectedYear(yr);
    loadWrapped(yr, false);
  };

  const handleEnrich = async () => {
    if (!data) return;
    setEnriching(true);
    setStatusNote(null);
    try {
      const res = await enrichWrappedYear(data.year, true);
      setStatusNote(res.message);
      await loadWrapped(data.year, true);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : "Metadata sync failed.");
    } finally {
      setEnriching(false);
    }
  };

  const handleRegenerateAi = async () => {
    if (!data) return;
    setAiRefreshing(true);
    setStatusNote(null);
    try {
      const persona = await generateWrappedAi(data.year);
      setData((prev) => (prev ? { ...prev, ai_persona: persona } : prev));
      setStatusNote(`Updated ${data.year} identity via ${persona.source}.`);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : "AI regeneration failed.");
    } finally {
      setAiRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Compact Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">
            Wrapped {data ? data.year : ""}
          </h2>
          <p className="text-xs text-[#AAAAAA]">
            Year-in-review story deck, listening age, receipts, and multi-year archive
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && data.available_years.length > 0 && (
            <select
              value={selectedYear ?? data.year}
              onChange={(e) => handleSelectYear(Number(e.target.value))}
              aria-label="Select Wrapped year"
              className="rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-1.5 text-xs font-medium text-white focus:border-white/30 focus:outline-none"
            >
              {data.available_years.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex rounded-lg border border-white/10 bg-[#0F0F0F] p-0.5">
            <button
              onClick={() => setMode("story")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                mode === "story" ? "bg-white text-[#030303]" : "text-[#AAAAAA] hover:text-white"
              }`}
            >
              <PlaySquare className="h-3.5 w-3.5" />
              Story
            </button>
            <button
              onClick={() => setMode("dossier")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                mode === "dossier" ? "bg-white text-[#030303]" : "text-[#AAAAAA] hover:text-white"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Full view
            </button>
          </div>

          {data && (
            <button
              onClick={handleEnrich}
              disabled={enriching || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1A1A1A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#272727] disabled:opacity-50 transition-colors"
            >
              {enriching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Sync metadata
            </button>
          )}
        </div>
      </div>

      {statusNote && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0F0F0F] px-4 py-2.5 text-xs text-[#F1F1F1]">
          <span>{statusNote}</span>
          <button
            onClick={() => setStatusNote(null)}
            className="text-xs text-[#AAAAAA] hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && (
        <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-[#0F0F0F]">
          <Loader2 className="h-6 w-6 animate-spin text-[#AAAAAA]" />
          <p className="text-xs text-[#AAAAAA]">Loading Wrapped...</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 space-y-3">
          <p className="text-sm text-rose-200">{error}</p>
          <button
            onClick={() => loadWrapped(selectedYear, true)}
            className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90"
          >
            Retry
          </button>
        </div>
      )}

      {!loading && !error && data && (
        mode === "story" ? (
          <WrappedStoryDeck
            key={`story-${data.year}`}
            data={data}
            activeSample={activeSample}
            onPlaySample={handlePlaySample}
            onSwitchToDossier={() => setMode("dossier")}
          />
        ) : (
          <WrappedDossier
            key={`dossier-${data.year}`}
            data={data}
            activeSample={activeSample}
            onPlaySample={handlePlaySample}
            onRegenerateAi={handleRegenerateAi}
            aiRefreshing={aiRefreshing}
            onSelectYear={handleSelectYear}
          />
        )
      )}
    </div>
  );
}
