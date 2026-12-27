"use client";

import { useEffect, useState } from "react";
import { Download, FolderOpen, RefreshCw, Upload } from "lucide-react";
import {
  downloadDatabaseBackup,
  getLyricsSyncRuntimeStatus,
  getRuntimeInfo,
  installLyricsSyncRuntime,
  uninstallLyricsSyncRuntime,
  uploadDatabaseBackup,
  type LyricsSyncRuntimeStatus,
  type RuntimeInfo,
} from "@/lib/api";
import {
  CopyButton,
  SettingsSection,
  SettingsSkeleton,
  SettingsStatusNote,
  settingsPrimaryBtnClass,
  settingsSecondaryBtnClass,
} from "@/components/settings/SettingsPrimitives";

export default function DesktopSettingsPanel() {
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; tone: "neutral" | "success" | "error" } | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [pendingImportFile, setPendingImportFile] = useState<File | null>(null);
  const [hasDesktopBridge, setHasDesktopBridge] = useState(false);
  const [canCheckUpdates, setCanCheckUpdates] = useState(false);
  const [lyricsSyncRuntime, setLyricsSyncRuntime] = useState<LyricsSyncRuntimeStatus | null>(null);

  useEffect(() => {
    setHasDesktopBridge(Boolean(window.moosik));
    setCanCheckUpdates(Boolean(window.moosik?.checkForUpdates));

    Promise.all([
      getRuntimeInfo(),
      getLyricsSyncRuntimeStatus().catch(() => null),
    ])
      .then(([info, syncStatus]) => {
        setRuntime(info);
        if (syncStatus) setLyricsSyncRuntime(syncStatus);
      })
      .catch((error) => {
        setMessage({
          text: error instanceof Error ? error.message : "Could not load storage information.",
          tone: "error",
        });
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (lyricsSyncRuntime?.install_job.status !== "installing") return;
    const timer = window.setInterval(() => {
      getLyricsSyncRuntimeStatus()
        .then(setLyricsSyncRuntime)
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [lyricsSyncRuntime?.install_job.status]);

  const handleExportBackup = async () => {
    setMessage(null);
    try {
      await downloadDatabaseBackup();
      setMessage({ text: "Database backup exported.", tone: "success" });
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "Could not export database backup.",
        tone: "error",
      });
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImportFile) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await uploadDatabaseBackup(pendingImportFile);
      setMessage({ text: result.message, tone: "success" });
      setRuntime(await getRuntimeInfo());
      setPendingImportFile(null);
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : "Import failed.",
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    if (!window.moosik?.checkForUpdates) return;
    setCheckingUpdate(true);
    setMessage(null);
    try {
      const res = await window.moosik.checkForUpdates();
      if (res.available) {
        if (res.canAutoInstall && window.moosik.downloadUpdate) {
          setMessage({ text: `Downloading moosik ${res.version} in app...`, tone: "neutral" });
          await window.moosik.downloadUpdate();
        } else if (res.url) {
          setMessage({
            text: `moosik ${res.version} is available. Because moosik is a free, unsigned app, install it manually from GitHub.`,
            tone: "neutral",
          });
          await window.moosik.openRelease(res.url);
        }
      } else {
        setMessage({
          text: res.error || res.message || `You are up to date (v${res.currentVersion}).`,
          tone: res.error ? "error" : "success",
        });
      }
    } catch (err) {
      setMessage({
        text: err instanceof Error ? err.message : "Could not check for updates.",
        tone: "error",
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  if (loading) {
    return <SettingsSkeleton rows={3} />;
  }

  return (
    <div className="max-w-3xl divide-y divide-white/[0.08]">
      {message && (
        <div className="pb-4">
          <SettingsStatusNote tone={message.tone} onDismiss={() => setMessage(null)}>
            {message.text}
          </SettingsStatusNote>
        </div>
      )}

      {/* Local Data and Backups */}
      <SettingsSection
        title="Local data and backups"
        description="moosik stores its database, artwork cache, and sign-in state in your user data folder."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-[#737373]">Database path</p>
                <p className="mt-0.5 text-xs font-mono text-[#E5E5E5] break-all">
                  {runtime?.db_path || "Unavailable"}
                </p>
              </div>
              {runtime?.db_path && <CopyButton value={runtime.db_path} label="Copy path" />}
            </div>

            <div className="grid grid-cols-3 gap-3 border-t border-white/[0.06] pt-3 text-xs">
              <div>
                <p className="text-[11px] text-[#737373]">Logged plays</p>
                <p className="mt-0.5 font-mono text-white tabular-nums">
                  {runtime ? runtime.stream_count.toLocaleString() : "0"}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#737373]">Database size</p>
                <p className="mt-0.5 font-mono text-white tabular-nums">
                  {runtime ? `${(runtime.db_size_bytes / 1024 / 1024).toFixed(1)} MB` : "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#737373]">Time zone</p>
                <p className="mt-0.5 text-white truncate">
                  {runtime?.default_timezone || "—"}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {hasDesktopBridge && (
              <button
                type="button"
                onClick={() => window.moosik?.openDataFolder()}
                className={settingsSecondaryBtnClass}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Open data folder
              </button>
            )}

            <button
              type="button"
              onClick={handleExportBackup}
              className={settingsSecondaryBtnClass}
            >
              <Download className="h-3.5 w-3.5" />
              Export backup
            </button>

            <label className={`${settingsSecondaryBtnClass} cursor-pointer`}>
              <Upload className="h-3.5 w-3.5" />
              Import backup
              <input
                type="file"
                accept=".db,.sqlite,.sqlite3"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setPendingImportFile(file);
                    setMessage(null);
                  }
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          {pendingImportFile && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 space-y-3">
              <p className="text-xs leading-relaxed text-amber-100">
                Replace your current database with{" "}
                <span className="font-mono text-white">{pendingImportFile.name}</span>? moosik saves a recovery copy in your data folder before replacing it.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmImport}
                  className={settingsPrimaryBtnClass}
                >
                  {busy ? "Importing..." : "Replace database"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingImportFile(null)}
                  className={settingsSecondaryBtnClass}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </SettingsSection>

      {/* Lyrics auto-sync runtime */}
      {lyricsSyncRuntime && (
        <SettingsSection
          title="Lyrics auto-sync runtime"
          description="Local Demucs + Whisper alignment for songs and music videos without word-by-word lyrics. Persists across app updates."
          action={
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                lyricsSyncRuntime.installed
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                  : "border-white/10 bg-white/[0.04] text-[#A3A3A3]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  lyricsSyncRuntime.installed ? "bg-emerald-400" : "bg-[#737373]"
                }`}
              />
              {lyricsSyncRuntime.install_job.status === "installing"
                ? "Downloading"
                : lyricsSyncRuntime.installed
                ? "Installed"
                : "Not installed"}
            </span>
          }
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4 text-xs text-[#A3A3A3] space-y-2.5">
              <p className="text-[#E5E5E5]">
                {lyricsSyncRuntime.install_job.status === "installing"
                  ? `${lyricsSyncRuntime.install_job.message} (${lyricsSyncRuntime.install_job.percent}%)`
                  : lyricsSyncRuntime.installed
                  ? `Ready using ${lyricsSyncRuntime.accelerator.toUpperCase()}${
                      lyricsSyncRuntime.installed_version
                        ? ` · v${lyricsSyncRuntime.installed_version}`
                        : ""
                    }`
                  : `Download size: ${lyricsSyncRuntime.estimated_size_label}`}
              </p>

              {lyricsSyncRuntime.install_job.status === "installing" && (
                <>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-300"
                      style={{ width: `${Math.max(4, lyricsSyncRuntime.install_job.percent)}%` }}
                    />
                  </div>
                  {lyricsSyncRuntime.install_job.detail && (
                    <p className="text-[11px] text-[#737373] tabular-nums truncate">
                      {lyricsSyncRuntime.install_job.detail}
                    </p>
                  )}
                </>
              )}

              {lyricsSyncRuntime.update_available && (
                <p className="text-amber-300">
                  Update available: v{lyricsSyncRuntime.target_version}
                </p>
              )}

              {lyricsSyncRuntime.install_job.status === "error" && (
                <p className="text-rose-400">
                  {lyricsSyncRuntime.install_job.error || lyricsSyncRuntime.install_job.message}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2.5">
              {(!lyricsSyncRuntime.installed || lyricsSyncRuntime.update_available) && (
                <button
                  type="button"
                  disabled={busy || lyricsSyncRuntime.install_job.status === "installing"}
                  onClick={async () => {
                    setMessage(null);
                    try {
                      const job = await installLyricsSyncRuntime("auto");
                      setLyricsSyncRuntime((prev) => (prev ? { ...prev, install_job: job } : prev));
                    } catch (err) {
                      setMessage({
                        text:
                          err instanceof Error ? err.message : "Could not start installation.",
                        tone: "error",
                      });
                    }
                  }}
                  className={settingsPrimaryBtnClass}
                >
                  {lyricsSyncRuntime.install_job.status === "installing"
                    ? "Downloading..."
                    : lyricsSyncRuntime.update_available
                    ? "Update runtime"
                    : "Download runtime"}
                </button>
              )}

              {lyricsSyncRuntime.external_runtime_installed && (
                <button
                  type="button"
                  disabled={busy || lyricsSyncRuntime.install_job.status === "installing"}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      setLyricsSyncRuntime(await uninstallLyricsSyncRuntime());
                      setMessage({ text: "Lyrics auto-sync runtime removed.", tone: "success" });
                    } catch (err) {
                      setMessage({
                        text: err instanceof Error ? err.message : "Could not remove runtime.",
                        tone: "error",
                      });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={settingsSecondaryBtnClass}
                >
                  Remove runtime
                </button>
              )}
            </div>
          </div>
        </SettingsSection>
      )}

      {/* App updates */}
      {canCheckUpdates && (
        <SettingsSection
          title="App updates"
          description="Check for newer desktop releases on GitHub. Silent downloads install when you quit."
          action={
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={handleCheckUpdates}
              className={settingsSecondaryBtnClass}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
              {checkingUpdate ? "Checking..." : "Check for updates"}
            </button>
          }
        >
          <span className="sr-only">Update status shown above</span>
        </SettingsSection>
      )}
    </div>
  );
}
