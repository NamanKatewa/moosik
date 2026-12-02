"use client";

import { useCallback, useEffect, useState } from "react";
import { Award, Layers, Loader2, PlaySquare, RefreshCw, Sparkles } from "lucide-react";
import {
  enrichWrappedYear,
  generateWrappedAi,
  getWrappedReport,
  WrappedResponse,
} from "@/lib/api";
import WrappedAudioBar, { ActiveAudioSample } from "@/components/wrapped/WrappedAudioBar";
import WrappedStoryDeck from "@/components/wrapped/WrappedStoryDeck";
import WrappedDossier from "@/components/wrapped/WrappedDossier";

export default function WrappedPage() {
  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<"story" | "dossier">("story");
  const [data, setData] = useState<WrappedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [aiRefreshing, setAiRefreshing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [activeSample, setActiveSample] = useState<ActiveAudioSample | null>(null);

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

  const handleSelectYear = (yr: number) => {
    setActiveSample(null);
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
    <div className="space-y-6 pb-20">
      {/* Control Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between pb-5 border-b border-chassis">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <Award className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">
              moosik Wrapped {data ? data.year : ""}
            </h1>
            <p className="text-xs text-slate-400">
              Story cards, listening age, sound identity, receipts, and multi-year archive
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Year Switcher */}
          {data && data.available_years.length > 0 && (
            <select
              value={selectedYear ?? data.year}
              onChange={(e) => handleSelectYear(Number(e.target.value))}
              aria-label="Select Wrapped year"
              className="rounded-lg border border-chassis bg-surface px-3 py-1.5 font-mono text-xs font-bold text-white focus:border-indigo-400 focus:outline-none"
            >
              {data.available_years.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          )}

          {/* Story vs Dossier Toggle */}
          <div className="inline-flex rounded-lg border border-chassis bg-surface p-0.5">
            <button
              onClick={() => setMode("story")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                mode === "story" ? "bg-white text-black" : "text-slate-400 hover:text-white"
              }`}
            >
              <PlaySquare className="h-3.5 w-3.5" />
              Story Mode
            </button>
            <button
              onClick={() => setMode("dossier")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                mode === "dossier" ? "bg-white text-black" : "text-slate-400 hover:text-white"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Full Dossier
            </button>
          </div>

          {/* Artwork & Release Year Sync */}
          {data && (
            <button
              onClick={handleEnrich}
              disabled={enriching || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-chassis bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-400 disabled:opacity-50 transition-colors"
            >
              {enriching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-indigo-400" />
              )}
              Sync Metadata
            </button>
          )}
        </div>
      </div>

      {statusNote && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
          <span className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
            {statusNote}
          </span>
          <button onClick={() => setStatusNote(null)} className="font-mono text-[11px] text-slate-400 hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {loading && (
        <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 rounded-2xl border border-chassis bg-surface">
          <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
          <p className="font-mono text-xs text-slate-400">Compiling Wrapped telemetry...</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 space-y-3">
          <p className="text-sm font-semibold text-rose-200">{error}</p>
          <button
            onClick={() => loadWrapped(selectedYear, true)}
            className="rounded-lg bg-white px-4 py-1.5 text-xs font-bold text-black hover:bg-slate-200 transition-colors"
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
            onPlaySample={setActiveSample}
            onSwitchToDossier={() => setMode("dossier")}
          />
        ) : (
          <WrappedDossier
            key={`dossier-${data.year}`}
            data={data}
            activeSample={activeSample}
            onPlaySample={setActiveSample}
            onRegenerateAi={handleRegenerateAi}
            aiRefreshing={aiRefreshing}
            onSelectYear={handleSelectYear}
          />
        )
      )}

      <WrappedAudioBar sample={activeSample} onClose={() => setActiveSample(null)} />
    </div>
  );
}
