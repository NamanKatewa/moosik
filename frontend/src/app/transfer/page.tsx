"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Globe,
  Heart,
  HelpCircle,
  History,
  Info,
  Link as LinkIcon,
  ListMusic,
  ListPlus,
  Lock,
  LogOut,
  Music2,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  getSmartPresets,
  getSpotifyLoginUrl,
  getSpotifyPlaylists,
  getSpotifyStatus,
  getTransferJob,
  getTransferJobs,
  logoutSpotify,
  parseSpotifyUrl,
  startTransferJob,
  type SpotifyAuthStatus,
  type SpotifyPlaylistItem,
  type TransferJobResponse,
} from "@/lib/api";

export default function TransferPage() {
  const [activeTab, setActiveTab] = useState<"history" | "link" | "account">("history");
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyAuthStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [playlists, setPlaylists] = useState<SpotifyPlaylistItem[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);

  // Link Parser State
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [parsingUrl, setParsingUrl] = useState(false);
  const [parsedPlaylist, setParsedPlaylist] = useState<{
    id: string;
    name: string;
    total_tracks: number;
    tracks: Array<{ title: string; artist: string }>;
  } | null>(null);

  // History Presets State
  const [presets, setPresets] = useState<
    Array<{ id: string; title: string; description: string; track_count: number; year?: string }>
  >([]);
  const [loadingPresets, setLoadingPresets] = useState(false);

  // Transfer Jobs State
  const [jobs, setJobs] = useState<TransferJobResponse[]>([]);
  const [startingJob, setStartingJob] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showSpotifyHelp, setShowSpotifyHelp] = useState(false);

  useEffect(() => {
    loadAll();
    const interval = setInterval(refreshJobs, 3500);
    return () => clearInterval(interval);
  }, []);

  async function loadAll() {
    setLoadingStatus(true);
    try {
      const [status, jobList, presetList] = await Promise.all([
        getSpotifyStatus(),
        getTransferJobs(),
        getSmartPresets(),
      ]);
      setSpotifyStatus(status);
      setJobs(jobList);
      setPresets(presetList);

      if (status.is_authenticated) {
        loadSpotifyPlaylists();
      }
    } catch (e: any) {
      console.error(e);
    } finally {
      setLoadingStatus(false);
    }
  }

  async function refreshJobs() {
    try {
      const jobList = await getTransferJobs();
      setJobs(jobList);
    } catch {
      // Ignore background poll errors
    }
  }

  async function loadSpotifyPlaylists() {
    setLoadingPlaylists(true);
    try {
      const list = await getSpotifyPlaylists();
      setPlaylists(list);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to load Spotify playlists.");
    } finally {
      setLoadingPlaylists(false);
    }
  }

  async function handleConnectSpotify() {
    try {
      const { url } = await getSpotifyLoginUrl();
      window.location.href = url;
    } catch (e: any) {
      setErrorMsg(e.message || "Configure Spotify Client ID and Secret in Settings first.");
    }
  }

  async function handleLogoutSpotify() {
    if (!confirm("Disconnect Spotify account?")) return;
    try {
      await logoutSpotify();
      setSpotifyStatus(null);
      setPlaylists([]);
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  }

  async function handleParseUrl() {
    if (!playlistUrl.trim()) return;
    setParsingUrl(true);
    setErrorMsg(null);
    try {
      const data = await parseSpotifyUrl(playlistUrl.trim());
      setParsedPlaylist(data);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to parse Spotify playlist URL.");
    } finally {
      setParsingUrl(false);
    }
  }

  async function triggerTransfer(
    sourceType: string,
    sourceName: string,
    targetTitle: string,
    sourceId?: string,
    limitTracks?: number
  ) {
    setStartingJob(true);
    setErrorMsg(null);
    try {
      const job = await startTransferJob(
        sourceType,
        sourceName,
        targetTitle,
        sourceId,
        limitTracks
      );
      setSuccessMsg(`Transfer job launched: "${job.target_playlist_title}". Processing in background...`);
      refreshJobs();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to start transfer job.");
    } finally {
      setStartingJob(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 sm:px-6 lg:px-8 text-slate-200">
      <div className="mx-auto max-w-7xl space-y-8">
        {/* Header */}
        <div className="flex flex-col gap-2 border-b border-chassis pb-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface border border-chassis shadow-sm">
              <ArrowLeftRight className="h-5 w-5 text-spotify" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white font-sans">
                Spotify to YouTube Music Bridge
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Migrate your local 191k streaming history, public playlist links, or live Spotify Liked Songs with zero duplication.
              </p>
            </div>
          </div>
        </div>

        {/* Global Notifications */}
        {errorMsg && (
          <div className="rounded-xl bg-red-950/40 border border-red-800/60 p-4 text-xs text-red-300 flex items-start justify-between gap-3 shadow-lg">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-red-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl bg-emerald-950/40 border border-emerald-800/60 p-4 text-xs text-emerald-300 flex items-center justify-between gap-2 shadow-lg">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
            <button onClick={() => setSuccessMsg(null)} className="text-emerald-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Distilled, Pixel-Perfect Segmented Tabs (Fixed Alignment & Typography) */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 bg-surface-elevated/80 backdrop-blur-md rounded-xl border border-chassis shadow-inner">
            <button
              onClick={() => setActiveTab("history")}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-sans font-medium whitespace-nowrap transition-all duration-200 ${
                activeTab === "history"
                  ? "bg-surface text-white shadow-sm border border-chassis/80"
                  : "text-slate-400 hover:text-slate-200 hover:bg-surface/40"
              }`}
            >
              <Flame className={`h-3.5 w-3.5 transition-colors ${activeTab === "history" ? "text-amber-400" : "text-slate-400"}`} />
              <span>Local Stream Presets</span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                Instant
              </span>
            </button>

            <button
              onClick={() => setActiveTab("link")}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-sans font-medium whitespace-nowrap transition-all duration-200 ${
                activeTab === "link"
                  ? "bg-surface text-white shadow-sm border border-chassis/80"
                  : "text-slate-400 hover:text-slate-200 hover:bg-surface/40"
              }`}
            >
              <LinkIcon className={`h-3.5 w-3.5 transition-colors ${activeTab === "link" ? "text-indigo-400" : "text-slate-400"}`} />
              <span>Public Playlist Link</span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                Zero Auth
              </span>
            </button>

            <button
              onClick={() => setActiveTab("account")}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-sans font-medium whitespace-nowrap transition-all duration-200 ${
                activeTab === "account"
                  ? "bg-surface text-white shadow-sm border border-chassis/80"
                  : "text-slate-400 hover:text-slate-200 hover:bg-surface/40"
              }`}
            >
              <Heart className={`h-3.5 w-3.5 transition-colors ${activeTab === "account" ? "text-spotify fill-spotify" : "text-slate-400"}`} />
              <span>Spotify Liked & Library</span>
            </button>
          </div>
        </div>

        {/* Tab 1: Local History Smart Presets (Primary, Instant, 0 Auth) */}
        {activeTab === "history" && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white font-sans">
                  Smart Playlists from Your 191,803 Spotify Streams
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Calculated directly from your local SQLite database. Requires zero credentials or external logins.
                </p>
              </div>
              <span className="text-xs font-mono text-amber-400/90 bg-amber-500/10 border border-amber-500/20 px-3 py-1 rounded-lg self-start sm:self-auto">
                19,687 unique tracks ready
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {presets.map((preset) => (
                <div
                  key={preset.id}
                  className="group rounded-2xl border border-chassis bg-surface p-5 flex flex-col justify-between hover:border-amber-500/50 hover:bg-surface-elevated/60 transition-all duration-200 shadow-lg space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                        <Flame className="h-4 w-4 text-amber-400" />
                      </div>
                      <h4 className="font-semibold text-white text-sm font-sans truncate" title={preset.title}>
                        {preset.title}
                      </h4>
                    </div>
                    <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">{preset.description}</p>
                    <span className="inline-block rounded-md bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-mono text-amber-400 font-medium">
                      {preset.track_count} qualified tracks
                    </span>
                  </div>

                  <button
                    onClick={() =>
                      triggerTransfer(
                        "history_smart",
                        preset.title,
                        `[moosik] ${preset.title}`,
                        preset.id,
                        preset.track_count
                      )
                    }
                    disabled={startingJob}
                    className="w-full bg-surface-elevated group-hover:bg-amber-500/20 border border-chassis group-hover:border-amber-500/40 px-3 py-2 rounded-xl text-xs font-sans font-medium text-slate-200 group-hover:text-white transition-all flex items-center justify-center gap-2"
                  >
                    <ListPlus className="h-3.5 w-3.5 text-amber-400" />
                    <span>Create on YouTube Music</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 2: Public Playlist Link Ingestion (Instant, Zero Auth) */}
        {activeTab === "link" && (
          <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 shadow-xl space-y-6 max-w-3xl animate-in fade-in duration-200">
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-white font-sans">Paste Any Public Spotify Playlist Link</h3>
              <p className="text-xs text-slate-400">
                Works instantly without logging into Spotify. Paste any public playlist URL or share link to resolve all tracks:
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                placeholder="https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"
                value={playlistUrl}
                onChange={(e) => setPlaylistUrl(e.target.value)}
                className="flex-1 bg-surface-elevated border border-chassis rounded-xl px-4 py-2.5 text-xs text-white font-mono focus:outline-none focus:border-indigo-500 placeholder:text-slate-600 transition-colors"
              />
              <button
                onClick={handleParseUrl}
                disabled={parsingUrl || !playlistUrl.trim()}
                className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-sans font-medium px-5 py-2.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 shrink-0 shadow-lg shadow-indigo-600/20"
              >
                {parsingUrl ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                <span>Inspect Tracks</span>
              </button>
            </div>

            {parsedPlaylist && (
              <div className="p-5 rounded-2xl bg-surface-elevated border border-indigo-500/30 space-y-4 shadow-inner">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-chassis pb-3">
                  <div>
                    <h4 className="text-sm font-bold text-white font-sans">{parsedPlaylist.name}</h4>
                    <span className="text-[11px] font-mono text-indigo-400">
                      {parsedPlaylist.total_tracks} tracks extracted
                    </span>
                  </div>
                  <button
                    onClick={() =>
                      triggerTransfer(
                        "spotify_playlist",
                        parsedPlaylist.name,
                        `[moosik] ${parsedPlaylist.name}`,
                        playlistUrl,
                        parsedPlaylist.total_tracks
                      )
                    }
                    disabled={startingJob}
                    className="bg-youtube hover:bg-youtube-glow text-white font-sans font-medium px-4 py-2 rounded-xl text-xs transition-colors flex items-center gap-2 shadow-lg shadow-red-600/20 self-start sm:self-auto"
                  >
                    <ListPlus className="h-4 w-4" />
                    <span>Migrate to YouTube Music</span>
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 text-xs">
                  {parsedPlaylist.tracks.slice(0, 20).map((t, i) => (
                    <div key={i} className="flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-surface/40 transition-colors">
                      <span className="text-slate-200 font-medium truncate">{t.title}</span>
                      <span className="text-slate-400 font-mono text-[11px] truncate pl-3">{t.artist}</span>
                    </div>
                  ))}
                  {parsedPlaylist.tracks.length > 20 && (
                    <div className="text-center text-[11px] font-mono text-slate-500 pt-2">
                      + {parsedPlaylist.tracks.length - 20} more tracks in queue
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Spotify Account Liked Songs & Playlists */}
        {activeTab === "account" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {!spotifyStatus?.is_authenticated ? (
              <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 shadow-xl max-w-2xl space-y-5">
                <div className="flex items-start gap-4">
                  <div className="h-12 w-12 rounded-2xl bg-spotify/10 border border-spotify/20 flex items-center justify-center shrink-0">
                    <Heart className="h-6 w-6 text-spotify" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-white font-sans">
                      Connect Your Live Spotify Account
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Enables live, 1-click sync of your private <strong>Liked Songs</strong> library and custom playlists into YouTube Music.
                    </p>
                  </div>
                </div>

                {/* Helpful Explanation Callout */}
                <div className="rounded-xl bg-surface-elevated border border-chassis p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                      <HelpCircle className="h-4 w-4 text-indigo-400" />
                      Why does Spotify ask for OAuth Client ID & Secret?
                    </span>
                    <button
                      onClick={() => setShowSpotifyHelp(!showSpotifyHelp)}
                      className="text-[11px] font-mono text-indigo-400 hover:underline"
                    >
                      {showSpotifyHelp ? "Hide guide" : "Show 30s guide"}
                    </button>
                  </div>

                  <p className="text-slate-400 leading-relaxed">
                    Spotify does not permit any external software to read private saved tracks without an official registered app credentials. It is 100% free and takes 30 seconds to generate.
                  </p>

                  {showSpotifyHelp && (
                    <ol className="list-decimal pl-4 space-y-1.5 text-slate-400 pt-2 border-t border-chassis text-[11px]">
                      <li>
                        Go to{" "}
                        <a
                          href="https://developer.spotify.com/dashboard"
                          target="_blank"
                          rel="noreferrer"
                          className="text-spotify underline inline-flex items-center gap-1"
                        >
                          developer.spotify.com/dashboard <ExternalLink className="h-3 w-3" />
                        </a>{" "}
                        and log in with Spotify.
                      </li>
                      <li>Click <strong>Create App</strong> (App Name: <code className="text-white font-mono">moosik</code>).</li>
                      <li>
                        Set Redirect URI to:{" "}
                        <code className="text-indigo-400 font-mono bg-surface px-1.5 py-0.5 rounded">
                          http://localhost:8000/api/auth/spotify/callback
                        </code>
                      </li>
                      <li>
                        Copy the <strong>Client ID</strong> and <strong>Client Secret</strong> into{" "}
                        <a href="/settings" className="text-indigo-400 underline font-medium">
                          Settings & Keys
                        </a>.
                      </li>
                    </ol>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <button
                    onClick={handleConnectSpotify}
                    className="flex-1 bg-spotify hover:bg-spotify-glow text-black font-sans font-semibold py-2.5 rounded-xl text-xs transition-colors shadow-lg shadow-green-600/20 flex items-center justify-center gap-2"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Authorize Spotify</span>
                  </button>
                  <a
                    href="/settings"
                    className="px-4 py-2.5 rounded-xl border border-chassis bg-surface-elevated hover:bg-surface-hover text-slate-300 text-xs font-sans font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>Enter Client ID in Settings</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Liked Songs Migration Hero Card */}
                <div className="rounded-2xl border border-spotify/30 bg-gradient-to-r from-surface via-surface-elevated to-surface p-6 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="h-14 w-14 rounded-2xl bg-spotify/20 border border-spotify/30 flex items-center justify-center shrink-0">
                      <Heart className="h-7 w-7 text-spotify fill-spotify" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-bold text-white font-sans">Spotify Liked Songs</h3>
                        <span className="rounded bg-spotify/20 border border-spotify/30 px-2 py-0.5 text-[10px] font-mono text-spotify font-semibold">
                          {spotifyStatus.total_liked_tracks} tracks saved
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        Connected as <strong className="text-white">{spotifyStatus.display_name}</strong>. Migrate your entire saved songs catalog to a YouTube Music playlist.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() =>
                        triggerTransfer(
                          "spotify_liked",
                          "Spotify Liked Songs",
                          "[moosik] Spotify Liked Songs",
                          undefined,
                          spotifyStatus.total_liked_tracks || 300
                        )
                      }
                      disabled={startingJob}
                      className="flex items-center gap-2 bg-spotify hover:bg-spotify-glow disabled:opacity-50 text-black font-semibold px-4 py-2 rounded-xl text-xs transition-colors shadow-lg shadow-green-600/20"
                    >
                      <ListPlus className="h-4 w-4" />
                      <span>Migrate All Liked Songs</span>
                    </button>

                    <button
                      onClick={handleLogoutSpotify}
                      className="p-2 rounded-xl border border-chassis bg-surface hover:text-red-400 text-slate-400 transition-colors"
                      title="Disconnect Spotify"
                    >
                      <LogOut className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* User Playlists Grid */}
                <div className="space-y-3">
                  <h4 className="text-xs font-mono uppercase text-slate-400 tracking-wider">
                    Your Spotify Playlists ({playlists.length})
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {playlists.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl border border-chassis bg-surface p-4 flex flex-col justify-between hover:border-slate-600 transition-all"
                      >
                        <div className="flex gap-3">
                          <div className="h-14 w-14 rounded-lg bg-surface-elevated border border-chassis shrink-0 overflow-hidden flex items-center justify-center">
                            {p.image_url ? (
                              <img src={p.image_url} alt={p.name} className="h-full w-full object-cover" />
                            ) : (
                              <ListMusic className="h-6 w-6 text-slate-500" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h5 className="font-semibold text-white truncate text-xs" title={p.name}>
                              {p.name}
                            </h5>
                            <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                              {p.track_count} tracks &bull; {p.owner}
                            </p>
                          </div>
                        </div>

                        <button
                          onClick={() =>
                            triggerTransfer(
                              "spotify_playlist",
                              p.name,
                              `[moosik] ${p.name}`,
                              p.id,
                              p.track_count
                            )
                          }
                          disabled={startingJob}
                          className="mt-3 w-full bg-surface-elevated hover:bg-surface-hover border border-chassis hover:border-spotify px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 transition-colors flex items-center justify-center gap-1.5"
                        >
                          <ArrowRight className="h-3 w-3 text-spotify" />
                          <span>Migrate to YTM</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Background Migration Jobs List */}
        {jobs.length > 0 && (
          <div className="rounded-2xl border border-chassis bg-surface p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-chassis pb-3">
              <div className="flex items-center gap-2">
                <History className="h-5 w-5 text-indigo-400" />
                <h3 className="text-sm font-bold text-white font-sans">Active & Recent Migrations</h3>
              </div>
              <button onClick={refreshJobs} className="text-slate-400 hover:text-white" title="Refresh jobs">
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3">
              {jobs.map((job) => {
                const percent = job.total_tracks > 0 ? Math.round((job.processed_tracks / job.total_tracks) * 100) : 0;
                const isRunning = job.status === "matching" || job.status === "pending";

                return (
                  <div
                    key={job.id}
                    className="p-4 rounded-xl bg-surface-elevated border border-chassis space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white font-mono">{job.target_playlist_title}</span>
                        <span className="text-slate-500">&bull; {job.source_name}</span>
                      </div>

                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${
                          job.status === "completed"
                            ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                            : job.status === "failed"
                            ? "bg-red-500/20 text-red-400 border border-red-500/30"
                            : "bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 animate-pulse"
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>

                    {isRunning && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono text-slate-400">
                          <span>
                            Progress: {job.processed_tracks} / {job.total_tracks} tracks ({job.matched_tracks} matched)
                          </span>
                          <span>{percent}%</span>
                        </div>
                        <div className="h-1.5 w-full bg-surface rounded-full overflow-hidden border border-chassis">
                          <div
                            className="h-full bg-indigo-500 rounded-full transition-all duration-300"
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {job.error_message && (
                      <p className="text-[11px] text-red-400 font-mono mt-1">{job.error_message}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
