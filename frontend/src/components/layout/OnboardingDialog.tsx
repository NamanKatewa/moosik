"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  getLyricsSyncRuntimeStatus,
  getSettings,
  installLyricsSyncRuntime,
  updateSetting,
  type LyricsSyncRuntimeStatus,
} from "@/lib/api";

export default function OnboardingDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [runtime, setRuntime] = useState<LyricsSyncRuntimeStatus | null>(null);
  const [syncStarted, setSyncStarted] = useState(false);

  useEffect(() => {
    getSettings()
      .then((settings) => {
        const shouldOpen = !settings.some((item) => item.key === "onboarding_completed" && item.value === "true");
        setOpen(shouldOpen);
        if (shouldOpen) {
          getLyricsSyncRuntimeStatus().then(setRuntime).catch(() => {});
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open || runtime?.install_job.status !== "installing") return;
    const timer = window.setInterval(() => {
      getLyricsSyncRuntimeStatus()
        .then((next) => setRuntime(next))
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, runtime?.install_job.status]);

  if (!open) return null;

  const finish = async () => {
    setBusy(true);
    try {
      await updateSetting("lyrics_sync_prompt_seen", "true");
      await updateSetting("onboarding_completed", "true");
      setOpen(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save setup state.");
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    if (!window.moosik) {
      router.push("/settings?tab=connections");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await window.moosik.connectYtm();
      if (result.success) setMessage(result.message || "YouTube Music connected.");
      else setMessage(result.message || "You can connect later in Settings.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "You can connect later in Settings.");
    } finally {
      setBusy(false);
    }
  };

  const startLyricsInstall = async () => {
    setSyncStarted(true);
    setMessage("");
    try {
      await updateSetting("lyrics_sync_prompt_seen", "true").catch(() => {});
      const job = await installLyricsSyncRuntime("auto");
      setRuntime((prev) => (prev ? { ...prev, install_job: job } : prev));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not start lyrics sync download.");
    }
  };

  const job = runtime?.install_job;
  const isInstalling = job?.status === "installing";
  const isReady = Boolean(runtime?.installed) || job?.status === "ready";

  return (
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/75 p-6 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
    >
      <div className="w-full max-w-lg rounded-3xl border border-white/[0.12] bg-[#0B0B0D]/90 p-8 sm:p-10 text-center shadow-2xl backdrop-blur-xl">
        <Image
          src="/logo.svg"
          alt="moosik"
          width={96}
          height={96}
          className="mx-auto h-24 w-24 object-contain"
        />

        <h1 id="welcome-title" className="mt-5 text-3xl font-semibold tracking-tight text-white">
          Bring taste back into your life.
        </h1>
        <p className="mt-2.5 text-sm leading-6 text-white/60">
          Experience music and art the way they were meant to be experienced. Connect YouTube Music to sync your playlists and library, or jump straight in. Everything stays local.
        </p>

        {runtime && !isReady && (
          <div className="mt-6 rounded-2xl border border-white/[0.1] bg-white/[0.04] p-4 text-left">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-white">Auto-sync lyrics on device</p>
                <p className="mt-1 text-xs leading-5 text-white/55">
                  Downloads the local vocal alignment models ({runtime.estimated_size_label}) so songs and music videos without word-by-word lyrics sync automatically.
                </p>
              </div>
            </div>
            {isInstalling && job ? (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-white/75">
                  <span className="truncate">{job.message || "Installing..."}</span>
                  <span className="tabular-nums shrink-0">{job.percent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-white transition-all duration-300"
                    style={{ width: `${Math.max(4, job.percent)}%` }}
                  />
                </div>
                {job.detail && (
                  <p className="text-[11px] text-white/55 tabular-nums truncate">{job.detail}</p>
                )}
              </div>
            ) : job?.status === "error" ? (
              <p className="mt-2 text-xs text-red-400">{job.error || job.message}</p>
            ) : (
              <button
                type="button"
                onClick={startLyricsInstall}
                disabled={busy || syncStarted}
                className="mt-3 rounded-full border border-white/20 bg-white/[0.08] px-4 py-1.5 text-xs font-medium text-white hover:bg-white/[0.15] disabled:opacity-50 transition-colors"
              >
                Download Auto-Sync ({runtime.estimated_size_label})
              </button>
            )}
          </div>
        )}

        {isReady && (
          <p className="mt-5 text-xs text-emerald-300/90">
            Auto-sync lyrics runtime is ready on this device.
          </p>
        )}

        <div className="mt-6 space-y-3">
          <button
            onClick={connect}
            disabled={busy}
            className="w-full rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-50 transition-colors"
          >
            Connect YouTube Music
          </button>
          <button
            onClick={finish}
            disabled={busy}
            className="w-full rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] px-6 py-3 text-sm font-medium text-white disabled:opacity-50 transition-colors"
          >
            {busy ? "Saving…" : isInstalling ? "Continue while downloading" : "Explore moosik"}
          </button>
        </div>

        {message && (
          <p className="mt-4 text-xs text-white/65" aria-live="polite">
            {message}
          </p>
        )}

        <div className="mt-5">
          <button
            onClick={() => void finish().then(() => router.push("/settings?tab=desktop"))}
            className="text-xs text-white/45 hover:text-white/80 transition-colors"
          >
            Import a previous database
          </button>
        </div>
      </div>
    </div>
  );
}
