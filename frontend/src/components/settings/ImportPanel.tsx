"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileArchive,
  FileCheck,
  UploadCloud,
} from "lucide-react";
import { IngestResponse, uploadExports } from "@/lib/api";
import { formatNumber } from "@/lib/utils";

export default function ImportPanel() {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<IngestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);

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
      setError(err.message || "Upload failed. Check the file format.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Import listening history</h2>
        <p className="text-xs text-[#AAAAAA]">
          Upload Spotify streaming JSON files or Google Takeout watch-history archives into your local database.
        </p>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-xl border border-dashed p-10 text-center transition-colors ${
          dragActive
            ? "border-white bg-white/[0.06]"
            : "border-white/20 bg-[#0F0F0F] hover:border-white/35"
        }`}
      >
        <UploadCloud className="h-8 w-8 text-[#AAAAAA]" />
        <p className="mt-3 text-sm font-medium text-white">
          Drop JSON or ZIP export files here
        </p>
        <p className="mt-1 text-xs text-[#AAAAAA]">
          Supports endsong_*.json, Streaming_History_*.json, watch-history.json, or ZIP archives
        </p>

        <label className="mt-5 cursor-pointer rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors">
          Choose files
          <input
            type="file"
            multiple
            accept=".json,.zip"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
        </label>
      </div>

      {/* Queued Files */}
      {selectedFiles.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-white">
              Queued files ({selectedFiles.length})
            </span>
            <button
              onClick={() => setSelectedFiles([])}
              className="text-[#AAAAAA] hover:text-white"
            >
              Clear
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
            {selectedFiles.map((file, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between py-2 text-xs font-mono"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {file.name.endsWith(".zip") ? (
                    <FileArchive className="h-4 w-4 text-[#AAAAAA] shrink-0" />
                  ) : (
                    <FileCheck className="h-4 w-4 text-[#AAAAAA] shrink-0" />
                  )}
                  <span className="text-white truncate">{file.name}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-[#AAAAAA]">
                  <span>{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                  <button
                    onClick={() => removeFile(idx)}
                    className="hover:text-rose-400"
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
            className="w-full rounded-full bg-white py-2.5 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
          >
            {uploading ? "Importing..." : "Import files"}
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            <span>Import complete</span>
          </div>
          <p className="text-xs text-emerald-100/90">{result.message}</p>

          <div className="flex flex-wrap gap-6 text-xs">
            <div>
              <span className="text-emerald-200/70">Imported </span>
              <span className="font-mono font-semibold text-white">
                {formatNumber(result.imported_streams)}
              </span>
            </div>
            <div>
              <span className="text-emerald-200/70">Spotify </span>
              <span className="font-mono font-semibold text-white">
                {formatNumber(result.spotify_streams)}
              </span>
            </div>
            <div>
              <span className="text-emerald-200/70">YouTube Music </span>
              <span className="font-mono font-semibold text-white">
                {formatNumber(result.youtube_streams)}
              </span>
            </div>
            <div>
              <span className="text-emerald-200/70">Total in DB </span>
              <span className="font-mono font-semibold text-white">
                {formatNumber(result.total_in_db)}
              </span>
            </div>
          </div>

          <Link
            href="/settings?tab=stats"
            className="inline-flex rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
          >
            View listening stats
          </Link>
        </div>
      )}

      {/* Collapsible Export Instructions */}
      <div className="border-t border-white/10 pt-4">
        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-[#AAAAAA] hover:text-white transition-colors"
        >
          {showGuide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          How to export history from Spotify and Google Takeout
        </button>

        {showGuide && (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-[#AAAAAA] rounded-xl border border-white/10 bg-[#0F0F0F] p-4">
            <div className="space-y-1.5">
              <p className="font-medium text-white">Spotify</p>
              <p>
                Open Spotify Privacy Settings, request Extended streaming history (endsong_*.json) or standard Account data, then drop the JSON files above.
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="font-medium text-white">Google Takeout</p>
              <p>
                Select YouTube and YouTube Music on takeout.google.com, set history format to JSON, and upload watch-history.json (skip any .mp4 files).
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
