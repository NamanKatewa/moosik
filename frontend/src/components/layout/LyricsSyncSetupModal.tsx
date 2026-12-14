"use client";

import { useEffect, useState } from "react";
import {
  getLyricsSyncRuntimeStatus,
  getSettings,
  installLyricsSyncRuntime,
  updateSetting,
  type LyricsSyncRuntimeStatus,
} from "@/lib/api";

export default function LyricsSyncSetupModal() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"install" | "update">("install");
  const [runtime, setRuntime] = useState<LyricsSyncRuntimeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([getSettings(), getLyricsSyncRuntimeStatus()])
      .then(([settings, status]) => {
        if (cancelled) return;
        setRuntime(status);
        const map = Object.fromEntries(settings.map((s) => [s.key, s.value]));
        if (map.onboarding_completed !== "true") return;

        if (status.update_available && map.lyrics_sync_update_dismissed_version !== status.target_version) {
          setMode("update");
          setOpen(true);
          return;
        }
        if (!status.installed && map.lyrics_sync_prompt_seen !== "true") {
          setMode("install");
          setOpen(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open || runtime?.install_job.status !== "installing") return;
    const timer = window.setInterval(() => {
      getLyricsSyncRuntimeStatus()
        .then((next) => {
          setRuntime(next);
          if (next.install_job.status === "ready" || next.installed && !next.update_available) {
            window.setTimeout(() => setOpen(false), 1200);
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, runtime?.install_job.status]);

  if (!open || !runtime) return null;

  const job = runtime.install_job;
  const isInstalling = job.status === "installing";
  const isDone = job.status === "ready";

  const handleInstall = async () => {
    setBusy(true);
    setError("");
    try {
      await updateSetting("lyrics_sync_prompt_seen", "true").catch(() => {});
      const nextJob = await installLyricsSyncRuntime("auto");
      setRuntime((prev) => (prev ? { ...prev, install_job: nextJob } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start download.");
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async () => {
    setBusy(true);
    try {
      if (mode === "update") {
        await updateSetting("lyrics_sync_update_dismissed_version", runtime.target_version);
      } else {
        await updateSetting("lyrics_sync_prompt_seen", "true");
      }
      setOpen(false);
    } catch {
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] grid place-items-center bg-black/70 p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lyrics-sync-setup-title"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/[0.12] bg-[#0B0B0D]/95 p-7 shadow-2xl backdrop-blur-xl">
        <h2 id="lyrics-sync-setup-title" className="text-xl font-semibold tracking-tight text-white">
          {mode === "update" ? "Lyrics Auto-Sync update available" : "Enable Auto-Sync Lyrics?"}
        </h2>
        <p className="mt-2.5 text-sm leading-6 text-white/65">
          {mode === "update"
            ? `A new alignment runtime (${runtime.target_version}) is available. Updating keeps your cached synced lyrics intact and updates local models.`
            : `Download the local vocal alignment runtime (${runtime.estimated_size_label}) to automatically generate word-by-word lyrics for songs and music videos that lack them.`}
        </p>

        {isInstalling && (
          <div className="mt-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-white/80">
              <span className="truncate">{job.message || "Setting up..."}</span>
              <span className="tabular-nums shrink-0">{job.percent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-white transition-all duration-300"
                style={{ width: `${Math.max(4, job.percent)}%` }}
              />
            </div>
            {job.detail && (
              <p className="text-[11px] text-white/55 tabular-nums truncate">{job.detail}</p>
            )}
          </div>
        )}

        {isDone && (
          <p className="mt-4 text-xs text-emerald-300">
            Lyrics auto-sync is ready.
          </p>
        )}

        {(error || job.status === "error") && (
          <p className="mt-4 text-xs text-red-400">
            {error || job.error || job.message}
          </p>
        )}

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row-reverse">
          {!isInstalling && !isDone && (
            <button
              type="button"
              onClick={handleInstall}
              disabled={busy}
              className="flex-1 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-50 transition-colors"
            >
              {mode === "update" ? "Update now" : "Download now"}
            </button>
          )}
          <button
            type="button"
            onClick={isInstalling ? () => setOpen(false) : handleDismiss}
            disabled={busy}
            className="flex-1 rounded-full border border-white/[0.12] bg-white/[0.06] px-5 py-2.5 text-sm font-medium text-white hover:bg-white/[0.12] disabled:opacity-50 transition-colors"
          >
            {isInstalling ? "Run in background" : "Not now"}
          </button>
        </div>
      </div>
    </div>
  );
}
