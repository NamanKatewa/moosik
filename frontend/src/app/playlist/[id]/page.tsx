"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ListPlus,
  Loader2,
  MoreVertical,
  Music2,
  Pencil,
  Play,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  deleteLibraryPlaylist,
  getArtworkSrc,
  getBrowsePlaylist,
  PlayerTrackItem,
  removeTracksFromPlaylist,
  YTMPlaylistDetail,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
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
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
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
      <div className="space-y-6 pt-4">
        <div className="flex flex-col sm:flex-row gap-6">
          <div className="h-52 w-52 rounded-lg bg-[#181818] animate-pulse shrink-0" />
          <div className="space-y-3 flex-1 pt-4">
            <div className="h-8 w-64 rounded bg-[#181818] animate-pulse" />
            <div className="h-4 w-40 rounded bg-[#181818] animate-pulse" />
          </div>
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
    album: t.album,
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
      {/* Playlist Hero Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-end gap-6">
        <div className="h-48 w-48 sm:h-56 sm:w-56 shrink-0 overflow-hidden rounded-lg bg-[#181818] shadow-xl">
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

        <div className="min-w-0 flex-1 space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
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

          <div className="flex flex-wrap items-center gap-3 pt-2">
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
              className="inline-flex items-center gap-2 rounded-full border border-white/25 hover:bg-white/10 px-5 py-2 text-sm font-medium text-white disabled:opacity-40 transition-colors"
            >
              <Shuffle className="h-4 w-4" />
              Shuffle
            </button>

            {isOwnedPlaylist && (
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
                className="inline-flex items-center gap-2 rounded-full border border-white/25 hover:bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors"
              >
                <Pencil className="h-4 w-4" />
                Edit
              </button>
            )}

            <div className="relative">
              <button
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Playlist options"
                className="p-2 rounded-full hover:bg-white/10 text-[#AAAAAA] hover:text-white transition-colors"
              >
                <MoreVertical className="h-5 w-5" />
              </button>

              {menuOpen && (
                <div className="absolute left-0 mt-1 w-52 rounded-lg bg-[#212121] border border-white/10 shadow-xl py-1 z-20 text-sm">
                  <button
                    onClick={() => {
                      playableTracks.forEach((t) => addToQueue(t));
                      setMenuOpen(false);
                    }}
                    disabled={playableTracks.length === 0}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-white hover:bg-white/10 disabled:opacity-40"
                  >
                    <ListPlus className="h-4 w-4 text-[#AAAAAA]" />
                    Add all to queue
                  </button>
                  <Link
                    href={`/settings?tab=clean&playlist=${encodeURIComponent(detail.id)}`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-white hover:bg-white/10"
                  >
                    <Sparkles className="h-4 w-4 text-[#AAAAAA]" />
                    Clean duplicates
                  </Link>
                  {isOwnedPlaylist && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          openEditPlaylistModal({
                            id: detail.id,
                            title: detail.title,
                            description: detail.description,
                            privacy: detail.privacy,
                          });
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-white hover:bg-white/10"
                      >
                        <Pencil className="h-4 w-4 text-[#AAAAAA]" />
                        Edit playlist
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setConfirmDeleteOpen(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-rose-400 hover:bg-white/10"
                      >
                        <Trash2 className="h-4 w-4" />
                        Delete playlist
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {actionError && <p className="text-xs text-rose-400">{actionError}</p>}

      {confirmDeleteOpen && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs">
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
        <div className="rounded-xl border border-white/10 bg-[#0F0F0F] p-8 text-center space-y-4">
          <Music2 className="h-8 w-8 text-[#717171] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-white">This playlist has no songs yet</p>
            <p className="text-xs text-[#AAAAAA]">
              Use the Save to playlist icon on any track row or Now Playing sheet to add songs here.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Link
              href="/search"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
              Search songs
            </Link>
            <Link
              href="/settings?tab=studio"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-4 py-2 text-xs font-medium text-white hover:bg-white/10 transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Studio
            </Link>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.06]">
          {renderedTracks.map((track, idx) => {
            const setVid = rawTracks[idx]?.set_video_id;
            return (
              <YTMTrackRow
                key={`${track.video_id}-${setVid || idx}`}
                track={track}
                index={idx}
                onPlay={() => playList(playableTracks, idx)}
                onRemoveFromPlaylist={
                  isOwnedPlaylist && setVid
                    ? () => handleRemoveTrack(track.video_id, setVid)
                    : undefined
                }
              />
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
