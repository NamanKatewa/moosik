"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  getAnimatedArtwork,
  getLikedSongs,
  getMusicVideo,
  getPlayerHome,
  getPlayerLyrics,
  getPlayerStreamStatus,
  getPlayerStreamUrl,
  getPlayerVideoUrl,
  getSongRelated,
  getTrackLikeStatus,
  getWatchQueue,
  PlayerAnimatedArtworkResponse,
  PlayerLyricsResponse,
  PlayerMusicVideoResponse,
  PlayerRelatedResponse,
  PlayerTrackItem,
  prefetchPlayerStreams,
  ratePlayerTrack,
  resolvePlayerTrack,
  scrobblePlayerTrack,
  withoutLikedMusicPlaylists,
  YTMPlaylistSummary,
} from "@/lib/api";
import { ensureAudioAnalyser } from "@/lib/audioAnalyser";

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export type RepeatMode = "off" | "all" | "one";
export type PlayEngineMode = "song" | "video";
export type NowPlayingTab = "upnext" | "lyrics" | "related";
export type VideoQuality = 360 | 480 | 720 | 1080;

export interface PlaylistEditTarget {
  id: string;
  title: string;
  description?: string | null;
  privacy: string;
}

interface PersistedPlayerState {
  version?: number;
  savedAt?: number;
  queue?: PlayerTrackItem[];
  currentIndex?: number;
  progress?: number;
  volume?: number;
  isMuted?: boolean;
  shuffle?: boolean;
  repeatMode?: RepeatMode;
  playMode?: PlayEngineMode;
  autoRadio?: boolean;
  nowPlayingOpen?: boolean;
  nowPlayingTab?: NowPlayingTab;
}

interface PlayerContextValue {
  sessionHydrated: boolean;
  queue: PlayerTrackItem[];
  currentIndex: number;
  currentTrack: PlayerTrackItem | null;
  isPlaying: boolean;
  isBuffering: boolean;
  videoBuffering: boolean;
  videoError: string | null;
  videoQuality: VideoQuality;
  resolvingQuery: string | null;
  seekNonce: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  playMode: PlayEngineMode;
  effectiveEngine: "stream" | "embed";
  autoRadio: boolean;
  nowPlayingOpen: boolean;
  nowPlayingTab: NowPlayingTab;
  lyrics: PlayerLyricsResponse | null;
  loadingLyrics: boolean;
  animatedArtwork: PlayerAnimatedArtworkResponse | null;
  musicVideo: PlayerMusicVideoResponse | null;
  loadingMusicVideo: boolean;
  related: PlayerRelatedResponse | null;
  loadingRelated: boolean;
  playbackError: string | null;
  likedIds: Set<string>;
  dislikedIds: Set<string>;
  libraryPlaylists: YTMPlaylistSummary[];
  isYtmAuthed: boolean;
  accountName: string | null;
  accountPhotoUrl: string | null;
  ytHostRef: React.RefObject<HTMLDivElement>;
  audioElement: HTMLAudioElement | null;
  videoRef: React.RefObject<HTMLVideoElement>;
  videoElement: HTMLVideoElement | null;
  bindVideoElement: (el: HTMLVideoElement | null) => void;
  visualizerVideoElement: HTMLVideoElement | null;
  setVisualizerVideoElement: (el: HTMLVideoElement | null) => void;
  newPlaylistModalOpen: boolean;
  editPlaylistTarget: PlaylistEditTarget | null;
  saveTrackTarget: PlayerTrackItem | null;
  seedTrackForNewPlaylist: PlayerTrackItem | null;
  playlistMutationVersion: number;
  openNewPlaylistModal: (seedTrack?: PlayerTrackItem | null) => void;
  openEditPlaylistModal: (playlist: PlaylistEditTarget) => void;
  openSaveToPlaylistModal: (track: PlayerTrackItem) => void;
  closePlaylistModals: () => void;
  optimisticAddLibraryPlaylist: (playlist: YTMPlaylistSummary) => void;
  optimisticUpdateLibraryPlaylist: (playlistId: string, patch: Partial<YTMPlaylistSummary>) => void;
  optimisticRemoveLibraryPlaylist: (playlistId: string) => void;
  bumpPlaylistMutationVersion: () => void;
  refreshSidebarLibrary: () => Promise<void>;
  playTrack: (track: PlayerTrackItem, opts?: { startRadio?: boolean }) => Promise<void>;
  playTrackByQuery: (artist: string, track: string, artworkUrl?: string | null) => Promise<void>;
  playList: (tracks: PlayerTrackItem[], startIndex?: number, shuffleStart?: boolean) => void;
  addToQueue: (track: PlayerTrackItem) => void;
  playNextInQueue: (track: PlayerTrackItem) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;
  jumpToIndex: (index: number) => void;
  startRadioForTrack: (track: PlayerTrackItem) => Promise<void>;
  togglePlay: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  seek: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setPlayMode: (mode: PlayEngineMode) => void;
  setVideoQuality: (q: VideoQuality) => void;
  setVideoBuffering: (val: boolean) => void;
  setVideoError: (err: string | null) => void;
  syncAudioWithVideoReady: () => void;
  pauseAudioForVideoBuffer: () => void;
  recoverAudioFromVideoError: (message: string) => void;
  getPlaybackTimeSec: () => number;
  switchLyricsSource: (sourceKey: string) => Promise<void>;
  setAutoRadio: (val: boolean) => void;
  setNowPlayingOpen: (open: boolean) => void;
  setNowPlayingTab: (tab: NowPlayingTab) => void;
  toggleLike: (videoId: string) => Promise<void>;
  toggleDislike: (videoId: string) => Promise<void>;
  closePlayer: () => void;
}

export interface PlayerProgressContextValue {
  progress: number;
  duration: number;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
const PlayerProgressContext = createContext<PlayerProgressContextValue>({
  progress: 0,
  duration: 0,
});

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error("usePlayer must be used inside PlayerProvider");
  }
  return ctx;
}

export function usePlayerProgress() {
  return useContext(PlayerProgressContext);
}

function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.YT && window.YT.Player) return Promise.resolve();

  return new Promise((resolve) => {
    const existing = document.getElementById("yt-iframe-api-script");
    if (!existing) {
      const tag = document.createElement("script");
      tag.id = "yt-iframe-api-script";
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve();
    };
    const check = setInterval(() => {
      if (window.YT && window.YT.Player) {
        clearInterval(check);
        resolve();
      }
    }, 150);
  });
}

function shouldUpgradeArtwork(current?: string | null, next?: string | null): boolean {
  if (!next) return false;
  if (!current) return true;
  const isCurrentYtThumb = current.includes("i.ytimg.com");
  const isNextGoogleThumb =
    next.includes("googleusercontent.com") || next.includes("yt3.ggpht.com");
  if (isCurrentYtThumb && isNextGoogleThumb) return true;
  if (current.includes("mqdefault.jpg") && !next.includes("mqdefault.jpg")) return true;
  return false;
}

