"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  FileCode,
  Flame,
  HelpCircle,
  History,
  Info,
  Key,
  Layers,
  ListMusic,
  Lock,
  LogOut,
  Music2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import {
  analyzeDuplicates,
  executeCleanup,
  finishYtmDeviceToken,
  getYtmPlaylistDetail,
  getYtmStatus,
  listSnapshots,
  listYtmPlaylists,
  logoutYtm,
  restoreSnapshot,
  setupYtmBrowserHeaders,
  startYtmDeviceCode,
  type DedupAnalysisResponse,
  type DedupCandidate,
  type SnapshotItem,
  type YTMAuthStatus,
  type YTMDeviceCodeResponse,
  type YTMPlaylistDetail,
  type YTMPlaylistSummary,
} from "@/lib/api";

export default function PlaylistsPage() {
  const [authStatus, setAuthStatus] = useState<YTMAuthStatus | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [playlists, setPlaylists] = useState<YTMPlaylistSummary[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Auth Dialog State (Default to 'headers' for instant zero-friction connect)
  const [authTab, setAuthTab] = useState<"headers" | "oauth">("headers");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [deviceCodeData, setDeviceCodeData] = useState<YTMDeviceCodeResponse | null>(null);
  const [pollingToken, setPollingToken] = useState(false);
  const [rawHeaders, setRawHeaders] = useState("");
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [showOAuthHelp, setShowOAuthHelp] = useState(false);

  // Detail / Dedup Modal State
  const [selectedPlaylist, setSelectedPlaylist] = useState<YTMPlaylistSummary | null>(null);
  const [playlistDetail, setPlaylistDetail] = useState<YTMPlaylistDetail | null>(null);
  const [dedupAnalysis, setDedupAnalysis] = useState<DedupAnalysisResponse | null>(null);
  const [selectedToRemove, setSelectedToRemove] = useState<Set<string>>(new Set());
  const [analyzingDedup, setAnalyzingDedup] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [cleanupSuccess, setCleanupSuccess] = useState<string | null>(null);

  // Snapshots State
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [restoringSnapshotId, setRestoringSnapshotId] = useState<string | null>(null);

  useEffect(() => {
    checkAuthAndLoad();
  }, []);

  async function checkAuthAndLoad() {
    setLoadingAuth(true);
    setErrorMsg(null);
    try {
      const status = await getYtmStatus();
      setAuthStatus(status);
      if (status.is_authenticated) {
        loadPlaylists();
      }
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to check authentication status.");
    } finally {
      setLoadingAuth(false);
    }
  }

  async function loadPlaylists() {
    setLoadingPlaylists(true);
    try {
      const list = await listYtmPlaylists();
      setPlaylists(list);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to load playlists from YouTube Music.");
    } finally {
      setLoadingPlaylists(false);
    }
  }

  // --- Auth Handlers ---
  async function handleStartOAuth() {
    if (!clientId.trim() || !clientSecret.trim()) {
      setErrorMsg("Please enter both Google Client ID and Client Secret.");
      return;
    }
    setSubmittingAuth(true);
    setErrorMsg(null);
    try {
      const codeResp = await startYtmDeviceCode(clientId.trim(), clientSecret.trim());
      setDeviceCodeData(codeResp);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to request device authorization code.");
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleConfirmDeviceCode() {
    if (!deviceCodeData) return;
    setPollingToken(true);
    setErrorMsg(null);
    try {
      await finishYtmDeviceToken(clientId.trim(), clientSecret.trim(), deviceCodeData.device_code);
      setDeviceCodeData(null);
      await checkAuthAndLoad();
    } catch (e: any) {
      setErrorMsg(e.message || "Device authorization not complete yet. Please authorize at google.com/device first.");
    } finally {
      setPollingToken(false);
    }
  }

  async function handleSaveHeaders() {
    if (!rawHeaders.trim()) {
      setErrorMsg("Please paste request headers copied from music.youtube.com.");
      return;
    }
    setSubmittingAuth(true);
    setErrorMsg(null);
    try {
      await setupYtmBrowserHeaders(rawHeaders.trim());
      setRawHeaders("");
      await checkAuthAndLoad();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to parse and save browser headers.");
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleLogout() {
    if (!confirm("Are you sure you want to disconnect YouTube Music?")) return;
    try {
      await logoutYtm();
      setAuthStatus(null);
      setPlaylists([]);
      setSelectedPlaylist(null);
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  }

  // --- Dedup Handlers ---
  async function handleOpenDedup(p: YTMPlaylistSummary) {
    setSelectedPlaylist(p);
    setAnalyzingDedup(true);
    setErrorMsg(null);
    setCleanupSuccess(null);
    try {
      const [detail, dedup, snapList] = await Promise.all([
        getYtmPlaylistDetail(p.id),
        analyzeDuplicates(p.id),
        listSnapshots(p.id),
      ]);
      setPlaylistDetail(detail);
      setDedupAnalysis(dedup);
      setSnapshots(snapList);

      const toRemove = new Set<string>();
      dedup.groups.forEach((grp) => {
        grp.candidates.forEach((c) => {
          if (!c.is_recommended_to_keep && c.set_video_id) {
            toRemove.add(c.set_video_id);
          }
        });
      });
      setSelectedToRemove(toRemove);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to analyze playlist.");
    } finally {
      setAnalyzingDedup(false);
    }
  }

  function toggleCandidateRemoval(setVideoId?: string | null) {
    if (!setVideoId) return;
    const next = new Set(selectedToRemove);
    if (next.has(setVideoId)) {
      next.delete(setVideoId);
    } else {
      next.add(setVideoId);
    }
    setSelectedToRemove(next);
  }

  async function handleExecuteCleanup() {
    if (!selectedPlaylist || selectedToRemove.size === 0) return;
    setCleaningUp(true);
    setErrorMsg(null);
    try {
      const resp = await executeCleanup(selectedPlaylist.id, Array.from(selectedToRemove));
      setCleanupSuccess(resp.message);
      const [freshDedup, snapList] = await Promise.all([
        analyzeDuplicates(selectedPlaylist.id),
        listSnapshots(selectedPlaylist.id),
      ]);
      setDedupAnalysis(freshDedup);
      setSnapshots(snapList);
      setSelectedToRemove(new Set());
      loadPlaylists();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to execute cleanup.");
    } finally {
      setCleaningUp(false);
    }
  }

  async function handleRestore(snapshotId: string) {
    if (!confirm("This will restore the playlist snapshot into a new private playlist on your YouTube Music account. Proceed?")) return;
    setRestoringSnapshotId(snapshotId);
    setErrorMsg(null);
    try {
      const resp = await restoreSnapshot(snapshotId);
      setCleanupSuccess(resp.message);
      loadPlaylists();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to restore snapshot.");
    } finally {
      setRestoringSnapshotId(null);
    }
  }

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 sm:px-6 lg:px-8 text-slate-200">
      <div className="mx-auto max-w-7xl space-y-8">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-chassis pb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface border border-chassis shadow-sm">
              <ListMusic className="h-5 w-5 text-youtube" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white font-sans">
                Playlists & Deduplication Engine
              </h1>
              <p className="mt-0.5 text-xs text-slate-400 font-sans">
                Curate YouTube Music playlists with audio-signature duplicate cleaning and 1-click snapshot restore.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {authStatus?.is_authenticated ? (
              <div className="flex items-center gap-2.5 bg-surface border border-chassis px-3.5 py-1.5 rounded-xl text-xs font-sans">
                <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-white font-medium">{authStatus.account_name}</span>
                <span className="text-slate-500 font-mono text-[11px]">({authStatus.auth_type})</span>
                <button
                  onClick={handleLogout}
                  className="ml-2 text-slate-400 hover:text-red-400 transition-colors"
                  title="Disconnect account"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <span className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/20 text-amber-400 px-3 py-1.5 rounded-xl text-xs font-sans">
                <AlertTriangle className="h-3.5 w-3.5" /> Disconnected
              </span>
            )}

            <button
              onClick={loadPlaylists}
              disabled={loadingPlaylists || !authStatus?.is_authenticated}
              className="flex items-center gap-1.5 bg-surface hover:bg-surface-elevated border border-chassis hover:border-slate-500 px-3.5 py-1.5 rounded-xl text-xs font-sans font-medium text-slate-300 disabled:opacity-40 transition-all shadow-sm"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingPlaylists ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Global Error Banner */}
        {errorMsg && (
          <div className="rounded-xl bg-red-950/40 border border-red-800/60 p-4 text-xs text-red-300 flex items-start justify-between gap-3 shadow-lg">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-red-400 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Auth Setup Modal / Card if disconnected */}
        {!authStatus?.is_authenticated && !loadingAuth && (
          <div className="rounded-2xl border border-chassis bg-surface p-6 sm:p-8 shadow-2xl space-y-6 max-w-2xl mx-auto">
            <div className="flex items-start justify-between border-b border-chassis pb-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-youtube/10 border border-youtube/20 flex items-center justify-center">
                  <Zap className="h-5 w-5 text-youtube" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white font-sans">Connect YouTube Music</h2>
                  <p className="text-xs text-slate-400">Tokens are stored locally in SQLite on your device.</p>
                </div>
              </div>
            </div>

            {/* Segmented Auth Method Tabs */}
            <div className="inline-flex p-1 bg-surface-elevated rounded-xl border border-chassis w-full">
              <button
                onClick={() => setAuthTab("headers")}
                className={`flex-1 py-2 rounded-lg text-xs font-sans font-medium transition-all ${
                  authTab === "headers"
                    ? "bg-surface text-white shadow-sm font-semibold border border-chassis"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Browser Headers (Instant &bull; No Setup)
              </button>
              <button
                onClick={() => setAuthTab("oauth")}
                className={`flex-1 py-2 rounded-lg text-xs font-sans font-medium transition-all ${
                  authTab === "oauth"
                    ? "bg-surface text-white shadow-sm font-semibold border border-chassis"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Google Cloud OAuth (Advanced)
              </button>
            </div>

            {/* Primary / Recommended Method: Browser Headers */}
            {authTab === "headers" ? (
              <div className="space-y-4 text-xs">
                <div className="p-4 bg-surface-elevated rounded-xl border border-chassis space-y-2 text-slate-300">
                  <p className="font-semibold text-white flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-youtube" />
                    How to connect in 10 seconds (zero Google Cloud setup):
                  </p>
                  <ol className="list-decimal pl-5 space-y-1 text-slate-400 text-[11px] leading-relaxed">
                    <li>Open <a href="https://music.youtube.com" target="_blank" rel="noreferrer" className="text-youtube underline font-medium">music.youtube.com</a> in your browser and make sure you are logged in.</li>
                    <li>Press <kbd className="px-1 py-0.5 bg-surface border border-chassis rounded text-slate-300 font-mono">F12</kbd> (or Ctrl+Shift+I) to open DevTools, then select the <strong>Network</strong> tab.</li>
                    <li>Click on any song, playlist, or library tab, then filter for <code className="text-youtube font-mono">browse</code> in the filter bar.</li>
                    <li>Right-click the request &rarr; <strong>Copy &rarr; Copy request headers</strong>.</li>
                    <li>Paste below and click <strong>Connect</strong>:</li>
                  </ol>
                </div>

                <textarea
                  rows={6}
                  placeholder="accept: */*&#10;authorization: SAPISIDHASH ...&#10;cookie: SID=...&#10;x-goog-authuser: 0"
                  value={rawHeaders}
                  onChange={(e) => setRawHeaders(e.target.value)}
                  className="w-full bg-surface-elevated border border-chassis rounded-xl p-3 text-white font-mono text-[11px] focus:outline-none focus:border-youtube transition-colors placeholder:text-slate-600"
                />

                <button
                  onClick={handleSaveHeaders}
                  disabled={submittingAuth || !rawHeaders.trim()}
                  className="w-full bg-youtube hover:bg-youtube-glow disabled:opacity-40 text-white font-sans font-semibold py-2.5 rounded-xl transition-all shadow-lg shadow-red-600/20 flex items-center justify-center gap-2"
                >
                  {submittingAuth ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  <span>Save Headers & Connect Instantly</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="p-3 bg-surface-elevated rounded-xl border border-chassis text-slate-400 space-y-1.5 text-[11px]">
                  <p className="font-semibold text-slate-300 flex items-center gap-1.5">
                    <HelpCircle className="h-4 w-4 text-indigo-400" />
                    What is Google OAuth Client ID & Secret?
                  </p>
                  <p className="leading-relaxed">
                    Google requires third-party tools to identify themselves through a registered Google Cloud project. If you don't have one, switch to the <strong>Browser Headers</strong> tab above to skip this completely!
                  </p>
                  <p className="leading-relaxed">
                    If you have a Google Cloud project with YouTube Data API enabled: enter your OAuth Client ID and Secret below.
                  </p>
                </div>

                {!deviceCodeData ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-sans font-medium text-slate-400 mb-1">OAuth Client ID</label>
                      <input
                        type="text"
                        placeholder="xxxxx.apps.googleusercontent.com"
                        value={clientId}
                        onChange={(e) => setClientId(e.target.value)}
                        className="w-full bg-surface-elevated border border-chassis rounded-xl px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-sans font-medium text-slate-400 mb-1">OAuth Client Secret</label>
                      <input
                        type="password"
                        placeholder="GOCSPX-xxxxxx"
                        value={clientSecret}
                        onChange={(e) => setClientSecret(e.target.value)}
                        className="w-full bg-surface-elevated border border-chassis rounded-xl px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <button
                      onClick={handleStartOAuth}
                      disabled={submittingAuth}
                      className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-sans font-medium py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20"
                    >
                      {submittingAuth ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                      <span>Generate Device Authorization Code</span>
                    </button>
                  </div>
                ) : (
                  <div className="bg-surface-elevated border border-indigo-500/30 rounded-2xl p-5 space-y-4">
                    <div className="text-center space-y-1">
                      <span className="text-[11px] text-slate-400 font-sans uppercase tracking-wider">Your Device Code</span>
                      <div className="text-3xl font-extrabold text-indigo-400 font-mono tracking-widest bg-surface py-2.5 rounded-xl border border-chassis">
                        {deviceCodeData.user_code}
                      </div>
                    </div>

                    <div className="flex justify-center">
                      <a
                        href={`${deviceCodeData.verification_url}?user_code=${deviceCodeData.user_code}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-2 bg-indigo-500 hover:bg-indigo-400 text-white font-sans font-medium px-4 py-2 rounded-xl text-xs transition-colors shadow-md"
                      >
                        <ExternalLink className="h-4 w-4" />
                        <span>Authorize on Google Device Page</span>
                      </a>
                    </div>

                    <p className="text-center text-[11px] text-slate-500">
                      After approving access in your browser, click below:
                    </p>

                    <button
                      onClick={handleConfirmDeviceCode}
                      disabled={pollingToken}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-sans font-medium py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20"
                    >
                      {pollingToken ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      <span>I Have Authorized My Account</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Playlists Grid */}
        {authStatus?.is_authenticated && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="flex items-center justify-between">
              <span className="text-xs font-sans text-slate-400">
                Found <strong className="text-white font-mono">{playlists.length}</strong> playlists in your library
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {playlists.map((p) => (
                <div
                  key={p.id}
                  className="group relative flex flex-col justify-between rounded-2xl border border-chassis bg-surface p-4 transition-all duration-200 hover:border-slate-500 hover:bg-surface-elevated/40 hover:shadow-xl"
                >
                  <div className="flex gap-3">
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-surface-elevated border border-chassis flex items-center justify-center shadow-inner">
                      {p.thumbnail_url ? (
                        <img
                          src={p.thumbnail_url}
                          alt={p.title}
                          className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <Music2 className="h-7 w-7 text-slate-600" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-white font-sans" title={p.title}>
                        {p.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-400 font-sans flex items-center gap-1.5">
                        <span className="font-mono text-slate-300">{p.track_count}</span> tracks &bull;{" "}
                        <span className="capitalize text-slate-500">{p.privacy.toLowerCase()}</span>
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-chassis/60 flex items-center justify-between">
                    <button
                      onClick={() => handleOpenDedup(p)}
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-surface-elevated border border-chassis hover:border-youtube hover:text-white px-3 py-2 text-xs font-sans font-medium text-slate-300 transition-all shadow-sm"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-youtube" />
                      <span>Inspect & Clean Duplicates</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Deduplication & Cleanup Modal Drawer */}
        {selectedPlaylist && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto animate-in fade-in duration-200">
            <div className="relative w-full max-w-4xl rounded-2xl border border-chassis bg-surface p-6 sm:p-8 shadow-2xl space-y-6 my-8">
              {/* Modal Header */}
              <div className="flex items-start justify-between border-b border-chassis pb-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-lg font-bold text-white font-sans">{selectedPlaylist.title}</h2>
                    <span className="rounded-lg bg-surface-elevated border border-chassis px-2 py-0.5 text-xs font-mono text-slate-400">
                      {selectedPlaylist.track_count} tracks
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Side-by-side audio signature deduplication with automatic snapshot protection.
                  </p>
                </div>
                <button
                  onClick={() => setSelectedPlaylist(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-elevated hover:text-white transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Success Notification */}
              {cleanupSuccess && (
                <div className="rounded-xl bg-emerald-950/40 border border-emerald-800/60 p-4 text-xs text-emerald-300 flex items-center gap-2 shadow-lg">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{cleanupSuccess}</span>
                </div>
              )}

              {/* Analysis Loading */}
              {analyzingDedup && (
                <div className="py-16 flex flex-col items-center justify-center gap-3">
                  <RefreshCw className="h-8 w-8 animate-spin text-youtube" />
                  <span className="text-xs font-sans text-slate-400">Analyzing audio signatures and match ratios...</span>
                </div>
              )}

              {/* Dedup Results */}
              {!analyzingDedup && dedupAnalysis && (
                <div className="space-y-5">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3.5 rounded-xl bg-surface-elevated border border-chassis">
                      <span className="text-[11px] font-sans font-medium text-slate-400">Total Scanned</span>
                      <div className="text-xl font-bold font-mono text-white mt-0.5">
                        {dedupAnalysis.total_tracks}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-surface-elevated border border-chassis">
                      <span className="text-[11px] font-sans font-medium text-slate-400">Duplicate Clusters</span>
                      <div className="text-xl font-bold font-mono text-amber-400 mt-0.5">
                        {dedupAnalysis.duplicate_groups_count}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-surface-elevated border border-chassis">
                      <span className="text-[11px] font-sans font-medium text-slate-400">Selected to Remove</span>
                      <div className="text-xl font-bold font-mono text-red-400 mt-0.5">
                        {selectedToRemove.size}
                      </div>
                    </div>
                  </div>

                  {/* Safety Alert */}
                  <div className="rounded-xl bg-indigo-950/20 border border-indigo-800/30 p-3.5 text-xs text-indigo-300 flex items-center gap-3">
                    <ShieldCheck className="h-5 w-5 shrink-0 text-indigo-400" />
                    <span>
                      <strong>Snapshot Guarantee:</strong> An automatic full JSON backup of this playlist is captured in SQLite before any tracks are deleted. You can restore it with 1 click at any time.
                    </span>
                  </div>

                  {/* Duplicate Groups List */}
                  {dedupAnalysis.groups.length === 0 ? (
                    <div className="py-10 text-center border border-dashed border-chassis rounded-2xl">
                      <CheckCircle2 className="h-9 w-9 text-emerald-400 mx-auto mb-2" />
                      <h4 className="text-sm font-semibold text-white font-sans">Clean Playlist</h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Zero duplicates detected! Every track in this playlist is unique.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4 max-h-[350px] overflow-y-auto pr-1">
                      {dedupAnalysis.groups.map((group) => (
                        <div
                          key={group.group_id}
                          className="rounded-xl border border-chassis bg-surface-elevated p-4 space-y-3 shadow-sm"
                        >
                          <div className="flex items-center justify-between border-b border-chassis pb-2">
                            <span className="text-xs font-semibold text-white font-sans">
                              {group.canonical_artist} &ndash; {group.canonical_title}
                            </span>
                            <span className="text-[10px] font-mono bg-surface px-2 py-0.5 rounded text-amber-400 border border-chassis">
                              {group.candidates.length} versions
                            </span>
                          </div>

                          <div className="space-y-2">
                            {group.candidates.map((c) => {
                              const isMarked = c.set_video_id && selectedToRemove.has(c.set_video_id);
                              return (
                                <div
                                  key={c.set_video_id || c.video_id}
                                  onClick={() => toggleCandidateRemoval(c.set_video_id)}
                                  className={`flex items-center justify-between p-3 rounded-xl border text-xs cursor-pointer transition-all ${
                                    c.is_recommended_to_keep
                                      ? "bg-emerald-950/20 border-emerald-800/40 hover:border-emerald-700"
                                      : isMarked
                                      ? "bg-red-950/20 border-red-800/40 hover:border-red-700"
                                      : "bg-surface border-chassis hover:border-slate-600"
                                  }`}
                                >
                                  <div className="flex items-center gap-3">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(isMarked)}
                                      onChange={() => toggleCandidateRemoval(c.set_video_id)}
                                      className="rounded bg-surface border-chassis text-red-500 focus:ring-0"
                                    />
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="font-medium text-white">{c.title}</span>
                                        {c.is_recommended_to_keep && (
                                          <span className="rounded bg-emerald-500/20 border border-emerald-500/30 px-1.5 py-0.2 text-[9px] font-mono text-emerald-400 font-semibold">
                                            OFFICIAL AUDIO
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[11px] text-slate-400 font-sans">
                                        {c.artist}{" "}
                                        {c.duration_seconds && `\u2022 ${Math.floor(c.duration_seconds / 60)}:${String(c.duration_seconds % 60).padStart(2, "0")}`}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    {isMarked ? (
                                      <span className="text-[10px] font-sans font-medium text-red-400 flex items-center gap-1">
                                        <Trash2 className="h-3 w-3" /> Remove
                                      </span>
                                    ) : (
                                      <span className="text-[10px] font-sans font-medium text-emerald-400 flex items-center gap-1">
                                        <Check className="h-3 w-3" /> Keep
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Actions & Cleanup Button */}
                  <div className="flex items-center justify-between pt-4 border-t border-chassis">
                    <span className="text-xs text-slate-400 font-sans">
                      <strong className="text-white font-mono">{selectedToRemove.size}</strong> tracks staged for removal
                    </span>

                    <button
                      onClick={handleExecuteCleanup}
                      disabled={cleaningUp || selectedToRemove.size === 0}
                      className="flex items-center gap-2 bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white font-sans font-medium px-4 py-2 rounded-xl text-xs transition-colors shadow-lg shadow-red-600/20"
                    >
                      {cleaningUp ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      <span>Execute Clean & Capture Snapshot</span>
                    </button>
                  </div>

                  {/* Historical Snapshots Section */}
                  {snapshots.length > 0 && (
                    <div className="border-t border-chassis pt-4 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-sans font-medium text-slate-400">
                        <History className="h-4 w-4 text-indigo-400" />
                        <span>Saved Snapshots & Rollback History</span>
                      </div>

                      <div className="space-y-2">
                        {snapshots.map((snap) => (
                          <div
                            key={snap.id}
                            className="flex items-center justify-between p-3 rounded-xl bg-surface-elevated border border-chassis text-xs"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-indigo-400 font-semibold">{snap.id.slice(0, 8)}</span>
                              <span className="text-slate-400 font-sans">
                                &bull; {new Date(snap.created_at).toLocaleString()} &bull;{" "}
                                <strong className="text-slate-300 font-mono">{snap.track_count}</strong> tracks
                              </span>
                            </div>

                            <button
                              onClick={() => handleRestore(snap.id)}
                              disabled={restoringSnapshotId === snap.id}
                              className="flex items-center gap-1.5 text-xs font-sans text-emerald-400 hover:text-emerald-300 bg-surface px-3 py-1.5 rounded-lg border border-chassis hover:border-emerald-500 transition-colors shadow-sm"
                            >
                              <RotateCcw className={`h-3 w-3 ${restoringSnapshotId === snap.id ? "animate-spin" : ""}`} />
                              <span>Restore to New Playlist</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
