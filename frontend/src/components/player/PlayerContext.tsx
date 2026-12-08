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
import {
  getPlayerHome,
  getPlayerLyrics,
  getPlayerStreamUrl,
  getSongRelated,
  getWatchQueue,
  PlayerLyricsResponse,
  PlayerRelatedResponse,
  PlayerTrackItem,
  prefetchPlayerStreams,
  ratePlayerTrack,
  resolvePlayerTrack,
  scrobblePlayerTrack,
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

interface PlayerContextValue {
  queue: PlayerTrackItem[];
  currentIndex: number;
  currentTrack: PlayerTrackItem | null;
  isPlaying: boolean;
  isBuffering: boolean;
  videoBuffering: boolean;
  videoError: string | null;
  videoQuality: VideoQuality;
  resolvingQuery: string | null;
  progress: number;
  duration: number;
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
  related: PlayerRelatedResponse | null;
  loadingRelated: boolean;
  playbackError: string | null;
  likedIds: Set<string>;
  libraryPlaylists: YTMPlaylistSummary[];
  isYtmAuthed: boolean;
  accountName: string | null;
  ytHostRef: React.RefObject<HTMLDivElement>;
  audioElement: HTMLAudioElement | null;
  videoRef: React.RefObject<HTMLVideoElement>;
  videoElement: HTMLVideoElement | null;
  bindVideoElement: (el: HTMLVideoElement | null) => void;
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
  getPlaybackTimeSec: () => number;
  switchLyricsSource: (sourceKey: string) => Promise<void>;
  setAutoRadio: (val: boolean) => void;
  setNowPlayingOpen: (open: boolean) => void;
  setNowPlayingTab: (tab: NowPlayingTab) => void;
  toggleLike: (videoId: string) => Promise<void>;
  closePlayer: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error("usePlayer must be used inside PlayerProvider");
  }
  return ctx;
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
  if (
    nextArtwork === current.artwork_url &&
    nextDur === current.duration_seconds &&
    nextDurText === current.duration_text &&
    nextAlbum === current.album &&
    nextAlbumId === current.album_id &&
    nextArtistId === current.artist_id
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
  const [volume, setVolumeState] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [playMode, setPlayModeState] = useState<PlayEngineMode>("song");
  const [videoQuality, setVideoQualityState] = useState<VideoQuality>(720);
  const [videoBuffering, setVideoBuffering] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [embedFallbackForVideo, setEmbedFallbackForVideo] = useState<string | null>(null);
  const [autoRadio, setAutoRadio] = useState(true);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [nowPlayingTab, setNowPlayingTab] = useState<NowPlayingTab>("upnext");
  const [lyrics, setLyrics] = useState<PlayerLyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [related, setRelated] = useState<PlayerRelatedResponse | null>(null);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const relatedCacheRef = useRef<Map<string, PlayerRelatedResponse>>(new Map());
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());

  const [libraryPlaylists, setLibraryPlaylists] = useState<YTMPlaylistSummary[]>([]);
  const [isYtmAuthed, setIsYtmAuthed] = useState(false);
  const [accountName, setAccountName] = useState<string | null>(null);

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
  const bindVideoElement = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoElement(el);
  }, []);
  const pausedForVideoRef = useRef(false);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytReadyRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);

  const activeSecondsRef = useRef(0);
  const scrobbledKeyRef = useRef<string | null>(null);
  const playInstanceRef = useRef(0);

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

  const refreshSidebarLibrary = useCallback(async () => {
    try {
      const home = await getPlayerHome(true);
      setIsYtmAuthed(home.is_authenticated);
      setAccountName(home.account_name || null);
      setLibraryPlaylists(home.library_playlists || []);
    } catch {
      // Backend might be booting
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getPlayerHome()
      .then((home) => {
        if (cancelled) return;
        setIsYtmAuthed(home.is_authenticated);
        setAccountName(home.account_name || null);
        setLibraryPlaylists(home.library_playlists || []);
      })
      .catch(() => {
        // Backend might be booting
      });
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
    };
  }, []);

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

  const nextTrack = useCallback(() => {
    if (queue.length === 0) return;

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
      setProgress(0);
      activeSecondsRef.current = 0;
      playInstanceRef.current += 1;
      scrobbledKeyRef.current = null;
      return;
    }

    if (shuffle && queue.length > 1) {
      let rand = Math.floor(Math.random() * queue.length);
      if (rand === currentIndex) {
        rand = (currentIndex + 1) % queue.length;
      }
      setCurrentIndex(rand);
      return;
    }

    if (currentIndex + 1 < queue.length) {
      setCurrentIndex(currentIndex + 1);
    } else if (repeatMode === "all" && queue.length > 0) {
      setCurrentIndex(0);
    } else if (autoRadio && currentTrack) {
      // Fetch Up Next radio if queue ended naturally
      getWatchQueue(currentTrack.video_id, 20)
        .then((wp) => {
          const existingIds = new Set(queue.map((t) => t.video_id));
          const additions = wp.tracks.filter((t) => !existingIds.has(t.video_id));
          if (additions.length > 0) {
            setQueue((prev) => [...prev, ...additions]);
            setCurrentIndex(queue.length);
          } else {
            setIsPlaying(false);
          }
        })
        .catch(() => setIsPlaying(false));
    } else {
      setIsPlaying(false);
    }
  }, [queue, currentIndex, repeatMode, shuffle, autoRadio, currentTrack, effectiveEngine, playMode]);

  useEffect(() => {
    nextTrackRef.current = nextTrack;
  }, [nextTrack]);

  const prevTrack = useCallback(() => {
    if (progress > 4) {
      if (effectiveEngine === "stream" && audioRef.current) {
        audioRef.current.currentTime = 0;
        if (videoRef.current && videoRef.current.readyState >= 1) {
          videoRef.current.currentTime = 0;
        }
      } else if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.seekTo(0, true);
      }
      setProgress(0);
      return;
    }
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
    } else if (repeatMode === "all" && queue.length > 0) {
      setCurrentIndex(queue.length - 1);
    }
  }, [progress, currentIndex, repeatMode, queue.length, effectiveEngine]);

  // Prefetch next 2 queue tracks whenever index changes
  useEffect(() => {
    if (currentIndex < 0 || queue.length === 0) return;
    const upcoming = queue
      .slice(currentIndex + 1, currentIndex + 3)
      .map((t) => t.video_id);
    if (upcoming.length > 0) {
      prefetchPlayerStreams(upcoming);
    }
  }, [currentIndex, queue]);

  // Reset scrobble counter and fetch rich lyrics when currentTrack changes
  useEffect(() => {
    if (!currentTrack) {
      setLyrics(null);
      setRelated(null);
      setLoadingRelated(false);
      setProgress(0);
      setDuration(0);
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
    setProgress(0);
    setDuration(currentTrack.duration_seconds || 0);

    const cachedRelated = relatedCacheRef.current.get(currentTrack.video_id) || null;
    setRelated(cachedRelated);

    let cancelled = false;
    setLoadingLyrics(true);
    getPlayerLyrics(currentTrack.video_id, {
      title: currentTrack.title,
      artist: currentTrack.artist,
      durationSeconds: currentTrack.duration_seconds,
    })
      .then((res) => {
        if (!cancelled) setLyrics(res);
      })
      .catch(() => {
        if (!cancelled) setLyrics(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.video_id, currentIndex]);

  // Lazy-fetch genuine YouTube Music Related sections when the Related tab is open
  useEffect(() => {
    const vid = currentTrack?.video_id;
    if (!nowPlayingOpen || nowPlayingTab !== "related" || !vid) return;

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
  }, [nowPlayingOpen, nowPlayingTab, currentTrack?.video_id]);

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

    const seekTarget = pendingSeekRef.current;
    pendingSeekRef.current = null;

    if (effectiveEngine === "stream") {
      // Stop embed player if it was active
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }

      const audio = audioRef.current;
      if (!audio) return;

      const streamUrl = getPlayerStreamUrl(currentTrack.video_id);
      setIsBuffering(true);
      audio.src = streamUrl;
      audio.volume = isMuted ? 0 : volume;
      audio.load();

      const onCanPlay = () => {
        if (seekTarget !== null && seekTarget > 0) {
          audio.currentTime = seekTarget;
        }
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
            videoId: currentTrack.video_id,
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
                if (seekTarget !== null && seekTarget > 0) {
                  ev.target.seekTo(seekTarget, true);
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
                  if (d > 0) setDuration(d);
                } else if (state === window.YT.PlayerState.PAUSED) {
                  setIsPlaying(false);
                } else if (state === window.YT.PlayerState.BUFFERING) {
                  setIsBuffering(true);
                } else if (state === window.YT.PlayerState.ENDED) {
                  nextTrackRef.current();
                }
              },
              onError: () => {
                setIsBuffering(false);
                setPlaybackError("Track unavailable for playback.");
              },
            },
          });
        } else if (ytReadyRef.current) {
          try {
            ytPlayerRef.current.loadVideoById({
              videoId: currentTrack.video_id,
              startSeconds: seekTarget || 0,
            });
            setIsPlaying(true);
          } catch {
            // Re-init if stale
          }
        }
      });

      return () => {
        cancelled = true;
      };
    }
  }, [currentTrack?.video_id, currentIndex, effectiveEngine]);

  // Poll YouTube embed progress when in embed mode
  useEffect(() => {
    if (effectiveEngine !== "embed" || !isPlaying) return;
    const id = setInterval(() => {
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          const cur = ytPlayerRef.current.getCurrentTime();
          const dur = ytPlayerRef.current.getDuration();
          if (typeof cur === "number") setProgress(cur);
          if (typeof dur === "number" && dur > 0) setDuration(dur);
        } catch {}
      }
    }, 500);
    return () => clearInterval(id);
  }, [effectiveEngine, isPlaying]);

  // Active listen-time counter -> scrobble to moosik.db after 30s real playback
  useEffect(() => {
    if (!currentTrack || !isPlaying || isBuffering) return;
    const key = `${playInstanceRef.current}:${currentTrack.video_id}`;

    const timer = setInterval(() => {
      activeSecondsRef.current += 1;
      if (activeSecondsRef.current >= 30 && scrobbledKeyRef.current !== key) {
        scrobbledKeyRef.current = key;
        const durMs = Math.round((duration || currentTrack.duration_seconds || 210) * 1000);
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
  }, [currentTrack, isPlaying, isBuffering, duration]);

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
    if (effectiveEngine !== "stream" || playMode !== "video") {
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
        if (drift > 0.35) {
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
  }, [effectiveEngine, playMode, videoError, videoBuffering]);

  const pauseAudioForVideoBuffer = useCallback(() => {
    if (effectiveEngine !== "stream" || playMode !== "video") return;
    setVideoBuffering(true);
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      pausedForVideoRef.current = true;
      audio.pause();
    }
  }, [effectiveEngine, playMode]);

  const syncAudioWithVideoReady = useCallback(() => {
    setVideoBuffering(false);
    setVideoError(null);
    const audio = audioRef.current;
    const video = videoRef.current;
    if (!audio || !video) return;

    if (Math.abs(video.currentTime - audio.currentTime) > 0.25) {
      video.currentTime = audio.currentTime;
    }

    if (pausedForVideoRef.current) {
      pausedForVideoRef.current = false;
      audio
        .play()
        .then(() => {
          setIsPlaying(true);
          video.play().catch(() => {});
        })
        .catch(() => {});
    } else if (isPlaying && !audio.paused) {
      video.play().catch(() => {});
    }
  }, [isPlaying]);

  const getPlaybackTimeSec = useCallback(() => {
    if (effectiveEngine === "stream" && audioRef.current) {
      return audioRef.current.currentTime || 0;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number") return t;
      } catch {}
    }
    return progress;
  }, [effectiveEngine, progress]);

  const switchLyricsSource = useCallback(
    async (sourceKey: string) => {
      if (!currentTrack) return;
      setLoadingLyrics(true);
      try {
        const res = await getPlayerLyrics(currentTrack.video_id, {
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
      const clamped = Math.max(0, Math.min(seconds, duration || seconds));
      setProgress(clamped);
      if (effectiveEngine === "stream" && audioRef.current) {
        audioRef.current.currentTime = clamped;
        if (videoRef.current && videoRef.current.readyState >= 1) {
          videoRef.current.currentTime = clamped;
        }
      } else if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.seekTo(clamped, true);
      }
    },
    [duration, effectiveEngine]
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
      setVideoError(null);
      setPlayModeState(mode);
      if (mode === "video") {
        setNowPlayingOpen(true);
      }
    },
    [playMode]
  );

  const setVideoQuality = useCallback((q: VideoQuality) => {
    setVideoQualityState(q);
    setVideoError(null);
    try {
      localStorage.setItem("moosik_video_quality", String(q));
    } catch {}
  }, []);

  const playTrack = useCallback(
    async (track: PlayerTrackItem, opts?: { startRadio?: boolean }) => {
      setEmbedFallbackForVideo(null);
      setQueue([track]);
      setCurrentIndex(0);

      if (opts?.startRadio !== false && autoRadio) {
        getWatchQueue(track.video_id, 24)
          .then((wp) => {
            const canonical = wp.tracks.find((t) => t.video_id === track.video_id);
            const extras = wp.tracks.filter((t) => t.video_id !== track.video_id);
            setQueue((prev) => {
              if (prev[0]?.video_id !== track.video_id) return prev;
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
          .catch(() => {});
      }
    },
    [autoRadio]
  );

  const playTrackByQuery = useCallback(
    async (artist: string, track: string, artworkUrl?: string | null) => {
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

  const playList = useCallback((tracks: PlayerTrackItem[], startIndex: number = 0, shuffleStart: boolean = false) => {
    if (!tracks.length) return;
    setEmbedFallbackForVideo(null);
    setQueue(tracks);
    if (shuffleStart) {
      setShuffle(true);
      setCurrentIndex(Math.floor(Math.random() * tracks.length));
    } else {
      setCurrentIndex(Math.max(0, Math.min(startIndex, tracks.length - 1)));
    }
  }, []);

  const addToQueue = useCallback((track: PlayerTrackItem) => {
    setQueue((prev) => {
      if (prev.length === 0) {
        setCurrentIndex(0);
        return [track];
      }
      return [...prev, track];
    });
  }, []);

  const playNextInQueue = useCallback(
    (track: PlayerTrackItem) => {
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
    [currentIndex]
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
        setEmbedFallbackForVideo(null);
        setCurrentIndex(index);
      }
    },
    [queue.length]
  );

  const startRadioForTrack = useCallback(async (track: PlayerTrackItem) => {
    setEmbedFallbackForVideo(null);
    setQueue([track]);
    setCurrentIndex(0);
    try {
      const wp = await getWatchQueue(track.video_id, 25);
      const canonical = wp.tracks.find((t) => t.video_id === track.video_id);
      const extras = wp.tracks.filter((t) => t.video_id !== track.video_id);
      setQueue((prev) => {
        if (prev[0]?.video_id !== track.video_id) return prev;
        const upgradedHead = mergeCanonicalTrack(prev[0], canonical);
        return [upgradedHead, ...extras];
      });
    } catch {}
  }, []);

  const toggleLike = useCallback(
    async (videoId: string) => {
      const nextLiked = new Set(likedIds);
      const willLike = !nextLiked.has(videoId);
      if (willLike) nextLiked.add(videoId);
      else nextLiked.delete(videoId);
      setLikedIds(nextLiked);
      if (isYtmAuthed) {
        try {
          await ratePlayerTrack(videoId, willLike ? "LIKE" : "INDIFFERENT");
        } catch {}
      }
    },
    [likedIds, isYtmAuthed]
  );

  const closePlayer = useCallback(() => {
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
  }, []);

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
    newPlaylistModalOpen,
    editPlaylistTarget,
    saveTrackTarget,
  ]);

  return (
    <PlayerContext.Provider
      value={{
        queue,
        currentIndex,
        currentTrack,
        isPlaying,
        isBuffering,
        videoBuffering,
        videoError,
        videoQuality,
        resolvingQuery,
        progress,
        duration,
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
        related,
        loadingRelated,
        playbackError,
        likedIds,
        libraryPlaylists,
        isYtmAuthed,
        accountName,
        ytHostRef,
        audioElement,
        videoRef,
        videoElement,
        bindVideoElement,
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
        getPlaybackTimeSec,
        switchLyricsSource,
        setAutoRadio,
        setNowPlayingOpen,
        setNowPlayingTab,
        toggleLike,
        closePlayer,
      }}
    >
      {children}

      {/* Hidden HTML5 audio element for ad-free yt-dlp streaming */}
      <audio
        ref={bindAudioElement}
        crossOrigin="anonymous"
        preload="auto"
        onTimeUpdate={(e) => {
          if (effectiveEngine === "stream") {
            setProgress(e.currentTarget.currentTime);
          }
        }}
        onLoadedMetadata={(e) => {
          if (effectiveEngine === "stream" && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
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
            if (playMode === "video" && videoRef.current && videoRef.current.readyState >= 1) {
              if (Math.abs(videoRef.current.currentTime - e.currentTarget.currentTime) > 0.3) {
                videoRef.current.currentTime = e.currentTarget.currentTime;
              }
              videoRef.current.play().catch(() => {});
            }
          }
        }}
        onEnded={() => {
          if (effectiveEngine === "stream") nextTrack();
        }}
        onError={() => {
          if (effectiveEngine === "stream" && currentTrack) {
            // Automatic fallback to YouTube IFrame Player API
            pendingSeekRef.current = progress;
            setEmbedFallbackForVideo(currentTrack.video_id);
          }
        }}
      />
    </PlayerContext.Provider>
  );
}
