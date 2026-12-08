"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, Music2, Plus, Sparkles, X } from "lucide-react";
import {
  addTracksToPlaylist,
  createLibraryPlaylist,
  editLibraryPlaylist,
  getArtworkSrc,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

type PrivacyOption = "PRIVATE" | "UNLISTED" | "PUBLIC";

const PRIVACY_OPTIONS: Array<{ value: PrivacyOption; label: string; hint: string }> = [
  { value: "PRIVATE", label: "Private", hint: "Only you can view" },
  { value: "UNLISTED", label: "Unlisted", hint: "Anyone with the link can view" },
  { value: "PUBLIC", label: "Public", hint: "Anyone can search for and view" },
];

export default function PlaylistModals() {
  const router = useRouter();
  const {
    isYtmAuthed,
    libraryPlaylists,
    newPlaylistModalOpen,
    editPlaylistTarget,
    saveTrackTarget,
    seedTrackForNewPlaylist,
    openNewPlaylistModal,
    closePlaylistModals,
    optimisticAddLibraryPlaylist,
    optimisticUpdateLibraryPlaylist,
    bumpPlaylistMutationVersion,
    refreshSidebarLibrary,
    setNowPlayingOpen,
  } = usePlayer();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [privacy, setPrivacy] = useState<PrivacyOption>("PRIVATE");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [savingToId, setSavingToId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const isFormOpen = newPlaylistModalOpen || Boolean(editPlaylistTarget);
  const isEditMode = Boolean(editPlaylistTarget);
  const anyModalOpen = isFormOpen || Boolean(saveTrackTarget);

  useEffect(() => {
    setErrorMsg(null);
    setSubmitting(false);
    setSavingToId(null);
    setSavedNotice(null);

    if (editPlaylistTarget) {
      setTitle(editPlaylistTarget.title || "");
      setDescription(editPlaylistTarget.description || "");
      const p = (editPlaylistTarget.privacy || "PRIVATE").toUpperCase();
      setPrivacy(p === "PUBLIC" || p === "UNLISTED" ? p : "PRIVATE");
    } else if (newPlaylistModalOpen) {
      setTitle("");
      setDescription("");
      setPrivacy("PRIVATE");
    }
  }, [newPlaylistModalOpen, editPlaylistTarget, saveTrackTarget]);

  useEffect(() => {
    if (!anyModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closePlaylistModals();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [anyModalOpen, closePlaylistModals]);

  if (!anyModalOpen) return null;

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg("Enter a playlist title.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      if (editPlaylistTarget) {
        await editLibraryPlaylist(editPlaylistTarget.id, {
          title: cleanTitle,
          description: description.trim(),
          privacy_status: privacy,
        });
        optimisticUpdateLibraryPlaylist(editPlaylistTarget.id, {
          title: cleanTitle,
          description: description.trim(),
          privacy,
        });
        bumpPlaylistMutationVersion();
        closePlaylistModals();
        void refreshSidebarLibrary();
      } else {
        const seedIds = seedTrackForNewPlaylist?.video_id
          ? [seedTrackForNewPlaylist.video_id]
          : [];
        const created = await createLibraryPlaylist({
          title: cleanTitle,
          description: description.trim(),
          privacy_status: privacy,
          video_ids: seedIds,
        });

        optimisticAddLibraryPlaylist({
          id: created.playlist_id,
          title: cleanTitle,
          description: description.trim() || null,
          track_count: seedIds.length,
          privacy,
          thumbnail_url: seedTrackForNewPlaylist?.artwork_url || null,
        });
        bumpPlaylistMutationVersion();
        closePlaylistModals();
        void refreshSidebarLibrary();

        if (!seedTrackForNewPlaylist) {
          setNowPlayingOpen(false);
          router.push(`/playlist/${encodeURIComponent(created.playlist_id)}`);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Playlist request failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTrackToPlaylist = async (playlistId: string, playlistTitle: string) => {
    if (!saveTrackTarget || savingToId) return;
    setSavingToId(playlistId);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      await addTracksToPlaylist(playlistId, [saveTrackTarget.video_id]);
      const existing = libraryPlaylists.find((p) => p.id === playlistId);
      if (existing) {
        optimisticUpdateLibraryPlaylist(playlistId, {
          track_count: (existing.track_count || 0) + 1,
        });
      }
      bumpPlaylistMutationVersion();
      setSavedNotice(`Saved to ${playlistTitle}`);
      void refreshSidebarLibrary();
      setTimeout(() => {
        closePlaylistModals();
      }, 650);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add track to playlist.");
    } finally {
      setSavingToId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
      onClick={closePlaylistModals}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playlist-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-white/15 bg-[#212121] text-white shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="min-w-0">
            <h2 id="playlist-modal-title" className="text-base font-semibold text-white truncate">
              {isEditMode
                ? "Edit playlist"
                : isFormOpen
                ? "New playlist"
                : "Save to playlist"}
            </h2>
            {!isFormOpen && saveTrackTarget && (
              <p className="mt-0.5 truncate text-xs text-[#AAAAAA]">
                {saveTrackTarget.title} · {saveTrackTarget.artist}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={closePlaylistModals}
            aria-label="Close dialog"
            className="rounded-full p-1.5 text-[#AAAAAA] hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!isYtmAuthed ? (
          <div className="p-6 space-y-4">
            <p className="text-sm text-[#AAAAAA]">
              Connect YouTube Music in Settings to create and manage playlists in your library.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={closePlaylistModals}
                className="rounded-full px-4 py-2 text-xs font-medium text-[#AAAAAA] hover:text-white transition-colors"
              >
                Cancel
              </button>
              <Link
                href="/settings?tab=connections"
                onClick={() => {
                  closePlaylistModals();
                  setNowPlayingOpen(false);
                }}
                className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
              >
                Connect YouTube Music
              </Link>
            </div>
          </div>
        ) : isFormOpen ? (
          <form onSubmit={handleFormSubmit} className="p-6 space-y-4">
            {!isEditMode && seedTrackForNewPlaylist && (
              <div className="flex items-center gap-2.5 rounded-lg bg-[#161616] border border-white/10 px-3 py-2 text-xs">
                <Music2 className="h-4 w-4 text-[#AAAAAA] shrink-0" />
                <span className="truncate text-[#DDDDDD]">
                  Adding <span className="font-medium text-white">{seedTrackForNewPlaylist.title}</span>
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="ytm-playlist-title" className="block text-xs font-medium text-[#AAAAAA]">
                Title
              </label>
              <input
                id="ytm-playlist-title"
                type="text"
                autoFocus
                required
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter playlist title"
                className="w-full rounded-lg border border-white/15 bg-[#121212] px-3.5 py-2.5 text-sm text-white placeholder-[#717171] focus:border-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ytm-playlist-desc" className="block text-xs font-medium text-[#AAAAAA]">
                Description
              </label>
              <textarea
                id="ytm-playlist-desc"
                rows={2}
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add a description (optional)"
                className="w-full resize-none rounded-lg border border-white/15 bg-[#121212] px-3.5 py-2 text-sm text-white placeholder-[#717171] focus:border-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ytm-playlist-privacy" className="block text-xs font-medium text-[#AAAAAA]">
                Privacy
              </label>
              <select
                id="ytm-playlist-privacy"
                value={privacy}
                onChange={(e) => setPrivacy(e.target.value as PrivacyOption)}
                className="w-full rounded-lg border border-white/15 bg-[#121212] px-3.5 py-2.5 text-sm text-white focus:border-white focus:outline-none"
              >
                {PRIVACY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} · {opt.hint}
                  </option>
                ))}
              </select>
            </div>

            {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

            <div className="flex items-center justify-between pt-2">
              {!isEditMode ? (
                <Link
                  href="/settings?tab=studio"
                  onClick={() => {
                    closePlaylistModals();
                    setNowPlayingOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-[#AAAAAA] hover:text-white transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>AI Studio</span>
                </Link>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closePlaylistModals}
                  className="rounded-full px-4 py-2 text-xs font-medium text-[#AAAAAA] hover:bg-white/10 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !title.trim()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-40 transition-colors"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {isEditMode ? "Save" : "Create"}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex flex-col max-h-[70vh]">
            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06] px-2 py-2">
              {libraryPlaylists.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#AAAAAA]">
                  No playlists in your library yet. Create one below.
                </div>
              ) : (
                libraryPlaylists.map((pl) => {
                  const busy = savingToId === pl.id;
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      disabled={Boolean(savingToId)}
                      onClick={() => handleSaveTrackToPlaylist(pl.id, pl.title)}
                      className="w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-white/10 disabled:opacity-60 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 shrink-0 overflow-hidden rounded bg-[#141414] flex items-center justify-center">
                          {pl.thumbnail_url ? (
                            <img
                              src={getArtworkSrc(pl.thumbnail_url, { size: 160 })}
                              alt={pl.title}
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Music2 className="h-4 w-4 text-[#717171]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white">{pl.title}</p>
                          <p className="text-[11px] text-[#AAAAAA]">
                            {pl.track_count} songs · {pl.privacy.toLowerCase()}
                          </p>
                        </div>
                      </div>
                      {busy && <Loader2 className="h-4 w-4 animate-spin text-white shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            {errorMsg && <p className="px-6 pt-2 text-xs text-rose-400">{errorMsg}</p>}
            {savedNotice && (
              <div className="mx-4 mt-2 flex items-center gap-2 rounded-lg bg-emerald-500/15 px-3 py-2 text-xs text-emerald-300">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{savedNotice}</span>
              </div>
            )}

            <div className="border-t border-white/10 p-4 flex items-center justify-between">
              <button
                type="button"
                onClick={() => openNewPlaylistModal(saveTrackTarget)}
                className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New playlist</span>
              </button>
              <button
                type="button"
                onClick={closePlaylistModals}
                className="rounded-full px-4 py-2 text-xs font-medium text-[#AAAAAA] hover:text-white transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
