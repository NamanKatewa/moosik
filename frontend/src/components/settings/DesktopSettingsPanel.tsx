"use client";

import { useEffect, useState } from "react";
import {
  downloadDatabaseBackup,
  getLyricsSyncRuntimeStatus,
  getRuntimeInfo,
  getSettings,
  installLyricsSyncRuntime,
  testAIConnection,
  uninstallLyricsSyncRuntime,
  updateSetting,
  uploadDatabaseBackup,
  type LyricsSyncRuntimeStatus,
  type RuntimeInfo,
} from "@/lib/api";

export default function DesktopSettingsPanel() {
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [lyricsSyncRuntime, setLyricsSyncRuntime] = useState<LyricsSyncRuntimeStatus | null>(null);

  useEffect(() => {
    Promise.all([getRuntimeInfo(), getSettings()]).then(([info, settings]) => {
      setRuntime(info);
      setValues(Object.fromEntries(settings.map(({ key, value }) => [key, value])));
    }).catch((error) => setMessage(error instanceof Error ? error.message : "Could not load settings."));
    getLyricsSyncRuntimeStatus().then(setLyricsSyncRuntime).catch(() => {});
    window.moosik?.getMinimizeToTray().then(setMinimizeToTray).catch(() => {});
  }, []);

  useEffect(() => {
    if (lyricsSyncRuntime?.install_job.status !== "installing") return;
    const timer = window.setInterval(() => {
      getLyricsSyncRuntimeStatus().then(setLyricsSyncRuntime).catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [lyricsSyncRuntime?.install_job.status]);

  const saveAI = async (): Promise<boolean> => {
    setBusy(true); setMessage("");
    try {
      for (const key of ["ai_provider", "ai_api_key", "ai_model", "ai_base_url"]) await updateSetting(key, values[key] || "");
      setMessage("AI provider settings saved on this device.");
      return true;
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save AI settings."); return false; }
    finally { setBusy(false); }
  };

  const provider = values.ai_provider || "gemini";
  const providerInfo = runtime?.ai.providers[provider];
  const changeProvider = (next: string) => {
    const info = runtime?.ai.providers[next];
    setValues((current) => ({ ...current, ai_provider: next, ai_model: info?.default_model || "", ai_base_url: info?.default_base_url || "" }));
  };

  return <div className="max-w-3xl divide-y divide-white/10">
    <section className="space-y-4 py-6 first:pt-2">
      <div><h2 className="text-base font-medium">AI features</h2><p className="mt-1 text-xs text-[#aaa]">Use your own provider credentials. Keys and prompts stay on this device until you request generation.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-[#aaa]">Provider<select value={provider} onChange={(e) => changeProvider(e.target.value)} className="w-full rounded-lg border border-white/10 bg-[#0f0f0f] p-2 text-white">{Object.entries(runtime?.ai.providers || {}).map(([key, item]) => <option value={key} key={key}>{item.label}</option>)}</select></label>
        {provider !== "ollama" && <label className="space-y-1 text-xs text-[#aaa]">API key<input type="password" autoComplete="off" value={values.ai_api_key || ""} onChange={(e) => setValues({ ...values, ai_api_key: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#0f0f0f] p-2 text-white" placeholder="Paste your provider key" /></label>}
        <label className="space-y-1 text-xs text-[#aaa]">Model<input value={values.ai_model ?? providerInfo?.default_model ?? ""} onChange={(e) => setValues({ ...values, ai_model: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#0f0f0f] p-2 text-white" /></label>
        <label className="space-y-1 text-xs text-[#aaa]">API base URL<input value={values.ai_base_url ?? providerInfo?.default_base_url ?? ""} onChange={(e) => setValues({ ...values, ai_base_url: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#0f0f0f] p-2 text-white" /></label>
      </div>
      <div className="flex gap-2"><button disabled={busy} onClick={() => void saveAI()} className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-50">Save AI settings</button><button disabled={busy} onClick={async () => { setBusy(true); try { if (!await saveAI()) return; const result = await testAIConnection(); setMessage(`Connected to ${result.provider}.`); } catch (error) { setMessage(error instanceof Error ? error.message : "Connection failed."); } finally { setBusy(false); } }} className="rounded-full border border-white/20 px-4 py-2 text-xs text-white disabled:opacity-50">Test connection</button></div>
    </section>
    <section className="space-y-4 py-6">
      <div><h2 className="text-base font-medium">Local data and backups</h2><p className="mt-1 text-xs text-[#aaa]">moosik stores its database, artwork cache, and sign-in state in your user data folder.</p></div>
      <div className="rounded-lg border border-white/10 bg-[#0f0f0f] p-3 text-xs text-[#aaa]"><p>Database: {runtime?.db_path || "Loading…"}</p><p className="mt-1">{runtime?.stream_count.toLocaleString() || 0} plays · {runtime ? (runtime.db_size_bytes / 1024 / 1024).toFixed(1) : "—"} MB · Time zone: {runtime?.default_timezone || "—"}</p></div>
      <div className="flex flex-wrap gap-2"><button onClick={() => window.moosik?.openDataFolder()} className="rounded-full border border-white/20 px-4 py-2 text-xs text-white">Open Data Folder</button><button onClick={() => downloadDatabaseBackup().then(() => setMessage("Database backup exported.")).catch((e) => setMessage(e.message))} className="rounded-full border border-white/20 px-4 py-2 text-xs text-white">Export database backup</button><label className="cursor-pointer rounded-full border border-white/20 px-4 py-2 text-xs text-white">Import database backup<input type="file" accept=".db,.sqlite,.sqlite3" className="hidden" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; if (!window.confirm("Importing replaces the current database. moosik also saves a recovery copy in the data folder. Continue?")) { e.target.value = ""; return; } setBusy(true); try { const result = await uploadDatabaseBackup(file); setMessage(result.message); setRuntime(await getRuntimeInfo()); } catch (error) { setMessage(error instanceof Error ? error.message : "Import failed."); } finally { setBusy(false); e.target.value = ""; } }} /></label></div>
    </section>
    {window.moosik && <section className="flex items-center justify-between gap-6 py-6"><div><h2 className="text-base font-medium">Minimize to tray when closing</h2><p className="mt-1 text-xs text-[#aaa]">Keep playback running when you close the window. Use the tray menu to quit moosik.</p></div><button type="button" role="switch" aria-checked={minimizeToTray} onClick={async () => setMinimizeToTray(await window.moosik!.setMinimizeToTray(!minimizeToTray))} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full ${minimizeToTray ? "bg-white" : "bg-[#272727]"}`}><span className={`inline-block h-4 w-4 rounded-full transition-transform ${minimizeToTray ? "translate-x-6 bg-black" : "translate-x-1 bg-[#aaa]"}`} /></button></section>}
    {window.moosik?.checkForUpdates && (
      <section className="flex items-center justify-between gap-6 py-6">
        <div>
          <h2 className="text-base font-medium">App updates</h2>
          <p className="mt-1 text-xs text-[#aaa]">Check for newer desktop releases on GitHub.</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMessage("");
            try {
              const res = await window.moosik!.checkForUpdates!();
              if (res.available) {
                if (res.canAutoInstall && window.moosik?.downloadUpdate) {
                  setMessage(`Downloading moosik ${res.version} in app...`);
                  await window.moosik.downloadUpdate();
                } else if (res.url) {
                  setMessage(`moosik ${res.version} is available. Because moosik is a free, unsigned app, install it manually from GitHub.`);
                  await window.moosik!.openRelease(res.url);
                }
              } else {
                setMessage(res.error || res.message || `You are up to date (v${res.currentVersion}).`);
              }
            } catch (err) {
              setMessage(err instanceof Error ? err.message : "Could not check for updates.");
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-full border border-white/20 px-4 py-2 text-xs text-white disabled:opacity-50"
        >
          Check for updates
        </button>
      </section>
    )}
    {lyricsSyncRuntime && (
      <section className="space-y-4 py-6">
        <div>
          <h2 className="text-base font-medium">Lyrics auto-sync runtime</h2>
          <p className="mt-1 text-xs text-[#aaa]">
            Local Demucs + Whisper alignment for songs and music videos without word-by-word lyrics. Persists across app updates.
          </p>
        </div>
        <div className="rounded-lg border border-white/10 bg-[#0f0f0f] p-3 text-xs text-[#aaa] space-y-2">
          <p>
            Status:{" "}
            {lyricsSyncRuntime.install_job.status === "installing"
              ? `${lyricsSyncRuntime.install_job.message} (${lyricsSyncRuntime.install_job.percent}%)`
              : lyricsSyncRuntime.installed
                ? `Installed (${lyricsSyncRuntime.accelerator.toUpperCase()}${lyricsSyncRuntime.installed_version ? ` · v${lyricsSyncRuntime.installed_version}` : ""})`
                : `Not installed (${lyricsSyncRuntime.estimated_size_label})`}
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
                <p className="text-[11px] text-white/55 tabular-nums truncate">{lyricsSyncRuntime.install_job.detail}</p>
              )}
            </>
          )}
          {lyricsSyncRuntime.update_available && (
            <p className="text-amber-300">Update available: v{lyricsSyncRuntime.target_version}</p>
          )}
          {lyricsSyncRuntime.install_job.status === "error" && (
            <p className="text-red-400">{lyricsSyncRuntime.install_job.error || lyricsSyncRuntime.install_job.message}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {(!lyricsSyncRuntime.installed || lyricsSyncRuntime.update_available) && (
            <button
              type="button"
              disabled={busy || lyricsSyncRuntime.install_job.status === "installing"}
              onClick={async () => {
                setMessage("");
                try {
                  const job = await installLyricsSyncRuntime("auto");
                  setLyricsSyncRuntime((prev) => (prev ? { ...prev, install_job: job } : prev));
                } catch (err) {
                  setMessage(err instanceof Error ? err.message : "Could not start installation.");
                }
              }}
              className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-50"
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
                  setMessage("Lyrics auto-sync runtime removed.");
                } catch (err) {
                  setMessage(err instanceof Error ? err.message : "Could not remove runtime.");
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-full border border-white/20 px-4 py-2 text-xs text-white disabled:opacity-50"
            >
              Remove runtime
            </button>
          )}
        </div>
      </section>
    )}
    {message && <p className="py-4 text-xs text-[#aaa]" role="status">{message}</p>}
  </div>;
}