function mergeCanonicalTrack(
  current: PlayerTrackItem,
  canonical?: PlayerTrackItem
): PlayerTrackItem {
  if (!canonical) return current;
  const nextArtwork = shouldUpgradeArtwork(current.artwork_url, canonical.artwork_url)
    ? canonical.artwork_url
    : current.artwork_url;
  const nextDur = current.duration_seconds || canonical.duration_seconds;
  const nextDurText = current.duration_text || canonical.duration_text;
  const nextAlbum = current.album || canonical.album;
  const nextAlbumId = current.album_id || canonical.album_id;
  const nextArtistId = current.artist_id || canonical.artist_id;
  const nextArtists = (current.artists && current.artists.length > 0) ? current.artists : canonical.artists;
  if (
    nextArtwork === current.artwork_url &&
    nextDur === current.duration_seconds &&
    nextDurText === current.duration_text &&
    nextAlbum === current.album &&
    nextAlbumId === current.album_id &&
    nextArtistId === current.artist_id &&
    nextArtists === current.artists
  ) {
    return current;
  }
  return {
    ...current,
    artwork_url: nextArtwork,
    duration_seconds: nextDur,
    duration_text: nextDurText,
    album: nextAlbum,
    album_id: nextAlbumId,
    artist_id: nextArtistId,
    artists: nextArtists,
  };
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [queue, setQueue] = useState<PlayerTrackItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [resolvingQuery, setResolvingQuery] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekNonce, setSeekNonce] = useState(0);
  const progressRef = useRef(0);
  const durationRef = useRef(0);
  const setProgressSafe = useCallback((val: number) => {
    progressRef.current = val;
    setProgress(val);
  }, []);
  const setDurationSafe = useCallback((val: number) => {
    durationRef.current = val;
    setDuration(val);
  }, []);
  const [volume, setVolumeState] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [playMode, setPlayModeState] = useState<PlayEngineMode>("song");
  const [videoQuality, setVideoQualityState] = useState<VideoQuality>(1080);
  const [videoBuffering, setVideoBuffering] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [embedFallbackForVideo, setEmbedFallbackForVideo] = useState<string | null>(null);
  const [autoRadio, setAutoRadio] = useState(true);
  const [nowPlayingOpen, setNowPlayingOpenState] = useState(false);
  const [nowPlayingTab, setNowPlayingTab] = useState<NowPlayingTab>("upnext");
  const [lyrics, setLyrics] = useState<PlayerLyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [animatedArtwork, setAnimatedArtwork] = useState<PlayerAnimatedArtworkResponse | null>(null);
  const [musicVideo, setMusicVideo] = useState<PlayerMusicVideoResponse | null>(null);
  const [loadingMusicVideo, setLoadingMusicVideo] = useState(false);
  const [nextMusicVideoId, setNextMusicVideoId] = useState<string | null>(null);
  const [related, setRelated] = useState<PlayerRelatedResponse | null>(null);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const relatedCacheRef = useRef<Map<string, PlayerRelatedResponse>>(new Map());
  const lyricsBrowseMapRef = useRef<Map<string, string>>(new Map());
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [dislikedIds, setDislikedIds] = useState<Set<string>>(new Set());
  const ratedKnownRef = useRef<Map<string, "LIKE" | "DISLIKE" | "INDIFFERENT">>(new Map());
  const userToggledRatingsRef = useRef<Set<string>>(new Set());

  const [libraryPlaylists, setLibraryPlaylists] = useState<YTMPlaylistSummary[]>([]);
  const [isYtmAuthed, setIsYtmAuthed] = useState(false);
  const [accountName, setAccountName] = useState<string | null>(null);
  const [accountPhotoUrl, setAccountPhotoUrl] = useState<string | null>(null);

  const [newPlaylistModalOpen, setNewPlaylistModalOpen] = useState(false);
  const [editPlaylistTarget, setEditPlaylistTarget] = useState<PlaylistEditTarget | null>(null);
  const [saveTrackTarget, setSaveTrackTarget] = useState<PlayerTrackItem | null>(null);
  const [seedTrackForNewPlaylist, setSeedTrackForNewPlaylist] = useState<PlayerTrackItem | null>(null);
  const [playlistMutationVersion, setPlaylistMutationVersion] = useState(0);

  const openNewPlaylistModal = useCallback((seedTrack?: PlayerTrackItem | null) => {
    setSaveTrackTarget(null);
    setEditPlaylistTarget(null);
    setSeedTrackForNewPlaylist(seedTrack || null);
    setNewPlaylistModalOpen(true);
  }, []);

  const openEditPlaylistModal = useCallback((playlist: PlaylistEditTarget) => {
    setSaveTrackTarget(null);
    setNewPlaylistModalOpen(false);
    setSeedTrackForNewPlaylist(null);
    setEditPlaylistTarget(playlist);
  }, []);

  const openSaveToPlaylistModal = useCallback((track: PlayerTrackItem) => {
    setNewPlaylistModalOpen(false);
    setEditPlaylistTarget(null);
    setSeedTrackForNewPlaylist(null);
    setSaveTrackTarget(track);
  }, []);

  const closePlaylistModals = useCallback(() => {
    setNewPlaylistModalOpen(false);
    setEditPlaylistTarget(null);
    setSaveTrackTarget(null);
    setSeedTrackForNewPlaylist(null);
  }, []);

  const optimisticAddLibraryPlaylist = useCallback((playlist: YTMPlaylistSummary) => {
    setLibraryPlaylists((prev) => [playlist, ...prev.filter((p) => p.id !== playlist.id)]);
  }, []);

  const optimisticUpdateLibraryPlaylist = useCallback(
    (playlistId: string, patch: Partial<YTMPlaylistSummary>) => {
      setLibraryPlaylists((prev) =>
        prev.map((p) => (p.id === playlistId ? { ...p, ...patch } : p))
      );
    },
    []
  );

  const optimisticRemoveLibraryPlaylist = useCallback((playlistId: string) => {
    setLibraryPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
  }, []);

  const bumpPlaylistMutationVersion = useCallback(() => {
    setPlaylistMutationVersion((v) => v + 1);
  }, []);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const bindAudioElement = useCallback((el: HTMLAudioElement | null) => {
    audioRef.current = el;
    setAudioElement(el);
  }, []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [visualizerVideoElement, setVisualizerVideoElement] = useState<HTMLVideoElement | null>(null);
  const bindVideoElement = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoElement(el);
  }, []);
  const pausedForVideoRef = useRef(false);
  const lastVideoResyncAtRef = useRef(0);
  const videoWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setNowPlayingOpen = useCallback((open: boolean) => {
    if (open) {
      ensureAudioAnalyser(audioRef.current);
    }
    setNowPlayingOpenState(open);
  }, []);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytReadyRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const lastLoadedTrackKeyRef = useRef<string>("");

  const activeSecondsRef = useRef(0);
  const scrobbledKeyRef = useRef<string | null>(null);
  const playInstanceRef = useRef(0);
  const hydratedRef = useRef(false);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const restorePendingRef = useRef<{ position: number } | null>(null);
  const radioFetchRef = useRef<Set<string>>(new Set());
  // Actual playback order, so Previous can walk back through shuffled jumps instead of
  // landing on whatever happens to sit at index - 1.
  const playedHistoryRef = useRef<string[]>([]);

  const currentTrack = useMemo(
    () => (currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null),
    [queue, currentIndex]
  );

  const effectiveEngine: "stream" | "embed" = useMemo(() => {
    if (!currentTrack) return "stream";
    if (embedFallbackForVideo === currentTrack.video_id) {
      return "embed";
    }
    return "stream";
  }, [currentTrack, embedFallbackForVideo]);

  const activeMusicVideoId =
    musicVideo?.available && musicVideo.music_video_id ? musicVideo.music_video_id : null;

  const effectiveAudioVideoId = currentTrack
    ? playMode === "video" && activeMusicVideoId
      ? activeMusicVideoId
      : currentTrack.video_id
    : null;

  const syncRatingsFromTracks = useCallback(
    (tracks: PlayerTrackItem[], opts?: { skipUserToggled?: boolean }) => {
      const additionsLike: string[] = [];
      const removalsLike: string[] = [];
      const additionsDislike: string[] = [];
      const removalsDislike: string[] = [];

      for (const t of tracks) {
        const vid = t.video_id;
        const raw = typeof t.like_status === "string" ? t.like_status.toUpperCase() : "";
        if (!vid || (raw !== "LIKE" && raw !== "DISLIKE" && raw !== "INDIFFERENT")) {
          continue;
        }
        if (opts?.skipUserToggled && userToggledRatingsRef.current.has(vid)) {
          continue;
        }
        const status = raw as "LIKE" | "DISLIKE" | "INDIFFERENT";
        ratedKnownRef.current.set(vid, status);
        if (status === "LIKE") {
          additionsLike.push(vid);
          removalsDislike.push(vid);
        } else if (status === "DISLIKE") {
          additionsDislike.push(vid);
          removalsLike.push(vid);
        } else {
          removalsLike.push(vid);
          removalsDislike.push(vid);
        }
      }

      if (additionsLike.length > 0 || removalsLike.length > 0) {
        setLikedIds((prev) => {
          let changed = false;
          for (const id of additionsLike) {
            if (!prev.has(id)) {
              changed = true;
              break;
            }
          }
          if (!changed) {
            for (const id of removalsLike) {
              if (prev.has(id)) {
                changed = true;
                break;
              }
            }
          }
          if (!changed) return prev;
          const next = new Set(prev);
          for (const id of additionsLike) next.add(id);
          for (const id of removalsLike) next.delete(id);
          return next;
        });
      }

      if (additionsDislike.length > 0 || removalsDislike.length > 0) {
        setDislikedIds((prev) => {
          let changed = false;
          for (const id of additionsDislike) {
            if (!prev.has(id)) {
              changed = true;
              break;
            }
          }
          if (!changed) {
            for (const id of removalsDislike) {
              if (prev.has(id)) {
                changed = true;
                break;
              }
            }
          }
          if (!changed) return prev;
          const next = new Set(prev);
          for (const id of additionsDislike) next.add(id);
          for (const id of removalsDislike) next.delete(id);
          return next;
        });
      }
    },
    []
  );

  const syncLikedLibrary = useCallback(async () => {
    try {
      const liked = await getLikedSongs(500);
      syncRatingsFromTracks(
        liked.map((t) => ({ ...t, like_status: t.like_status || "LIKE" })),
        { skipUserToggled: true }
      );
    } catch {
      // Non-critical if user has no liked songs yet or session expired
    }
  }, [syncRatingsFromTracks]);

  const refreshSidebarLibrary = useCallback(async () => {
    try {
      const home = await getPlayerHome(true);
      setIsYtmAuthed(home.is_authenticated);
      setAccountName(home.account_name || null);
      setAccountPhotoUrl(home.account_photo_url || null);
      setLibraryPlaylists(withoutLikedMusicPlaylists(home.library_playlists || []));
      if (home.is_authenticated) {
        void syncLikedLibrary();
      }
    } catch {
      // Backend might be booting
    }
  }, [syncLikedLibrary]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const loadHomeState = (forceRefresh = false) => {
      getPlayerHome(forceRefresh ? { forceRefresh: true } : undefined)
        .then((home) => {
          if (cancelled) return;
          setIsYtmAuthed(home.is_authenticated);
          setAccountName(home.account_name || null);
          setAccountPhotoUrl(home.account_photo_url || null);
          setLibraryPlaylists(withoutLikedMusicPlaylists(home.library_playlists || []));
          if (home.is_authenticated) {
            void syncLikedLibrary();
          }
          // A cold start can answer before the YouTube Music library sync
          // finishes; poll briefly instead of leaving the sidebar empty.
          if (home.is_authenticated && (home.library_playlists || []).length === 0 && attempts < 3) {
            attempts += 1;
            retryTimer = setTimeout(() => loadHomeState(true), 3000);
          }
        })
        .catch(() => {
          if (cancelled) return;
          if (attempts < 4) {
            attempts += 1;
            retryTimer = setTimeout(() => loadHomeState(true), 2000);
          }
        });
    };

    loadHomeState();

    try {
      const savedVol = localStorage.getItem("moosik_player_vol");
      if (savedVol !== null) {
        const parsed = Number(savedVol);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          setVolumeState(parsed);
        }
      }
      const savedQuality = localStorage.getItem("moosik_video_quality");
      if (savedQuality) {
        const q = Number(savedQuality);
        if (q === 360 || q === 480 || q === 720 || q === 1080) {
          setVideoQualityState(q);
        }
      }
    } catch {
      // Ignore storage errors
    }
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [syncLikedLibrary]);

  // Restore the last listening session (queue, track, position, modes) from disk.
  // Playback always comes back paused; the saved position is applied once media is ready.
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      let saved: Partial<PersistedPlayerState> | null = null;
      try {
        const fromDesktop = await window.moosik?.getPlayerState?.();
        if (fromDesktop && typeof fromDesktop === "object") {
          saved = fromDesktop as Partial<PersistedPlayerState>;
        }
      } catch {
        // Fall through to localStorage
      }
      if (!saved) {
        try {
          const raw = localStorage.getItem("moosik_player_session");
          if (raw) saved = JSON.parse(raw);
        } catch {}
      }
      if (cancelled) return;

      if (saved) {
        const restoredQueue = Array.isArray(saved.queue)
          ? saved.queue.filter(
              (track): track is PlayerTrackItem =>
                Boolean(track && typeof track === "object" && typeof track.video_id === "string")
            )
          : [];
        const rawIndex = Number(saved.currentIndex);
        const restoredIndex = restoredQueue.length
          ? Math.min(Math.max(Number.isFinite(rawIndex) ? Math.trunc(rawIndex) : 0, 0), restoredQueue.length - 1)
          : -1;
        const savedPosition = Number(saved.progress);

        if (restoredQueue.length > 0 && restoredIndex >= 0) {
          const pendingPosition = Number.isFinite(savedPosition) && savedPosition > 0 ? savedPosition : 0;
          setQueue(restoredQueue);
          setCurrentIndex(restoredIndex);
          setProgressSafe(pendingPosition);
          restorePendingRef.current = { position: pendingPosition };
        }
        if (Number.isFinite(Number(saved.volume))) {
          setVolumeState(Math.max(0, Math.min(1, Number(saved.volume))));
        }
        if (typeof saved.isMuted === "boolean") setIsMuted(saved.isMuted);
        if (typeof saved.shuffle === "boolean") setShuffle(saved.shuffle);
        if (saved.repeatMode === "off" || saved.repeatMode === "all" || saved.repeatMode === "one") {
          setRepeatMode(saved.repeatMode);
        }
        if (saved.playMode === "song" || saved.playMode === "video") {
          setPlayModeState(saved.playMode);
        }
        if (typeof saved.autoRadio === "boolean") setAutoRadio(saved.autoRadio);
        if (typeof saved.nowPlayingOpen === "boolean") setNowPlayingOpenState(saved.nowPlayingOpen);
        if (saved.nowPlayingTab === "upnext" || saved.nowPlayingTab === "lyrics" || saved.nowPlayingTab === "related") {
          setNowPlayingTab(saved.nowPlayingTab);
        }
      }
      hydratedRef.current = true;
      setSessionHydrated(true);
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [setProgressSafe]);

  // Keep audio volume synced
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        if (isMuted) {
          ytPlayerRef.current.mute();
        } else {
          ytPlayerRef.current.unMute();
          ytPlayerRef.current.setVolume(Math.round(volume * 100));
        }
      } catch {
        // Ignore YT player readiness race
      }
    }
  }, [volume, isMuted]);

  const nextTrackRef = useRef<() => void>(() => {});

  const rememberPlayedTrack = useCallback(() => {
    if (!currentTrack) return;
    const history = playedHistoryRef.current;
    if (history[history.length - 1] !== currentTrack.video_id) {
      history.push(currentTrack.video_id);
      if (history.length > 100) history.shift();
    }
  }, [currentTrack]);

  const updateTrackWithTransition = useCallback((update: () => void) => {
    if (typeof document === "undefined") {
      update();
      return;
    }

    const viewTransitionDocument = document as Document & {
      startViewTransition?: (callback: () => void) => {
        finished: Promise<void>;
        ready?: Promise<void>;
      };
    };
    if (
      document.visibilityState !== "visible" ||
      !viewTransitionDocument.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      update();
      return;
    }

    let updateApplied = false;
    try {
      const transition = viewTransitionDocument.startViewTransition(() => {
        updateApplied = true;
        flushSync(update);
      });
      // `ready` rejects with InvalidStateError when the document is hidden
      // (minimized window, background tab, Electron window closed to tray).
      // Both promises need a handler: the callback still runs, so the update
      // itself is never lost.
      void transition.finished.catch(() => {});
      void transition.ready?.catch(() => {});
    } catch {
      if (!updateApplied) update();
    }
  }, []);

  const nextTrack = useCallback(() => {
    if (queue.length === 0) return;
    restorePendingRef.current = null;

    if (repeatMode === "one") {
      if (effectiveEngine === "stream" && audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
        if (videoRef.current && videoRef.current.readyState >= 1) {
          videoRef.current.currentTime = 0;
          if (playMode === "video") videoRef.current.play().catch(() => {});
        }
      } else if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.seekTo(0, true);
        ytPlayerRef.current.playVideo();
      }
      setProgressSafe(0);
      setSeekNonce((n) => n + 1);
      activeSecondsRef.current = 0;
      playInstanceRef.current += 1;
      scrobbledKeyRef.current = null;
      return;
    }

    rememberPlayedTrack();

    if (shuffle && queue.length > 1) {
      let rand = Math.floor(Math.random() * queue.length);
      if (rand === currentIndex) {
        rand = (currentIndex + 1) % queue.length;
      }
      updateTrackWithTransition(() => setCurrentIndex(rand));
      return;
    }

    if (currentIndex + 1 < queue.length) {
      updateTrackWithTransition(() => setCurrentIndex(currentIndex + 1));
    } else if (repeatMode === "all" && queue.length > 0) {
      updateTrackWithTransition(() => setCurrentIndex(0));
    } else if (autoRadio && currentTrack) {
      // Fetch Up Next radio if queue ended naturally
      getWatchQueue(currentTrack.video_id, 20)
        .then((wp) => {
          const existingIds = new Set(queue.map((t) => t.video_id));
          const additions = wp.tracks.filter((t) => !existingIds.has(t.video_id));
          if (additions.length > 0) {
            updateTrackWithTransition(() => {
              setQueue((prev) => [...prev, ...additions]);
              setCurrentIndex(queue.length);
            });
          } else {
            setIsPlaying(false);
          }
        })
        .catch(() => setIsPlaying(false));
    } else {
      setIsPlaying(false);
    }
  }, [queue, currentIndex, repeatMode, shuffle, autoRadio, currentTrack, effectiveEngine, playMode, setProgressSafe, rememberPlayedTrack, updateTrackWithTransition]);

  useEffect(() => {
    nextTrackRef.current = nextTrack;
  }, [nextTrack]);

  const prevTrack = useCallback(() => {
    restorePendingRef.current = null;
    if (progressRef.current > 4) {
      if (effectiveEngine === "stream" && audioRef.current) {
        audioRef.current.currentTime = 0;
        if (videoRef.current && videoRef.current.readyState >= 1) {
          videoRef.current.currentTime = 0;
        }
      } else if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.seekTo(0, true);
      }
      setProgressSafe(0);
      setSeekNonce((n) => n + 1);
      return;
    }

    if (shuffle) {
      const history = playedHistoryRef.current;
      while (history.length > 0) {
        const previousId = history.pop();
        if (!previousId) continue;
        const idx = queue.findIndex((t) => t.video_id === previousId);
        if (idx >= 0 && idx !== currentIndex) {
          updateTrackWithTransition(() => setCurrentIndex(idx));
          return;
        }
      }
    }

    if (currentIndex > 0) {
      updateTrackWithTransition(() => setCurrentIndex(currentIndex - 1));
    } else if (repeatMode === "all" && queue.length > 0) {
      updateTrackWithTransition(() => setCurrentIndex(queue.length - 1));
    }
  }, [currentIndex, repeatMode, queue, shuffle, effectiveEngine, setProgressSafe, updateTrackWithTransition]);

  // Resolve current audio and the next two queue streams before the browser needs them.
  useEffect(() => {
    if (currentIndex < 0 || queue.length === 0) return;
    const upcoming = queue
      .slice(currentIndex, currentIndex + 3)
      .map((t, offset) => offset === 0 && playMode === "video" && activeMusicVideoId
        ? activeMusicVideoId
        : t.video_id);
    prefetchPlayerStreams(upcoming, {
      videoIds: playMode === "video" && activeMusicVideoId ? [activeMusicVideoId] : [],
      quality: videoQuality,
    });
  }, [currentIndex, queue, playMode, activeMusicVideoId, videoQuality]);

  // Warm the next track's player content while the current track is playing.
  useEffect(() => {
    if (currentIndex < 0 || queue.length === 0) return;
    const nextTrack = queue[currentIndex + 1];
    if (!nextTrack) return;
    const timer = setTimeout(() => {
      getPlayerLyrics(nextTrack.video_id, {
        browseId: lyricsBrowseMapRef.current.get(nextTrack.video_id) || null,
        title: nextTrack.title,
        artist: nextTrack.artist,
        durationSeconds: nextTrack.duration_seconds,
      }).catch(() => {});
      getAnimatedArtwork(nextTrack.video_id, {
        title: nextTrack.title,
        artist: nextTrack.artist,
        album: nextTrack.album,
        durationSeconds: nextTrack.duration_seconds,
      }).catch(() => {});
      getMusicVideo(nextTrack.video_id, {
        title: nextTrack.title,
        artist: nextTrack.artist,
        durationSeconds: nextTrack.duration_seconds,
      }).catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [currentIndex, queue]);

  // In video mode, resolve the next official video's audio and video URLs early.
  useEffect(() => {
    if (playMode !== "video" || currentIndex < 0) {
      setNextMusicVideoId(null);
      return;
    }
    const nextTrack = queue[currentIndex + 1];
    if (!nextTrack) {
      setNextMusicVideoId(null);
      return;
    }
    let cancelled = false;
    getMusicVideo(nextTrack.video_id, {
      title: nextTrack.title,
      artist: nextTrack.artist,
      durationSeconds: nextTrack.duration_seconds,
    })
      .then((result) => {
        if (cancelled || !result.available || !result.music_video_id) {
          if (!cancelled) setNextMusicVideoId(null);
          return;
        }
        setNextMusicVideoId(result.music_video_id);
        return prefetchPlayerStreams([result.music_video_id], {
          videoIds: [result.music_video_id],
          quality: videoQuality,
        });
      })
      .catch(() => {
        if (!cancelled) setNextMusicVideoId(null);
      });
    return () => { cancelled = true; };
  }, [currentIndex, queue, playMode, videoQuality]);

  // Reset track-specific display state when the current track changes.
  useEffect(() => {
    if (!currentTrack) {
      setLyrics(null);
      setAnimatedArtwork(null);
      setMusicVideo(null);
      setLoadingMusicVideo(false);
      setRelated(null);
      setLoadingRelated(false);
      setProgressSafe(0);
      setDurationSafe(0);
      setSeekNonce((n) => n + 1);
      setVideoError(null);
      setVideoBuffering(false);
      pausedForVideoRef.current = false;
      return;
    }

    playInstanceRef.current += 1;
    activeSecondsRef.current = 0;
    scrobbledKeyRef.current = null;
    setPlaybackError(null);
    setVideoError(null);
    setVideoBuffering(false);
    pausedForVideoRef.current = false;
    pendingSeekRef.current = null;
    setProgressSafe(0);
    setDurationSafe(currentTrack.duration_seconds || 0);
    setSeekNonce((n) => n + 1);

    const cachedRelated = relatedCacheRef.current.get(currentTrack.video_id) || null;
    setRelated(cachedRelated);
    // Lyrics are fetched by the effect below; don't clear them here or
    // that effect will double-run and can leave loadingLyrics stuck true.
    setAnimatedArtwork(null);
    setMusicVideo(null);
    setLoadingMusicVideo(false);
  }, [currentTrack?.video_id, currentIndex, setProgressSafe, setDurationSafe]);

  // Load optional player metadata only while its feature is visible or requested.
  useEffect(() => {
    const track = currentTrack;
    if (!track) {
      setLoadingLyrics(false);
      return;
    }
    if (lyrics?.video_id === track.video_id) {
      setLoadingLyrics(false);
      return;
    }
    let cancelled = false;
    setLoadingLyrics(true);
    getPlayerLyrics(track.video_id, {
      browseId: lyricsBrowseMapRef.current.get(track.video_id) || null,
      title: track.title,
      artist: track.artist,
      durationSeconds: track.duration_seconds,
    })
      .then((res) => { if (!cancelled) setLyrics(res); })
      .catch(() => { if (!cancelled) setLyrics(null); })
      .finally(() => { if (!cancelled) setLoadingLyrics(false); });
    return () => { cancelled = true; };
  }, [currentTrack?.video_id, lyrics?.video_id]);

  // Poll while background Demucs + stable-ts auto-sync is running and hot-swap when ready.
  useEffect(() => {
    const track = currentTrack;
    if (!track || !lyrics || lyrics.video_id !== track.video_id) return;
    if (lyrics.auto_sync_status !== "syncing") return;
    let cancelled = false;
    const timer = setInterval(() => {
      getPlayerLyrics(track.video_id, {
        browseId: lyricsBrowseMapRef.current.get(track.video_id) || null,
        title: track.title,
        artist: track.artist,
        durationSeconds: track.duration_seconds,
        bypassCache: true,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.auto_sync_status !== "syncing") {
            setLyrics(res);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [currentTrack?.video_id, lyrics?.video_id, lyrics?.auto_sync_status]);

  useEffect(() => {
    const track = currentTrack;
    if (!track || animatedArtwork) return;
    let cancelled = false;
    getAnimatedArtwork(track.video_id, {
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationSeconds: track.duration_seconds,
    })
      .then((res) => { if (!cancelled) setAnimatedArtwork(res); })
      .catch(() => { if (!cancelled) setAnimatedArtwork(null); });
    return () => { cancelled = true; };
  }, [currentTrack, animatedArtwork]);

  useEffect(() => {
    const track = currentTrack;
    if (!track || musicVideo?.video_id === track.video_id) return;
    let cancelled = false;
    setLoadingMusicVideo(true);
    getMusicVideo(track.video_id, {
      title: track.title,
      artist: track.artist,
      durationSeconds: track.duration_seconds,
    })
      .then((res) => {
        if (cancelled) return;
        setMusicVideo(res);
        if (!res.available) setPlayModeState((prev) => (prev === "video" ? "song" : prev));
      })
      .catch(() => {
        if (cancelled) return;
        setMusicVideo({ video_id: track.video_id, available: false });
        setPlayModeState((prev) => (prev === "video" ? "song" : prev));
      })
      .finally(() => { if (!cancelled) setLoadingMusicVideo(false); });
    return () => { cancelled = true; };
  }, [currentTrack, musicVideo?.video_id]);

  // Ensure current track's like/dislike status is synced with YTM even for songs past initial liked slice
  useEffect(() => {
    const vid = currentTrack?.video_id;
    if (!vid) return;
    if (currentTrack.like_status) {
      syncRatingsFromTracks([currentTrack], { skipUserToggled: true });
    }
    if (!isYtmAuthed || ratedKnownRef.current.has(vid)) return;

    let cancelled = false;
    getTrackLikeStatus(vid)
      .then((res) => {
        if (cancelled || !res.like_status) return;
        syncRatingsFromTracks(
          [{ ...currentTrack, video_id: res.video_id || vid, like_status: res.like_status }],
          { skipUserToggled: true }
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentTrack, isYtmAuthed, syncRatingsFromTracks]);

  // Warm genuine YouTube Music Related sections so the Related tab is ready on open.
  useEffect(() => {
    const vid = currentTrack?.video_id;
    if (!vid) return;

    const cached = relatedCacheRef.current.get(vid);
    if (cached) {
      setRelated(cached);
      setLoadingRelated(false);
      return;
    }

    let cancelled = false;
    setLoadingRelated(true);
    getSongRelated(vid)
      .then((res) => {
        if (cancelled) return;
        relatedCacheRef.current.set(vid, res);
        setRelated(res);
      })
      .catch(() => {
        if (!cancelled) {
          setRelated({ video_id: vid, sections: [] });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRelated(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.video_id]);

  // Upgrade low-res or missing cover art (e.g., from local history quick picks) via YTM watch metadata
  useEffect(() => {
    const vid = currentTrack?.video_id;
    if (!vid) return;
    const art = currentTrack.artwork_url;
    if (art && !art.includes("i.ytimg.com")) return;

    let cancelled = false;
    getWatchQueue(vid, 2)
      .then((wp) => {
        if (cancelled) return;
        if (wp.lyrics_browse_id) {
          lyricsBrowseMapRef.current.set(vid, wp.lyrics_browse_id);
        }
        const canonical = wp.tracks.find((t) => t.video_id === vid);
        if (!canonical) return;
        setQueue((prev) =>
          prev.map((item) => (item.video_id === vid ? mergeCanonicalTrack(item, canonical) : item))
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.video_id, currentTrack?.artwork_url]);

  // Load audio or YouTube IFrame when track or engine changes
  useEffect(() => {
    if (!currentTrack) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
      }
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.stopVideo();
        } catch {}
      }
      return;
    }

    const trackKey = `${currentTrack.video_id}:${currentIndex}`;
    const isSameTrackReload = lastLoadedTrackKeyRef.current === trackKey;
    lastLoadedTrackKeyRef.current = trackKey;

    const currentPos = getPlaybackTimeSec();
    const seekTarget =
      pendingSeekRef.current ?? (isSameTrackReload && currentPos > 0 ? currentPos : null);
    // Keep the target in a ref during reload so timeupdate(0) from audio.load()
    // doesn't erase the resume position (e.g. when switching song <-> video).
    if (isSameTrackReload && seekTarget !== null && seekTarget > 0 && !restorePendingRef.current) {
      pendingSeekRef.current = seekTarget;
    } else if (!restorePendingRef.current) {
      pendingSeekRef.current = null;
    }
    // Don't clear pendingSeekRef here: getPlaybackTimeSec uses it during the
    // reload gap so lyrics don't jump to 0. It's cleared once applied below.

    if (effectiveEngine === "stream") {
      // Stop embed player if it was active
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }

      const audio = audioRef.current;
      if (!audio) return;

      const mediaVideoId = effectiveAudioVideoId || currentTrack.video_id;
      const streamUrl = getPlayerStreamUrl(mediaVideoId);
      setIsBuffering(true);
      audio.src = streamUrl;
      audio.volume = isMuted ? 0 : volume;
      audio.load();

      const onCanPlay = () => {
        const restore = restorePendingRef.current;
        if (restore) {
          pendingSeekRef.current = null;
          const target = audio.duration > 0
            ? Math.min(restore.position, Math.max(0, audio.duration - 1))
            : restore.position;
          if (target > 0) {
            audio.currentTime = target;
            setProgressSafe(target);
          }
          audio.pause();
          setIsBuffering(false);
          setVideoBuffering(false);
          setIsPlaying(false);
          return;
        }
        const resumeTarget = seekTarget !== null && seekTarget > 0
          ? seekTarget
          : (progressRef.current > 0 ? progressRef.current : 0);
        pendingSeekRef.current = null;
        if (resumeTarget > 0) {
          audio.currentTime = resumeTarget;
        }
        if (playMode === "video") {
          const video = videoRef.current;
          if (!video || video.readyState < 3) {
            pausedForVideoRef.current = true;
            setVideoBuffering(true);
            setIsBuffering(false);
            return;
          }
        }
        pausedForVideoRef.current = false;
        setVideoBuffering(false);
        setIsBuffering(false);
        audio
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      };

      audio.addEventListener("canplay", onCanPlay, { once: true });
      return () => {
        audio.removeEventListener("canplay", onCanPlay);
      };
    } else {
      // Embed mode (Video toggle or fallback)
      const mediaVideoId = effectiveAudioVideoId || currentTrack.video_id;
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setIsBuffering(true);

      let cancelled = false;
      loadYouTubeIframeApi().then(() => {
        if (cancelled || !ytHostRef.current) return;

        if (!ytPlayerRef.current) {
          ytReadyRef.current = false;
          ytPlayerRef.current = new window.YT.Player(ytHostRef.current, {
            videoId: mediaVideoId,
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: 1,
              controls: 1,
              rel: 0,
              modestbranding: 1,
              playsinline: 1,
            },
            events: {
              onReady: (ev: any) => {
                ytReadyRef.current = true;
                if (isMuted) ev.target.mute();
                else ev.target.setVolume(Math.round(volume * 100));
                const restore = restorePendingRef.current;
                if (restore) {
                  pendingSeekRef.current = null;
                  if (restore.position > 0) {
                    ev.target.seekTo(restore.position, true);
                    setProgressSafe(restore.position);
                  }
                  ev.target.pauseVideo();
                  setIsBuffering(false);
                  setIsPlaying(false);
                  return;
                }
                const resumeTarget = seekTarget !== null && seekTarget > 0
                  ? seekTarget
                  : (progressRef.current > 0 ? progressRef.current : 0);
                pendingSeekRef.current = null;
                if (resumeTarget > 0) {
                  ev.target.seekTo(resumeTarget, true);
                }
                ev.target.playVideo();
                setIsBuffering(false);
                setIsPlaying(true);
              },
              onStateChange: (ev: any) => {
                const state = ev.data;
                if (state === window.YT.PlayerState.PLAYING) {
                  setIsPlaying(true);
                  setIsBuffering(false);
                  const d = ev.target.getDuration();
                  if (d > 0) setDurationSafe(d);
                } else if (state === window.YT.PlayerState.PAUSED) {
                  setIsPlaying(false);
                } else if (state === window.YT.PlayerState.BUFFERING) {
                  setIsBuffering(true);
                } else if (state === window.YT.PlayerState.ENDED) {
                  nextTrackRef.current();
                }
              },
              onError: () => {
                if (cancelled) return;
                setIsBuffering(false);
                setPlaybackError("Track unavailable for playback.");
                void getPlayerStreamStatus(mediaVideoId).then((status) => {
                  if (!cancelled && status && !status.ok && status.message) {
                    setPlaybackError(status.message);
                  }
                });
              },
            },
          });
        } else if (ytReadyRef.current) {
          try {
            const restore = restorePendingRef.current;
            ytPlayerRef.current.loadVideoById({
              videoId: mediaVideoId,
              startSeconds: restore ? restore.position : (seekTarget || progressRef.current || 0),
            });
            if (restore) {
              ytPlayerRef.current.pauseVideo();
              setIsPlaying(false);
            } else {
              setIsPlaying(true);
            }
          } catch {
            // Re-init if stale
          }
        }
      });

      return () => {
        cancelled = true;
      };
    }
  }, [currentTrack?.video_id, currentIndex, effectiveEngine, effectiveAudioVideoId, playMode]);

  // Poll YouTube embed progress when in embed mode
  useEffect(() => {
    if (effectiveEngine !== "embed" || !isPlaying) return;
    const id = setInterval(() => {
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          const cur = ytPlayerRef.current.getCurrentTime();
          const dur = ytPlayerRef.current.getDuration();
          if (typeof cur === "number") setProgressSafe(cur);
          if (typeof dur === "number" && dur > 0) setDurationSafe(dur);
        } catch {}
      }
    }, 500);
    return () => clearInterval(id);
  }, [effectiveEngine, isPlaying, setProgressSafe, setDurationSafe]);

  // Active listen-time counter -> scrobble to moosik.db after 30s real playback
  useEffect(() => {
    if (!currentTrack || !isPlaying || isBuffering) return;
    const key = `${playInstanceRef.current}:${currentTrack.video_id}`;

    const timer = setInterval(() => {
      activeSecondsRef.current += 1;
      if (activeSecondsRef.current >= 30 && scrobbledKeyRef.current !== key) {
        scrobbledKeyRef.current = key;
        const durMs = Math.round((durationRef.current || currentTrack.duration_seconds || 210) * 1000);
        scrobblePlayerTrack({
          video_id: currentTrack.video_id,
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album || null,
          duration_ms: durMs,
          played_ms: activeSecondsRef.current * 1000,
        }).catch(() => {});
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [currentTrack, isPlaying, isBuffering]);

  // MediaSession OS controls
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || "moosik",
        artwork: currentTrack.artwork_url
          ? [{ src: currentTrack.artwork_url, sizes: "512x512", type: "image/jpeg" }]
          : [],
      });
      navigator.mediaSession.setActionHandler("play", () => {
        if (effectiveEngine === "stream") {
          audioRef.current?.play().catch(() => {});
          if (playMode === "video" && videoRef.current && videoRef.current.readyState >= 1) {
            videoRef.current.play().catch(() => {});
          }
        } else {
          ytPlayerRef.current?.playVideo();
        }
        setIsPlaying(true);
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        if (effectiveEngine === "stream") {
          audioRef.current?.pause();
          videoRef.current?.pause();
        } else {
          ytPlayerRef.current?.pauseVideo();
        }
        setIsPlaying(false);
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => nextTrackRef.current());
      navigator.mediaSession.setActionHandler("previoustrack", () => prevTrack());
    } catch {
      // Ignore MediaSession errors in unsupported contexts
    }
  }, [currentTrack, effectiveEngine, playMode, prevTrack]);

  // Keep muted <video> element aligned with master <audio> element during Video mode
  useEffect(() => {
    if (effectiveEngine !== "stream" || playMode !== "video" || !activeMusicVideoId) {
      if (videoWaitTimerRef.current) {
        clearTimeout(videoWaitTimerRef.current);
        videoWaitTimerRef.current = null;
      }
      if (pausedForVideoRef.current) {
        pausedForVideoRef.current = false;
        setVideoBuffering(false);
        audioRef.current?.play().catch(() => {});
      }
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
      return;
    }

    const syncInterval = setInterval(() => {
      const audio = audioRef.current;
      const video = videoRef.current;
      if (!audio || !video || videoError || video.readyState < 2 || video.seeking) return;

      if (!audio.paused && !pausedForVideoRef.current) {
        const drift = Math.abs(video.currentTime - audio.currentTime);
        const nowMs = Date.now();
        if (drift > 0.6 && video.readyState >= 3 && nowMs - lastVideoResyncAtRef.current > 1200) {
          lastVideoResyncAtRef.current = nowMs;
          video.currentTime = audio.currentTime;
        }
        if (video.paused && !videoBuffering) {
          video.play().catch(() => {});
        }
      } else if (audio.paused && !video.paused) {
        video.pause();
      }
    }, 350);

    return () => clearInterval(syncInterval);
  }, [effectiveEngine, playMode, activeMusicVideoId, videoError, videoBuffering]);

  const pauseAudioForVideoBuffer = useCallback(() => {
    if (effectiveEngine !== "stream" || playMode !== "video" || !activeMusicVideoId) return;
    setVideoBuffering(true);
    // Give the video a short grace window to catch up before pausing audio.
    // This avoids audible stalls on brief "waiting" blips.
    if (videoWaitTimerRef.current) return;
    videoWaitTimerRef.current = setTimeout(() => {
      videoWaitTimerRef.current = null;
      const audio = audioRef.current;
      const video = videoRef.current;
      if (!audio || !video) return;
      if (video.readyState >= 3) {
        setVideoBuffering(false);
        return;
      }
      if (!audio.paused) {
        pausedForVideoRef.current = true;
        audio.pause();
      }
    }, 450);
  }, [effectiveEngine, playMode, activeMusicVideoId]);

  const recoverAudioFromVideoError = useCallback((message: string) => {
    if (videoWaitTimerRef.current) {
      clearTimeout(videoWaitTimerRef.current);
      videoWaitTimerRef.current = null;
    }
    setVideoError(message);
    setVideoBuffering(false);
    // If this video's stream is unusable, hide the Video option for the current track.
    setMusicVideo((prev) => (prev ? { ...prev, available: false } : prev));
    setPlayModeState("song");
    if (pausedForVideoRef.current) {
      pausedForVideoRef.current = false;
      audioRef.current?.play().catch(() => {});
    }
  }, []);

  const syncAudioWithVideoReady = useCallback(() => {
    const audio = audioRef.current;
    const video = videoRef.current;
    if (!audio || !video) return;
    if (videoWaitTimerRef.current) {
      clearTimeout(videoWaitTimerRef.current);
      videoWaitTimerRef.current = null;
    }

    if (pausedForVideoRef.current && video.readyState < 3) {
      setVideoBuffering(true);
      return;
    }
    setVideoBuffering(false);
    setVideoError(null);

    if (Math.abs(video.currentTime - audio.currentTime) > 0.25) {
      video.currentTime = audio.currentTime;
    }

    if (pausedForVideoRef.current) {
      pausedForVideoRef.current = false;
      video.play()
        .then(() => audio.play())
        .then(() => setIsPlaying(true))
        .catch(() => {
          pausedForVideoRef.current = true;
          setVideoBuffering(true);
        });
    } else if (isPlaying && !audio.paused) {
      video.play().catch(() => {});
    }
  }, [isPlaying]);

  const getPlaybackTimeSec = useCallback(() => {
    // Before restored media loads, audio.currentTime is still 0. Keep reporting the saved
    // position so the first autosave cannot overwrite it with 0.
    if (restorePendingRef.current) return restorePendingRef.current.position;
    // During a mode-switch reload, audio.currentTime resets to 0 until canplay seeks
    // to the saved position. Keep reporting the target so lyrics don't jump to the start.
    if (pendingSeekRef.current !== null) return pendingSeekRef.current;
    if (effectiveEngine === "stream" && audioRef.current) {
      const t = audioRef.current.currentTime;
      if (typeof t === "number" && t > 0) return t;
      return progressRef.current || 0;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && t > 0) return t;
      } catch {}
    }
    return progressRef.current;
  }, [effectiveEngine]);

  // Persist the active session so closing the app or installing an update never loses it.
  const persistSession = useCallback(() => {
    if (!hydratedRef.current) return;
    const payload: PersistedPlayerState = {
      version: 1,
      savedAt: Date.now(),
      queue,
      currentIndex,
      progress: getPlaybackTimeSec(),
      volume,
      isMuted,
      shuffle,
      repeatMode,
      playMode,
      autoRadio,
      nowPlayingOpen,
      nowPlayingTab,
    };
    try {
      localStorage.setItem("moosik_player_session", JSON.stringify(payload));
    } catch {}
    try {
      const saving = window.moosik?.savePlayerState?.(payload);
      if (saving && typeof saving.catch === "function") saving.catch(() => {});
    } catch {}
  }, [
    queue,
    currentIndex,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    playMode,
    autoRadio,
    nowPlayingOpen,
    nowPlayingTab,
    getPlaybackTimeSec,
  ]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const timer = setTimeout(persistSession, 600);
    return () => clearTimeout(timer);
  }, [persistSession, isPlaying]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(persistSession, 3000);
    return () => clearInterval(timer);
  }, [isPlaying, persistSession]);

  useEffect(() => {
    const flush = () => persistSession();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") persistSession();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [persistSession]);

  const switchLyricsSource = useCallback(
    async (sourceKey: string) => {
      if (!currentTrack) return;
      setLoadingLyrics(true);
      try {
        const res = await getPlayerLyrics(currentTrack.video_id, {
          browseId: lyricsBrowseMapRef.current.get(currentTrack.video_id) || null,
          title: currentTrack.title,
          artist: currentTrack.artist,
          durationSeconds: currentTrack.duration_seconds,
          source: sourceKey,
        });
        setLyrics(res);
      } catch {
        // Keep existing lyrics if source switch fails
      } finally {
        setLoadingLyrics(false);
      }
    },
    [currentTrack]
  );

  const togglePlay = useCallback(() => {
    if (!currentTrack) return;
    restorePendingRef.current = null;
    if (effectiveEngine === "stream") {
      const audio = audioRef.current;
      const video = videoRef.current;
      if (!audio) return;
      if (isPlaying) {
        pausedForVideoRef.current = false;
        audio.pause();
        video?.pause();
        setIsPlaying(false);
      } else {
        if (playMode === "video" && (!video || video.readyState < 3)) {
          pausedForVideoRef.current = true;
          setVideoBuffering(true);
          return;
        }
        ensureAudioAnalyser(audio);
        audio
          .play()
          .then(() => {
            setIsPlaying(true);
            if (playMode === "video" && video && video.readyState >= 1) {
              if (Math.abs(video.currentTime - audio.currentTime) > 0.3) {
                video.currentTime = audio.currentTime;
              }
              video.play().catch(() => {});
            }
          })
          .catch(() => {});
      }
    } else if (ytPlayerRef.current && ytReadyRef.current) {
      if (isPlaying) {
        ytPlayerRef.current.pauseVideo();
        setIsPlaying(false);
      } else {
        ytPlayerRef.current.playVideo();
        setIsPlaying(true);
      }
    }
  }, [currentTrack, effectiveEngine, isPlaying, playMode]);

  const seek = useCallback(
    (seconds: number) => {
      restorePendingRef.current = null;
      const dur = durationRef.current;
      const clamped = Math.max(0, Math.min(seconds, dur || seconds));
      setProgressSafe(clamped);
      setSeekNonce((n) => n + 1);
      if (effectiveEngine === "stream" && audioRef.current) {
        audioRef.current.currentTime = clamped;
        if (videoRef.current && videoRef.current.readyState >= 1) {
          videoRef.current.currentTime = clamped;
        }
      } else if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.seekTo(clamped, true);
      }
    },
    [effectiveEngine, setProgressSafe]
  );

  const setVolume = useCallback((vol: number) => {
    const v = Math.max(0, Math.min(1, vol));
    setVolumeState(v);
    if (v > 0) setIsMuted(false);
    try {
      localStorage.setItem("moosik_player_vol", String(v));
    } catch {}
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((m) => !m);
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((s) => !s);
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((r) => (r === "off" ? "all" : r === "all" ? "one" : "off"));
  }, []);

  const setPlayMode = useCallback(
    (mode: PlayEngineMode) => {
      if (mode === playMode) return;
      if (mode === "video" && (!musicVideo?.available || !musicVideo.music_video_id)) {
        return;
      }

      if (currentTrack) {
        const currentAudioId =
          playMode === "video" && activeMusicVideoId ? activeMusicVideoId : currentTrack.video_id;
        const nextAudioId =
          mode === "video" && activeMusicVideoId ? activeMusicVideoId : currentTrack.video_id;
        if (currentAudioId !== nextAudioId) {
          const songDur = currentTrack.duration_seconds || durationRef.current || 0;
          const mvDur = musicVideo?.duration_seconds || 0;
          if (songDur > 0 && mvDur > 0 && Math.abs(songDur - mvDur) <= 4) {
            pendingSeekRef.current = progressRef.current;
          } else {
            pendingSeekRef.current = 0;
            setProgressSafe(0);
            setSeekNonce((n) => n + 1);
          }
        }
      }

      setVideoError(null);
      setVideoBuffering(false);
      setPlayModeState(mode);
      ensureAudioAnalyser(audioRef.current);
      if (mode === "video") {
        setNowPlayingOpen(true);
      } else {
        pausedForVideoRef.current = false;
        if (isPlaying && audioRef.current && audioRef.current.paused) {
          audioRef.current.play().catch(() => {});
        }
      }
    },
    [
      playMode,
      musicVideo,
      currentTrack,
      activeMusicVideoId,
      isPlaying,
      setNowPlayingOpen,
      setProgressSafe,
    ]
  );

  const setVideoQuality = useCallback((q: VideoQuality) => {
    setVideoQualityState(q);
    setVideoError(null);
    try {
      localStorage.setItem("moosik_video_quality", String(q));
    } catch {}
  }, []);

  // Load the "Up Next" radio for a track and merge it behind the currently queued item.
  // Used both when a new track starts and when autoplay gets re-enabled for the track
  // already playing, so the queue never gets stuck with just the current song.
  const expandQueueWithRadio = useCallback(
    (videoId: string, limit: number = 24) => {
      if (radioFetchRef.current.has(videoId)) return;
      radioFetchRef.current.add(videoId);
      const settle = () => radioFetchRef.current.delete(videoId);
      getWatchQueue(videoId, limit)
        .then((wp) => {
          if (wp.lyrics_browse_id) {
            lyricsBrowseMapRef.current.set(videoId, wp.lyrics_browse_id);
          }
          syncRatingsFromTracks(wp.tracks, { skipUserToggled: true });
          const canonical = wp.tracks.find((t) => t.video_id === videoId);
          const extras = wp.tracks.filter((t) => t.video_id !== videoId);
          setQueue((prev) => {
            if (prev[0]?.video_id !== videoId) return prev;
            const upgradedHead = mergeCanonicalTrack(prev[0], canonical);
            if (extras.length > 0) {
              return [upgradedHead, ...extras];
            }
            if (upgradedHead !== prev[0]) {
              return [upgradedHead, ...prev.slice(1)];
            }
            return prev;
          });
        })
        .catch(() => {})
        .finally(settle);
    },
    [syncRatingsFromTracks]
  );

  const playTrack = useCallback(
    async (track: PlayerTrackItem, opts?: { startRadio?: boolean }) => {
      restorePendingRef.current = null;
      ensureAudioAnalyser(audioRef.current);
      setEmbedFallbackForVideo(null);
      syncRatingsFromTracks([track], { skipUserToggled: true });
      setQueue([track]);
      setCurrentIndex(0);
      setNowPlayingOpen(true);

      if (opts?.startRadio !== false && autoRadio) {
        expandQueueWithRadio(track.video_id, 24);
      }
    },
    [autoRadio, expandQueueWithRadio, syncRatingsFromTracks]
  );

  // Autoplay may be enabled after a track already started (or restored) with a single-item
  // queue. Backfill its radio suggestions once on enable, but never fight a deliberate
  // Clear/remove that leaves only the current song.
  const prevAutoRadioRef = useRef(false);
  useEffect(() => {
    if (!hydratedRef.current) return;
    const enabledNow = autoRadio;
    const justEnabled = enabledNow && !prevAutoRadioRef.current;
    prevAutoRadioRef.current = enabledNow;
    if (!justEnabled || !currentTrack || queue.length > 1) return;
    expandQueueWithRadio(currentTrack.video_id, 24);
  }, [autoRadio, currentTrack, queue.length, expandQueueWithRadio]);

  const playTrackByQuery = useCallback(
    async (artist: string, track: string, artworkUrl?: string | null) => {
      ensureAudioAnalyser(audioRef.current);
      const label = `${artist} - ${track}`;
      setResolvingQuery(label);
      setPlaybackError(null);
      try {
        const resolved = await resolvePlayerTrack(artist, track);
        if (artworkUrl && !resolved.artwork_url) {
          resolved.artwork_url = artworkUrl;
        }
        await playTrack(resolved, { startRadio: true });
      } catch (err: any) {
        setPlaybackError(err?.message || `Could not resolve "${track}" on YouTube Music.`);
      } finally {
        setResolvingQuery(null);
      }
    },
    [playTrack]
  );

  const playList = useCallback(
    (tracks: PlayerTrackItem[], startIndex: number = 0, shuffleStart: boolean = false) => {
      if (!tracks.length) return;
      restorePendingRef.current = null;
      ensureAudioAnalyser(audioRef.current);
      setEmbedFallbackForVideo(null);
      syncRatingsFromTracks(tracks, { skipUserToggled: true });
      setQueue(tracks);
      setNowPlayingOpen(true);
      if (shuffleStart) {
        setShuffle(true);
        setCurrentIndex(Math.floor(Math.random() * tracks.length));
      } else {
        setCurrentIndex(Math.max(0, Math.min(startIndex, tracks.length - 1)));
      }
    },
    [syncRatingsFromTracks]
  );

  const addToQueue = useCallback(
    (track: PlayerTrackItem) => {
      syncRatingsFromTracks([track], { skipUserToggled: true });
      setQueue((prev) => {
        if (prev.length === 0) {
          setCurrentIndex(0);
          return [track];
        }
        return [...prev, track];
      });
    },
    [syncRatingsFromTracks]
  );

  const playNextInQueue = useCallback(
    (track: PlayerTrackItem) => {
      syncRatingsFromTracks([track], { skipUserToggled: true });
      setQueue((prev) => {
        if (prev.length === 0 || currentIndex < 0) {
          setCurrentIndex(0);
          return [track];
        }
        const next = [...prev];
        next.splice(currentIndex + 1, 0, track);
        return next;
      });
    },
    [currentIndex, syncRatingsFromTracks]
  );

  const removeFromQueue = useCallback(
    (index: number) => {
      setQueue((prev) => {
        if (index < 0 || index >= prev.length) return prev;
        const next = prev.filter((_, i) => i !== index);
        if (index < currentIndex) {
          setCurrentIndex((ci) => Math.max(0, ci - 1));
        } else if (index === currentIndex) {
          if (next.length === 0) setCurrentIndex(-1);
          else if (currentIndex >= next.length) setCurrentIndex(next.length - 1);
        }
        return next;
      });
    },
    [currentIndex]
  );

  const reorderQueue = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      setQueue((prev) => {
        if (
          fromIndex < 0 ||
          fromIndex >= prev.length ||
          toIndex < 0 ||
          toIndex >= prev.length
        ) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        setCurrentIndex((ci) => {
          if (ci === fromIndex) return toIndex;
          if (fromIndex < ci && toIndex >= ci) return ci - 1;
          if (fromIndex > ci && toIndex <= ci) return ci + 1;
          return ci;
        });
        return next;
      });
    },
    []
  );

  const clearQueue = useCallback(() => {
    if (!currentTrack) {
      setQueue([]);
      setCurrentIndex(-1);
      return;
    }
    setQueue([currentTrack]);
    setCurrentIndex(0);
  }, [currentTrack]);

  const jumpToIndex = useCallback(
    (index: number) => {
      if (index >= 0 && index < queue.length) {
        restorePendingRef.current = null;
        rememberPlayedTrack();
        ensureAudioAnalyser(audioRef.current);
        setEmbedFallbackForVideo(null);
        updateTrackWithTransition(() => setCurrentIndex(index));
      }
    },
    [queue.length, rememberPlayedTrack, updateTrackWithTransition]
  );

  const startRadioForTrack = useCallback(
    async (track: PlayerTrackItem) => {
      restorePendingRef.current = null;
      ensureAudioAnalyser(audioRef.current);
      setEmbedFallbackForVideo(null);
      syncRatingsFromTracks([track], { skipUserToggled: true });
      setQueue([track]);
      setCurrentIndex(0);
      setNowPlayingOpen(true);
      try {
        const wp = await getWatchQueue(track.video_id, 25);
        if (wp.lyrics_browse_id) {
          lyricsBrowseMapRef.current.set(track.video_id, wp.lyrics_browse_id);
        }
        syncRatingsFromTracks(wp.tracks, { skipUserToggled: true });
        const canonical = wp.tracks.find((t) => t.video_id === track.video_id);
        const extras = wp.tracks.filter((t) => t.video_id !== track.video_id);
        setQueue((prev) => {
          if (prev[0]?.video_id !== track.video_id) return prev;
          const upgradedHead = mergeCanonicalTrack(prev[0], canonical);
          return [upgradedHead, ...extras];
        });
      } catch {}
    },
    [syncRatingsFromTracks]
  );

  const applyExplicitRating = useCallback(
    async (videoId: string, nextStatus: "LIKE" | "DISLIKE" | "INDIFFERENT") => {
      const prevStatus: "LIKE" | "DISLIKE" | "INDIFFERENT" = likedIds.has(videoId)
        ? "LIKE"
        : dislikedIds.has(videoId)
        ? "DISLIKE"
        : "INDIFFERENT";

      userToggledRatingsRef.current.add(videoId);
      ratedKnownRef.current.set(videoId, nextStatus);

      setLikedIds((prev) => {
        const next = new Set(prev);
        if (nextStatus === "LIKE") next.add(videoId);
        else next.delete(videoId);
        return next;
      });
      setDislikedIds((prev) => {
        const next = new Set(prev);
        if (nextStatus === "DISLIKE") next.add(videoId);
        else next.delete(videoId);
        return next;
      });

      if (isYtmAuthed) {
        try {
          await ratePlayerTrack(videoId, nextStatus);
        } catch {
          ratedKnownRef.current.set(videoId, prevStatus);
          setLikedIds((prev) => {
            const next = new Set(prev);
            if (prevStatus === "LIKE") next.add(videoId);
            else next.delete(videoId);
            return next;
          });
          setDislikedIds((prev) => {
            const next = new Set(prev);
            if (prevStatus === "DISLIKE") next.add(videoId);
            else next.delete(videoId);
            return next;
          });
        }
      }
    },
    [likedIds, dislikedIds, isYtmAuthed]
  );

  const toggleLike = useCallback(
    async (videoId: string) => {
      const nextStatus = likedIds.has(videoId) ? "INDIFFERENT" : "LIKE";
      await applyExplicitRating(videoId, nextStatus);
    },
    [likedIds, applyExplicitRating]
  );

  const toggleDislike = useCallback(
    async (videoId: string) => {
      const nextStatus = dislikedIds.has(videoId) ? "INDIFFERENT" : "DISLIKE";
      await applyExplicitRating(videoId, nextStatus);
    },
    [dislikedIds, applyExplicitRating]
  );

  const closePlayer = useCallback(() => {
    restorePendingRef.current = null;
    pausedForVideoRef.current = false;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.removeAttribute("src");
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.stopVideo();
      } catch {}
    }
    setNowPlayingOpen(false);
    setIsPlaying(false);
    setQueue([]);
    setCurrentIndex(-1);
  }, [setNowPlayingOpen]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === "Space" && currentTrack) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "m" || e.key === "M") {
        toggleMute();
      } else if (
        e.key === "Escape" &&
        nowPlayingOpen &&
        !newPlaylistModalOpen &&
        !editPlaylistTarget &&
        !saveTrackTarget
      ) {
        setNowPlayingOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentTrack,
    togglePlay,
    toggleMute,
    nowPlayingOpen,
    setNowPlayingOpen,
    newPlaylistModalOpen,
    editPlaylistTarget,
    saveTrackTarget,
  ]);

  const progressContextValue = useMemo<PlayerProgressContextValue>(
    () => ({ progress, duration }),
    [progress, duration]
  );

  const contextValue = useMemo<PlayerContextValue>(
    () => ({
      sessionHydrated,
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isBuffering,
      videoBuffering,
      videoError,
      videoQuality,
      resolvingQuery,
      seekNonce,
      volume,
      isMuted,
      shuffle,
      repeatMode,
      playMode,
      effectiveEngine,
      autoRadio,
      nowPlayingOpen,
      nowPlayingTab,
      lyrics,
      loadingLyrics,
      animatedArtwork,
      musicVideo,
      loadingMusicVideo,
      related,
      loadingRelated,
      playbackError,
      likedIds,
      dislikedIds,
      libraryPlaylists,
      isYtmAuthed,
      accountName,
      accountPhotoUrl,
      ytHostRef,
      audioElement,
      videoRef,
      videoElement,
      bindVideoElement,
      visualizerVideoElement,
      setVisualizerVideoElement,
      newPlaylistModalOpen,
      editPlaylistTarget,
      saveTrackTarget,
      seedTrackForNewPlaylist,
      playlistMutationVersion,
      openNewPlaylistModal,
      openEditPlaylistModal,
      openSaveToPlaylistModal,
      closePlaylistModals,
      optimisticAddLibraryPlaylist,
      optimisticUpdateLibraryPlaylist,
      optimisticRemoveLibraryPlaylist,
      bumpPlaylistMutationVersion,
      refreshSidebarLibrary,
      playTrack,
      playTrackByQuery,
      playList,
      addToQueue,
      playNextInQueue,
      removeFromQueue,
      reorderQueue,
      clearQueue,
      jumpToIndex,
      startRadioForTrack,
      togglePlay,
      nextTrack,
      prevTrack,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setPlayMode,
      setVideoQuality,
      setVideoBuffering,
      setVideoError,
      syncAudioWithVideoReady,
      pauseAudioForVideoBuffer,
      recoverAudioFromVideoError,
      getPlaybackTimeSec,
      switchLyricsSource,
      setAutoRadio,
      setNowPlayingOpen,
      setNowPlayingTab,
      toggleLike,
      toggleDislike,
      closePlayer,
    }),
    [
      sessionHydrated,
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isBuffering,
      videoBuffering,
      videoError,
      videoQuality,
      resolvingQuery,
      seekNonce,
      volume,
      isMuted,
      shuffle,
      repeatMode,
      playMode,
      effectiveEngine,
      autoRadio,
      nowPlayingOpen,
      nowPlayingTab,
      lyrics,
      loadingLyrics,
      animatedArtwork,
      musicVideo,
      loadingMusicVideo,
      related,
      loadingRelated,
      playbackError,
      likedIds,
      dislikedIds,
      libraryPlaylists,
      isYtmAuthed,
      accountName,
      accountPhotoUrl,
      audioElement,
      videoElement,
      bindVideoElement,
      visualizerVideoElement,
      setVisualizerVideoElement,
      newPlaylistModalOpen,
      editPlaylistTarget,
      saveTrackTarget,
      seedTrackForNewPlaylist,
      playlistMutationVersion,
      openNewPlaylistModal,
      openEditPlaylistModal,
      openSaveToPlaylistModal,
      closePlaylistModals,
      optimisticAddLibraryPlaylist,
      optimisticUpdateLibraryPlaylist,
      optimisticRemoveLibraryPlaylist,
      bumpPlaylistMutationVersion,
      refreshSidebarLibrary,
      playTrack,
      playTrackByQuery,
      playList,
      addToQueue,
      playNextInQueue,
      removeFromQueue,
      reorderQueue,
      clearQueue,
      jumpToIndex,
      startRadioForTrack,
      togglePlay,
      nextTrack,
      prevTrack,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setPlayMode,
      setVideoQuality,
      syncAudioWithVideoReady,
      pauseAudioForVideoBuffer,
      recoverAudioFromVideoError,
      getPlaybackTimeSec,
      switchLyricsSource,
      setNowPlayingOpen,
      toggleLike,
      toggleDislike,
      closePlayer,
    ]
  );

  return (
    <PlayerContext.Provider value={contextValue}>
      <PlayerProgressContext.Provider value={progressContextValue}>
        {children}

        {currentTrack && activeMusicVideoId && playMode !== "video" && !videoError && (
          <video
            key={`preload-${activeMusicVideoId}-${videoQuality}`}
            src={getPlayerVideoUrl(activeMusicVideoId, videoQuality)}
            crossOrigin="anonymous"
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            tabIndex={-1}
            style={{ position: "fixed", left: "-10000px", top: 0, width: 1, height: 1, opacity: 0 }}
          />
        )}

        {playMode === "video" && nextMusicVideoId && nextMusicVideoId !== activeMusicVideoId && (
          <video
            key={`next-preload-${nextMusicVideoId}-${videoQuality}`}
            src={getPlayerVideoUrl(nextMusicVideoId, videoQuality)}
            crossOrigin="anonymous"
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            tabIndex={-1}
            style={{ position: "fixed", left: "-10000px", top: 0, width: 1, height: 1, opacity: 0 }}
          />
        )}

        {/* Hidden HTML5 audio element for ad-free yt-dlp streaming */}
        <audio
          ref={bindAudioElement}
          crossOrigin="anonymous"
          preload="auto"
          onTimeUpdate={(e) => {
            if (effectiveEngine === "stream") {
              setProgressSafe(e.currentTarget.currentTime);
            }
          }}
          onLoadedMetadata={(e) => {
            if (effectiveEngine === "stream" && e.currentTarget.duration > 0) {
              setDurationSafe(e.currentTarget.duration);
            }
          }}
          onWaiting={() => {
            if (effectiveEngine === "stream") {
              setIsBuffering(true);
              videoRef.current?.pause();
            }
          }}
          onPlaying={(e) => {
            if (effectiveEngine === "stream") {
              ensureAudioAnalyser(e.currentTarget);
              setIsBuffering(false);
              setIsPlaying(true);
              if (playMode === "video" && videoRef.current && videoRef.current.readyState >= 3) {
                if (Math.abs(videoRef.current.currentTime - e.currentTarget.currentTime) > 0.3) {
                  videoRef.current.currentTime = e.currentTarget.currentTime;
                }
                videoRef.current.play().catch(() => {});
                setVideoBuffering(false);
                pausedForVideoRef.current = false;
              } else if (playMode !== "video" || !activeMusicVideoId) {
                setVideoBuffering(false);
                pausedForVideoRef.current = false;
              }
            }
          }}
          onEnded={() => {
            if (effectiveEngine === "stream") nextTrack();
          }}
          onError={() => {
            if (effectiveEngine === "stream" && currentTrack) {
              // Automatic fallback to YouTube IFrame Player API
              pendingSeekRef.current = progressRef.current;
              setEmbedFallbackForVideo(currentTrack.video_id);
            }
          }}
        />
      </PlayerProgressContext.Provider>
    </PlayerContext.Provider>
  );
}
