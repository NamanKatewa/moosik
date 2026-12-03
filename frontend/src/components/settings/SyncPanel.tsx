"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  ListMusic,
  ListPlus,
  LogOut,
  Play,
  RefreshCw,
} from "lucide-react";
import {
  getArtworkSrc,
  getSmartPresets,
  getSpotifyLoginUrl,
  getSpotifyPlaylists,
  getSpotifyStatus,
  getTransferJobs,
  logoutSpotify,
  parseSpotifyUrl,
  startTransferJob,
  type SpotifyAuthStatus,
  type SpotifyPlaylistItem,
  type TransferJobResponse,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

export default function SyncPanel() {
  const { refreshSidebarLibrary } = usePlayer();

  const [activeTab, setActiveTab] = useState<"history" | "link" | "account">("history");
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyAuthStatus | null>(null);
  const [playlists, setPlaylists] = useState<SpotifyPlaylistItem[]>([]);
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [parsingUrl, setParsingUrl] = useState(false);
  const [parsedPlaylist, setParsedPlaylist] = useState<{
    id: string;
    name: string;
    total_tracks: number;
    tracks: Array<{ title: string; artist: string }>;
  } | null>(null);

  const [presets, setPresets] = useState<
    Array<{ id: string; title: string; description: string; track_count: number; year?: string }>
  >([]);
  const [jobs, setJobs] = useState<TransferJobResponse[]>([]);
  const [startingJob, setStartingJob] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const completedIdsRef = useRef<Set<string>>(new Set());

  const refreshJobs = useCallback(async () => {
    try {
      const list = await getTransferJobs();
      setJobs(list);
      let newlyCompleted = false;
      for (const j of list) {
        if (j.status === "completed" && !completedIdsRef.current.has(j.id)) {
          completedIdsRef.current.add(j.id);
          newlyCompleted = true;
        }
      }
      if (newlyCompleted) {
        refreshSidebarLibrary();
      }
    } catch {
      // Ignore background poll failures
    }
  }, [refreshSidebarLibrary]);

  useEffect(() => {
    Promise.all([getSpotifyStatus(), getTransferJobs(), getSmartPresets()])
      .then(([status, jobList, presetList]) => {
        setSpotifyStatus(status);
        setJobs(jobList);
        jobList.forEach((j) => {
          if (j.status === "completed") completedIdsRef.current.add(j.id);
        });
        setPresets(presetList);
        if (status.is_authenticated) {
          getSpotifyPlaylists().then(setPlaylists).catch(() => {});
        }
      })
      .catch(console.error);

    const interval = setInterval(refreshJobs, 3500);
    return () => clearInterval(interval);
  }, [refreshJobs]);

  const handleConnectSpotify = async () => {
    try {
      const { url } = await getSpotifyLoginUrl();
      window.location.href = url;
    } catch (e: any) {
      setErrorMsg(e.message || "Configure Spotify Client ID and Secret in Connections first.");
    }
  };

  const handleLogoutSpotify = async () => {
    try {
      await logoutSpotify();
      setSpotifyStatus(null);
      setPlaylists([]);
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  };

  const handleParseUrl = async () => {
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
  };

  const triggerTransfer = async (
    sourceType: string,
    sourceName: string,
    targetTitle: string,
    sourceId?: string,
    limitTracks?: number
  ) => {
    setStartingJob(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const job = await startTransferJob(
        sourceType,
        sourceName,
        targetTitle,
        sourceId,
        limitTracks
      );
      setSuccessMsg(`Started migration: "${job.target_playlist_title}".`);
      refreshJobs();
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to start transfer job.");
    } finally {
      setStartingJob(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Spotify to YouTube Music sync</h2>
        <p className="text-xs text-[#AAAAAA]">
          Build playlists from your local listening history, a public Spotify playlist URL, or your Spotify account.
        </p>
      </div>

      {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
      {successMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="inline-flex rounded-lg border border-white/10 bg-[#0F0F0F] p-1">
        {[
          { id: "history" as const, label: "History presets" },
          { id: "link" as const, label: "Spotify URL" },
          { id: "account" as const, label: "Spotify account" },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              activeTab === tab.id
                ? "bg-white text-[#030303]"
                : "text-[#AAAAAA] hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* History Presets */}
      {activeTab === "history" && (
        <div className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#0F0F0F]">
          {presets.map((preset) => (
            <div
              key={preset.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.03] transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-white truncate">{preset.title}</p>
                  <span className="text-xs font-mono text-[#717171] shrink-0">
                    {preset.track_count} tracks
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#AAAAAA]">{preset.description}</p>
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
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white hover:text-[#030303] disabled:opacity-40 transition-colors shrink-0 self-start sm:self-auto"
              >
                <ListPlus className="h-3.5 w-3.5" />
                Create playlist
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Public Spotify URL */}
      {activeTab === "link" && (
        <div className="max-w-2xl space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={playlistUrl}
              onChange={(e) => setPlaylistUrl(e.target.value)}
              placeholder="https://open.spotify.com/playlist/..."
              className="flex-1 rounded-lg border border-white/10 bg-[#0F0F0F] px-3 py-2 text-xs text-white font-mono placeholder-[#717171] focus:border-white/30 focus:outline-none"
            />
            <button
              onClick={handleParseUrl}
              disabled={parsingUrl || !playlistUrl.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors shrink-0"
            >
              {parsingUrl ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              Inspect
            </button>
          </div>

          {parsedPlaylist && (
            <div className="rounded-xl border border-white/10 bg-[#0F0F0F] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-white/10">
                <div>
                  <h3 className="text-sm font-medium text-white">{parsedPlaylist.name}</h3>
                  <p className="text-xs text-[#AAAAAA]">{parsedPlaylist.total_tracks} tracks</p>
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
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                >
                  <ListPlus className="h-3.5 w-3.5" />
                  Migrate to YTM
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.06] px-4">
                {parsedPlaylist.tracks.slice(0, 25).map((t, i) => (
                  <div key={i} className="flex items-center justify-between py-2 text-xs">
                    <span className="text-white truncate">{t.title}</span>
                    <span className="text-[#AAAAAA] truncate pl-3">{t.artist}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Spotify Account */}
      {activeTab === "account" && (
        <div className="space-y-4">
          {!spotifyStatus?.is_authenticated ? (
            <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-5 max-w-xl space-y-3">
              <h3 className="text-sm font-medium text-white">Authorize Spotify</h3>
              <p className="text-xs text-[#AAAAAA]">
                Sync your private Liked Songs and saved playlists. Requires Spotify Client ID and Secret configured in{" "}
                <Link href="/settings?tab=connections" className="text-white underline">
                  Connections
                </Link>
                .
              </p>
              <button
                onClick={handleConnectSpotify}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Connect Spotify
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#0F0F0F] p-4">
                <div>
                  <h3 className="text-sm font-medium text-white">
                    Spotify Liked Songs ({spotifyStatus.total_liked_tracks} tracks)
                  </h3>
                  <p className="text-xs text-[#AAAAAA]">
                    Connected as {spotifyStatus.display_name}
                  </p>
                </div>
                <div className="flex items-center gap-2">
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
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                  >
                    <ListPlus className="h-3.5 w-3.5" />
                    Migrate liked songs
                  </button>
                  <button
                    onClick={handleLogoutSpotify}
                    className="rounded-full border border-white/15 p-2 text-[#AAAAAA] hover:text-white transition-colors"
                    title="Disconnect Spotify"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#0F0F0F]">
                {playlists.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-9 w-9 rounded bg-[#1A1A1A] shrink-0 overflow-hidden flex items-center justify-center">
                        {p.image_url ? (
                          <img
                            src={getArtworkSrc(p.image_url, { size: 160 })}
                            alt={p.name}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ListMusic className="h-4 w-4 text-[#717171]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-white">{p.name}</p>
                        <p className="text-[11px] text-[#AAAAAA]">
                          {p.track_count} tracks · {p.owner}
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
                      className="shrink-0 rounded-full border border-white/15 px-3 py-1 text-xs text-white hover:bg-white hover:text-[#030303] transition-colors"
                    >
                      Migrate
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Migration Jobs */}
      {jobs.length > 0 && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-white">Recent transfers</h3>
            <button
              onClick={refreshJobs}
              className="text-xs text-[#AAAAAA] hover:text-white inline-flex items-center gap-1"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>

          <div className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#0F0F0F]">
            {jobs.map((job) => {
              const percent =
                job.total_tracks > 0
                  ? Math.round((job.processed_tracks / job.total_tracks) * 100)
                  : 0;
              const isRunning = job.status === "matching" || job.status === "pending";

              return (
                <div key={job.id} className="px-4 py-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-white truncate">
                      {job.target_playlist_title}{" "}
                      <span className="text-[#717171] font-normal">· {job.source_name}</span>
                    </span>
                    <span
                      className={`shrink-0 text-[11px] font-medium ${
                        job.status === "completed"
                          ? "text-emerald-400"
                          : job.status === "failed"
                          ? "text-rose-400"
                          : "text-[#AAAAAA]"
                      }`}
                    >
                      {job.status}
                    </span>
                  </div>

                  {isRunning && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono text-[#AAAAAA]">
                        <span>
                          {job.processed_tracks} / {job.total_tracks} ({job.matched_tracks} matched)
                        </span>
                        <span>{percent}%</span>
                      </div>
                      <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-white transition-all duration-300"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {job.error_message && (
                    <p className="text-[11px] text-rose-400">{job.error_message}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
