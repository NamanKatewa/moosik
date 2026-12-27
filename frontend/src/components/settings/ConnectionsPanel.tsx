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
  getRuntimeInfo,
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
import {
  CopyButton,
  SettingsSection,
  SettingsSegmented,
  SettingsSkeleton,
  SettingsStatusNote,
  settingsInputClass,
  settingsPrimaryBtnClass,
  settingsSecondaryBtnClass,
} from "@/components/settings/SettingsPrimitives";

const YTM_AUTH_MODES = [
  { value: "sync" as const, label: "Sync from browser" },
  { value: "headers" as const, label: "Browser headers" },
  { value: "oauth" as const, label: "Google OAuth" },
] as const;

export default function ConnectionsPanel() {
  const { refreshSidebarLibrary } = usePlayer();

  const [loading, setLoading] = useState(true);
  const [hasDesktopBridge, setHasDesktopBridge] = useState(false);

  // YTM Auth
  const [ytmStatus, setYtmStatus] = useState<YTMAuthStatus | null>(null);
  const [ytmAuthMode, setYtmAuthMode] = useState<"sync" | "headers" | "oauth">("sync");
  const [showAltYtmMethods, setShowAltYtmMethods] = useState(false);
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
  const [spotifyRedirectUri, setSpotifyRedirectUri] = useState(
    "http://localhost:8000/api/auth/spotify/callback"
  );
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
      const [settings, genre, ytm, runtime] = await Promise.all([
        getSettings(),
        getGenreStatus(),
        getYtmStatus(forceAuthRefresh),
        getRuntimeInfo().catch(() => null),
      ]);

      const map = new Map(settings.map((s) => [s.key, s.value]));
      setYtApiKey(map.get("youtube_api_key") || "");
      setSpotifyClientId(map.get("spotify_client_id") || "");
      setSpotifyClientSecret(map.get("spotify_client_secret") || "");
      setGoogleClientId(map.get("google_client_id") || "");
      setGoogleClientSecret(map.get("google_client_secret") || "");
      if (runtime?.spotify_redirect_uri) {
        setSpotifyRedirectUri(runtime.spotify_redirect_uri);
      }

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
    const isDesktop = Boolean(window.moosik);
    setHasDesktopBridge(isDesktop);
    setShowAltYtmMethods(!isDesktop);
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
      if (!result.success) {
        throw new Error(result.message || "YouTube Music sign-in did not complete.");
      }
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
      const code = await startYtmDeviceCode(googleClientId.trim(), googleClientSecret.trim());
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
      window.setTimeout(() => setSavedSpotify(false), 2500);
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
      window.setTimeout(() => setSavedYtKey(false), 2500);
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
    return <SettingsSkeleton rows={4} />;
  }

  const allGenresSynced = Boolean(
    genreStatus &&
      genreStatus.total_artists > 0 &&
      genreStatus.pending_artists === 0 &&
      (genreStatus.pending_tracks ?? 0) === 0
  );

  const artistPercent =
    genreStatus && genreStatus.total_artists > 0
      ? Math.round((genreStatus.cached_artists / genreStatus.total_artists) * 100)
      : 0;
  const trackPercent =
    genreStatus && typeof genreStatus.total_tracks === "number" && genreStatus.total_tracks > 0
      ? Math.round(((genreStatus.cached_tracks ?? 0) / genreStatus.total_tracks) * 100)
      : 0;

  return (
    <div className="max-w-3xl divide-y divide-white/[0.08]">
      {/* YouTube Music Account */}
      <SettingsSection
        title="YouTube Music account"
        description="Optional for playback. Connect to access your personal playlists, Liked Music, and playlist editing."
        action={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              ytmStatus?.is_authenticated
                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                : "border-white/10 bg-white/[0.04] text-[#A3A3A3]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                ytmStatus?.is_authenticated ? "bg-emerald-400" : "bg-[#737373]"
              }`}
            />
            {ytmStatus?.is_authenticated ? "Connected" : "Not connected"}
          </span>
        }
      >
        <div className="space-y-4">
          {ytmMsg && (
            <SettingsStatusNote tone="success" onDismiss={() => setYtmMsg(null)}>
              {ytmMsg}
            </SettingsStatusNote>
          )}
          {(ytmErr || (!ytmStatus?.is_authenticated && ytmStatus?.error)) && (
            <SettingsStatusNote tone="error" onDismiss={() => setYtmErr(null)}>
              {ytmErr || ytmStatus?.error}
            </SettingsStatusNote>
          )}

          {ytmStatus?.is_authenticated ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0F0F0F] px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">
                  {ytmStatus.account_name}
                </p>
                <p className="mt-0.5 text-xs text-[#A3A3A3]">
                  Signed in via {ytmStatus.auth_type}
                  {ytmStatus.auth_type === "browser" && configuredSyncBrowser
                    ? `, syncing from ${configuredSyncBrowser.split(":")[0]}`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {ytmStatus.auth_type === "browser" && (
                  <button
                    type="button"
                    onClick={() => handleSyncBrowser(configuredSyncBrowser || syncBrowserChoice)}
                    disabled={submittingYtm}
                    className={settingsSecondaryBtnClass}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${submittingYtm ? "animate-spin" : ""}`}
                    />
                    Sync now
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogoutYtm}
                  disabled={submittingYtm}
                  className={settingsSecondaryBtnClass}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {hasDesktopBridge && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#0F0F0F] p-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Sign in inside moosik</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#A3A3A3]">
                      Opens a private sign-in window. Your session stays inside this device&apos;s app data.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDesktopYtm}
                    disabled={submittingYtm}
                    className={`${settingsPrimaryBtnClass} shrink-0`}
                  >
                    {submittingYtm ? "Waiting for sign-in..." : "Connect YouTube Music"}
                  </button>
                </div>
              )}

              {hasDesktopBridge && (
                <button
                  type="button"
                  onClick={() => setShowAltYtmMethods((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#A3A3A3] hover:text-white transition-colors"
                >
                  {showAltYtmMethods ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  Other sign-in methods
                </button>
              )}

              {showAltYtmMethods && (
                <div className="space-y-4 pt-1">
                  <SettingsSegmented
                    options={YTM_AUTH_MODES}
                    value={ytmAuthMode}
                    onChange={setYtmAuthMode}
                    ariaLabel="YouTube Music sign-in method"
                  />

                  {ytmAuthMode === "sync" && (
                    <div className="space-y-3">
                      <p className="text-xs leading-relaxed text-[#A3A3A3]">
                        Reads signed-in music.youtube.com cookies from your browser and refreshes them when they rotate. Zen and Firefox work while open. Chrome and Edge may lock cookie decryption on Windows.
                      </p>

                      <div className="flex flex-wrap items-center gap-3">
                        <select
                          aria-label="Browser to sync cookies from"
                          value={syncBrowserChoice}
                          onChange={(e) => setSyncBrowserChoice(e.target.value)}
                          className="rounded-lg border border-white/12 bg-[#0F0F0F] px-3 py-2 text-xs text-white focus:border-white/40 focus:outline-none focus:ring-2 focus:ring-white/10"
                        >
                          <option value="auto">Auto-detect (Zen / Firefox / Chromium)</option>
                          <option value="zen">Zen Browser</option>
                          <option value="firefox">Firefox</option>
                          <option value="edge">Microsoft Edge</option>
                          <option value="chrome">Google Chrome</option>
                          <option value="brave">Brave</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => handleSyncBrowser()}
                          disabled={submittingYtm}
                          className={settingsPrimaryBtnClass}
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${submittingYtm ? "animate-spin" : ""}`}
                          />
                          {submittingYtm ? "Syncing..." : "Sync from browser"}
                        </button>
                      </div>
                    </div>
                  )}

                  {ytmAuthMode === "headers" && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => setShowHeaderHelp((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-xs text-[#A3A3A3] hover:text-white transition-colors"
                      >
                        {showHeaderHelp ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                        How to copy request headers from music.youtube.com
                      </button>

                      {showHeaderHelp && (
                        <ol className="list-decimal pl-5 space-y-1 text-xs leading-relaxed text-[#A3A3A3] bg-[#0F0F0F] border border-white/10 rounded-xl p-3.5">
                          <li>Open music.youtube.com signed in, then open DevTools Network tab (F12).</li>
                          <li>Filter for <code className="font-mono text-white">browse</code> and click Library or Home.</li>
                          <li>Right-click a browse request, select Copy, then Copy request headers.</li>
                          <li>Paste the copied headers below and connect.</li>
                        </ol>
                      )}

                      <textarea
                        rows={4}
                        aria-label="YouTube Music request headers"
                        value={rawHeaders}
                        onChange={(e) => setRawHeaders(e.target.value)}
                        placeholder="Paste request headers from music.youtube.com..."
                        className={`${settingsInputClass} font-mono`}
                      />

                      <button
                        type="button"
                        onClick={handleSaveHeaders}
                        disabled={submittingYtm || !rawHeaders.trim()}
                        className={settingsPrimaryBtnClass}
                      >
                        {submittingYtm ? "Connecting..." : "Connect YouTube Music"}
                      </button>
                    </div>
                  )}

                  {ytmAuthMode === "oauth" &&
                    (!deviceCode ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label
                              htmlFor="google-client-id"
                              className="block text-xs text-[#A3A3A3] mb-1.5"
                            >
                              Google Client ID
                            </label>
                            <input
                              id="google-client-id"
                              type="text"
                              value={googleClientId}
                              onChange={(e) => setGoogleClientId(e.target.value)}
                              placeholder="xxxxx.apps.googleusercontent.com"
                              className={`${settingsInputClass} font-mono`}
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="google-client-secret"
                              className="block text-xs text-[#A3A3A3] mb-1.5"
                            >
                              Google Client Secret
                            </label>
                            <input
                              id="google-client-secret"
                              type="password"
                              value={googleClientSecret}
                              onChange={(e) => setGoogleClientSecret(e.target.value)}
                              placeholder="GOCSPX-..."
                              className={`${settingsInputClass} font-mono`}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={handleStartOAuth}
                          disabled={submittingYtm}
                          className={settingsPrimaryBtnClass}
                        >
                          {submittingYtm ? "Generating..." : "Get device code"}
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="text-xs text-[#A3A3A3]">Enter this code on Google</p>
                            <p className="mt-0.5 text-2xl font-mono font-semibold tracking-widest text-white">
                              {deviceCode.user_code}
                            </p>
                          </div>
                          <a
                            href={`${deviceCode.verification_url}?user_code=${deviceCode.user_code}`}
                            target="_blank"
                            rel="noreferrer"
                            className={settingsSecondaryBtnClass}
                          >
                            Open Google page
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                        <button
                          type="button"
                          onClick={handleFinishOAuth}
                          disabled={submittingYtm}
                          className={settingsPrimaryBtnClass}
                        >
                          {submittingYtm ? "Checking..." : "Confirm authorization"}
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SettingsSection>

      {/* Spotify OAuth Keys */}
      <SettingsSection
        title="Spotify Developer OAuth"
        description="Optional. Add your own Spotify app credentials to import private Liked Songs and saved playlists in Spotify sync."
        action={
          <a
            href="https://developer.spotify.com/dashboard"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#A3A3A3] hover:text-white transition-colors"
          >
            Dashboard
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="spotify-client-id"
                className="block text-xs text-[#A3A3A3] mb-1.5"
              >
                Client ID
              </label>
              <input
                id="spotify-client-id"
                type="text"
                value={spotifyClientId}
                onChange={(e) => setSpotifyClientId(e.target.value)}
                placeholder="Spotify Client ID"
                className={`${settingsInputClass} font-mono`}
              />
            </div>
            <div>
              <label
                htmlFor="spotify-client-secret"
                className="block text-xs text-[#A3A3A3] mb-1.5"
              >
                Client Secret
              </label>
              <input
                id="spotify-client-secret"
                type="password"
                value={spotifyClientSecret}
                onChange={(e) => setSpotifyClientSecret(e.target.value)}
                placeholder="Spotify Client Secret"
                className={`${settingsInputClass} font-mono`}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowSpotifyHelp((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-[#A3A3A3] hover:text-white transition-colors"
            >
              {showSpotifyHelp ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
              {showSpotifyHelp ? "Hide redirect URI" : "Show redirect URI"}
            </button>

            <div className="flex items-center gap-3">
              {savedSpotify && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  Saved
                </span>
              )}
              <button
                type="button"
                onClick={handleSaveSpotify}
                disabled={savingSpotify}
                className={settingsSecondaryBtnClass}
              >
                {savingSpotify ? "Saving..." : "Save Spotify keys"}
              </button>
            </div>
          </div>

          {showSpotifyHelp && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0F0F0F] px-3.5 py-2.5">
              <p className="text-xs text-[#D4D4D4] font-mono break-all">
                {spotifyRedirectUri}
              </p>
              <CopyButton value={spotifyRedirectUri} label="Copy URI" />
            </div>
          )}
        </div>
      </SettingsSection>

      {/* YouTube Data API Key */}
      <SettingsSection
        title="YouTube Data API key"
        description="Resolves exact track durations when importing Google Takeout watch history."
        action={
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#A3A3A3] hover:text-white transition-colors"
          >
            Google Cloud
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        }
      >
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="password"
            aria-label="YouTube Data API key"
            value={ytApiKey}
            onChange={(e) => setYtApiKey(e.target.value)}
            placeholder="AIzaSy..."
            className={`${settingsInputClass} font-mono flex-1`}
          />
          <button
            type="button"
            onClick={handleSaveYtKey}
            disabled={savingYtKey}
            className={`${settingsSecondaryBtnClass} shrink-0`}
          >
            {savingYtKey ? "Saving..." : savedYtKey ? "Saved" : "Save API key"}
          </button>
        </div>
      </SettingsSection>

      {/* Artist + Track Genre Enrichment */}
      <SettingsSection
        title="Genre enrichment"
        description="Tags artists and individual songs via iTunes and MusicBrainz, and keeps new plays updated automatically."
        action={
          <button
            type="button"
            onClick={handleGenreSync}
            disabled={syncingGenres || Boolean(genreStatus?.is_syncing) || allGenresSynced}
            className={settingsSecondaryBtnClass}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                syncingGenres || genreStatus?.is_syncing ? "animate-spin" : ""
              }`}
            />
            {genreStatus?.is_syncing
              ? "Syncing..."
              : allGenresSynced
              ? "All synced"
              : "Sync all genres"}
          </button>
        }
      >
        <div className="space-y-3">
          {genreStatus && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-3.5 space-y-2">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-[#A3A3A3]">Artists</span>
                  <span className="font-mono text-white tabular-nums">
                    {formatNumber(genreStatus.cached_artists)} /{" "}
                    {formatNumber(genreStatus.total_artists)}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-white transition-all duration-300"
                    style={{ width: `${Math.min(100, artistPercent)}%` }}
                  />
                </div>
                {genreStatus.pending_artists > 0 && (
                  <p className="text-[11px] text-[#737373] tabular-nums">
                    {formatNumber(genreStatus.pending_artists)} pending
                  </p>
                )}
              </div>

              {typeof genreStatus.total_tracks === "number" && (
                <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-3.5 space-y-2">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="text-[#A3A3A3]">Songs</span>
                    <span className="font-mono text-white tabular-nums">
                      {formatNumber(genreStatus.cached_tracks ?? 0)} /{" "}
                      {formatNumber(genreStatus.total_tracks)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-300"
                      style={{ width: `${Math.min(100, trackPercent)}%` }}
                    />
                  </div>
                  {(genreStatus.pending_tracks ?? 0) > 0 && (
                    <p className="text-[11px] text-[#737373] tabular-nums">
                      {formatNumber(genreStatus.pending_tracks ?? 0)} pending
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {genreMsg && <SettingsStatusNote onDismiss={() => setGenreMsg(null)}>{genreMsg}</SettingsStatusNote>}
        </div>
      </SettingsSection>
    </div>
  );
}
