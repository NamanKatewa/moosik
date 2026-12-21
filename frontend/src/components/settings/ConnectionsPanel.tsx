"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  LogOut,
  RefreshCw,
} from "lucide-react";
import {
  finishYtmDeviceToken,
  GenreSyncStatus,
  getGenreStatus,
  getSettings,
  getYtmStatus,
  logoutYtm,
  setupYtmBrowserHeaders,
  startYtmDeviceCode,
  syncYtmFromBrowser,
  triggerGenreSync,
  updateSetting,
  type YTMAuthStatus,
  type YTMDeviceCodeResponse,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { formatNumber } from "@/lib/utils";

export default function ConnectionsPanel() {
  const { refreshSidebarLibrary } = usePlayer();

  const [loading, setLoading] = useState(true);
  const [liveScrobble, setLiveScrobble] = useState(true);
  const [savingScrobble, setSavingScrobble] = useState(false);

  // YTM Auth
  const [ytmStatus, setYtmStatus] = useState<YTMAuthStatus | null>(null);
  const [ytmAuthMode, setYtmAuthMode] = useState<"sync" | "headers" | "oauth">("sync");
  const [syncBrowserChoice, setSyncBrowserChoice] = useState("auto");
  const [configuredSyncBrowser, setConfiguredSyncBrowser] = useState<string | null>(null);
  const [rawHeaders, setRawHeaders] = useState("");
  const [showHeaderHelp, setShowHeaderHelp] = useState(false);
  const [googleClientId, setGoogleClientId] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [deviceCode, setDeviceCode] = useState<YTMDeviceCodeResponse | null>(null);
  const [submittingYtm, setSubmittingYtm] = useState(false);
  const [ytmMsg, setYtmMsg] = useState<string | null>(null);
  const [ytmErr, setYtmErr] = useState<string | null>(null);

  // Spotify & YouTube API Keys
  const [spotifyClientId, setSpotifyClientId] = useState("");
  const [spotifyClientSecret, setSpotifyClientSecret] = useState("");
  const [savingSpotify, setSavingSpotify] = useState(false);
  const [savedSpotify, setSavedSpotify] = useState(false);
  const [showSpotifyHelp, setShowSpotifyHelp] = useState(false);

  const [ytApiKey, setYtApiKey] = useState("");
  const [savingYtKey, setSavingYtKey] = useState(false);
  const [savedYtKey, setSavedYtKey] = useState(false);

  // Genres
  const [genreStatus, setGenreStatus] = useState<GenreSyncStatus | null>(null);
  const [syncingGenres, setSyncingGenres] = useState(false);
  const [genreMsg, setGenreMsg] = useState<string | null>(null);

  const loadAll = async (forceAuthRefresh: boolean = false) => {
    try {
      const [settings, genre, ytm] = await Promise.all([
        getSettings(),
        getGenreStatus(),
        getYtmStatus(forceAuthRefresh),
      ]);

      const map = new Map(settings.map((s) => [s.key, s.value]));
      setLiveScrobble(map.get("live_scrobble_enabled") !== "false");
      setYtApiKey(map.get("youtube_api_key") || "");
      setSpotifyClientId(map.get("spotify_client_id") || "");
      setSpotifyClientSecret(map.get("spotify_client_secret") || "");
      setGoogleClientId(map.get("google_client_id") || "");
      setGoogleClientSecret(map.get("google_client_secret") || "");
      const savedSync = map.get("ytm_sync_browser") || null;
      setConfiguredSyncBrowser(savedSync);
      if (savedSync) {
        const base = savedSync.split(":")[0].toLowerCase();
        if (["zen", "firefox", "edge", "chrome", "brave"].includes(base)) {
          setSyncBrowserChoice(base);
        }
      }
      setGenreStatus(genre);
      setYtmStatus(ytm);
    } catch (err) {
      console.error("Failed to load connection settings:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(true);
  }, []);

  useEffect(() => {
    if (!genreStatus?.is_syncing && !syncingGenres) return;
    const id = window.setInterval(() => {
      getGenreStatus()
        .then((g) => {
          setGenreStatus(g);
          if (!g.is_syncing) {
            setSyncingGenres(false);
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(id);
  }, [genreStatus?.is_syncing, syncingGenres]);

  const handleToggleScrobble = async () => {
    const next = !liveScrobble;
    setLiveScrobble(next);
    setSavingScrobble(true);
    try {
      await updateSetting("live_scrobble_enabled", next ? "true" : "false");
    } catch (err) {
      setLiveScrobble(!next);
      console.error(err);
    } finally {
      setSavingScrobble(false);
    }
  };

  const handleSyncBrowser = async (overrideBrowser?: string) => {
    setSubmittingYtm(true);
    setYtmErr(null);
    setYtmMsg(null);
    try {
      const res = await syncYtmFromBrowser(overrideBrowser || syncBrowserChoice);
      setYtmMsg(res.message);
      await loadAll(true);
      await refreshSidebarLibrary();
    } catch (err: any) {
      setYtmErr(err.message || "Could not sync YouTube Music cookies from browser.");
    } finally {
      setSubmittingYtm(false);
    }
  };

  const handleDesktopYtm = async () => {
    if (!window.moosik) return;
    setSubmittingYtm(true);
    setYtmErr(null);
    setYtmMsg(null);
    try {
      const result = await window.moosik.connectYtm();
      if (!result.success) throw new Error(result.message || "YouTube Music sign-in did not complete.");
      setYtmMsg(result.message || "YouTube Music connected.");
      await loadAll(true);
      await refreshSidebarLibrary();
    } catch (err: any) {
      setYtmErr(err.message || "Could not connect YouTube Music.");
    } finally {
      setSubmittingYtm(false);
    }
  };

  const handleSaveHeaders = async () => {
    if (!rawHeaders.trim()) return;
    setSubmittingYtm(true);
    setYtmErr(null);
    setYtmMsg(null);
    try {
      const res = await setupYtmBrowserHeaders(rawHeaders.trim());
      setRawHeaders("");
      setYtmMsg(res.message);
      await loadAll(true);
      await refreshSidebarLibrary();
    } catch (err: any) {
      setYtmErr(err.message || "Could not validate browser headers.");
    } finally {
      setSubmittingYtm(false);
    }
  };

  const handleStartOAuth = async () => {
    if (!googleClientId.trim() || !googleClientSecret.trim()) {
      setYtmErr("Enter both Google Client ID and Client Secret.");
      return;
    }
    setSubmittingYtm(true);
    setYtmErr(null);
    try {
      await updateSetting("google_client_id", googleClientId.trim());
      await updateSetting("google_client_secret", googleClientSecret.trim());
      const code = await startYtmDeviceCode(
        googleClientId.trim(),
        googleClientSecret.trim()
      );
      setDeviceCode(code);
    } catch (err: any) {
      setYtmErr(err.message || "Failed to generate Google device code.");
    } finally {
      setSubmittingYtm(false);
    }
  };

  const handleFinishOAuth = async () => {
    if (!deviceCode) return;
    setSubmittingYtm(true);
    setYtmErr(null);
    try {
      const res = await finishYtmDeviceToken(
        googleClientId.trim(),
        googleClientSecret.trim(),
        deviceCode.device_code
      );
      setDeviceCode(null);
      setYtmMsg(res.message);
      await loadAll(true);
      await refreshSidebarLibrary();
    } catch (err: any) {
      setYtmErr(err.message || "Authorization is not finished yet.");
    } finally {
      setSubmittingYtm(false);
    }
  };

  const handleLogoutYtm = async () => {
    setSubmittingYtm(true);
    setYtmErr(null);
    try {
      await logoutYtm();
      setYtmStatus(null);
      setYtmMsg("Disconnected YouTube Music.");
      await loadAll(true);
      await refreshSidebarLibrary();
    } catch (err: any) {
      setYtmErr(err.message || "Failed to disconnect.");
    } finally {
      setSubmittingYtm(false);
    }
  };

  const handleSaveSpotify = async () => {
    setSavingSpotify(true);
    setSavedSpotify(false);
    try {
      await updateSetting("spotify_client_id", spotifyClientId.trim());
      await updateSetting("spotify_client_secret", spotifyClientSecret.trim());
      setSavedSpotify(true);
      setTimeout(() => setSavedSpotify(false), 2500);
    } finally {
      setSavingSpotify(false);
    }
  };

  const handleSaveYtKey = async () => {
    setSavingYtKey(true);
    setSavedYtKey(false);
    try {
      await updateSetting("youtube_api_key", ytApiKey.trim());
      setSavedYtKey(true);
      setTimeout(() => setSavedYtKey(false), 2500);
    } finally {
      setSavingYtKey(false);
    }
  };

  const handleGenreSync = async () => {
    setSyncingGenres(true);
    setGenreMsg(null);
    try {
      const res = await triggerGenreSync();
      setGenreMsg(res.message);
      await loadAll();
    } catch {
      setGenreMsg("Genre enrichment is running in the background.");
    } finally {
      setSyncingGenres(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 py-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-xl bg-[#0F0F0F] animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="max-w-3xl divide-y divide-white/10">
      {/* Live Playback Scrobbling */}
      <section className="py-6 first:pt-2 flex items-center justify-between gap-6">
        <div>
          <h2 className="text-base font-medium text-white">Live playback scrobbling</h2>
          <p className="mt-1 text-xs text-[#AAAAAA]">
            Record tracks played for at least 30 seconds in moosik directly into your local stats and Wrapped history.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={liveScrobble}
          disabled={savingScrobble}
          onClick={handleToggleScrobble}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
            liveScrobble ? "bg-white" : "bg-[#272727]"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
              liveScrobble ? "translate-x-6 bg-[#030303]" : "translate-x-1 bg-[#AAAAAA]"
            }`}
          />
        </button>
      </section>

      {/* YouTube Music Account */}
      <section className="py-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-white">YouTube Music account</h2>
            <p className="mt-1 text-xs text-[#AAAAAA]">
              Optional for playback. Connect to access your personal library playlists, Liked Music, and playlist editing.
            </p>
          </div>

          {ytmStatus?.is_authenticated && (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs text-[#F1F1F1]">
                Connected as {ytmStatus.account_name} ({ytmStatus.auth_type}
                {ytmStatus.auth_type === "browser" && configuredSyncBrowser
                  ? `, auto-sync: ${configuredSyncBrowser.split(":")[0]}`
                  : ""}
                )
              </span>
              {ytmStatus.auth_type === "browser" && (
                <button
                  onClick={() => handleSyncBrowser(configuredSyncBrowser || syncBrowserChoice)}
                  disabled={submittingYtm}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#AAAAAA] hover:text-white hover:border-white/30 disabled:opacity-40 transition-colors"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${submittingYtm ? "animate-spin" : ""}`} />
                  Sync now
                </button>
              )}
              <button
                onClick={handleLogoutYtm}
                disabled={submittingYtm}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#AAAAAA] hover:text-white hover:border-white/30 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </div>
          )}
        </div>

        {ytmMsg && <p className="text-xs text-emerald-400">{ytmMsg}</p>}
        {(ytmErr || (!ytmStatus?.is_authenticated && ytmStatus?.error)) && (
          <p className="text-xs text-rose-400">
            {ytmErr || ytmStatus?.error}
          </p>
        )}

        {!ytmStatus?.is_authenticated && (
          <div className="space-y-4 pt-1">
            {window.moosik && (
              <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4">
                <p className="text-sm font-medium text-white">Sign in inside moosik</p>
                <p className="mt-1 text-xs text-[#AAAAAA]">A private sign-in window will open. Your session stays in this device’s app data.</p>
                <button onClick={handleDesktopYtm} disabled={submittingYtm} className="mt-3 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-50">
                  {submittingYtm ? "Waiting for sign-in…" : "Connect YouTube Music"}
                </button>
              </div>
            )}
            <div className="inline-flex rounded-lg bg-[#0F0F0F] border border-white/10 p-1">
              <button
                onClick={() => setYtmAuthMode("sync")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  ytmAuthMode === "sync"
                    ? "bg-[#212121] text-white"
                    : "text-[#AAAAAA] hover:text-white"
                }`}
              >
                Sync from browser
              </button>
              <button
                onClick={() => setYtmAuthMode("headers")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  ytmAuthMode === "headers"
                    ? "bg-[#212121] text-white"
                    : "text-[#AAAAAA] hover:text-white"
                }`}
              >
                Browser headers
              </button>
              <button
                onClick={() => setYtmAuthMode("oauth")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  ytmAuthMode === "oauth"
                    ? "bg-[#212121] text-white"
                    : "text-[#AAAAAA] hover:text-white"
                }`}
              >
                Google OAuth
              </button>
            </div>

            {ytmAuthMode === "sync" ? (
              <div className="space-y-3">
                <p className="text-xs text-[#AAAAAA]">
                  Reads signed-in music.youtube.com cookies from your local browser and refreshes automatically whenever they rotate. Zen and Firefox work while open; Chrome and Edge may lock cookie decryption on Windows.
                </p>

                <div className="flex flex-wrap items-center gap-3">
                  <select
                    aria-label="Browser to sync cookies from"
                    value={syncBrowserChoice}
                    onChange={(e) => setSyncBrowserChoice(e.target.value)}
                    className="rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white focus:border-white/30 focus:outline-none"
                  >
                    <option value="auto">Auto-detect (Zen / Firefox / Chromium)</option>
                    <option value="zen">Zen Browser</option>
                    <option value="firefox">Firefox</option>
                    <option value="edge">Microsoft Edge</option>
                    <option value="chrome">Google Chrome</option>
                    <option value="brave">Brave</option>
                  </select>

                  <button
                    onClick={() => handleSyncBrowser()}
                    disabled={submittingYtm}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${submittingYtm ? "animate-spin" : ""}`} />
                    {submittingYtm ? "Syncing..." : "Sync from browser"}
                  </button>
                </div>
              </div>
            ) : ytmAuthMode === "headers" ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setShowHeaderHelp((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#AAAAAA] hover:text-white transition-colors"
                >
                  {showHeaderHelp ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  How to copy request headers from music.youtube.com
                </button>

                {showHeaderHelp && (
                  <ol className="list-decimal pl-5 space-y-1 text-xs text-[#AAAAAA] bg-[#0F0F0F] border border-white/10 rounded-lg p-3.5">
                    <li>Open music.youtube.com signed in, then open DevTools Network tab (F12).</li>
                    <li>Filter for <code className="text-white">browse</code> and click Library or Home.</li>
                    <li>Right-click a browse request, select Copy, then Copy request headers.</li>
                    <li>Paste the copied headers below and connect.</li>
                  </ol>
                )}

                <textarea
                  rows={4}
                  value={rawHeaders}
                  onChange={(e) => setRawHeaders(e.target.value)}
                  placeholder="Paste request headers from music.youtube.com..."
                  className="w-full rounded-lg border border-white/10 bg-[#0F0F0F] p-3 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
                />

                <button
                  onClick={handleSaveHeaders}
                  disabled={submittingYtm || !rawHeaders.trim()}
                  className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                >
                  {submittingYtm ? "Connecting..." : "Connect YouTube Music"}
                </button>
              </div>
            ) : !deviceCode ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#AAAAAA] mb-1">Google Client ID</label>
                    <input
                      type="text"
                      value={googleClientId}
                      onChange={(e) => setGoogleClientId(e.target.value)}
                      placeholder="xxxxx.apps.googleusercontent.com"
                      className="w-full rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#AAAAAA] mb-1">Google Client Secret</label>
                    <input
                      type="password"
                      value={googleClientSecret}
                      onChange={(e) => setGoogleClientSecret(e.target.value)}
                      placeholder="GOCSPX-..."
                      className="w-full rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  onClick={handleStartOAuth}
                  disabled={submittingYtm}
                  className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                >
                  {submittingYtm ? "Generating..." : "Get device code"}
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-[#AAAAAA]">Enter this code on Google</p>
                    <p className="mt-0.5 text-2xl font-mono font-semibold tracking-widest text-white">
                      {deviceCode.user_code}
                    </p>
                  </div>
                  <a
                    href={`${deviceCode.verification_url}?user_code=${deviceCode.user_code}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-white hover:bg-white/10 transition-colors"
                  >
                    Open Google page
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
                <button
                  onClick={handleFinishOAuth}
                  disabled={submittingYtm}
                  className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                >
                  {submittingYtm ? "Checking..." : "Confirm authorization"}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Spotify OAuth Keys */}
      <section className="py-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-medium text-white">Spotify Developer OAuth</h2>
            <p className="mt-1 text-xs text-[#AAAAAA]">
              Used to import private Liked Songs and personal playlists in Spotify Sync.
            </p>
          </div>
          <a
            href="https://developer.spotify.com/dashboard"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#AAAAAA] hover:text-white shrink-0"
          >
            Dashboard
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[#AAAAAA] mb-1">Client ID</label>
            <input
              type="text"
              value={spotifyClientId}
              onChange={(e) => setSpotifyClientId(e.target.value)}
              placeholder="Spotify Client ID"
              className="w-full rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#AAAAAA] mb-1">Client Secret</label>
            <input
              type="password"
              value={spotifyClientSecret}
              onChange={(e) => setSpotifyClientSecret(e.target.value)}
              placeholder="Spotify Client Secret"
              className="w-full rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowSpotifyHelp((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-[#717171] hover:text-[#AAAAAA]"
          >
            {showSpotifyHelp ? "Hide redirect URI" : "Show redirect URI"}
          </button>

          <div className="flex items-center gap-3">
            {savedSpotify && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                <Check className="h-3.5 w-3.5" /> Saved
              </span>
            )}
            <button
              onClick={handleSaveSpotify}
              disabled={savingSpotify}
              className="rounded-full bg-[#212121] hover:bg-[#303030] border border-white/10 px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50 transition-colors"
            >
              {savingSpotify ? "Saving..." : "Save Spotify keys"}
            </button>
          </div>
        </div>

        {showSpotifyHelp && (
          <p className="text-xs text-[#AAAAAA] font-mono bg-[#0F0F0F] border border-white/10 rounded-lg px-3 py-2">
            Redirect URI: http://localhost:8000/api/auth/spotify/callback
          </p>
        )}
      </section>

      {/* YouTube Data API Key */}
      <section className="py-6 space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-medium text-white">YouTube Data API key</h2>
            <p className="mt-1 text-xs text-[#AAAAAA]">
              Resolves exact track durations when importing Google Takeout watch history.
            </p>
          </div>
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#AAAAAA] hover:text-white shrink-0"
          >
            Google Cloud
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="password"
            value={ytApiKey}
            onChange={(e) => setYtApiKey(e.target.value)}
            placeholder="AIzaSy..."
            className="flex-1 rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
          />
          <button
            onClick={handleSaveYtKey}
            disabled={savingYtKey}
            className="rounded-full bg-[#212121] hover:bg-[#303030] border border-white/10 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 transition-colors shrink-0"
          >
            {savingYtKey ? "Saving..." : savedYtKey ? "Saved" : "Save API key"}
          </button>
        </div>
      </section>

      {/* Artist + Track Genre Enrichment */}
      <section className="py-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-medium text-white">Genre enrichment</h2>
            <p className="mt-1 text-xs text-[#AAAAAA]">
              Enriches both artists and individual songs via iTunes and MusicBrainz, and auto-syncs new plays.
            </p>
          </div>

          <button
            onClick={handleGenreSync}
            disabled={
              syncingGenres ||
              Boolean(genreStatus?.is_syncing) ||
              Boolean(
                genreStatus &&
                  genreStatus.total_artists > 0 &&
                  genreStatus.pending_artists === 0 &&
                  (genreStatus.pending_tracks ?? 0) === 0
              )
            }
            className="inline-flex items-center gap-1.5 rounded-full bg-[#212121] hover:bg-[#303030] border border-white/10 px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50 disabled:hover:bg-[#212121] disabled:cursor-not-allowed transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingGenres || genreStatus?.is_syncing ? "animate-spin" : ""}`} />
            {genreStatus?.is_syncing
              ? "Syncing..."
              : genreStatus &&
                genreStatus.total_artists > 0 &&
                genreStatus.pending_artists === 0 &&
                (genreStatus.pending_tracks ?? 0) === 0
              ? "All synced"
              : "Sync all genres"}
          </button>
        </div>

        {genreStatus && (
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs pt-1">
            <div>
              <span className="text-[#717171]">Artists </span>
              <span className="font-mono text-white tabular-nums">
                {formatNumber(genreStatus.cached_artists)} / {formatNumber(genreStatus.total_artists)}
              </span>
              {genreStatus.pending_artists > 0 && (
                <span className="font-mono text-[#717171] ml-1.5">
                  ({formatNumber(genreStatus.pending_artists)} pending)
                </span>
              )}
            </div>
            {typeof genreStatus.total_tracks === "number" && (
              <div>
                <span className="text-[#717171]">Songs </span>
                <span className="font-mono text-white tabular-nums">
                  {formatNumber(genreStatus.cached_tracks ?? 0)} / {formatNumber(genreStatus.total_tracks)}
                </span>
                {(genreStatus.pending_tracks ?? 0) > 0 && (
                  <span className="font-mono text-[#717171] ml-1.5">
                    ({formatNumber(genreStatus.pending_tracks ?? 0)} pending)
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {genreMsg && <p className="text-xs text-[#AAAAAA]">{genreMsg}</p>}
      </section>

      {/* Local Storage */}
      <section className="py-6 space-y-2">
        <h2 className="text-base font-medium text-white">Local database and AI CLI</h2>
        <div className="space-y-1 text-xs text-[#AAAAAA] font-mono">
          <p>SQLite: D:\tools\moosik\backend\moosik.db</p>
          <p>AI companion: C:\Users\naman\AppData\Local\agy\bin\agy.exe</p>
        </div>
      </section>
    </div>
  );
}
