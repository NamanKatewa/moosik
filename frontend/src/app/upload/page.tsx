"use client";

import { useState } from "react";
import Link from "next/link";
import {
  UploadCloud,
  FileCheck,
  AlertCircle,
  ArrowRight,
  Music2,
  Youtube,
  CheckCircle2,
  FileArchive,
  Info,
} from "lucide-react";
import { IngestResponse, uploadExports } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

export default function UploadPage() {
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState<boolean>(false);
  const [result, setResult] = useState<IngestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = (files: FileList | null) => {
    if (!files) return;
    const valid = Array.from(files).filter(
      (f) => f.name.toLowerCase().endsWith(".json") || f.name.toLowerCase().endsWith(".zip")
    );
    setSelectedFiles((prev) => [...prev, ...valid]);
    setResult(null);
    setError(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    handleFiles(e.dataTransfer.files);
  };

  const removeFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpload = async () => {
    if (!selectedFiles.length) return;
    setUploading(true);
    setError(null);
    try {
      const res = await uploadExports(selectedFiles);
      setResult(res);
      setSelectedFiles([]);
    } catch (err: any) {
      setError(err.message || "Upload failed. Please check the file format.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      {/* Masthead */}
      <div>
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-indigo-500 animate-pulse" />
          <span className="font-mono text-xs uppercase tracking-wider text-slate-400">
            Data Ingestion Terminal
          </span>
        </div>
        <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Import Bay
        </h1>
        <p className="mt-1 text-xs text-slate-400 leading-relaxed font-mono">
          Feed Spotify JSON archives or Google Takeout watch history. Cleaned, deduplicated, and stored locally.
        </p>
      </div>

      {/* Drag & Drop Reception Bay */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition-all ${
          dragActive
            ? "border-indigo-500 bg-indigo-500/10 scale-[1.01]"
            : "border-chassis bg-surface hover:border-slate-600"
        }`}
      >
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-surface-elevated border border-chassis text-indigo-400">
          <UploadCloud className="h-8 w-8" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-white">
          Drop export files or archives here
        </h2>
        <p className="mt-1 text-xs text-slate-400 font-mono">
          Accepts <code className="text-slate-200">endsong_*.json</code>,{" "}
          <code className="text-slate-200">Streaming_History_*.json</code>,{" "}
          <code className="text-slate-200">watch-history.json</code>, or raw ZIP dumps.
        </p>

        <label className="mt-6 cursor-pointer rounded-xl bg-surface-elevated border border-chassis px-5 py-2.5 text-xs font-semibold text-white hover:border-slate-500 transition-colors font-mono">
          Browse Files
          <input
            type="file"
            multiple
            accept=".json,.zip"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
        </label>
      </div>

      {/* Selected File Queue */}
      {selectedFiles.length > 0 && (
        <div className="rounded-2xl border border-chassis bg-surface p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white font-mono uppercase tracking-wider">
              Selected Files ({selectedFiles.length})
            </h3>
            <button
              onClick={() => setSelectedFiles([])}
              className="text-xs font-mono text-slate-500 hover:text-rose-400 transition-colors"
            >
              Clear Queue
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
            {selectedFiles.map((file, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between rounded-lg border border-chassis bg-surface-elevated px-3 py-2 text-xs font-mono"
              >
                <div className="flex items-center gap-2.5 truncate">
                  {file.name.endsWith(".zip") ? (
                    <FileArchive className="h-4 w-4 text-amber-400 shrink-0" />
                  ) : (
                    <FileCheck className="h-4 w-4 text-indigo-400 shrink-0" />
                  )}
                  <span className="text-slate-200 truncate">{file.name}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-slate-500">
                  <span>{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                  <button
                    onClick={() => removeFile(idx)}
                    className="hover:text-rose-400 transition-colors"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            onClick={handleUpload}
            disabled={uploading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors font-mono uppercase tracking-wider"
          >
            {uploading ? (
              <>Parsing, Normalizing & Deduplicating...</>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" />
                Ingest & Run Pipeline
              </>
            )}
          </button>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="flex items-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs font-mono text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <p>{error}</p>
        </div>
      )}

      {/* Ingest Result Card */}
      {result && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-6 space-y-4">
          <div className="flex items-center gap-2 text-emerald-400 font-mono text-sm font-bold">
            <CheckCircle2 className="h-5 w-5" />
            <span>Ingestion Complete</span>
          </div>
          <p className="text-xs font-mono text-emerald-200/90 leading-relaxed">{result.message}</p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 font-mono">
            <div className="rounded-xl bg-surface border border-chassis p-3">
              <p className="text-[11px] text-slate-500">Imported Streams</p>
              <p className="text-base font-bold text-white">{formatNumber(result.imported_streams)}</p>
            </div>
            <div className="rounded-xl bg-surface border border-chassis p-3">
              <p className="text-[11px] text-slate-500">Spotify</p>
              <p className="text-base font-bold text-spotify">{formatNumber(result.spotify_streams)}</p>
            </div>
            <div className="rounded-xl bg-surface border border-chassis p-3">
              <p className="text-[11px] text-slate-500">YouTube Music</p>
              <p className="text-base font-bold text-youtube">{formatNumber(result.youtube_streams)}</p>
            </div>
            <div className="rounded-xl bg-surface border border-chassis p-3">
              <p className="text-[11px] text-slate-500">Database Total</p>
              <p className="text-base font-bold text-white">{formatNumber(result.total_in_db)}</p>
            </div>
          </div>

          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors font-mono"
            >
              Open Studio Dashboard
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      )}

      {/* Note about Google Takeout MP4 files */}
      <div className="rounded-xl border border-chassis bg-surface p-4 flex items-start gap-3">
        <Info className="h-5 w-5 text-indigo-400 shrink-0 mt-0.5" />
        <div className="text-xs font-mono text-slate-400 leading-relaxed space-y-1">
          <p className="text-white font-semibold">Found massive .mp4 files in Google Takeout?</p>
          <p>
            If you ever uploaded any videos to YouTube, Google automatically dumps them into a <code className="text-slate-300">videos/</code> folder, splitting the export into multiple 2GB zips. You do not need any .mp4 files. Extract only <code className="text-slate-300">watch-history.json</code> and discard the rest.
          </p>
        </div>
      </div>

      {/* Format Guides */}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 pt-2">
        <div className="rounded-2xl border border-chassis bg-surface p-6 space-y-3">
          <div className="flex items-center gap-2 text-spotify">
            <Music2 className="h-4 w-4" />
            <h3 className="text-sm font-bold text-white font-mono">Spotify Export Guide</h3>
          </div>
          <ol className="text-xs text-slate-400 space-y-2 list-decimal pl-4 font-mono leading-relaxed">
            <li>Open Spotify Privacy Settings online.</li>
            <li>Select <strong>Download your data</strong>.</li>
            <li>
              For lifetime history, request <strong>Extended streaming history</strong> (<code className="text-slate-300">endsong_*.json</code>).
            </li>
            <li>For past 1 year, choose standard <strong>Account data</strong>.</li>
            <li>Drop any of those JSONs directly here.</li>
          </ol>
        </div>

        <div className="rounded-2xl border border-chassis bg-surface p-6 space-y-3">
          <div className="flex items-center gap-2 text-youtube">
            <Youtube className="h-4 w-4" />
            <h3 className="text-sm font-bold text-white font-mono">Google Takeout Guide</h3>
          </div>
          <ol className="text-xs text-slate-400 space-y-2 list-decimal pl-4 font-mono leading-relaxed">
            <li>Visit <strong>takeout.google.com</strong>.</li>
            <li>Select only <strong>YouTube and YouTube Music</strong>.</li>
            <li>Under <strong>Multiple formats</strong>, set history format to <strong>JSON</strong>.</li>
            <li>Download the export archive.</li>
            <li>Upload <code className="text-slate-300">watch-history.json</code> or the zip directly.</li>
          </ol>
        </div>
      </div>
    </div>
  );
}
