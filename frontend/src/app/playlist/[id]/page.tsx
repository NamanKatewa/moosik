"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  CopyMinus,
  ListPlus,
  Loader2,
  Music2,
  Pencil,
  Play,
  Shuffle,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  deleteLibraryPlaylist,
  findDeepCut,
  getArtworkSrc,
  getBrowsePlaylist,
  PlayerTrackItem,
  removeTracksFromPlaylist,
  YTMPlaylistDetail,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import BackButton from "@/components/ui/BackButton";
import { YTMTrackRow } from "@/components/ytm/YTMItems";

export default function PlaylistDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const playlistId = decodeURIComponent(params?.id || "");
  const {
    playList,
    addToQueue,
    isYtmAuthed,
    libraryPlaylists,
    playlistMutationVersion,
    openEditPlaylistModal,
    optimisticUpdateLibraryPlaylist,
    optimisticRemoveLibraryPlaylist,
    refreshSidebarLibrary,
  } = usePlayer();

  const [detail, setDetail] = useState<YTMPlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [dragTrackIdx, setDragTrackIdx] = useState<number | null>(null);
  const [dragOverTrackIdx, setDragOverTrackIdx] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [findingDeepCut, setFindingDeepCut] = useState(false);
  const [deepCutNote, setDeepCutNote] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const fullLoadAttemptedRef = useRef<string | null>(null);

  const rawTracks = detail?.tracks || [];
  const knownTotal = detail?.total_track_count ?? detail?.track_count ?? 0;
  const hasMoreTracks = Boolean(detail && rawTracks.length < knownTotal);
  // Old/stale backend responses may omit total_track_count and set track_count
  // to the loaded page size. If we got a full page, try one full fetch.
  const maybeHasMore = Boolean(
    detail &&
      !detail.total_track_count &&
      rawTracks.length >= 200 &&
      rawTracks.length === detail.track_count
  );
  const [visibleCount, setVisibleCount] = useState(200);

  useEffect(() => {
    setVisibleCount(200);
  }, [playlistId]);

  const isOwnedPlaylist = Boolean(
    isYtmAuthed &&
      playlistId &&
      playlistId !== "LM" &&
      libraryPlaylists.some((p) => p.id === playlistId)
  );

  useEffect(() => {
    if (!playlistId) return;
    let cancelled = false;
    if (!detail) setLoading(true);
    setError(null);
    getBrowsePlaylist(playlistId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Failed to load playlist.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistId, playlistMutationVersion]);

  const handleRemoveTrack = async (videoId: string, setVideoId: string) => {
    if (!detail) return;
    setActionError(null);
    const prevDetail = detail;
    const nextTracks = (detail.tracks || []).filter((t) => t.set_video_id !== setVideoId);
    setDetail({
      ...detail,
      tracks: nextTracks,
      track_count: nextTracks.length,
    });
    optimisticUpdateLibraryPlaylist(playlistId, { track_count: nextTracks.length });

    try {
      await removeTracksFromPlaylist(playlistId, [{ video_id: videoId, set_video_id: setVideoId }]);
      void refreshSidebarLibrary();
    } catch (err) {
      setDetail(prevDetail);
      optimisticUpdateLibraryPlaylist(playlistId, { track_count: prevDetail.track_count });
      setActionError(err instanceof Error ? err.message : "Failed to remove track.");
    }
  };

  const handleReorderTrack = (fromIndex: number, toIndex: number) => {
    if (!detail || !isOwnedPlaylist || fromIndex === toIndex) return;
    setDetail((prev) => {
      if (!prev) return prev;
      const tracks = [...(prev.tracks || [])];
      if (
        fromIndex < 0 ||
        fromIndex >= tracks.length ||
        toIndex < 0 ||
        toIndex >= tracks.length
      ) {
        return prev;
      }
      const [moved] = tracks.splice(fromIndex, 1);
      tracks.splice(toIndex, 0, moved);
      return { ...prev, tracks };
    });
  };

  const handleDeletePlaylist = async () => {
    if (!detail || deleting) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteLibraryPlaylist(detail.id);
      optimisticRemoveLibraryPlaylist(detail.id);
      void refreshSidebarLibrary();
      router.push("/library");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to delete playlist.");
      setDeleting(false);
    }
  };

  // Lazily fetch the remaining tracks: the initial load uses the default
  // (small) limit; the sentinel below the loaded list triggers this when the
  // user scrolls near the end of the currently loaded tracks.
  const handleLoadMore = async () => {
    if (!detail || loadingMore) return;
    const loadedCountNow = detail.tracks?.length ?? 0;
    const targetCount = detail.total_track_count ?? detail.track_count;
    if (loadedCountNow >= targetCount && !maybeHasMore) return;
    if (maybeHasMore && fullLoadAttemptedRef.current === playlistId) return;
    const requestLimit = detail.total_track_count ?? Math.max(targetCount, 8000);
    if (maybeHasMore) fullLoadAttemptedRef.current = playlistId;
    setLoadingMore(true);
    try {
      const res = await getBrowsePlaylist(playlistId, requestLimit);
      const loadedCount = res.tracks?.length ?? 0;
      setDetail({
        ...res,
        track_count: loadedCount,
        // Mark as complete so we don't keep re-requesting when YT reports a
        // higher total than the number of actually playable (videoId-bearing) tracks.
        total_track_count: loadedCount,
      });
    } catch (err) {
      if (maybeHasMore) fullLoadAttemptedRef.current = null;
      setActionError(err instanceof Error ? err.message : "Failed to load more tracks.");
    } finally {
      setLoadingMore(false);
    }
  };

  const handleLoadMoreRef = useRef(handleLoadMore);
  handleLoadMoreRef.current = handleLoadMore;

  // Auto-load more data from the server, or reveal more already-loaded rows,
  // when the user scrolls near the end of the rendered list.
  const canRevealMore = visibleCount < rawTracks.length;
  const shouldAutoLoadMore =
    hasMoreTracks || (maybeHasMore && fullLoadAttemptedRef.current !== playlistId);
  useEffect(() => {
    if (!shouldAutoLoadMore && !canRevealMore) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (shouldAutoLoadMore) {
          void handleLoadMoreRef.current();
        } else {
          setVisibleCount((c) => Math.min(c + 200, rawTracks.length));
        }
      },
      { rootMargin: "400px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [shouldAutoLoadMore, canRevealMore, rawTracks.length]);

  if (loading) {
    return (
      <div className="space-y-8">
        <div>
          <BackButton onClick={() => router.push("/library")} ariaLabel="Back to Library" />
        </div>
        <div className="flex flex-col sm:flex-row items-start sm:items-end gap-8">
          <div className="h-52 w-52 sm:h-64 sm:w-64 rounded-2xl bg-white/[0.06] animate-pulse shrink-0" />
          <div className="space-y-4 flex-1">
            <div className="h-11 w-72 rounded-xl bg-white/[0.06] animate-pulse" />
            <div className="h-4 w-44 rounded bg-white/[0.05] animate-pulse" />
            <div className="flex flex-wrap gap-2.5 pt-2">
              <div className="h-9 w-24 rounded-full bg-white/[0.08] animate-pulse" />
              <div className="h-9 w-28 rounded-full bg-white/[0.05] animate-pulse" />
              <div className="h-9 w-32 rounded-full bg-white/[0.05] animate-pulse" />
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] px-4 py-3 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-white/[0.04] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="py-12 text-sm text-[#AAAAAA]">
        {error || "Playlist not found."}
      </div>
    );
  }

  const playableTracks: PlayerTrackItem[] = rawTracks.map((t) => ({
    video_id: t.video_id,
    title: t.title,
    artist: t.artist,
    artist_id: (t as { artist_id?: string | null }).artist_id,
    artists: (t as { artists?: Array<{ name: string; id?: string | null }> }).artists,
    album: t.album,
    album_id: (t as { album_id?: string | null }).album_id,
    duration_seconds: t.duration_seconds,
    duration_text: t.duration_seconds
      ? `${Math.floor(t.duration_seconds / 60)}:${String(t.duration_seconds % 60).padStart(2, "0")}`
      : undefined,
    artwork_url: t.thumbnail_url,
    is_explicit: t.is_explicit,
    like_status:
      (t as { like_status?: string | null }).like_status ??
      (playlistId === "LM" ? "LIKE" : null),
  }));
  const renderedTracks = playableTracks.slice(0, visibleCount);

  return (
    <div className="space-y-8">
      <div>
        <BackButton onClick={() => router.push("/library")} ariaLabel="Back to Library" />
      </div>

      {/* Playlist Hero Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-end gap-8">
        <div className="h-56 w-56 sm:h-72 sm:w-72 shrink-0 overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.04] shadow-2xl">
          {detail.thumbnail_url ? (
            <img
              src={getArtworkSrc(detail.thumbnail_url, { highRes: true })}
              alt={detail.title}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-[#717171]">
              <Music2 className="h-14 w-14" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-4">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/45">
            Playlist
          </p>
          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight text-white">
            {detail.title}
          </h1>
          {detail.description && (
            <p className="text-sm text-[#AAAAAA] max-w-2xl line-clamp-2">
              {detail.description}
            </p>
          )}
          <p className="text-xs text-[#AAAAAA] tabular-nums">
            Playlist
            {!hasMoreTracks && !maybeHasMore ? ` · ${playableTracks.length} songs` : ""}
            {detail.privacy ? ` · ${detail.privacy.toLowerCase()}` : ""}
          </p>
          {deepCutNote && (
            <p className="text-xs text-white/80 bg-white/[0.05] border border-white/10 backdrop-blur-md rounded-xl px-3.5 py-1.5 inline-block">
              {deepCutNote}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              onClick={() => playList(playableTracks, 0, false)}
              disabled={playableTracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white text-[#030303] px-5 py-2 text-sm font-semibold hover:bg-white/90 disabled:opacity-40 transition-colors"
            >
              <Play className="h-4 w-4 fill-current" />
              Play
            </button>

            <button
              onClick={() => playList(playableTracks, 0, true)}
              disabled={playableTracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-2 text-sm font-medium text-white/90 hover:text-white disabled:opacity-40 transition-all duration-200"
            >
              <Shuffle className="h-4 w-4" />
              Shuffle
            </button>

            <button
              type="button"
              onClick={() => playableTracks.forEach((t) => addToQueue(t))}
              disabled={playableTracks.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-2 text-sm font-medium text-white/90 hover:text-white disabled:opacity-40 transition-all duration-200"
            >
              <ListPlus className="h-4 w-4" />
              Add to queue
            </button>

            <button
              type="button"
              disabled={playableTracks.length === 0 || findingDeepCut}
              onClick={async () => {
                setFindingDeepCut(true);
                setDeepCutNote(null);
                try {
                  const res = await findDeepCut(playableTracks);
                  if (res.found && res.queue.length > 0) {
                    playList(res.queue, 0, false);
                    setDeepCutNote(
                      `Playing ${res.deep_cut?.title || "a forgotten song"}${res.reason ? ` · ${res.reason.replace(/\s+in your vault\.?$/i, "")}` : ""}`
                    );
                  }
                } catch {
                } finally {
                  setFindingDeepCut(false);
                }
              }}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-2 text-sm font-medium text-white/90 hover:text-white disabled:opacity-40 transition-all duration-200"
            >
              {findingDeepCut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Hidden pick
            </button>

            <Link
              href={`/settings?tab=clean&playlist=${encodeURIComponent(detail.id)}`}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-2 text-sm font-medium text-white/90 hover:text-white transition-all duration-200"
            >
              <CopyMinus className="h-4 w-4" />
              Clean duplicates
            </Link>

            {isOwnedPlaylist && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    openEditPlaylistModal({
                      id: detail.id,
                      title: detail.title,
                      description: detail.description,
                      privacy: detail.privacy,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] backdrop-blur-md px-4 py-2 text-sm font-medium text-white/90 hover:text-white transition-all duration-200"
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-rose-500/15 border border-white/[0.1] hover:border-rose-500/30 backdrop-blur-md px-4 py-2 text-sm font-medium text-rose-400 transition-all duration-200"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {actionError && <p className="text-xs text-rose-400">{actionError}</p>}

      {confirmDeleteOpen && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 backdrop-blur-md px-5 py-3.5 text-xs">
          <span className="text-rose-100">
            Delete <span className="font-semibold text-white">{detail.title}</span> permanently from YouTube Music?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              disabled={deleting}
              className="rounded-full px-3.5 py-1.5 text-[#CCCCCC] hover:text-white transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDeletePlaylist}
              disabled={deleting}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-4 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition-colors"
            >
              {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Track List or Empty State */}
      {playableTracks.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-md p-10 text-center space-y-4">
          <Music2 className="h-8 w-8 text-[#717171] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-white">This playlist has no songs yet</p>
            <p className="text-xs text-[#AAAAAA]">
              Use the Save to playlist icon on any track row or Now Playing sheet to add songs here.
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] backdrop-blur-md p-4 sm:p-5 space-y-2">
          {renderedTracks.map((track, idx) => {
            const setVid = rawTracks[idx]?.set_video_id;
            return (
              <div
                key={`${track.video_id}-${setVid || idx}`}
                draggable={isOwnedPlaylist}
                onDragStart={(e) => {
                  if (!isOwnedPlaylist) return;
                  setDragTrackIdx(idx);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (!isOwnedPlaylist) return;
                  e.preventDefault();
                  if (dragOverTrackIdx !== idx) setDragOverTrackIdx(idx);
                }}
                onDragLeave={() => {
                  if (dragOverTrackIdx === idx) setDragOverTrackIdx(null);
                }}
                onDrop={(e) => {
                  if (!isOwnedPlaylist) return;
                  e.preventDefault();
                  if (dragTrackIdx !== null && dragTrackIdx !== idx) {
                    handleReorderTrack(dragTrackIdx, idx);
                  }
                  setDragTrackIdx(null);
                  setDragOverTrackIdx(null);
                }}
                onDragEnd={() => {
                  setDragTrackIdx(null);
                  setDragOverTrackIdx(null);
                }}
                className={`relative rounded-xl px-2 py-1.5 transition-colors hover:bg-white/[0.04] ${isOwnedPlaylist ? "cursor-grab active:cursor-grabbing" : ""} ${
                  dragTrackIdx === idx ? "opacity-40" : ""
                }`}
              >
                {dragOverTrackIdx === idx && dragTrackIdx !== null && dragTrackIdx !== idx && (
                  <div
                    className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] z-10 ${
                      dragTrackIdx < idx ? "bottom-0" : "top-0"
                    }`}
                  />
                )}
                <YTMTrackRow
                  track={track}
                  index={idx}
                  onPlay={() => playList(playableTracks, idx)}
                  onRemoveFromPlaylist={
                    isOwnedPlaylist && setVid
                      ? () => handleRemoveTrack(track.video_id, setVid)
                      : undefined
                  }
                />
              </div>
            );
          })}
          {(shouldAutoLoadMore || canRevealMore) && (
            <div ref={loadMoreSentinelRef} className="py-3 text-center text-xs text-[#717171]">
              {loadingMore ? "Loading more songs…" : ""}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
