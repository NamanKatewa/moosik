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
  getArtworkSrc,
  getLikedSongs,
  getMusicVideo,
  getMusicVideoOffset,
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
  VideoAlignmentSegment,
  prefetchPlayerStreams,
  ratePlayerTrack,
  resolvePlayerTrack,
  scrobblePlayerTrack,
  withoutLikedMusicPlaylists,
  YTMPlaylistSummary,
} from "@/lib/api";
import {
  applyDspPreset,
  createAudioBandsScratch,
  DspPreset,
  ensureAudioAnalyser,
  getDeckAudioControls,
  sampleAudioBands,
  sampleSpectrumBars,
} from "@/lib/audioAnalyser";
import {
  analyzeTrackBeats,
  chooseTransitionPlan,
  getCachedBeatAnalysis,
  getTempoMatchRatio,
  TrackBeatAnalysis,
} from "@/lib/beatMatch";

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
  autoMix?: boolean;
}

export interface MixStatusInfo {
  phase: "idle" | "analyzing" | "ready" | "mixing";
  currentBpm: number | null;
  nextBpm: number | null;
  beatMatched: boolean;
  label: string;
  preparing?: boolean;
  mixStartSec?: number | null;
}

/** The two tracks being blended while a mix transition is running. */
export interface MixArtworkPair {
  outgoing: PlayerTrackItem;
  incoming: PlayerTrackItem;
}

/**
 * Shared channel between the main player and the always-on-top mini widget.
 * A single instance per renderer keeps messages from looping back to the sender.
 */
