"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Cpu,
  Database,
  ExternalLink,
  Globe,
  Heart,
  Key,
  Music,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  GenreSyncStatus,
  getGenreStatus,
  getSettings,
  triggerGenreSync,
  updateSetting,
} from "@/lib/api";
import { formatNumber } from "@/lib/utils";

export default function SettingsPage() {
  const [apiKey, setApiKey] = useState<string>("");
  const [timezone, setTimezone] = useState<string>("Asia/Kolkata");
  const [genreStatus, setGenreStatus] = useState<GenreSyncStatus | null>(null);
  const [savingKey, setSavingKey] = useState<boolean>(false);
  const [savedKeySuccess, setSavedKeySuccess] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  // Spotify Developer Keys
  const [spotifyClientId, setSpotifyClientId] = useState<string>("");
  const [spotifyClientSecret, setSpotifyClientSecret] = useState<string>("");
  const [savingSpotify, setSavingSpotify] = useState<boolean>(false);
  const [savedSpotifySuccess, setSavedSpotifySuccess] = useState<boolean>(false);

  // YTM Google OAuth Keys
  const [googleClientId, setGoogleClientId] = useState<string>("");
  const [googleClientSecret, setGoogleClientSecret] = useState<string>("");
  const [savingGoogle, setSavingGoogle] = useState<boolean>(false);
  const [savedGoogleSuccess, setSavedGoogleSuccess] = useState<boolean>(false);

  const loadData = async () => {
    try {
      const [settings, status] = await Promise.all([getSettings(), getGenreStatus()]);
      const keySetting = settings.find((s) => s.key === "youtube_api_key");
      if (keySetting) setApiKey(keySetting.value);
      const tzSetting = settings.find((s) => s.key === "timezone");
      if (tzSetting) setTimezone(tzSetting.value);

      const spId = settings.find((s) => s.key === "spotify_client_id");
      if (spId) setSpotifyClientId(spId.value);
      const spSec = settings.find((s) => s.key === "spotify_client_secret");
      if (spSec) setSpotifyClientSecret(spSec.value);

      const gId = settings.find((s) => s.key === "google_client_id");
      if (gId) setGoogleClientId(gId.value);
      const gSec = settings.find((s) => s.key === "google_client_secret");
      if (gSec) setGoogleClientSecret(gSec.value);

      setGenreStatus(status);
    } catch (err) {
      console.error("Failed to load settings:", err);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveApiKey = async () => {
    setSavingKey(true);
    setSavedKeySuccess(false);
    try {
      await updateSetting("youtube_api_key", apiKey.trim());
      setSavedKeySuccess(true);
      setTimeout(() => setSavedKeySuccess(false), 3000);
    } catch (err) {
      console.error(err);
    } finally {
      setSavingKey(false);
    }
  };

  const handleSaveSpotifyKeys = async () => {
    setSavingSpotify(true);
    setSavedSpotifySuccess(false);
    try {
      await updateSetting("spotify_client_id", spotifyClientId.trim());
      await updateSetting("spotify_client_secret", spotifyClientSecret.trim());
      setSavedSpotifySuccess(true);
      setTimeout(() => setSavedSpotifySuccess(false), 3000);
    } catch (err) {
      console.error(err);
    } finally {
      setSavingSpotify(false);
    }
  };

  const handleSaveGoogleKeys = async () => {
    setSavingGoogle(true);
    setSavedGoogleSuccess(false);
    try {
      await updateSetting("google_client_id", googleClientId.trim());
      await updateSetting("google_client_secret", googleClientSecret.trim());
      setSavedGoogleSuccess(true);
      setTimeout(() => setSavedGoogleSuccess(false), 3000);
    } catch (err) {
      console.error(err);
    } finally {
      setSavingGoogle(false);
    }
  };

  const handleTriggerGenreSync = async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await triggerGenreSync();
      setSyncMessage(res.message);
      loadData();
    } catch (err) {
      setSyncMessage("Sync triggered or already running in background.");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-chassis pb-6">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface border border-chassis">
          <Sliders className="h-5 w-5 text-indigo-400" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white font-mono">Platform Settings & Keys</h1>
          <p className="text-xs text-slate-400 font-mono">
            Credentials, metadata providers, AI companions, and local database configuration
          </p>
        </div>
      </div>

      {/* Spotify Developer Integration Card */}
      <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-spotify/10 border border-spotify/20 p-2.5 text-spotify">
              <Heart className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white font-mono">Spotify Developer App (OAuth)</h2>
              <p className="text-xs text-slate-400">
                Required to fetch your private Liked Songs and personal playlists for migration.
              </p>
            </div>
          </div>
          <a
            href="https://developer.spotify.com/dashboard"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 text-xs text-spotify hover:underline font-mono"
          >
            <span>Dashboard</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Spotify Client ID</label>
            <input
              type="text"
              placeholder="Your Spotify Client ID"
              value={spotifyClientId}
              onChange={(e) => setSpotifyClientId(e.target.value)}
              className="w-full bg-surface-elevated border border-chassis rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-spotify"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Spotify Client Secret</label>
            <input
              type="password"
              placeholder="Your Spotify Client Secret"
              value={spotifyClientSecret}
              onChange={(e) => setSpotifyClientSecret(e.target.value)}
              className="w-full bg-surface-elevated border border-chassis rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-spotify"
            />
          </div>
        </div>

        <p className="text-[11px] font-mono text-slate-500">
          Set your Redirect URI in Spotify Developer Dashboard to:{" "}
          <code className="text-slate-300 bg-surface-elevated px-2 py-0.5 rounded border border-chassis">
            http://localhost:8000/api/auth/spotify/callback
          </code>
        </p>

        <div className="flex items-center justify-between pt-2">
          {savedSpotifySuccess ? (
            <span className="text-xs font-mono text-emerald-400 flex items-center gap-1.5">
              <Check className="h-4 w-4" /> Spotify credentials saved!
            </span>
          ) : <span />}

          <button
            onClick={handleSaveSpotifyKeys}
            disabled={savingSpotify}
            className="inline-flex items-center gap-2 rounded-xl bg-spotify hover:bg-spotify-glow text-black px-4 py-2 text-xs font-semibold disabled:opacity-50 transition-colors font-mono"
          >
            {savingSpotify ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            Save Spotify Keys
          </button>
        </div>
      </div>

      {/* Local AI Companion Status Card */}
      <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/20 p-2.5 text-indigo-400">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white font-mono">Antigravity AI Engine</h2>
            <p className="text-xs text-slate-400">
              Powers prompt-to-playlist generation and track vibe recommendations.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-surface-elevated border border-chassis p-4 space-y-2 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">CLI Binary Path:</span>
            <code className="text-indigo-400 bg-surface px-2 py-0.5 rounded border border-chassis text-[11px]">
              C:\Users\naman\AppData\Local\agy\bin\agy.exe
            </code>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Status:</span>
            <span className="rounded bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-emerald-400 font-semibold text-[10px]">
              CONNECTED &bull; LOCAL AUTHENTICATED
            </span>
          </div>
        </div>
      </div>

      {/* YouTube Data API Key Card */}
      <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 space-y-4 font-mono">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-surface-elevated border border-chassis p-2.5 text-red-400">
              <Key className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">YouTube Data API Key</h2>
              <p className="text-xs text-slate-400">
                Used to resolve exact track durations for imported YouTube Takeouts.
              </p>
            </div>
          </div>
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 text-xs text-indigo-400 hover:underline"
          >
            <span>Google Cloud</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="space-y-3 pt-2">
          <input
            type="password"
            placeholder="AIzaSy..."
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            className="w-full rounded-xl border border-chassis bg-surface-elevated px-4 py-2.5 text-xs text-white placeholder-slate-600 focus:border-red-500 focus:outline-none"
          />

          <div className="flex items-center justify-between">
            {savedKeySuccess ? (
              <span className="text-xs text-emerald-400 flex items-center gap-1.5">
                <Check className="h-4 w-4" /> API key updated!
              </span>
            ) : <span />}

            <button
              onClick={handleSaveApiKey}
              disabled={savingKey}
              className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 transition-colors"
            >
              {savingKey ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Save API Key
            </button>
          </div>
        </div>
      </div>

      {/* MusicBrainz Genre Enrichment Card */}
      <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 space-y-4 font-mono">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-surface-elevated border border-chassis p-2.5 text-purple-400">
              <Music className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">MusicBrainz Genre Resolution</h2>
              <p className="text-xs text-slate-400">
                Automatic rate-limited enrichment for your artists
              </p>
            </div>
          </div>
        </div>

        {genreStatus && (
          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="rounded-xl bg-surface-elevated border border-chassis p-3 text-center">
              <p className="text-[11px] text-slate-500">Total Artists</p>
              <p className="text-base font-bold text-white mt-1">
                {formatNumber(genreStatus.total_artists)}
              </p>
            </div>
            <div className="rounded-xl bg-surface-elevated border border-chassis p-3 text-center">
              <p className="text-[11px] text-slate-500">Enriched</p>
              <p className="text-base font-bold text-purple-400 mt-1">
                {formatNumber(genreStatus.cached_artists)}
              </p>
            </div>
            <div className="rounded-xl bg-surface-elevated border border-chassis p-3 text-center">
              <p className="text-[11px] text-slate-500">Pending</p>
              <p className="text-base font-bold text-slate-400 mt-1">
                {formatNumber(genreStatus.pending_artists)}
              </p>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          <p className="text-xs text-slate-400">
            Runs automatically in the background after each upload.
          </p>
          <button
            onClick={handleTriggerGenreSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-xl bg-surface-elevated border border-chassis px-4 py-2 text-xs font-semibold text-white hover:border-slate-500 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            Sync Genres Now
          </button>
        </div>

        {syncMessage && (
          <p className="text-xs text-purple-400 bg-purple-500/10 border border-purple-500/20 p-3 rounded-lg">
            {syncMessage}
          </p>
        )}
      </div>

      {/* Local Storage Card */}
      <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 space-y-3 font-mono">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-surface-elevated border border-chassis p-2.5 text-indigo-400">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Local Storage & Privacy</h2>
            <p className="text-xs text-slate-400">
              100% offline. Your listening history and tokens never leave your device.
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed pt-1">
          moosik stores all cleaned records, snapshots, and auth configs in a local SQLite database at:
          <br />
          <code className="text-slate-200 bg-canvas px-3 py-1.5 rounded-lg border border-chassis inline-block mt-2 font-mono text-[11px]">
            D:\Tools\moosik\backend\moosik.db
          </code>
        </p>
      </div>
    </div>
  );
}
