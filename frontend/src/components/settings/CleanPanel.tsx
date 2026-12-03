"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  History,
  Music2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import {
  analyzeDuplicates,
  executeCleanup,
  getArtworkSrc,
  getYtmPlaylistDetail,
  getYtmStatus,
  listSnapshots,
  listYtmPlaylists,
  restoreSnapshot,
  type DedupAnalysisResponse,
  type DedupCandidate,
  type SnapshotItem,
  type YTMAuthStatus,
  type YTMPlaylistDetail,
  type YTMPlaylistSummary,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

interface CleanPanelProps {
  initialPlaylistId?: string | null;
}

export default function CleanPanel({ initialPlaylistId }: CleanPanelProps) {
  const { playTrack, refreshSidebarLibrary } = usePlayer();

  const [authStatus, setAuthStatus] = useState<YTMAuthStatus | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [playlists, setPlaylists] = useState<YTMPlaylistSummary[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Selected Playlist Inspector State
  const [selectedPlaylist, setSelectedPlaylist] = useState<YTMPlaylistSummary | null>(null);
  const [playlistDetail, setPlaylistDetail] = useState<YTMPlaylistDetail | null>(null);
  const [dedupAnalysis, setDedupAnalysis] = useState<DedupAnalysisResponse | null>(null);
  const [selectedToRemove, setSelectedToRemove] = useState<Set<string>>(new Set());
  const [analyzing, setAnalyzing] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const openPlaylistInspector = useCallback(async (pl: YTMPlaylistSummary) => {
    setSelectedPlaylist(pl);
    setAnalyzing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const [detail, dedup, snapList] = await Promise.all([
        getYtmPlaylistDetail(pl.id),
        analyzeDuplicates(pl.id),
        listSnapshots(pl.id),
      ]);
      setPlaylistDetail(detail);
      setDedupAnalysis(dedup);
      setSnapshots(snapList);

      const staged = new Set<string>();
      dedup.groups.forEach((grp) => {
        grp.candidates.forEach((c) => {
          if (!c.is_recommended_to_keep && c.set_video_id) {
            staged.add(c.set_video_id);
          }
        });
      });
      setSelectedToRemove(staged);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to analyze playlist.");
    } finally {
      setAnalyzing(false);
    }
  }, []);

  const loadLibrary = useCallback(async () => {
    setLoadingAuth(true);
    setErrorMsg(null);
    try {
      const status = await getYtmStatus();
      setAuthStatus(status);
      if (status.is_authenticated) {
        setLoadingPlaylists(true);
        const list = await listYtmPlaylists();
        setPlaylists(list);
        if (initialPlaylistId) {
          const match = list.find((p) => p.id === initialPlaylistId);
          if (match) {
            openPlaylistInspector(match);
          } else {
            openPlaylistInspector({
              id: initialPlaylistId,
              title: "Selected playlist",
              track_count: 0,
              privacy: "PRIVATE",
              thumbnail_url: null,
            });
          }
        }
      }
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to load playlists.");
    } finally {
      setLoadingAuth(false);
      setLoadingPlaylists(false);
    }
  }, [initialPlaylistId, openPlaylistInspector]);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);

  const toggleCandidate = (setVideoId?: string | null) => {
    if (!setVideoId) return;
    setSelectedToRemove((prev) => {
      const next = new Set(prev);
      if (next.has(setVideoId)) next.delete(setVideoId);
      else next.add(setVideoId);
      return next;
    });
  };

  const handleCleanup = async () => {
    if (!selectedPlaylist || selectedToRemove.size === 0) return;
    setCleaningUp(true);
    setErrorMsg(null);
    try {
      const resp = await executeCleanup(selectedPlaylist.id, Array.from(selectedToRemove));
      setStatusMsg(resp.message);
      const [freshDedup, snapList] = await Promise.all([
        analyzeDuplicates(selectedPlaylist.id),
        listSnapshots(selectedPlaylist.id),
      ]);
      setDedupAnalysis(freshDedup);
      setSnapshots(snapList);
      setSelectedToRemove(new Set());
      await refreshSidebarLibrary();
      const updated = await listYtmPlaylists();
      setPlaylists(updated);
    } catch (e: any) {
      setErrorMsg(e.message || "Cleanup failed.");
    } finally {
      setCleaningUp(false);
    }
  };

  const handleRestore = async (snapshotId: string) => {
    setRestoringId(snapshotId);
    setErrorMsg(null);
    try {
      const resp = await restoreSnapshot(snapshotId);
      setStatusMsg(resp.message);
      await refreshSidebarLibrary();
      const updated = await listYtmPlaylists();
      setPlaylists(updated);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to restore snapshot.");
    } finally {
      setRestoringId(null);
    }
  };

  const handlePlayCandidate = (c: DedupCandidate) => {
    playTrack({
      video_id: c.video_id,
      title: c.title,
      artist: c.artist,
      duration_seconds: c.duration_seconds,
      artwork_url: playlistDetail?.thumbnail_url || selectedPlaylist?.thumbnail_url || null,
      source: "ytm",
    });
  };

  if (loadingAuth) {
    return (
      <div className="space-y-3 py-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 rounded-xl bg-[#0F0F0F] animate-pulse" />
        ))}
      </div>
    );
  }

  if (!authStatus?.is_authenticated) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-6 max-w-xl space-y-3">
        <h2 className="text-base font-medium text-white">Connect YouTube Music first</h2>
        <p className="text-xs text-[#AAAAAA]">
          Sign in with Browser Headers or Google OAuth to inspect your personal playlists and remove duplicate songs.
        </p>
        <Link
          href="/settings?tab=connections"
          className="inline-flex rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
        >
          Open Connections
        </Link>
      </div>
    );
  }

  // Inline Playlist Inspector
  if (selectedPlaylist) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => {
                setSelectedPlaylist(null);
                setDedupAnalysis(null);
                setStatusMsg(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs text-white hover:bg-white/10 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Playlists
            </button>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white truncate">
                {playlistDetail?.title || selectedPlaylist.title}
              </h2>
              <p className="text-xs text-[#AAAAAA]">
                A snapshot is saved automatically before removing tracks.
              </p>
            </div>
          </div>

          {!analyzing && dedupAnalysis && dedupAnalysis.groups.length > 0 && (
            <button
              onClick={handleCleanup}
              disabled={cleaningUp || selectedToRemove.size === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
            >
              {cleaningUp ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Remove {selectedToRemove.size} selected
            </button>
          )}
        </div>

        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
        {statusMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{statusMsg}</span>
          </div>
        )}

        {analyzing ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="h-6 w-6 animate-spin text-[#AAAAAA]" />
            <span className="text-xs text-[#AAAAAA]">Checking for duplicates...</span>
          </div>
        ) : dedupAnalysis ? (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-6 text-xs">
              <div>
                <span className="text-[#717171]">Scanned </span>
                <span className="font-mono text-white tabular-nums">{dedupAnalysis.total_tracks}</span>
              </div>
              <div>
                <span className="text-[#717171]">Duplicate groups </span>
                <span className="font-mono text-white tabular-nums">
                  {dedupAnalysis.duplicate_groups_count}
                </span>
              </div>
              <div>
                <span className="text-[#717171]">Staged to remove </span>
                <span className="font-mono text-white tabular-nums">{selectedToRemove.size}</span>
              </div>
            </div>

            {dedupAnalysis.groups.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-8 text-center">
                <CheckCircle2 className="h-7 w-7 text-emerald-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-white">No duplicates found</p>
                <p className="mt-1 text-xs text-[#AAAAAA]">
                  Every track in this playlist is unique.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {dedupAnalysis.groups.map((group) => (
                  <div
                    key={group.group_id}
                    className="rounded-xl border border-white/10 bg-[#0F0F0F] overflow-hidden"
                  >
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 text-xs">
                      <span className="font-medium text-white">
                        {group.canonical_artist} · {group.canonical_title}
                      </span>
                      <span className="text-[#717171] font-mono">
                        {group.candidates.length} versions
                      </span>
                    </div>

                    <div className="divide-y divide-white/[0.06]">
                      {group.candidates.map((c) => {
                        const isMarked = Boolean(
                          c.set_video_id && selectedToRemove.has(c.set_video_id)
                        );
                        return (
                          <div
                            key={c.set_video_id || c.video_id}
                            onClick={() => toggleCandidate(c.set_video_id)}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-white/[0.04] cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={isMarked}
                                onChange={() => toggleCandidate(c.set_video_id)}
                                onClick={(e) => e.stopPropagation()}
                                className="rounded border-white/20 bg-transparent text-white focus:ring-0"
                              />
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handlePlayCandidate(c);
                                }}
                                aria-label={`Play ${c.title}`}
                                title="Play version in moosik"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#1A1A1A] text-white hover:bg-white hover:text-[#030303] transition-colors"
                              >
                                <Play className="h-3 w-3 fill-current ml-0.5" />
                              </button>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="truncate font-medium text-white">{c.title}</span>
                                  {c.is_recommended_to_keep && (
                                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-emerald-300 shrink-0">
                                      Keep
                                    </span>
                                  )}
                                </div>
                                <p className="truncate text-[11px] text-[#AAAAAA]">
                                  {c.artist}
                                  {c.duration_seconds
                                    ? ` · ${Math.floor(c.duration_seconds / 60)}:${String(
                                        c.duration_seconds % 60
                                      ).padStart(2, "0")}`
                                    : ""}
                                </p>
                              </div>
                            </div>

                            <span
                              className={`shrink-0 text-[11px] font-medium ${
                                isMarked ? "text-rose-400" : "text-emerald-400"
                              }`}
                            >
                              {isMarked ? "Remove" : "Keep"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {snapshots.length > 0 && (
              <div className="pt-4 border-t border-white/10 space-y-3">
                <div className="flex items-center gap-2 text-xs font-medium text-[#AAAAAA]">
                  <History className="h-4 w-4" />
                  <span>Saved snapshots</span>
                </div>
                <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#0F0F0F]">
                  {snapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <span className="text-[#AAAAAA]">
                        <span className="font-mono text-white">{snap.id.slice(0, 8)}</span> ·{" "}
                        {new Date(snap.created_at).toLocaleString()} · {snap.track_count} tracks
                      </span>
                      <button
                        onClick={() => handleRestore(snap.id)}
                        disabled={restoringId === snap.id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-xs text-white hover:bg-white/10 transition-colors"
                      >
                        <RotateCcw
                          className={`h-3 w-3 ${restoringId === snap.id ? "animate-spin" : ""}`}
                        />
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  const filtered = playlists.filter((p) =>
    p.title.toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Playlist deduplication</h2>
          <p className="text-xs text-[#AAAAAA]">
            Pick a playlist to inspect duplicate tracks, preview versions, and clean with automatic snapshots.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#717171]" />
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter playlists"
              className="rounded-lg border border-white/10 bg-[#0F0F0F] pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#717171] focus:border-white/30 focus:outline-none"
            />
          </div>

          <button
            onClick={loadLibrary}
            disabled={loadingPlaylists}
            className="rounded-lg border border-white/10 bg-[#0F0F0F] p-2 text-[#AAAAAA] hover:text-white transition-colors"
            title="Refresh playlists"
          >
            <RefreshCw className={`h-4 w-4 ${loadingPlaylists ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#0F0F0F]">
        {filtered.map((p) => (
          <div
            key={p.id}
            className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-white/[0.04] transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-md bg-[#1A1A1A] flex items-center justify-center">
                {p.thumbnail_url ? (
                  <img
                    src={getArtworkSrc(p.thumbnail_url, { size: 160 })}
                    alt={p.title}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Music2 className="h-5 w-5 text-[#717171]" />
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-white">{p.title}</p>
                <p className="text-xs text-[#AAAAAA]">
                  {p.track_count} tracks · {p.privacy.toLowerCase()}
                </p>
              </div>
            </div>

            <button
              onClick={() => openPlaylistInspector(p)}
              className="shrink-0 rounded-full border border-white/15 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white hover:text-[#030303] transition-colors"
            >
              Inspect
            </button>
          </div>
        ))}

        {!loadingPlaylists && filtered.length === 0 && (
          <div className="p-8 text-center text-xs text-[#AAAAAA]">
            No playlists match that filter.
          </div>
        )}
      </div>
    </div>
  );
}