let miniSyncChannel: BroadcastChannel | null = null;
function getMiniSyncChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!miniSyncChannel) {
    try {
      miniSyncChannel = new BroadcastChannel("moosik_mini_sync");
    } catch {
      return null;
    }
  }
  return miniSyncChannel;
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
  trackTransitionDir: "next" | "prev";
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  playMode: PlayEngineMode;
  effectiveEngine: "stream" | "embed";
  autoRadio: boolean;
  autoMix: boolean;
  mixStatus: MixStatusInfo;
  mixArtworkPair: MixArtworkPair | null;
  toggleAutoMix: () => void;
  setAutoMix: (val: boolean) => void;
  triggerMixNow: () => void;
  dspPreset: DspPreset;
  setDspPreset: (preset: DspPreset) => void;
  nowPlayingOpen: boolean;
  nowPlayingFullscreen: boolean;
  fullscreenLocked: boolean;
  toggleFullscreenLocked: () => void;
  exitNowPlayingFullscreen: () => void;
  nowPlayingTab: NowPlayingTab;
  lyrics: PlayerLyricsResponse | null;
  loadingLyrics: boolean;
  animatedArtwork: PlayerAnimatedArtworkResponse | null;
  musicVideo: PlayerMusicVideoResponse | null;
  loadingMusicVideo: boolean;
  videoLyricsOffsetMs: number;
  videoLyricsSegments: VideoAlignmentSegment[];
  related: PlayerRelatedResponse | null;
  loadingRelated: boolean;
  playbackError: string | null;
  likedIds: Set<string>;
  dislikedIds: Set<string>;
  libraryPlaylists: YTMPlaylistSummary[];
  isYtmAuthed: boolean;
  accountName: string | null;
  accountPhotoUrl: string | null;
  ytHostRef: React.RefObject<HTMLDivElement | null>;
  audioElement: HTMLAudioElement | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoElement: HTMLVideoElement | null;
  bindVideoElement: (el: HTMLVideoElement | null) => void;
  visualizerVideoElement: HTMLVideoElement | null;
  setVisualizerVideoElement: (el: HTMLVideoElement | null) => void;
  artworkStageRef: React.RefObject<HTMLDivElement | null>;
  roomBackdropRef: React.RefObject<HTMLDivElement | null>;
  getRoomCanvas: () => HTMLCanvasElement | null;
  videoPreloadReady: boolean;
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
  retryPlayback: () => void;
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
  const [trackTransitionDir, setTrackTransitionDir] = useState<"next" | "prev">("next");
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
  const streamRetryRef = useRef<{ videoId: string; count: number }>({ videoId: "", count: 0 });
  const streamRetryTimerRef = useRef<number | null>(null);
  const [autoRadio, setAutoRadio] = useState(true);
  const [autoMix, setAutoMixState] = useState(true);
  const [dspPreset, setDspPresetState] = useState<DspPreset>(() => {
    if (typeof window === "undefined") return "clean";
    try {
      const saved = localStorage.getItem("moosik_dsp_preset");
      if (saved === "clean" || saved === "slowed" || saved === "wall" || saved === "vinyl") {
        return saved;
      }
    } catch {}
    return "clean";
  });
  const dspPresetRef = useRef<DspPreset>(dspPreset);
  const [mixStatus, setMixStatus] = useState<MixStatusInfo>({
    phase: "idle",
    currentBpm: null,
    nextBpm: null,
    beatMatched: false,
    label: "",
  });
  // Held for the whole crossfade (not just the "mixing" status phase, which
  // resets at the midpoint handover) so the Now Playing sheet can show both
  // covers without sliding them until the mix actually finishes.
  const [mixArtworkPair, setMixArtworkPair] = useState<MixArtworkPair | null>(null);
  const forceMixNowRef = useRef(false);
  const triggerMixNow = useCallback(() => {
    forceMixNowRef.current = true;
    setMixStatus((prev) =>
      prev.phase === "mixing"
        ? prev
        : { ...prev, phase: prev.phase === "idle" ? "ready" : prev.phase, label: prev.label || "Preparing mix...", preparing: true }
    );
  }, []);
  const [nowPlayingOpen, setNowPlayingOpenState] = useState(false);
  const [fullscreenLocked, setFullscreenLocked] = useState(false);
  const [idleFullscreen, setIdleFullscreen] = useState(false);
  const nowPlayingFullscreen = nowPlayingOpen && (fullscreenLocked || idleFullscreen);
  const [nowPlayingTab, setNowPlayingTab] = useState<NowPlayingTab>("upnext");
  const [lyrics, setLyrics] = useState<PlayerLyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [animatedArtwork, setAnimatedArtwork] = useState<PlayerAnimatedArtworkResponse | null>(null);
  const [musicVideo, setMusicVideo] = useState<PlayerMusicVideoResponse | null>(null);
  const [loadingMusicVideo, setLoadingMusicVideo] = useState(false);
  const [nextVideoPreloadUrl, setNextVideoPreloadUrl] = useState<string | null>(null);
  const [videoLyricsOffsetMs, setVideoLyricsOffsetMs] = useState(0);
  const [videoLyricsSegments, setVideoLyricsSegments] = useState<VideoAlignmentSegment[]>([]);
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

  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<"A" | "B">("A");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);

  const getStandbyAudio = useCallback((): HTMLAudioElement | null => {
    return activeDeckRef.current === "A" ? deckBRef.current : deckARef.current;
  }, []);

  const bindDeckA = useCallback((el: HTMLAudioElement | null) => {
    deckARef.current = el;
    if (activeDeckRef.current === "A") {
      audioRef.current = el;
      setAudioElement(el);
    }
  }, []);

  const bindDeckB = useCallback((el: HTMLAudioElement | null) => {
    deckBRef.current = el;
    if (activeDeckRef.current === "B") {
      audioRef.current = el;
      setAudioElement(el);
    }
  }, []);

  const skipNextTrackLoadRef = useRef<string | null>(null);
  const prePickedShuffleIdxRef = useRef<{ forIndex: number; nextIndex: number } | null>(null);
  const mixTransitionRef = useRef<{
    active: boolean;
    rafId: number | null;
    easeRafId: number | null;
    outgoingEl: HTMLAudioElement | null;
    incomingEl: HTMLAudioElement | null;
    handedOver: boolean;
  }>({
    active: false,
    rafId: null,
    easeRafId: null,
    outgoingEl: null,
    incomingEl: null,
    handedOver: false,
  });

  const resetDeckAudioProcessing = useCallback((el: HTMLAudioElement | null) => {
    if (!el) return;
    el.playbackRate = 1;
    const ctrl = getDeckAudioControls(el);
    if (ctrl) {
      const now = ctrl.ctx.currentTime;
      ctrl.gainNode.gain.cancelScheduledValues(now);
      ctrl.gainNode.gain.setValueAtTime(1, now);
      ctrl.highpass.frequency.cancelScheduledValues(now);
      ctrl.highpass.frequency.setValueAtTime(20, now);
      ctrl.lowpass.frequency.cancelScheduledValues(now);
      ctrl.lowpass.frequency.setValueAtTime(20000, now);
      ctrl.lowpass.Q.cancelScheduledValues(now);
      ctrl.lowpass.Q.setValueAtTime(0.7, now);
      ctrl.lowShelf.gain.cancelScheduledValues(now);
      ctrl.lowShelf.gain.setValueAtTime(0, now);
      ctrl.midPeak.gain.cancelScheduledValues(now);
      ctrl.midPeak.gain.setValueAtTime(0, now);
      ctrl.highShelf.gain.cancelScheduledValues(now);
      ctrl.highShelf.gain.setValueAtTime(0, now);
      ctrl.echoSend.gain.cancelScheduledValues(now);
      ctrl.echoSend.gain.setValueAtTime(0, now);
      ctrl.echoFeedback.gain.cancelScheduledValues(now);
      ctrl.echoFeedback.gain.setValueAtTime(0, now);
    }
    if (el === audioRef.current && dspPresetRef.current !== "clean") {
      applyDspPreset(el, dspPresetRef.current);
    }
  }, []);

  const setDspPreset = useCallback((preset: DspPreset) => {
    dspPresetRef.current = preset;
    setDspPresetState(preset);
    try {
      localStorage.setItem("moosik_dsp_preset", preset);
    } catch {}
    if (!mixTransitionRef.current.active) {
      applyDspPreset(audioRef.current, preset);
    }
  }, []);

  const cancelMixTransition = useCallback(() => {
    const tr = mixTransitionRef.current;
    if (tr.rafId !== null) {
      window.clearInterval(tr.rafId);
      tr.rafId = null;
    }
    if (tr.easeRafId !== null) {
      window.clearInterval(tr.easeRafId);
      tr.easeRafId = null;
    }
    if (tr.active) {
      // Stop whichever deck is NOT the currently active audioRef
      const standby = tr.handedOver ? tr.outgoingEl : tr.incomingEl;
      if (standby && standby !== audioRef.current) {
        standby.pause();
        standby.removeAttribute("src");
        resetDeckAudioProcessing(standby);
      }
      resetDeckAudioProcessing(audioRef.current);
    } else {
      const standby = getStandbyAudio();
      if (standby && standby !== audioRef.current) {
        standby.pause();
        standby.removeAttribute("src");
        resetDeckAudioProcessing(standby);
      }
    }
    tr.active = false;
    tr.outgoingEl = null;
    tr.incomingEl = null;
    tr.handedOver = false;
    forceMixNowRef.current = false;
    setMixArtworkPair(null);
  }, [getStandbyAudio, resetDeckAudioProcessing]);

  const setAutoMix = useCallback(
    (val: boolean) => {
      setAutoMixState(val);
      if (!val) {
        cancelMixTransition();
        setMixStatus({
          phase: "idle",
          currentBpm: null,
          nextBpm: null,
          beatMatched: false,
          label: "",
        });
      }
    },
    [cancelMixTransition]
  );

  const toggleAutoMix = useCallback(() => {
    setAutoMix(!autoMix);
  }, [autoMix, setAutoMix]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [visualizerVideoElement, setVisualizerVideoElement] = useState<HTMLVideoElement | null>(null);
  const artworkStageRef = useRef<HTMLDivElement>(null);
  const roomBackdropRef = useRef<HTMLDivElement>(null);
  const getRoomCanvas = useCallback(
    () => roomBackdropRef.current?.querySelector("canvas") ?? null,
    []
  );
  const [videoPreloadReady, setVideoPreloadReady] = useState(false);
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
    } else {
      setFullscreenLocked(false);
      setIdleFullscreen(false);
    }
    setNowPlayingOpenState(open);
  }, []);
  const toggleFullscreenLocked = useCallback(() => {
    setIdleFullscreen(false);
    setFullscreenLocked((prev) => {
      const next = !prev;
      if (next) {
        ensureAudioAnalyser(audioRef.current);
        setNowPlayingOpenState(true);
      }
      return next;
    });
  }, []);
  const exitNowPlayingFullscreen = useCallback(() => {
    setFullscreenLocked(false);
    setIdleFullscreen(false);
  }, []);

  // Auto-enter fullscreen after 10s of cursor/input inactivity while Now Playing is open.
  useEffect(() => {
    if (!nowPlayingOpen || fullscreenLocked) {
      if (!nowPlayingOpen) setIdleFullscreen(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const resetIdle = () => {
      setIdleFullscreen((prev) => (prev ? false : prev));
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setIdleFullscreen(true);
      }, 10000);
    };
    resetIdle();
    const events: (keyof WindowEventMap)[] = [
      "mousemove",
      "pointermove",
      "mousedown",
      "keydown",
      "wheel",
      "touchstart",
    ];
    for (const ev of events) {
      window.addEventListener(ev, resetIdle, { passive: true });
    }
    return () => {
      if (timer) clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, resetIdle);
      }
    };
  }, [nowPlayingOpen, fullscreenLocked]);

  // Always let Escape exit either manual or idle fullscreen.
  useEffect(() => {
    if (!nowPlayingFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        exitNowPlayingFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [nowPlayingFullscreen, exitNowPlayingFullscreen]);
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

  const studioAudioVideoId = currentTrack
    ? musicVideo?.video_id === currentTrack.video_id &&
      musicVideo.available &&
      musicVideo.audio_video_id
      ? musicVideo.audio_video_id
      : currentTrack.video_id
    : null;

  const studioAudioDurationSec = currentTrack
    ? musicVideo?.video_id === currentTrack.video_id &&
      musicVideo.available &&
      musicVideo.audio_duration_seconds
      ? musicVideo.audio_duration_seconds
      : currentTrack.duration_seconds || durationRef.current || 0
    : 0;

  const isSameRecordingVideo = useMemo(() => {
    if (!currentTrack || !activeMusicVideoId) return false;
    return Boolean(studioAudioVideoId && studioAudioVideoId === activeMusicVideoId);
  }, [currentTrack, activeMusicVideoId, studioAudioVideoId]);

  const effectiveAudioVideoId = currentTrack
    ? playMode === "video" && activeMusicVideoId && !isSameRecordingVideo
      ? activeMusicVideoId
      : studioAudioVideoId || currentTrack.video_id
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
        if (typeof saved.autoMix === "boolean") setAutoMixState(saved.autoMix);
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

  const volumeRef = useRef(volume);
  const isMutedRef = useRef(isMuted);

  // Keep audio volume synced on both decks
  useEffect(() => {
    volumeRef.current = volume;
    isMutedRef.current = isMuted;
    const targetVol = isMuted ? 0 : volume;
    if (deckARef.current) {
      deckARef.current.volume = targetVol;
    }
    if (deckBRef.current) {
      deckBRef.current.volume = targetVol;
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
    update();
  }, []);

  const nextTrack = useCallback(() => {
    if (queue.length === 0) return;

    const hasMixTarget =
      shuffle && queue.length > 1
        ? true
        : currentIndex + 1 < queue.length || (repeatMode === "all" && queue.length > 1);
    if (
      autoMix &&
      isPlaying &&
      effectiveEngine === "stream" &&
      repeatMode !== "one" &&
      hasMixTarget &&
      mixStatus.phase === "ready" &&
      !mixTransitionRef.current.active
    ) {
      triggerMixNow();
      return;
    }

    cancelMixTransition();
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
      let rand: number;
      if (prePickedShuffleIdxRef.current && prePickedShuffleIdxRef.current.forIndex === currentIndex) {
        rand = prePickedShuffleIdxRef.current.nextIndex;
        prePickedShuffleIdxRef.current = null;
      } else {
        rand = Math.floor(Math.random() * queue.length);
        if (rand === currentIndex) {
          rand = (currentIndex + 1) % queue.length;
        }
      }
      updateTrackWithTransition(() => {
        setTrackTransitionDir("next");
        setCurrentIndex(rand);
      });
      return;
    }

    if (currentIndex + 1 < queue.length) {
      updateTrackWithTransition(() => {
        setTrackTransitionDir("next");
        setCurrentIndex(currentIndex + 1);
      });
    } else if (repeatMode === "all" && queue.length > 0) {
      updateTrackWithTransition(() => {
        setTrackTransitionDir("next");
        setCurrentIndex(0);
      });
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
  }, [queue, currentIndex, repeatMode, shuffle, autoRadio, currentTrack, effectiveEngine, playMode, autoMix, isPlaying, mixStatus.phase, triggerMixNow, setProgressSafe, rememberPlayedTrack, updateTrackWithTransition, cancelMixTransition]);

  useEffect(() => {
    nextTrackRef.current = nextTrack;
  }, [nextTrack]);

  const prevTrack = useCallback(() => {
    cancelMixTransition();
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
      updateTrackWithTransition(() => {
        setTrackTransitionDir("prev");
        setCurrentIndex(currentIndex - 1);
      });
    } else if (repeatMode === "all" && queue.length > 0) {
      updateTrackWithTransition(() => {
        setTrackTransitionDir("prev");
        setCurrentIndex(queue.length - 1);
      });
    }
  }, [currentIndex, repeatMode, queue, shuffle, effectiveEngine, setProgressSafe, updateTrackWithTransition, cancelMixTransition]);

  // Phase 1: Resolve current song's audio stream immediately so playback starts fast.
  useEffect(() => {
    if (currentIndex < 0 || queue.length === 0 || !currentTrack) return;
    const currentId = playMode === "video" && activeMusicVideoId
      ? activeMusicVideoId
      : currentTrack.video_id;
    prefetchPlayerStreams([currentId], {
      videoIds: playMode === "video" && activeMusicVideoId ? [activeMusicVideoId] : [],
      quality: videoQuality,
    });
  }, [currentIndex, queue.length, currentTrack?.video_id, playMode, activeMusicVideoId, videoQuality]);

  // Phase 2 & 3:
  //   Phase 2 (after current audio is ready & lyrics/musicVideo settled): preload next song's
  //     cover art (maxRes for Mix transition + 128px for backdrop), next queue audio streams,
  //     and next song's metadata.
  //   Phase 3 (last, only when NOT in video mode): prefetch & attach current song's video
  //     frames in CustomVideoPlayer so audio <-> video switching is instantaneous.
  useEffect(() => {
    if (currentIndex < 0 || queue.length === 0 || !currentTrack) {
      setVideoPreloadReady(false);
      return;
    }

    // Don't block next-track preloading on lyrics once current audio is playing.
    const currentTrackReady = !isBuffering;

    if (!currentTrackReady) return;

    const pickedShuffleIdx =
      shuffle && prePickedShuffleIdxRef.current?.forIndex === currentIndex
        ? prePickedShuffleIdxRef.current.nextIndex
        : null;
    const nextTrack =
      (pickedShuffleIdx !== null ? queue[pickedShuffleIdx] : queue[currentIndex + 1]) ?? null;
    const nextTwoIds = Array.from(
      new Set(
        [
          ...(nextTrack ? [nextTrack.video_id] : []),
          ...queue.slice(currentIndex + 1, currentIndex + 3).map((t) => t.video_id),
        ].filter(Boolean)
      )
    );
    let cancelled = false;
    let phase3Timer: ReturnType<typeof setTimeout> | null = null;

    const runPhase2And3 = async () => {
      // Phase 2: prioritize next song's cover art (needed beforehand for Mix transition).
      const preloadImg = (url?: string) =>
        new Promise<void>((resolve) => {
          if (!url || typeof Image === "undefined") {
            resolve();
            return;
          }
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = url;
        });

      const artPromises: Promise<void>[] = [];
      if (nextTrack?.artwork_url) {
        artPromises.push(preloadImg(getArtworkSrc(nextTrack.artwork_url, { maxRes: true })));
        artPromises.push(preloadImg(getArtworkSrc(nextTrack.artwork_url, { size: 128 })));
      }

      if (nextTwoIds.length > 0) {
        void prefetchPlayerStreams(nextTwoIds);
      }

      if (nextTrack) {
        void getPlayerLyrics(nextTrack.video_id, {
          browseId: lyricsBrowseMapRef.current.get(nextTrack.video_id) || null,
          title: nextTrack.title,
          artist: nextTrack.artist,
          durationSeconds: nextTrack.duration_seconds,
        }).catch(() => {});
        void getAnimatedArtwork(nextTrack.video_id, {
          title: nextTrack.title,
          artist: nextTrack.artist,
          album: nextTrack.album,
          durationSeconds: nextTrack.duration_seconds,
        }).catch(() => {});
        void getMusicVideo(nextTrack.video_id, {
          title: nextTrack.title,
          artist: nextTrack.artist,
          durationSeconds: nextTrack.duration_seconds,
        }).catch(() => {});
      }

      // Wait briefly for next song's cover art before kicking off heavy video frame buffering.
      await Promise.race([
        Promise.all(artPromises),
        new Promise<void>((resolve) => setTimeout(resolve, 500)),
      ]);
      if (cancelled) return;

      // Phase 3: mount current track's video element last (URL resolution is kicked off eagerly below).
      if (playMode !== "video" && activeMusicVideoId && !videoError) {
        phase3Timer = setTimeout(() => {
          if (!cancelled) setVideoPreloadReady(true);
        }, 120);
      }
    };

    const startTimer = setTimeout(() => {
      void runPhase2And3();
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      if (phase3Timer) clearTimeout(phase3Timer);
    };
  }, [
    currentIndex,
    queue,
    currentTrack,
    isBuffering,
    loadingLyrics,
    loadingMusicVideo,
    playMode,
    activeMusicVideoId,
    videoError,
    videoQuality,
  ]);

  // Kick off the current track's yt-dlp video extraction as soon as its official MV id is known
  // (yielding to active audio buffering in song mode). One video extraction warms both caches.
  useEffect(() => {
    if (!activeMusicVideoId || videoError) return;
    if (playMode !== "video" && isBuffering) return;
    void prefetchPlayerStreams([], {
      videoIds: [activeMusicVideoId],
      quality: videoQuality,
    });
  }, [activeMusicVideoId, videoQuality, videoError, playMode, isBuffering]);

  // In video mode, resolve and buffer the next official video's audio + opening frames early
  // so video-to-video transitions don't sit blank waiting for the next video to load.
  useEffect(() => {
    if (playMode !== "video" || currentIndex < 0) {
      setNextVideoPreloadUrl(null);
      return;
    }
    const nextTrack = queue[currentIndex + 1];
    if (!nextTrack) {
      setNextVideoPreloadUrl(null);
      return;
    }
    let cancelled = false;
    setNextVideoPreloadUrl(null);
    getMusicVideo(nextTrack.video_id, {
      title: nextTrack.title,
      artist: nextTrack.artist,
      durationSeconds: nextTrack.duration_seconds,
    })
      .then((result) => {
        if (cancelled) return;
        const audioIds = [nextTrack.video_id];
        if (!result.available || !result.music_video_id) {
          void prefetchPlayerStreams(audioIds);
          return;
        }
        if (result.music_video_id !== nextTrack.video_id) {
          audioIds.push(result.music_video_id);
        }
        void prefetchPlayerStreams(audioIds, {
          videoIds: [result.music_video_id],
          quality: videoQuality,
        }).finally(() => {
          if (!cancelled) {
            setNextVideoPreloadUrl(getPlayerVideoUrl(result.music_video_id!, videoQuality));
          }
        });
      })
      .catch(() => {});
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
    setVideoLyricsOffsetMs(0);
    setVideoLyricsSegments([]);
    setVideoPreloadReady(false);
  }, [currentTrack?.video_id, currentIndex, setProgressSafe, setDurationSafe]);

  // Load lyrics after initial audio buffering settles (capped at 1.5s so slow/failing
  // streams don't leave lyrics stalled).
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
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (cancelled) return;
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
    };
    if (isBuffering) {
      timer = setTimeout(run, 1500);
    } else {
      run();
    }
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [currentTrack?.video_id, lyrics?.video_id, isBuffering]);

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
    if (!track || animatedArtwork || isBuffering) return;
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
  }, [currentTrack, animatedArtwork, isBuffering]);

  useEffect(() => {
    const track = currentTrack;
    if (!track || musicVideo?.video_id === track.video_id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (cancelled) return;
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
    };
    if (playMode !== "video" && isBuffering) {
      timer = setTimeout(run, 1500);
    } else {
      run();
    }
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [currentTrack, musicVideo?.video_id, playMode, isBuffering]);

  // Automatically detect the audio offset when video mode swaps to the music video's own audio.
  useEffect(() => {
    const songId = studioAudioVideoId;
    if (!songId || playMode !== "video" || !activeMusicVideoId || isSameRecordingVideo) {
      setVideoLyricsOffsetMs(0);
      setVideoLyricsSegments([]);
      return;
    }
    let cancelled = false;
    setVideoLyricsOffsetMs(0);
    setVideoLyricsSegments([]);
    getMusicVideoOffset(
      songId,
      activeMusicVideoId,
      studioAudioDurationSec || undefined,
      musicVideo?.duration_seconds
    )
      .then((res) => {
        if (cancelled) return;
        setVideoLyricsOffsetMs(res.detected ? res.offset_ms : 0);
        setVideoLyricsSegments(res.detected && res.segments ? res.segments : []);
      })
      .catch(() => {
        if (!cancelled) {
          setVideoLyricsOffsetMs(0);
          setVideoLyricsSegments([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    studioAudioVideoId,
    studioAudioDurationSec,
    musicVideo?.duration_seconds,
    playMode,
    activeMusicVideoId,
    isSameRecordingVideo,
  ]);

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

  // Warm genuine YouTube Music Related sections after initial audio buffering settles.
  useEffect(() => {
    const vid = currentTrack?.video_id;
    if (!vid) return;

    const cached = relatedCacheRef.current.get(vid);
    if (cached) {
      setRelated(cached);
      setLoadingRelated(false);
      return;
    }

    if (isBuffering) return;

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
  }, [currentTrack?.video_id, isBuffering]);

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
    if (skipNextTrackLoadRef.current === trackKey) {
      skipNextTrackLoadRef.current = null;
      lastLoadedTrackKeyRef.current = trackKey;
      return;
    }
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

      const baseRate = audio.playbackRate || 1;

      if (!audio.paused && !pausedForVideoRef.current) {
        const rawDrift = audio.currentTime - video.currentTime;
        const absDrift = Math.abs(rawDrift);
        const nowMs = Date.now();
        if (absDrift > 0.5 && video.readyState >= 3 && nowMs - lastVideoResyncAtRef.current > 1000) {
          lastVideoResyncAtRef.current = nowMs;
          if (Math.abs(video.playbackRate - baseRate) > 0.005) video.playbackRate = baseRate;
          video.currentTime = audio.currentTime;
        } else if (absDrift > 0.06 && video.readyState >= 3) {
          // Gently slew playbackRate relative to audio.playbackRate so Chromium keeps its buffered frames.
          const factor = absDrift > 0.25 ? 0.1 : absDrift > 0.12 ? 0.05 : 0.025;
          const targetRate = rawDrift > 0 ? baseRate * (1 + factor) : baseRate * (1 - factor);
          if (Math.abs(video.playbackRate - targetRate) > 0.005) {
            video.playbackRate = targetRate;
          }
        } else if (Math.abs(video.playbackRate - baseRate) > 0.005) {
          video.playbackRate = baseRate;
        }
        if (video.paused && !videoBuffering) {
          video.play().catch(() => {});
        }
      } else if (audio.paused && !video.paused) {
        if (Math.abs(video.playbackRate - baseRate) > 0.005) video.playbackRate = baseRate;
        video.pause();
      }
    }, 150);

    return () => {
      clearInterval(syncInterval);
      if (videoRef.current && videoRef.current.playbackRate !== 1) {
        videoRef.current.playbackRate = 1;
      }
    };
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
    // Fall back to song mode without wiping the Video option so the user can retry.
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

    const baseRate = audio.playbackRate || 1;
    const absDrift = Math.abs(video.currentTime - audio.currentTime);
    const nowMs = Date.now();
    const shouldSnap = pausedForVideoRef.current
      ? absDrift > 0.08
      : absDrift > 0.5 && nowMs - lastVideoResyncAtRef.current > 1000;
    if (shouldSnap) {
      lastVideoResyncAtRef.current = nowMs;
      if (Math.abs(video.playbackRate - baseRate) > 0.005) {
        video.playbackRate = baseRate;
      }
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
      autoMix,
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
    autoMix,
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

  const retryPlayback = useCallback(() => {
    if (!currentTrack) return;
    restorePendingRef.current = null;
    if (streamRetryTimerRef.current !== null) {
      window.clearTimeout(streamRetryTimerRef.current);
      streamRetryTimerRef.current = null;
    }
    const resumeAt = progressRef.current || 0;
    streamRetryRef.current = { videoId: currentTrack.video_id, count: 0 };
    setPlaybackError(null);
    setEmbedFallbackForVideo(null);
    setIsBuffering(true);
    const audio = audioRef.current;
    if (audio) {
      const base = getPlayerStreamUrl(currentTrack.video_id);
      audio.src = `${base}${base.includes("?") ? "&" : "?"}_r=${Date.now()}`;
      if (resumeAt > 0) {
        try {
          audio.currentTime = resumeAt;
        } catch {
          // Seek applies after metadata loads.
        }
      }
      ensureAudioAnalyser(audio);
      audio
        .play()
        .then(() => {
          setIsPlaying(true);
          setIsBuffering(false);
        })
        .catch(() => {});
    }
  }, [currentTrack]);

  const togglePlay = useCallback(() => {
    if (!currentTrack) return;
    restorePendingRef.current = null;
    if (playbackError && !isPlaying) {
      retryPlayback();
      return;
    }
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
              const baseRate = audio.playbackRate || 1;
              if (Math.abs(video.playbackRate - baseRate) > 0.005) {
                video.playbackRate = baseRate;
              }
              if (Math.abs(video.currentTime - audio.currentTime) > 0.15) {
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

  // Publish a compact snapshot so the always-on-top mini widget can mirror playback.
  useEffect(() => {
    const snapshot = {
      track: currentTrack
        ? {
            video_id: currentTrack.video_id,
            title: currentTrack.title,
            artist: currentTrack.artist,
            artwork_url: currentTrack.artwork_url ?? null,
          }
        : null,
      isPlaying,
      dspPreset,
      mixStatus,
      volume,
      isMuted,
    };
    try {
      localStorage.setItem("moosik_mini_snapshot", JSON.stringify(snapshot));
    } catch {}
    try {
      if (window.moosik?.sendMiniWidgetMessage) window.moosik.sendMiniWidgetMessage({ type: "state", payload: snapshot });
      else getMiniSyncChannel()?.postMessage({ type: "state", payload: snapshot });
    } catch {}
  }, [currentTrack, isPlaying, dspPreset, mixStatus, volume, isMuted]);

  // Feed the mini widget the same live bands + 16-bin FFT spectrum the main backdrop reads.
  // Use setInterval instead of requestAnimationFrame because mainWindow is hidden
  // while PiP is open, which pauses rAF in Chromium.
  const [miniVisible, setMiniVisible] = useState<boolean>(() => typeof window === "undefined" || !window.moosik);
  const miniBandsScratchRef = useRef(createAudioBandsScratch());
  const miniSpectrumRef = useRef(new Float32Array(16));
  useEffect(() => {
    if (!isPlaying || !miniVisible) return;
    const id = window.setInterval(() => {
      const now = performance.now();
      const bands = sampleAudioBands(audioRef.current, isPlaying, now, miniBandsScratchRef.current);
      sampleSpectrumBars(audioRef.current, isPlaying, now, miniSpectrumRef.current);
      const bins = Array.from(miniSpectrumRef.current, (v) => Math.round(v * 1000) / 1000);
      try {
        const message = {
          type: "bands",
          payload: {
            bass: bands.bass,
            mid: bands.mid,
            high: bands.high,
            energy: bands.energy,
            beat: bands.beat,
            bins,
          },
        };
        if (window.moosik?.sendMiniWidgetMessage) window.moosik.sendMiniWidgetMessage(message);
        else getMiniSyncChannel()?.postMessage(message);
      } catch {}
    }, 33);
    return () => window.clearInterval(id);
  }, [isPlaying, miniVisible]);

  const setVolume = useCallback((vol: number) => {
    const v = Math.max(0, Math.min(1, vol));
    setVolumeState(v);
    if (v > 0) setIsMuted(false);
    try {
      localStorage.setItem("moosik_player_vol", String(v));
    } catch {}
  }, []);

  // Route transport and volume commands from the mini widget into the real player controls.
  useEffect(() => {
    const publishSnapshot = () => {
      const snapshot = {
        track: currentTrack ? { video_id: currentTrack.video_id, title: currentTrack.title, artist: currentTrack.artist, artwork_url: currentTrack.artwork_url ?? null } : null,
        isPlaying,
        dspPreset,
        mixStatus,
        volume,
        isMuted,
      };
      if (window.moosik?.sendMiniWidgetMessage) window.moosik.sendMiniWidgetMessage({ type: "state", payload: snapshot });
      else getMiniSyncChannel()?.postMessage({ type: "state", payload: snapshot });
    };
    const handleMiniCmd = (msg: { cmd?: string; value?: number; delta?: number }) => {
      if (msg.cmd === "toggle") togglePlay();
      else if (msg.cmd === "next") nextTrack();
      else if (msg.cmd === "prev") prevTrack();
      else if (msg.cmd === "volume") {
        if (typeof msg.value === "number") setVolume(msg.value);
        else if (typeof msg.delta === "number") setVolume(volumeRef.current + msg.delta);
      }
    };
    const unsubscribe = window.moosik?.onMiniWidgetMessage?.((message) => {
      if (message?.type === "request-snapshot") publishSnapshot();
      if (message?.type === "mini-visibility") setMiniVisible(Boolean((message as { visible?: boolean }).visible));
      if (message?.type === "cmd") handleMiniCmd(message);
    });
    const channel = getMiniSyncChannel();
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "cmd") handleMiniCmd(event.data);
    };
    channel?.addEventListener("message", onMessage);
    return () => { unsubscribe?.(); channel?.removeEventListener("message", onMessage); };
  }, [currentTrack, isPlaying, dspPreset, mixStatus, volume, isMuted, togglePlay, nextTrack, prevTrack, setVolume]);

  const seek = useCallback(
    (seconds: number) => {
      cancelMixTransition();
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
    [effectiveEngine, setProgressSafe, cancelMixTransition]
  );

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

      const currentAudioId = currentTrack
        ? playMode === "video" && activeMusicVideoId && !isSameRecordingVideo
          ? activeMusicVideoId
          : studioAudioVideoId || currentTrack.video_id
        : null;
      const nextAudioId = currentTrack
        ? mode === "video" && activeMusicVideoId && !isSameRecordingVideo
          ? activeMusicVideoId
          : studioAudioVideoId || currentTrack.video_id
        : null;
      const willSwapAudio = Boolean(currentAudioId && nextAudioId && currentAudioId !== nextAudioId);

      if (willSwapAudio) {
        pendingSeekRef.current = 0;
        setProgressSafe(0);
        setSeekNonce((n) => n + 1);
      }

      setVideoError(null);
      setVideoBuffering(false);
      setPlayModeState(mode);
      ensureAudioAnalyser(audioRef.current);
      if (mode === "video") {
        setNowPlayingOpen(true);
      } else {
        pausedForVideoRef.current = false;
        if (!willSwapAudio && isPlaying && audioRef.current && audioRef.current.paused) {
          audioRef.current.play().catch(() => {});
        }
      }
    },
    [
      playMode,
      musicVideo,
      currentTrack,
      activeMusicVideoId,
      studioAudioVideoId,
      isSameRecordingVideo,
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

  // Auto Beat-Match & Dual-Deck Crossfade Engine
  useEffect(() => {
    if (
      !autoMix ||
      !isPlaying ||
      !currentTrack ||
      effectiveEngine !== "stream" ||
      repeatMode === "one" ||
      queue.length === 0
    ) {
      if (!autoMix) {
        forceMixNowRef.current = false;
        setMixStatus((prev) =>
          prev.phase === "idle"
            ? prev
            : { phase: "idle", currentBpm: null, nextBpm: null, beatMatched: false, label: "" }
        );
      }
      return;
    }

    // Determine next index (pre-picking shuffle deterministically for this track)
    let nextIdx: number | null = null;
    if (shuffle && queue.length > 1) {
      if (prePickedShuffleIdxRef.current && prePickedShuffleIdxRef.current.forIndex === currentIndex) {
        nextIdx = prePickedShuffleIdxRef.current.nextIndex;
      } else {
        let rand = Math.floor(Math.random() * queue.length);
        if (rand === currentIndex) rand = (currentIndex + 1) % queue.length;
        prePickedShuffleIdxRef.current = { forIndex: currentIndex, nextIndex: rand };
        nextIdx = rand;
      }
    } else if (currentIndex + 1 < queue.length) {
      nextIdx = currentIndex + 1;
    } else if (repeatMode === "all" && queue.length > 0) {
      nextIdx = 0;
    }

    if (nextIdx === null || nextIdx === currentIndex) {
      setMixStatus({
        phase: "idle",
        currentBpm: null,
        nextBpm: null,
        beatMatched: false,
        label: "End of queue",
      });
      return;
    }

    const nextTrackItem = queue[nextIdx];
    if (!nextTrackItem) return;

    const abortCtrl = new AbortController();
    const cachedA = getCachedBeatAnalysis(currentTrack.video_id);
    const cachedB = getCachedBeatAnalysis(nextTrackItem.video_id);
    let analysisA: TrackBeatAnalysis | null = cachedA;
    let analysisB: TrackBeatAnalysis | null = cachedB;
    let preloadedStandby = false;
    let triggered = false;
    forceMixNowRef.current = false;

    let analysisStartTimer: number | null = null;
    if (cachedA && cachedB) {
      const previewPlan = chooseTransitionPlan(
        cachedA,
        cachedB,
        durationRef.current || cachedA.durationSec || 180
      );
      setMixStatus((prev) =>
        prev.phase === "ready" &&
        prev.currentBpm === cachedA.bpm &&
        prev.nextBpm === cachedB.bpm &&
        prev.beatMatched === previewPlan.beatMatched
          ? prev
          : {
              phase: "ready",
              currentBpm: cachedA.bpm,
              nextBpm: cachedB.bpm,
              beatMatched: previewPlan.beatMatched,
              label: previewPlan.label,
              mixStartSec: Number.isFinite(previewPlan.triggerSec) ? previewPlan.triggerSec : null,
            }
      );
    } else {
      setMixStatus({
        phase: "analyzing",
        currentBpm: cachedA?.bpm ?? null,
        nextBpm: cachedB?.bpm ?? null,
        beatMatched: false,
        label: "Analyzing beats…",
      });
    }

    const runAnalysis = async () => {
      let a: TrackBeatAnalysis | null = cachedA;
      let b: TrackBeatAnalysis | null = cachedB;
      try {
        [a, b] = await Promise.all([
          cachedA
            ? Promise.resolve(cachedA)
            : analyzeTrackBeats(
                currentTrack.video_id,
                getPlayerStreamUrl(currentTrack.video_id),
                currentTrack.duration_seconds ?? undefined,
                abortCtrl.signal
              ),
          cachedB
            ? Promise.resolve(cachedB)
            : analyzeTrackBeats(
                nextTrackItem.video_id,
                getPlayerStreamUrl(nextTrackItem.video_id),
                nextTrackItem.duration_seconds ?? undefined,
                abortCtrl.signal
              ),
        ]);
      } catch {
        // Fall back to a standard crossfade plan if analysis fails instead of sticking in "analyzing".
      }
      if (abortCtrl.signal.aborted || triggered || mixTransitionRef.current.active) return;
      analysisA = a;
      analysisB = b;

      const bpmA = a?.bpm ?? null;
      const bpmB = b?.bpm ?? null;
      const previewPlan = chooseTransitionPlan(a, b, durationRef.current || a?.durationSec || 180);

      setMixStatus({
        phase: "ready",
        currentBpm: bpmA,
        nextBpm: bpmB,
        beatMatched: previewPlan.beatMatched,
        label: previewPlan.label,
        mixStartSec: Number.isFinite(previewPlan.triggerSec) ? previewPlan.triggerSec : null,
      });
    };

    if (!cachedA || !cachedB) {
      analysisStartTimer = window.setTimeout(() => {
        if (!abortCtrl.signal.aborted) {
          void runAnalysis();
        }
      }, 1000);
    }

    const pollId = window.setInterval(() => {
      if (abortCtrl.signal.aborted || triggered || mixTransitionRef.current.active) return;
      const activeEl = audioRef.current;
      const standbyEl = getStandbyAudio();
      if (!activeEl || !standbyEl) return;

      const dur = activeEl.duration || durationRef.current || analysisA?.durationSec || 0;
      if (!Number.isFinite(dur) || dur < 18) return;

      const cur = activeEl.currentTime;
      const plan = chooseTransitionPlan(analysisA, analysisB, dur);
      const triggerSec = plan.triggerSec;

      const forceNow = forceMixNowRef.current;
      // Preload standby deck ~25s before transition and pre-seek to introEntrySec
      if (!preloadedStandby && (forceNow || triggerSec - cur <= 28)) {
        preloadedStandby = true;
        const standbyUrl = getPlayerStreamUrl(nextTrackItem.video_id);
        standbyEl.src = standbyUrl;
        standbyEl.volume = isMutedRef.current ? 0 : volumeRef.current;
        standbyEl.playbackRate = 1;
        standbyEl.load();
        const preSeekEntry = analysisB && analysisB.introEntrySec > 0.05 ? analysisB.introEntrySec : 0;
        if (preSeekEntry > 0) {
          const applyPreSeek = () => {
            if (standbyEl.duration > 0 && preSeekEntry < standbyEl.duration - 10) {
              standbyEl.currentTime = preSeekEntry;
            }
          };
          if (standbyEl.readyState >= 1) {
            applyPreSeek();
          } else {
            standbyEl.addEventListener("loadedmetadata", applyPreSeek, { once: true });
          }
        }
        const ctrlB = getDeckAudioControls(standbyEl);
        if (ctrlB) {
          const now = ctrlB.ctx.currentTime;
          ctrlB.gainNode.gain.setValueAtTime(0, now);
        }
      }

      if (((cur >= triggerSec) || forceNow) && standbyEl.readyState >= 2) {
        triggered = true;
        forceMixNowRef.current = false;
        clearInterval(pollId);

        const { style, overlapSec, beatMatched, tempoRatio, gainCompB, label } = plan;

        const baseRate = dspPresetRef.current === "slowed" ? 0.88 : 1;
        standbyEl.preservesPitch = dspPresetRef.current !== "slowed";
        standbyEl.playbackRate = beatMatched ? tempoRatio * baseRate : baseRate;
        const entrySec = analysisB && analysisB.introEntrySec > 0.05 ? analysisB.introEntrySec : 0;
        if (
          entrySec > 0 &&
          Math.abs(standbyEl.currentTime - entrySec) > 0.35 &&
          entrySec < (standbyEl.duration || 999) - 10
        ) {
          standbyEl.currentTime = entrySec;
        }
        standbyEl.volume = isMutedRef.current ? 0 : volumeRef.current;

        const ctrlA = getDeckAudioControls(activeEl);
        const ctrlB = getDeckAudioControls(standbyEl);
        if (ctrlA && ctrlA.ctx.state === "suspended") {
          ctrlA.ctx.resume().catch(() => {});
        }
        if (ctrlA && style === "echo-out") {
          const beatSec = analysisA?.beatPeriodSec || 0.5;
          // Dotted-eighth / 3/4 beat echo delay clamped to [0.18s, 0.75s]
          const delaySec = Math.min(0.75, Math.max(0.18, beatSec * 0.75));
          ctrlA.echoDelay.delayTime.setValueAtTime(delaySec, ctrlA.ctx.currentTime);
        }
        if (ctrlB) {
          const now = ctrlB.ctx.currentTime;
          ctrlB.gainNode.gain.setValueAtTime(0.001, now);
          if (style === "3band-blend") {
            ctrlB.highpass.frequency.setValueAtTime(220, now);
            ctrlB.lowShelf.gain.setValueAtTime(-24, now);
            ctrlB.midPeak.gain.setValueAtTime(-12, now);
            ctrlB.highShelf.gain.setValueAtTime(-16, now);
          } else if (style === "filter-drop") {
            ctrlB.lowpass.frequency.setValueAtTime(1200, now);
          }
        }

        standbyEl.play().catch(() => {});

        const tr = mixTransitionRef.current;
        tr.active = true;
        tr.outgoingEl = activeEl;
        tr.incomingEl = standbyEl;
        tr.handedOver = false;

        setMixArtworkPair({ outgoing: currentTrack, incoming: nextTrackItem });

        setMixStatus({
          phase: "mixing",
          currentBpm: analysisA?.bpm ?? null,
          nextBpm: analysisB?.bpm ?? null,
          beatMatched,
          label,
          mixStartSec: Number.isFinite(plan.triggerSec) ? plan.triggerSec : null,
        });

        const startMs = performance.now();
        const durationMs = overlapSec * 1000;
        const bandsScratchA = createAudioBandsScratch();
        const bandsScratchB = createAudioBandsScratch();

        const step = (nowMs: number) => {
          if (!tr.active) return;
          const t = Math.max(0, Math.min(1, (nowMs - startMs) / durationMs));
          const bandsA = sampleAudioBands(activeEl, true, nowMs, bandsScratchA);
          const bandsB = sampleAudioBands(standbyEl, true, nowMs, bandsScratchB);
          const kickDuckA = bandsB.live ? bandsB.beat : 0;

          const safeGainCompB = Number.isFinite(gainCompB) ? gainCompB : 1;
          let gainA = Math.cos(t * Math.PI * 0.5) * (1 - 0.18 * kickDuckA);
          let gainB = Math.sin(t * Math.PI * 0.5) * safeGainCompB;

          if (style === "3band-blend") {
            // Reactive 3-band DJ blend: highs swap first, bass swaps with live sidechain kick-ducking
            if (ctrlA) {
              const ctxNow = ctrlA.ctx.currentTime;
              ctrlA.gainNode.gain.setTargetAtTime(gainA, ctxNow, 0.015);
              const baseLowA = t < 0.4 ? 0 : Math.min(1, (t - 0.4) / 0.16) * -26;
              const lowCutA = Math.max(-28, baseLowA - kickDuckA * 10);
              const hpA = t < 0.4 ? 20 : 20 + Math.min(1, (t - 0.4) / 0.35) * 260;
              const midCutA = t < 0.22 ? 0 : Math.min(1, (t - 0.22) / 0.5) * -15;
              const highCutA = t < 0.45 ? 0 : Math.min(1, (t - 0.45) / 0.45) * -18;
              ctrlA.lowShelf.gain.setTargetAtTime(lowCutA, ctxNow, 0.015);
              ctrlA.highpass.frequency.setTargetAtTime(hpA, ctxNow, 0.015);
              ctrlA.midPeak.gain.setTargetAtTime(midCutA, ctxNow, 0.02);
              ctrlA.highShelf.gain.setTargetAtTime(highCutA, ctxNow, 0.02);
            }
            if (ctrlB) {
              const ctxNow = ctrlB.ctx.currentTime;
              ctrlB.gainNode.gain.setTargetAtTime(gainB, ctxNow, 0.015);
              const highB = t < 0.35 ? -16 + (t / 0.35) * 16 : 0;
              const lowB = t < 0.4 ? -24 : -24 + Math.min(1, (t - 0.4) / 0.18) * 24;
              const hpB = t < 0.4 ? 220 : 220 - Math.min(1, (t - 0.4) / 0.2) * 200;
              const midB = t < 0.2 ? -12 : -12 + Math.min(1, (t - 0.2) / 0.5) * 12;
              ctrlB.highShelf.gain.setTargetAtTime(highB, ctxNow, 0.02);
              ctrlB.lowShelf.gain.setTargetAtTime(lowB, ctxNow, 0.015);
              ctrlB.highpass.frequency.setTargetAtTime(hpB, ctxNow, 0.015);
              ctrlB.midPeak.gain.setTargetAtTime(midB, ctxNow, 0.02);
            }
          } else if (style === "filter-drop") {
            // Resonant low-pass sweep with beat-pulse on Track A, clean cut at t=0.78 as Track B drops
            gainA = (t < 0.78 ? Math.cos((t / 0.78) * Math.PI * 0.32) : Math.max(0, (1 - t) / 0.22) * 0.3) * (1 - 0.16 * kickDuckA);
            gainB = Math.sin(Math.min(1, t * 1.18) * Math.PI * 0.5) * safeGainCompB;
            if (ctrlA) {
              const ctxNow = ctrlA.ctx.currentTime;
              ctrlA.gainNode.gain.setTargetAtTime(gainA, ctxNow, 0.015);
              const beatPulse = bandsA.live ? 1 + bandsA.beat * 0.35 : 1;
              const lpFreqA = Math.min(19000, 18000 * Math.pow(210 / 18000, Math.min(1, t * 1.12)) * beatPulse);
              ctrlA.lowpass.frequency.setTargetAtTime(lpFreqA, ctxNow, 0.015);
              ctrlA.lowpass.Q.setTargetAtTime(0.8 + Math.sin(t * Math.PI) * 3.6, ctxNow, 0.02);
            }
            if (ctrlB) {
              const ctxNow = ctrlB.ctx.currentTime;
              ctrlB.gainNode.gain.setTargetAtTime(gainB, ctxNow, 0.015);
              const lpFreqB = 1100 * Math.pow(20000 / 1100, Math.min(1, t * 1.25));
              ctrlB.lowpass.frequency.setTargetAtTime(lpFreqB, ctxNow, 0.02);
            }
          } else if (style === "echo-out") {
            // BPM-synced Echo-Out wash: sweep Track A's bass out immediately while its highs echo into space
            gainA = Math.max(0, 1 - Math.pow(t / 0.62, 1.4));
            gainB = (t < 0.2 ? t / 0.2 : 1) * safeGainCompB;
            if (ctrlA) {
              const ctxNow = ctrlA.ctx.currentTime;
              ctrlA.gainNode.gain.setTargetAtTime(gainA, ctxNow, 0.015);
              ctrlA.highpass.frequency.setTargetAtTime(20 + Math.min(1, t * 1.8) * 850, ctxNow, 0.02);
              const sendAmt = t < 0.5 ? (t / 0.5) * 0.84 : Math.max(0, (1 - t) / 0.5) * 0.84;
              const fbAmt = t < 0.78 ? 0.58 : Math.max(0, (1 - t) / 0.22) * 0.58;
              ctrlA.echoSend.gain.setTargetAtTime(sendAmt, ctxNow, 0.015);
              ctrlA.echoFeedback.gain.setTargetAtTime(fbAmt, ctxNow, 0.015);
            }
            if (ctrlB) {
              ctrlB.gainNode.gain.setTargetAtTime(gainB, ctrlB.ctx.currentTime, 0.015);
            }
          } else {
            // tape-drop: vinyl brake + resonant low-pass on Track A into immediate Track B beat-1 drop
            gainA = Math.max(0, 1 - t * 1.15);
            gainB = Math.min(1, t * 1.45) * safeGainCompB;
            activeEl.preservesPitch = false;
            activeEl.playbackRate = Math.max(0.4, 1 - t * 0.6);
            if (ctrlA) {
              ctrlA.gainNode.gain.setTargetAtTime(gainA, ctrlA.ctx.currentTime, 0.015);
              ctrlA.lowpass.frequency.setTargetAtTime(16000 * Math.pow(320 / 16000, t), ctrlA.ctx.currentTime, 0.015);
              ctrlA.lowpass.Q.setTargetAtTime(2.6, ctrlA.ctx.currentTime, 0.02);
            }
            if (ctrlB) {
              ctrlB.gainNode.gain.setTargetAtTime(gainB, ctrlB.ctx.currentTime, 0.015);
            }
          }

          if (!ctrlA) {
            activeEl.volume = (isMutedRef.current ? 0 : volumeRef.current) * gainA;
          }
          if (!ctrlB) {
            standbyEl.volume = (isMutedRef.current ? 0 : volumeRef.current) * Math.min(1, gainB);
          }

          // Handover at midpoint so UI, lyrics, and progress flip to the incoming track
          if (!tr.handedOver && t >= 0.5) {
            tr.handedOver = true;
            rememberPlayedTrack();
            activeDeckRef.current = activeDeckRef.current === "A" ? "B" : "A";
            audioRef.current = standbyEl;
            setAudioElement(standbyEl);
            setProgressSafe(standbyEl.currentTime);
            if (standbyEl.duration > 0) setDurationSafe(standbyEl.duration);
            skipNextTrackLoadRef.current = `${nextTrackItem.video_id}:${nextIdx}`;
            prePickedShuffleIdxRef.current = null;
            updateTrackWithTransition(() => {
              setTrackTransitionDir("next");
              setCurrentIndex(nextIdx!);
            });
          }

          if (t < 1) {
            return;
          }
          if (tr.rafId !== null) {
            window.clearInterval(tr.rafId);
            tr.rafId = null;
          }
          {
            tr.active = false;
            setMixArtworkPair(null);
            activeEl.pause();
            activeEl.removeAttribute("src");
            resetDeckAudioProcessing(activeEl);
            resetDeckAudioProcessing(standbyEl);
            standbyEl.volume = isMutedRef.current ? 0 : volumeRef.current;

            // Smoothly ease playbackRate back to target base rate over 3.5s after mix completes
            const targetBaseRate = dspPresetRef.current === "slowed" ? 0.88 : 1;
            const startRate = standbyEl.playbackRate;
            if (Math.abs(startRate - targetBaseRate) > 0.002) {
              const easeStart = performance.now();
              const easeMs = 3500;
              const easeStep = (eNow: number) => {
                const et = Math.min(1, (eNow - easeStart) / easeMs);
                standbyEl.playbackRate = startRate + (targetBaseRate - startRate) * et;
                if (et >= 1 || audioRef.current !== standbyEl) {
                  standbyEl.playbackRate = targetBaseRate;
                  if (tr.easeRafId !== null) {
                    window.clearInterval(tr.easeRafId);
                    tr.easeRafId = null;
                  }
                }
              };
              tr.easeRafId = window.setInterval(() => easeStep(performance.now()), 16);
            } else {
              standbyEl.playbackRate = targetBaseRate;
            }
          }
        };

        // Use setInterval instead of requestAnimationFrame so mixes run even when mainWindow is hidden for PiP.
        tr.rafId = window.setInterval(() => step(performance.now()), 16);
      }
    }, 150);

    return () => {
      abortCtrl.abort();
      if (analysisStartTimer !== null) clearTimeout(analysisStartTimer);
      clearInterval(pollId);
      forceMixNowRef.current = false;
      if (preloadedStandby && !mixTransitionRef.current.active) {
        const standby = getStandbyAudio();
        if (standby && standby !== audioRef.current) {
          standby.pause();
          standby.removeAttribute("src");
          resetDeckAudioProcessing(standby);
        }
      }
    };
  }, [
    autoMix,
    isPlaying,
    currentTrack,
    currentIndex,
    queue,
    shuffle,
    repeatMode,
    effectiveEngine,
    playMode,
    getStandbyAudio,
    rememberPlayedTrack,
    resetDeckAudioProcessing,
    setProgressSafe,
    setDurationSafe,
    updateTrackWithTransition,
  ]);

  useEffect(() => {
    if (!audioElement || mixTransitionRef.current.active) return;
    applyDspPreset(audioElement, dspPreset);
  }, [audioElement, currentTrack?.video_id, dspPreset]);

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
      trackTransitionDir,
      volume,
      isMuted,
      shuffle,
      repeatMode,
      playMode,
      effectiveEngine,
      autoRadio,
      autoMix,
      mixStatus,
      mixArtworkPair,
      toggleAutoMix,
      setAutoMix,
      triggerMixNow,
      dspPreset,
      setDspPreset,
      nowPlayingOpen,
      nowPlayingFullscreen,
      fullscreenLocked,
      toggleFullscreenLocked,
      exitNowPlayingFullscreen,
      nowPlayingTab,
      lyrics,
      loadingLyrics,
      animatedArtwork,
      musicVideo,
      loadingMusicVideo,
      videoLyricsOffsetMs,
      videoLyricsSegments,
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
      artworkStageRef,
      roomBackdropRef,
      getRoomCanvas,
      videoPreloadReady,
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
      retryPlayback,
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
      trackTransitionDir,
      volume,
      isMuted,
      shuffle,
      repeatMode,
      playMode,
      effectiveEngine,
      autoRadio,
      autoMix,
      mixStatus,
      mixArtworkPair,
      toggleAutoMix,
      setAutoMix,
      triggerMixNow,
      dspPreset,
      setDspPreset,
      nowPlayingOpen,
      nowPlayingFullscreen,
      fullscreenLocked,
      toggleFullscreenLocked,
      exitNowPlayingFullscreen,
      nowPlayingTab,
      lyrics,
      loadingLyrics,
      animatedArtwork,
      musicVideo,
      loadingMusicVideo,
      videoLyricsOffsetMs,
      videoLyricsSegments,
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
      getRoomCanvas,
      videoPreloadReady,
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
      retryPlayback,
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

        {/* Current track's <video> is mounted once in CustomVideoPlayer (reused for preload + playback).
            Next-track URL resolution is prefetched via prefetchPlayerStreams without downloading a
            second full video stream in parallel. */}

        {/* Hidden preloader for the next track's official music video so video-to-video transitions start immediately. */}
        {nextVideoPreloadUrl && (
          <video
            key={nextVideoPreloadUrl}
            src={nextVideoPreloadUrl}
            crossOrigin="anonymous"
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            className="fixed -left-[9999px] -top-[9999px] w-px h-px opacity-0 pointer-events-none"
          />
        )}

        {/* Dual hidden HTML5 audio decks (Deck A & Deck B) for seamless streaming & beat-matched crossfades */}
        {(["A", "B"] as const).map((deck) => (
          <audio
            key={`deck-${deck}`}
            ref={deck === "A" ? bindDeckA : bindDeckB}
            crossOrigin="anonymous"
            preload="auto"
            onTimeUpdate={(e) => {
              if (e.currentTarget !== audioRef.current) return;
              if (effectiveEngine === "stream") {
                setProgressSafe(e.currentTarget.currentTime);
              }
            }}
            onLoadedMetadata={(e) => {
              if (e.currentTarget !== audioRef.current) return;
              if (effectiveEngine === "stream" && e.currentTarget.duration > 0) {
                setDurationSafe(e.currentTarget.duration);
              }
            }}
            onWaiting={(e) => {
              if (e.currentTarget !== audioRef.current) return;
              if (effectiveEngine === "stream") {
                setIsBuffering(true);
                videoRef.current?.pause();
              }
            }}
            onPlaying={(e) => {
              if (e.currentTarget !== audioRef.current) return;
              if (effectiveEngine === "stream") {
                if (streamRetryTimerRef.current !== null) {
                  window.clearTimeout(streamRetryTimerRef.current);
                  streamRetryTimerRef.current = null;
                }
                if (currentTrack) {
                  streamRetryRef.current = { videoId: currentTrack.video_id, count: 0 };
                }
                setPlaybackError(null);
                ensureAudioAnalyser(e.currentTarget);
                setIsBuffering(false);
                setIsPlaying(true);
                if (playMode === "video" && videoRef.current && videoRef.current.readyState >= 3) {
                  const baseRate = e.currentTarget.playbackRate || 1;
                  if (Math.abs(videoRef.current.playbackRate - baseRate) > 0.005) {
                    videoRef.current.playbackRate = baseRate;
                  }
                  if (Math.abs(videoRef.current.currentTime - e.currentTarget.currentTime) > 0.15) {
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
            onEnded={(e) => {
              if (e.currentTarget !== audioRef.current) return;
              if (effectiveEngine === "stream") nextTrack();
            }}
            onError={(e) => {
              if (e.currentTarget !== audioRef.current) return;
              if (effectiveEngine !== "stream" || !currentTrack) return;
              const failedEl = e.currentTarget;
              const failedId = currentTrack.video_id;
              const resumeAt = progressRef.current || 0;
              if (streamRetryRef.current.videoId !== failedId) {
                streamRetryRef.current = { videoId: failedId, count: 0 };
              }
              const attempt = streamRetryRef.current.count + 1;
              streamRetryRef.current.count = attempt;

              void getPlayerStreamStatus(failedId).then((status) => {
                if (audioRef.current !== failedEl) return;
                if (status && !status.ok && status.code === "youtube_verification") {
                  setIsBuffering(false);
                  setIsPlaying(false);
                  setPlaybackError(status.message || "YouTube needs verification. Open Settings > Connections and sync YouTube Music.");
                  return;
                }
                if (attempt <= 1) {
                  setIsBuffering(true);
                  if (streamRetryTimerRef.current !== null) {
                    window.clearTimeout(streamRetryTimerRef.current);
                  }
                  streamRetryTimerRef.current = window.setTimeout(() => {
                    streamRetryTimerRef.current = null;
                    if (audioRef.current !== failedEl) return;
                    const base = getPlayerStreamUrl(failedId);
                    failedEl.src = `${base}${base.includes("?") ? "&" : "?"}_r=${attempt}`;
                    if (resumeAt > 0) {
                      try {
                        failedEl.currentTime = resumeAt;
                      } catch {
                        // Seek will apply after metadata loads.
                      }
                    }
                    failedEl.play().catch(() => {});
                  }, 900);
                  return;
                }
                if (status && !status.ok && status.message) {
                  setIsBuffering(false);
                  setIsPlaying(false);
                  setPlaybackError(status.message);
                  return;
                }
                // Automatic fallback to YouTube IFrame Player API only after audio retry fails
                pendingSeekRef.current = resumeAt;
                setEmbedFallbackForVideo(failedId);
              });
            }}
          />
        ))}
      </PlayerProgressContext.Provider>
    </PlayerContext.Provider>
  );
}
