"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookmarkPlus, Disc3, ListMusic, ListPlus, Loader2, Minimize2, Music2, Play, Radio, Trash2, X } from "lucide-react";
import { getArtworkSrc, getPlayerLyrics, PlayerLyricsResponse, PlayerShelfItem } from "@/lib/api";
import type { DspPreset } from "@/lib/audioAnalyser";
import { getNextRoomMood, ROOM_MOOD_OPTIONS, useRoomMood } from "@/lib/roomMood";
import { useShortcuts } from "@/lib/shortcuts";
import BetterLyricsView from "./BetterLyricsView";
import CustomVideoPlayer from "./CustomVideoPlayer";
import { usePlayer, type MixArtworkPair } from "./PlayerContext";
import MixArtworkTransition, { type MixArtPhase } from "./MixArtworkTransition";
import SwarmEdgeOverlay from "./SwarmEdgeOverlay";
import SwissPosterLyrics from "./SwissPosterLyrics";
import TrackArtwork from "./TrackArtwork";
import YouAndThisSongCard from "./YouAndThisSongCard";
import MixtapeJCardModal from "@/components/wander/MixtapeJCardModal";
import CompactWanderCard from "./CompactWanderCard";

function resolveShelfHref(item: PlayerShelfItem): string {
  if (item.playlist_id) {
    return `/playlist/${encodeURIComponent(item.playlist_id)}`;
  }
  if (item.item_type === "album" && item.browse_id) {
    return `/album/${encodeURIComponent(item.browse_id)}`;
  }
  if (item.item_type === "artist" && (item.artist_id || item.browse_id)) {
    return `/channel/${encodeURIComponent((item.artist_id || item.browse_id)!)}`;
  }
  if (item.browse_id && item.browse_id.startsWith("VL")) {
    return `/playlist/${encodeURIComponent(item.browse_id.slice(2))}`;
  }
  if (item.browse_id && item.browse_id.startsWith("MPRE")) {
    return `/album/${encodeURIComponent(item.browse_id)}`;
  }
  if (item.browse_id && item.browse_id.startsWith("UC")) {
    return `/channel/${encodeURIComponent(item.browse_id)}`;
  }
  return "#";
}

function MixSwarmBorders({
  phase,
  audioElement,
  isPlaying,
}: {
  phase: MixArtPhase;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
}) {
  const [spread, setSpread] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setSpread(true), 32);
    return () => window.clearTimeout(t);
  }, []);

  const ringStyle = (side: "outgoing" | "incoming"): React.CSSProperties => {
    const base: React.CSSProperties = {
      position: "absolute",
      aspectRatio: "1 / 1",
      borderRadius: 12,
      overflow: "visible",
      transitionProperty: "left, top, width, transform, opacity",
      transitionTimingFunction: "cubic-bezier(0.32, 0.72, 0, 1)",
      willChange: "left, top, width, transform, opacity",
    };
    if (phase === "finish") {
      return side === "outgoing"
        ? { ...base, width: "46%", left: "-146%", top: "27%", transform: "scale(0.9)", opacity: 0, transitionDuration: "840ms" }
        : { ...base, width: "100%", left: "0%", top: "0%", transform: "scale(1)", opacity: 1, transitionDuration: "840ms" };
    }
    if (!spread) {
      return side === "outgoing"
        ? { ...base, width: "100%", left: "0%", top: "0%", transform: "scale(1)", opacity: 1, transitionDuration: "760ms" }
        : { ...base, width: "46%", left: "146%", top: "27%", transform: "scale(0.9)", opacity: 0, transitionDuration: "760ms" };
    }
    return {
      ...base,
      width: "46%",
      left: side === "outgoing" ? "1%" : "53%",
      top: "27%",
      transform: "scale(1)",
      opacity: 1,
      transitionDuration: "760ms",
    };
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-visible" aria-hidden="true">
      <div style={ringStyle("outgoing")}>
        <div className="pointer-events-none absolute -inset-[8px] rounded-[12px]">
          <SwarmEdgeOverlay
            artworkUrl={null}
            videoElement={null}
            audioElement={audioElement}
            isPlaying={isPlaying}
            active={true}
            loading={true}
            maxResolution={360}
            className="pointer-events-none h-full w-full rounded-[12px]"
          />
        </div>
      </div>
      <div style={ringStyle("incoming")}>
        <div className="pointer-events-none absolute -inset-[8px] rounded-[12px]">
          <SwarmEdgeOverlay
            artworkUrl={null}
            videoElement={null}
            audioElement={audioElement}
            isPlaying={isPlaying}
            active={true}
            loading={true}
            maxResolution={360}
            className="pointer-events-none h-full w-full rounded-[12px]"
          />
        </div>
      </div>
    </div>
  );
}

export default function NowPlayingSheet() {
  const {
    sessionHydrated,
    queue,
    currentIndex,
    currentTrack,
    autoMix,
    mixStatus,
    mixArtworkPair,
    triggerMixNow,
    isPlaying,
    seekNonce,
    playMode,
    effectiveEngine,
    autoRadio,
    dspPreset,
    setDspPreset,
    shuffle,
    repeatMode,
    nowPlayingOpen,
    nowPlayingFullscreen,
    fullscreenLocked,
    exitNowPlayingFullscreen,
    lyrics,
    loadingLyrics,
    animatedArtwork,
    musicVideo,
    loadingMusicVideo,
    videoLyricsOffsetMs,
    videoLyricsSegments,
    related,
    loadingRelated,
    videoError,
    ytHostRef,
    audioElement,
    videoElement,
    setVisualizerVideoElement,
    artworkStageRef,
    getRoomCanvas,
    setPlayMode,
    setAutoRadio,
    setNowPlayingOpen,
    playTrack,
    playTrackByQuery,
    addToQueue,
    jumpToIndex,
    removeFromQueue,
    reorderQueue,
    clearQueue,
    startRadioForTrack,
    openSaveToPlaylistModal,
    seek,
    getPlaybackTimeSec,
    switchLyricsSource,
    togglePlay,
    trackTransitionDir,
  } = usePlayer();
  const sheetOpen = sessionHydrated && nowPlayingOpen && Boolean(currentTrack);
  const [sheetPaintHidden, setSheetPaintHidden] = useState(!sheetOpen);

  useEffect(() => {
    if (sheetOpen) {
      setSheetPaintHidden(false);
      return;
    }
    const t = window.setTimeout(() => setSheetPaintHidden(true), 220);
    return () => window.clearTimeout(t);
  }, [sheetOpen]);

  type VisualMode = "apple" | "canvas" | "static" | "video";

  const activeQueueRowRef = useRef<HTMLDivElement | null>(null);
  const visualTabListRef = useRef<HTMLDivElement | null>(null);
  const visualTabBtnRefs = useRef<Partial<Record<VisualMode, HTMLButtonElement | null>>>({});
  const visualPillMeasuredRef = useRef(false);
  const [visualPill, setVisualPill] = useState<{
    left: number;
    width: number;
    ready: boolean;
    animate: boolean;
  }>({ left: 0, width: 0, ready: false, animate: false });

  const [drawerTab, setDrawerTab] = useState<"upnext" | "related" | null>(null);
  const [roomMood, setRoomMood] = useRoomMood();
  const { shortcuts } = useShortcuts();
  const [mixtapeModalOpen, setMixtapeModalOpen] = useState(false);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [artworkChoice, setArtworkChoice] = useState<"auto" | "apple" | "canvas" | "static">("auto");
  const [appleFailed, setAppleFailed] = useState(false);
  const [canvasFailed, setCanvasFailed] = useState(false);
  const [dragQueueIdx, setDragQueueIdx] = useState<number | null>(null);
  const [dragOverQueueIdx, setDragOverQueueIdx] = useState<number | null>(null);
  const [coverVideoUrl, setCoverVideoUrl] = useState<string | null>(null);
  const [coverVideoEl, setCoverVideoEl] = useState<HTMLVideoElement | null>(null);
  const [coverVideoReady, setCoverVideoReady] = useState(false);
  const [customVideoAspect, setCustomVideoAspect] = useState<number | null>(null);
  const [artworkSettled, setArtworkSettled] = useState(true);
  const [lyricsViewStyle, setLyricsViewStyle] = useState<"word" | "line" | "poster" | "hide">(() => {
    if (typeof window === "undefined") return "poster";
    try {
      const saved = localStorage.getItem("moosik_lyrics_view_style");
      if (saved === "word" || saved === "line" || saved === "poster" || saved === "hide") return saved;
    } catch {}
    return "poster";
  });
  const setGlobalLyricsViewStyle = useCallback((next: "word" | "line" | "poster" | "hide") => {
    setLyricsViewStyle(next);
    try {
      localStorage.setItem("moosik_lyrics_view_style", next);
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("moosik:lyrics-style", { detail: next }));
    }
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = (e: Event) => {
      const next = (e as CustomEvent).detail;
      if (next === "word" || next === "line" || next === "poster" || next === "hide") {
        setLyricsViewStyle(next);
      }
    };
    window.addEventListener("moosik:lyrics-style", onSync);
    return () => window.removeEventListener("moosik:lyrics-style", onSync);
  }, []);
  const prevTrackForSettleRef = useRef<string | null>(null);

  useEffect(() => {
    const vid = currentTrack?.video_id ?? null;
    if (prevTrackForSettleRef.current === null) {
      prevTrackForSettleRef.current = vid;
      return;
    }
    if (prevTrackForSettleRef.current !== vid) {
      prevTrackForSettleRef.current = vid;
      setArtworkSettled(false);
      const t = window.setTimeout(() => setArtworkSettled(true), 840);
      return () => window.clearTimeout(t);
    }
  }, [currentTrack?.video_id]);

  // During a mix the real artwork stage holds both covers side by side. When
  // the crossfade ends the new cover slides into the normal stage position and
  // the selected visual mode takes over again.
  const [mixDuoPair, setMixDuoPair] = useState<MixArtworkPair | null>(null);
  const [mixPhase, setMixPhase] = useState<MixArtPhase | null>(null);
  const swarmAnimRef = useRef<HTMLDivElement | null>(null);
  const lastSwarmTrackIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const vid = currentTrack?.video_id ?? null;
    if (!vid) return;
    if (lastSwarmTrackIdRef.current && lastSwarmTrackIdRef.current !== vid && !mixPhase) {
      const el = swarmAnimRef.current;
      if (el) {
        el.classList.remove("track-artwork-enter");
        void el.offsetWidth;
        el.classList.add("track-artwork-enter");
      }
    }
    lastSwarmTrackIdRef.current = vid;
  }, [currentTrack?.video_id, mixPhase]);
  const [mixOutgoingLyrics, setMixOutgoingLyrics] = useState<PlayerLyricsResponse | null>(null);
  const [mixIncomingLyrics, setMixIncomingLyrics] = useState<PlayerLyricsResponse | null>(null);
  const mixOutgoingClockRef = useRef<{ baseSec: number; startedAtMs: number }>({
    baseSec: 0,
    startedAtMs: 0,
  });
  const getOutgoingPlaybackTimeSec = useCallback(() => {
    const c = mixOutgoingClockRef.current;
    return c.baseSec + Math.max(0, (performance.now() - c.startedAtMs) / 1000);
  }, []);

  useEffect(() => {
    if (mixArtworkPair) {
      mixOutgoingClockRef.current = {
        baseSec: getPlaybackTimeSec(),
        startedAtMs: performance.now(),
      };
      setMixDuoPair(mixArtworkPair);
      setMixPhase("split");
      setMixOutgoingLyrics(
        lyrics && (!lyrics.video_id || lyrics.video_id === mixArtworkPair.outgoing.video_id)
          ? lyrics
          : null
      );
      setMixIncomingLyrics(null);
      let cancelled = false;
      void getPlayerLyrics(mixArtworkPair.incoming.video_id, {
        title: mixArtworkPair.incoming.title,
        artist: mixArtworkPair.incoming.artist,
        durationSeconds: mixArtworkPair.incoming.duration_seconds,
      })
        .then((res) => {
          if (!cancelled) setMixIncomingLyrics(res);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    setMixPhase((prev) => (prev === "split" ? "finish" : prev));
  }, [mixArtworkPair]);

  useEffect(() => {
    if (mixPhase !== "finish") return;
    const t = window.setTimeout(() => {
      setMixPhase(null);
      setMixDuoPair(null);
      setMixOutgoingLyrics(null);
      setMixIncomingLyrics(null);
    }, 860);
    return () => window.clearTimeout(t);
  }, [mixPhase]);

  const bindCoverVideo = useCallback((el: HTMLVideoElement | null) => {
    setCoverVideoEl(el);
    if (!el) {
      setCoverVideoReady(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    setArtworkChoice("auto");
    setAppleFailed(false);
    setCanvasFailed(false);
    setCoverVideoReady(false);
    setCoverVideoEl(null);
    setCustomVideoAspect(null);
    visualPillMeasuredRef.current = false;
  }, [currentTrack?.video_id]);

  useEffect(() => {
    if (!sheetOpen) {
      setDrawerTab(null);
    }
  }, [sheetOpen]);

  const showEmbedFallback = effectiveEngine === "embed";
  const appleUrl =
    animatedArtwork?.apple_video_url ||
    (animatedArtwork?.source === "apple_music" ? animatedArtwork.video_url : null) ||
    null;
  const appleFallbackUrl =
    animatedArtwork?.apple_fallback_url ||
    (animatedArtwork?.source === "apple_music" ? animatedArtwork.fallback_video_url : null) ||
    null;
  const canvasUrl =
    animatedArtwork?.spotify_canvas_url ||
    (animatedArtwork?.source === "spotify_canvas" ? animatedArtwork.video_url : null) ||
    null;

  const hasApple = !showEmbedFallback && !reducedMotion && Boolean(appleUrl) && !appleFailed;
  const hasCanvas = !showEmbedFallback && !reducedMotion && Boolean(canvasUrl) && !canvasFailed;
  const hasMusicVideo = Boolean(
    !showEmbedFallback &&
    currentTrack &&
    musicVideo?.video_id === currentTrack.video_id &&
    musicVideo.available &&
    musicVideo.music_video_id
  );
  const showCustomVideo = !showEmbedFallback && playMode === "video" && (hasMusicVideo || loadingMusicVideo);

  let activeVisualMode: VisualMode = "static";
  if (showCustomVideo) {
    activeVisualMode = "video";
  } else if (artworkChoice === "apple" && hasApple) {
    activeVisualMode = "apple";
  } else if (artworkChoice === "canvas" && hasCanvas) {
    activeVisualMode = "canvas";
  } else if (artworkChoice === "static") {
    activeVisualMode = "static";
  } else if (hasApple) {
    activeVisualMode = "apple";
  } else if (hasCanvas) {
    activeVisualMode = "canvas";
  }

  const visualOptions: Array<{ id: VisualMode; label: string }> = [];
  if (hasApple) visualOptions.push({ id: "apple", label: "Apple Art" });
  if (hasCanvas) visualOptions.push({ id: "canvas", label: "Canvas" });
  visualOptions.push({ id: "static", label: "Cover" });
  if (hasMusicVideo) visualOptions.push({ id: "video", label: "Video" });

  const visualOptionsKey = visualOptions.map((o) => o.id).join(",");

  // Customizable keyboard shortcuts while Now Playing is open (hold Shift to cycle backward)
  useEffect(() => {
    if (!sheetOpen || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      const pressed = e.key.toLowerCase();
      const delta: 1 | -1 = e.shiftKey ? -1 : 1;

      if (pressed === shortcuts.visualizerMode) {
        e.preventDefault();
        setRoomMood(getNextRoomMood(roomMood, delta));
        return;
      }

      if (pressed === shortcuts.playingMode) {
        if (visualOptions.length <= 1) return;
        e.preventDefault();
        const idx = visualOptions.findIndex((o) => o.id === activeVisualMode);
        const base = idx === -1 ? 0 : idx;
        const nextOpt = visualOptions[(base + delta + visualOptions.length) % visualOptions.length];
        if (nextOpt.id === "video") {
          setPlayMode("video");
        } else {
          setArtworkChoice(nextOpt.id);
          if (playMode !== "song") {
            setPlayMode("song");
          }
        }
        return;
      }

      if (pressed === shortcuts.lyricsMode) {
        if (!lyrics || !(lyrics.has_timestamps || lyrics.lyrics)) return;
        e.preventDefault();
        const hasWord = Boolean(lyrics.sync_type === "richsync" || lyrics.has_word_sync);
        const modes: Array<"poster" | "word" | "line" | "hide"> = hasWord
          ? ["poster", "word", "line", "hide"]
          : ["poster", "line", "hide"];
        const current =
          lyricsViewStyle === "word" && !hasWord ? "poster" : lyricsViewStyle;
        const idx = modes.indexOf(current);
        const base = idx === -1 ? 0 : idx;
        setGlobalLyricsViewStyle(modes[(base + delta + modes.length) % modes.length]);
        return;
      }

      if (pressed === shortcuts.audioMode && !showEmbedFallback) {
        e.preventDefault();
        const dspOrder: DspPreset[] = ["clean", "slowed", "wall", "vinyl"];
        const idx = dspOrder.indexOf(dspPreset);
        const base = idx === -1 ? 0 : idx;
        setDspPreset(dspOrder[(base + delta + dspOrder.length) % dspOrder.length]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    sheetOpen,
    shortcuts,
    roomMood,
    setRoomMood,
    visualOptions,
    activeVisualMode,
    playMode,
    setPlayMode,
    setArtworkChoice,
    lyrics,
    lyricsViewStyle,
    setGlobalLyricsViewStyle,
    showEmbedFallback,
    dspPreset,
    setDspPreset,
  ]);

  useLayoutEffect(() => {
    if (showEmbedFallback || visualOptions.length <= 1) {
      visualPillMeasuredRef.current = false;
      setVisualPill((prev) => (prev.ready ? { ...prev, ready: false, animate: false } : prev));
      return;
    }

    const measure = () => {
      const btn = visualTabBtnRefs.current[activeVisualMode];
      if (!btn || btn.offsetWidth === 0) return;
      const shouldAnimate = visualPillMeasuredRef.current && !reducedMotion;
      visualPillMeasuredRef.current = true;
      setVisualPill({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
        animate: shouldAnimate,
      });
    };

    measure();
    const listEl = visualTabListRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(listEl);
    return () => ro.disconnect();
  }, [activeVisualMode, visualOptionsKey, showEmbedFallback, visualOptions.length, nowPlayingOpen, reducedMotion]);

  // Keep the playing row visible in Up Next, even when a shuffle jump lands far down a long queue.
  useEffect(() => {
    if (!nowPlayingOpen || drawerTab !== "upnext") return;
    activeQueueRowRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [nowPlayingOpen, drawerTab, currentIndex]);

  useEffect(() => {
    setCoverVideoReady(false);
    if (activeVisualMode === "apple") {
      setCoverVideoUrl(appleUrl);
    } else if (activeVisualMode === "canvas") {
      setCoverVideoUrl(canvasUrl);
    } else {
      setCoverVideoUrl(null);
      setCoverVideoEl(null);
    }
  }, [activeVisualMode, appleUrl, canvasUrl]);

  const showAnimatedCover =
    !showCustomVideo &&
    !showEmbedFallback &&
    !reducedMotion &&
    (activeVisualMode === "apple" || activeVisualMode === "canvas") &&
    Boolean(coverVideoUrl);

  useEffect(() => {
    if (!coverVideoEl || !showAnimatedCover) return;
    if (isPlaying) {
      coverVideoEl.play().catch(() => {});
    } else {
      coverVideoEl.pause();
    }
  }, [coverVideoEl, showAnimatedCover, isPlaying]);

  const handleCoverVideoError = useCallback(() => {
    setCoverVideoReady(false);
    if (
      activeVisualMode === "apple" &&
      coverVideoUrl &&
      appleFallbackUrl &&
      coverVideoUrl !== appleFallbackUrl
    ) {
      setCoverVideoUrl(appleFallbackUrl);
      return;
    }
    if (activeVisualMode === "apple") {
      setAppleFailed(true);
    } else if (activeVisualMode === "canvas") {
      setCanvasFailed(true);
    }
    setArtworkChoice("auto");
    setCoverVideoUrl(null);
    setCoverVideoEl(null);
  }, [activeVisualMode, coverVideoUrl, appleFallbackUrl]);

  const ambientArtwork = currentTrack?.artwork_url
    ? getArtworkSrc(currentTrack.artwork_url, { size: 128 })
    : undefined;
  const [customVideoReady, setCustomVideoReady] = useState(false);
  useEffect(() => {
    if (!videoElement) {
      setCustomVideoReady(false);
      return;
    }
    if (videoElement.readyState >= 2) {
      setCustomVideoReady(true);
      return;
    }
    setCustomVideoReady(false);
    const onReady = () => setCustomVideoReady(true);
    videoElement.addEventListener("loadeddata", onReady, { once: true });
    videoElement.addEventListener("canplay", onReady, { once: true });
    return () => {
      videoElement.removeEventListener("loadeddata", onReady);
      videoElement.removeEventListener("canplay", onReady);
    };
  }, [videoElement]);

  const backdropVideoElement =
    showCustomVideo && !videoError && customVideoReady
      ? videoElement
      : showAnimatedCover && coverVideoReady
      ? coverVideoEl
      : null;

  useEffect(() => {
    setVisualizerVideoElement(backdropVideoElement);
  }, [backdropVideoElement, setVisualizerVideoElement]);

  // Give the two covers the full stage while they are held side by side, and fade chrome out in fullscreen.
  const mixChromeHidden = mixPhase || nowPlayingFullscreen ? "opacity-0 pointer-events-none" : "opacity-100";

  return (
    <div
      aria-hidden={!sheetOpen}
      className={`fixed inset-0 z-[45] bg-transparent transition-[transform,padding] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] overflow-hidden ${
        nowPlayingFullscreen ? "pt-6 sm:pt-8 pb-[108px] sm:pb-[114px]" : "pt-16 pb-[72px]"
      } ${
        !fullscreenLocked && nowPlayingFullscreen ? "cursor-none" : ""
      } ${
        sheetOpen
          ? "translate-y-0 pointer-events-auto"
          : "translate-y-full pointer-events-none"
      }`}
      style={{ visibility: sheetPaintHidden ? "hidden" : "visible", willChange: "transform" }}
    >
      {/* Room Mood Visual Backdrops are hosted persistently in YTMShell so opening/closing never recreates WebGL */}
      {(lyricsViewStyle === "poster" || lyricsViewStyle === "word") && currentTrack && (
        <>
          {mixPhase &&
            mixDuoPair &&
            mixOutgoingLyrics &&
            currentTrack.video_id !== mixDuoPair.outgoing.video_id && (
            <div
              className={`pointer-events-none fixed inset-0 z-30 transition-opacity duration-500 ${
                mixPhase === "finish" ? "opacity-0" : "opacity-65"
              }`}
            >
              <SwissPosterLyrics
                key={`out-${mixDuoPair.outgoing.video_id}`}
                track={mixDuoPair.outgoing}
                lyrics={mixOutgoingLyrics}
                loading={false}
                artworkUrl={ambientArtwork}
                videoElement={null}
                getRoomCanvas={getRoomCanvas}
                audioElement={showEmbedFallback ? null : audioElement}
                isPlaying={isPlaying}
                active={sheetOpen}
                getPlaybackTimeSec={getOutgoingPlaybackTimeSec}
                granularity={
                  lyricsViewStyle === "word" &&
                  Boolean(
                    mixOutgoingLyrics.sync_type === "richsync" || mixOutgoingLyrics.has_word_sync
                  )
                    ? "word"
                    : "line"
                }
              />
            </div>
          )}
          <div className="pointer-events-none fixed inset-0 z-30">
            {(() => {
              const incomingActiveLyrics =
                mixPhase &&
                mixDuoPair &&
                currentTrack.video_id === mixDuoPair.incoming.video_id &&
                mixIncomingLyrics
                  ? mixIncomingLyrics
                  : lyrics;
              return (
                <SwissPosterLyrics
                  key={currentTrack.video_id}
                  track={currentTrack}
                  lyrics={incomingActiveLyrics}
                  loading={loadingLyrics && !(mixPhase && mixIncomingLyrics)}
                  artworkUrl={ambientArtwork}
                  videoElement={backdropVideoElement}
                  getRoomCanvas={getRoomCanvas}
                  audioElement={showEmbedFallback ? null : audioElement}
                  isPlaying={isPlaying}
                  active={sheetOpen}
                  getPlaybackTimeSec={getPlaybackTimeSec}
                  autoSyncOffsetMs={showCustomVideo ? videoLyricsOffsetMs : 0}
                  autoSyncSegments={showCustomVideo ? videoLyricsSegments : undefined}
                  granularity={
                    lyricsViewStyle === "word" &&
                    Boolean(
                      incomingActiveLyrics &&
                        (incomingActiveLyrics.sync_type === "richsync" ||
                          incomingActiveLyrics.has_word_sync)
                    )
                      ? "word"
                      : "line"
                  }
                />
              );
            })()}
          </div>
        </>
      )}

      <div
        className={`relative mx-auto h-full w-full max-w-none flex flex-col items-center justify-between overflow-hidden transition-[padding,gap] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${
          nowPlayingFullscreen ? "px-8 sm:px-14 py-2 gap-1" : "px-4 sm:px-8 py-3 gap-2"
        }`}
      >
        {/* Centered Media Stage: Song Artwork / Canvas / Direct Custom Video */}
        <div
          className={`flex flex-col items-center justify-center w-full flex-1 min-h-0 transition-[gap] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${
            nowPlayingFullscreen ? "gap-0" : "gap-3"
          }`}
        >
          {/* Top Bar: Visual Media Mode Switcher + 3-way Lyrics Toggle */}
          <div
            className={`relative z-20 shrink-0 flex items-center justify-center flex-wrap gap-2 transition-[opacity,max-height,margin] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] overflow-hidden ${
              nowPlayingFullscreen ? "max-h-0 opacity-0 pointer-events-none m-0" : `max-h-24 ${mixChromeHidden}`
            }`}
          >
          {!showEmbedFallback && visualOptions.length > 1 && (
            <div
              ref={visualTabListRef}
              role="tablist"
              aria-label="Artwork and video mode"
              className="relative inline-flex items-center gap-0.5 rounded-full bg-[#121216]/75 border border-white/10 p-1 text-xs font-medium"
            >
              {visualPill.ready && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute left-0 top-1 bottom-1 rounded-full bg-white shadow-sm ${
                    visualPill.animate
                      ? "transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      : ""
                  }`}
                  style={{
                    width: visualPill.width,
                    transform: `translate3d(${visualPill.left}px, 0, 0)`,
                  }}
                />
              )}
              {visualOptions.map((opt) => {
                const isSelected = activeVisualMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    ref={(el) => {
                      visualTabBtnRefs.current[opt.id] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => {
                      if (opt.id === "video") {
                        setPlayMode("video");
                      } else {
                        setArtworkChoice(opt.id);
                        if (playMode !== "song") {
                          setPlayMode("song");
                        }
                      }
                    }}
                    className={`relative z-10 px-3.5 py-1.5 rounded-full transition-colors duration-200 ${
                      isSelected
                        ? visualPill.ready
                          ? "text-[#030303] font-semibold"
                          : "bg-white text-[#030303] font-semibold"
                        : "text-white/70 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* 4-way Lyrics Toggle (Poster / Word / Line / Hide) */}
          {lyrics && (lyrics.has_timestamps || lyrics.lyrics) && (() => {
            const hasWord = Boolean(lyrics.sync_type === "richsync" || lyrics.has_word_sync);
            const isWordSyncing = lyrics.auto_sync_status === "syncing" && !hasWord;
            return (
              <div
                role="tablist"
                aria-label="Lyrics display mode"
                className="inline-flex items-center gap-0.5 rounded-full bg-[#121216]/75 border border-white/10 p-1 text-xs font-medium"
              >
                {(
                  [
                    { id: "poster" as const, label: "Poster" },
                    ...(hasWord
                      ? [{ id: "word" as const, label: "Word" }]
                      : isWordSyncing
                      ? [{ id: "word-loading" as const, label: "Word" }]
                      : []),
                    { id: "line" as const, label: "Line" },
                    { id: "hide" as const, label: "Hide" },
                  ] as const
                ).map((opt) => {
                  if (opt.id === "word-loading") {
                    return (
                      <span
                        key="word-loading"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-white/60"
                        title="Generating word-by-word timing in the background"
                      >
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Word</span>
                      </span>
                    );
                  }
                  const selected =
                    lyricsViewStyle === opt.id ||
                    (lyricsViewStyle === "word" && !hasWord && opt.id === "poster");
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setGlobalLyricsViewStyle(opt.id)}
                      className={`px-3 py-1 rounded-full transition-colors duration-200 ${
                        selected
                          ? "bg-white text-[#030303] font-semibold shadow-sm"
                          : "text-white/70 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {/* Visualizer Mode Switcher */}
          <div
            role="tablist"
            aria-label="Visualizer mode"
            className="inline-flex items-center gap-0.5 rounded-full bg-[#121216]/75 border border-white/10 p-1 text-xs font-medium"
          >
            {ROOM_MOOD_OPTIONS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={roomMood === m.id}
                onClick={() => setRoomMood(m.id)}
                className={`px-2.5 py-1 rounded-full transition-colors duration-200 ${
                  roomMood === m.id
                    ? "bg-white text-[#030303] font-semibold shadow-sm"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Live Web Audio DSP Modes */}
          {!showEmbedFallback && (
            <div
              role="tablist"
              aria-label="Audio room effect"
              className="inline-flex items-center gap-0.5 rounded-full bg-[#121216]/75 border border-white/10 p-1 text-xs font-medium"
            >
              {(
                [
                  { id: "clean", label: "Clean" },
                  { id: "slowed", label: "Slowed" },
                  { id: "wall", label: "Next Room" },
                  { id: "vinyl", label: "Vinyl" },
                ] as Array<{ id: DspPreset; label: string }>
              ).map((fx) => (
                <button
                  key={fx.id}
                  type="button"
                  role="tab"
                  aria-selected={dspPreset === fx.id}
                  onClick={() => setDspPreset(fx.id)}
                  className={`px-2.5 py-1 rounded-full transition-colors duration-200 ${
                    dspPreset === fx.id
                      ? "bg-white text-[#030303] font-semibold shadow-sm"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  {fx.label}
                </button>
              ))}
            </div>
          )}
          </div>

          {/* Media Frame */}
          <div
            style={{ containerType: "size" }}
            className="relative z-0 w-full flex-1 min-h-0 flex items-center justify-center overflow-hidden"
          >
            {!showEmbedFallback && currentTrack && (
              <div
                ref={artworkStageRef}
                style={{
                  willChange: "transform",
                  ...(mixPhase && mixDuoPair
                    ? {
                        width: "min(100cqw, 100cqh)",
                        height: "min(100cqw, 100cqh)",
                      }
                    : showCustomVideo
                    ? {
                        width: `min(100cqw, calc(100cqh * ${customVideoAspect ?? 16 / 9}))`,
                        height: `min(100cqh, calc(100cqw / ${customVideoAspect ?? 16 / 9}))`,
                      }
                    : showAnimatedCover && coverVideoReady && artworkSettled && activeVisualMode === "canvas"
                    ? {
                        width: "min(100cqw, calc(100cqh * 9 / 16))",
                        height: "min(100cqh, calc(100cqw * 16 / 9))",
                      }
                    : {
                        width: "min(100cqw, 100cqh)",
                        height: "min(100cqw, 100cqh)",
                      }),
                }}
                className="relative isolate rounded-lg overflow-visible cursor-pointer transition-[width,height] duration-700 ease-[cubic-bezier(0.32,0.72,0,1)]"
                onClick={togglePlay}
                role="button"
                tabIndex={0}
                aria-label={isPlaying ? "Pause" : "Play"}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    togglePlay();
                  }
                }}
              >
                {mixPhase && mixDuoPair ? (
                  <MixArtworkTransition pair={mixDuoPair} phase={mixPhase} />
                ) : currentTrack.artwork_url ? (
                  <TrackArtwork
                    trackId={currentTrack.video_id}
                    src={getArtworkSrc(currentTrack.artwork_url, { maxRes: true }) ?? null}
                    alt={currentTrack.title}
                    clipOverflow={false}
                    stageMode
                    direction={trackTransitionDir}
                    className={`absolute inset-0 transition-opacity duration-500 ${
                      (showAnimatedCover && coverVideoReady && artworkSettled) ||
                      (showCustomVideo && customVideoReady && !videoError)
                        ? "opacity-0 delay-200"
                        : "opacity-100"
                    }`}
                  />
                ) : (
                  <div className="h-full w-full flex items-center justify-center text-[#717171]">
                    <Music2 className="h-16 w-16" />
                  </div>
                )}

                {showAnimatedCover && !mixPhase && coverVideoUrl && (
                  <video
                    key={coverVideoUrl}
                    ref={bindCoverVideo}
                    src={coverVideoUrl}
                    crossOrigin="anonymous"
                    autoPlay={isPlaying}
                    loop
                    muted
                    playsInline
                    preload="auto"
                    onLoadedData={() => setCoverVideoReady(true)}
                    onError={handleCoverVideoError}
                    className={`absolute inset-0 h-full w-full rounded-lg object-cover scale-[1.015] transition-opacity duration-700 ${
                      coverVideoReady && artworkSettled ? "opacity-100" : "opacity-0"
                    }`}
                  />
                )}

                <div
                  aria-hidden={!showCustomVideo || Boolean(mixPhase && mixDuoPair)}
                  className={`absolute inset-0 rounded-lg overflow-hidden transition-opacity duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                    showCustomVideo && customVideoReady && !(mixPhase && mixDuoPair)
                      ? "opacity-100 pointer-events-auto"
                      : "opacity-0 pointer-events-none"
                  }`}
                >
                  <CustomVideoPlayer
                    isVisible={showCustomVideo && !(mixPhase && mixDuoPair)}
                    onAspectChange={setCustomVideoAspect}
                  />
                </div>

                {roomMood === "swarm" && (
                  <>
                    <div
                      data-direction={trackTransitionDir}
                      className={`pointer-events-none absolute inset-0 z-20 track-artwork-stage transition-opacity duration-200 ${
                        mixPhase && mixDuoPair ? "opacity-0" : "opacity-100"
                      }`}
                    >
                      <div ref={swarmAnimRef} className="track-artwork-layer rounded-lg">
                        <SwarmEdgeOverlay
                          artworkUrl={
                            currentTrack.artwork_url
                              ? getArtworkSrc(currentTrack.artwork_url, { size: 240 })
                              : null
                          }
                          videoElement={mixPhase && mixDuoPair ? null : backdropVideoElement}
                          audioElement={showEmbedFallback ? null : audioElement}
                          isPlaying={isPlaying}
                          active={true}
                          className="pointer-events-none h-full w-full rounded-lg"
                        />
                      </div>
                    </div>
                    {mixPhase && mixDuoPair && (
                      <MixSwarmBorders
                        phase={mixPhase}
                        audioElement={showEmbedFallback ? null : audioElement}
                        isPlaying={isPlaying}
                      />
                    )}
                  </>
                )}
              </div>
            )}

            {/* Kept mounted offscreen only for rare audio-stream failure IFrame fallback */}
            <div
              className={
                showEmbedFallback
                  ? "w-full max-w-[900px] aspect-video rounded-lg overflow-hidden bg-black shadow-2xl"
                  : "fixed -left-[9999px] -top-[9999px] w-px h-px overflow-hidden pointer-events-none"
              }
            >
              <div ref={ytHostRef} className="w-full h-full" />
            </div>
          </div>

          {/* Track Meta + Radio shortcut */}
          {currentTrack && (
            <div
              className={`relative z-20 transition-[opacity,max-height,padding] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] overflow-hidden ${
                nowPlayingFullscreen
                  ? "max-h-0 opacity-0 pointer-events-none py-0"
                  : `max-h-56 ${mixChromeHidden}`
              } ${
                showCustomVideo
                  ? "w-full max-w-6xl shrink-0 px-2 pb-12 sm:pb-2 sm:pr-44 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                  : "w-full max-w-2xl shrink-0 px-2 flex flex-col items-center text-center gap-2"
              }`}
            >
              <div
                key={currentTrack.video_id}
                className={`track-meta-enter ${showCustomVideo ? "min-w-0 flex-1 text-left space-y-0.5" : "w-full space-y-1"}`}
              >
                <h2
                  className={`font-semibold text-white leading-snug break-words ${
                    showCustomVideo ? "text-base sm:text-lg" : "text-lg sm:text-xl"
                  }`}
                >
                  {currentTrack.title}
                </h2>
                <p className="text-sm text-[#AAAAAA] leading-snug break-words">
                  {(currentTrack.artists?.length ? currentTrack.artists : [{ name: currentTrack.artist, id: currentTrack.artist_id }]).map((a, i, arr) => (
                    <span key={`${a.id || a.name}-${i}`}>
                      {a.name && a.name !== "Unknown Artist" ? (
                        <Link
                          href={`/channel/${encodeURIComponent(a.id || a.name)}`}
                          onClick={() => setNowPlayingOpen(false)}
                          className="hover:text-white hover:underline"
                        >
                          {a.name}
                        </Link>
                      ) : (
                        a.name
                      )}
                      {i < arr.length - 1 ? ", " : ""}
                    </span>
                  ))}
                  {currentTrack.album && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {currentTrack.album_id ? (
                        <Link
                          href={`/album/${encodeURIComponent(currentTrack.album_id)}`}
                          onClick={() => setNowPlayingOpen(false)}
                          className="hover:text-white hover:underline"
                        >
                          {currentTrack.album}
                        </Link>
                      ) : (
                        <span>{currentTrack.album}</span>
                      )}
                    </>
                  )}
                </p>
              </div>
              <div
                className={`flex flex-wrap items-center gap-2 shrink-0 ${
                  showCustomVideo ? "" : "pt-0.5 justify-center"
                }`}
              >
                <button
                  onClick={() => startRadioForTrack(currentTrack)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <Radio className="h-3.5 w-3.5" />
                  Start radio
                </button>
                <button
                  onClick={() => setMixtapeModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <Disc3 className="h-3.5 w-3.5" />
                  Mixtape
                </button>
                <button
                  onClick={() => openSaveToPlaylistModal(currentTrack)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  Save to playlist
                </button>
              </div>
              {!showCustomVideo && (
                <YouAndThisSongCard
                  track={currentTrack}
                  onPlayQuery={(a, t) => void playTrackByQuery(a, t)}
                />
              )}
            </div>
          )}
        </div>

        {/* Bottom Lyrics Strip (collapse poster spacer in fullscreen so artwork/video take the full viewport) */}
        {currentTrack &&
          (lyricsViewStyle === "poster" || lyricsViewStyle === "word" ? (
            <div
              className={`w-full max-w-3xl shrink-0 px-2 sm:px-16 transition-[min-height,padding] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                nowPlayingFullscreen ? "min-h-0 pb-0" : "min-h-[88px] pb-2"
              }`}
              aria-hidden="true"
            />
          ) : (
            <div className="w-full max-w-3xl shrink-0 pb-2 px-2 sm:px-16 transition-opacity duration-300 opacity-100">
              <BetterLyricsView
                key={currentTrack.video_id}
                videoId={currentTrack.video_id}
                syncMode={showCustomVideo ? "video" : "song"}
                syncTargetId={showCustomVideo ? musicVideo?.music_video_id || currentTrack.video_id : currentTrack.video_id}
                autoSyncOffsetMs={showCustomVideo ? videoLyricsOffsetMs : 0}
                autoSyncSegments={showCustomVideo ? videoLyricsSegments : undefined}
                lyrics={lyrics}
                loading={loadingLyrics}
                isPlaying={isPlaying}
                active={nowPlayingOpen}
                seekNonce={seekNonce}
                getPlaybackTimeSec={getPlaybackTimeSec}
                onSeek={seek}
                onSwitchSource={switchLyricsSource}
                singleLineBottom
              />
            </div>
          ))}

        {/* Bottom-Right Floating Up Next & Related Overlay + Pills */}
        <div
          className={`fixed bottom-24 right-4 sm:right-6 z-40 flex flex-col items-end gap-2 transition-opacity duration-300 ${mixChromeHidden}`}
        >
          {drawerTab !== null && (
            <div className="w-[360px] max-w-[calc(100vw-2rem)] h-[56vh] max-h-[520px] rounded-2xl border border-white/15 bg-[#0B0B0E]/95 shadow-2xl flex flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 shrink-0">
                <span className="text-xs font-semibold uppercase tracking-wider text-white">
                  {drawerTab === "upnext" ? "Up next" : "Related"}
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerTab(null)}
                  aria-label="Close panel"
                  className="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 p-3 overflow-y-auto">
                {drawerTab === "upnext" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-2 py-1 text-xs text-[#AAAAAA]">
                  <div className="flex items-center gap-2">
                    <span>Autoplay</span>
                    <button
                      onClick={() => setAutoRadio(!autoRadio)}
                      aria-label="Toggle autoplay radio"
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        autoRadio ? "bg-white" : "bg-[#3A3A3A]"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                          autoRadio ? "translate-x-4 bg-[#030303]" : "translate-x-1 bg-white"
                        }`}
                      />
                    </button>
                    {shuffle && (
                      <span
                        className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white/80"
                        title="Shuffle is on: Next plays a random track from the queue"
                      >
                        Shuffle
                      </span>
                    )}
                  </div>

                  {queue.length > 1 && (
                    <button
                      onClick={clearQueue}
                      className="inline-flex items-center gap-1 text-[#AAAAAA] hover:text-white transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  )}
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {queue.map((item, idx) => {
                    const active = idx === currentIndex;
                    const hasNextMixTarget = idx < queue.length - 1 || (repeatMode === "all" && queue.length > 1) || (shuffle && queue.length > 1);
                    const showMixCard = active && autoMix && mixStatus.phase !== "idle" && hasNextMixTarget;
                    return (
                      <div key={`${item.video_id}-${idx}`}>
                      <div
                        ref={active ? activeQueueRowRef : undefined}
                        draggable
                        onDragStart={(e) => {
                          setDragQueueIdx(idx);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverQueueIdx !== idx) setDragOverQueueIdx(idx);
                        }}
                        onDragLeave={() => {
                          if (dragOverQueueIdx === idx) setDragOverQueueIdx(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragQueueIdx !== null && dragQueueIdx !== idx) {
                            reorderQueue(dragQueueIdx, idx);
                          }
                          setDragQueueIdx(null);
                          setDragOverQueueIdx(null);
                        }}
                        onDragEnd={() => {
                          setDragQueueIdx(null);
                          setDragOverQueueIdx(null);
                        }}
                        className={`relative group flex items-center justify-between gap-3 px-2 py-2.5 rounded-md transition-colors cursor-grab active:cursor-grabbing ${
                          active ? "bg-[#212121]" : "hover:bg-white/[0.06]"
                        } ${dragQueueIdx === idx ? "opacity-40" : ""}`}
                        style={{ contentVisibility: "auto", containIntrinsicSize: "56px" }}
                      >
                        {dragOverQueueIdx === idx && dragQueueIdx !== null && dragQueueIdx !== idx && (
                          <div
                            className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] z-10 ${
                              dragQueueIdx < idx ? "bottom-0" : "top-0"
                            }`}
                          />
                        )}
                        <div className="flex items-center gap-3 min-w-0 flex-1 text-left">
                          <button
                            onClick={() => jumpToIndex(idx)}
                            className="relative h-10 w-10 shrink-0 rounded overflow-hidden bg-[#121212]"
                            aria-label={`Play ${item.title}`}
                          >
                            {item.artwork_url && (
                              <img
                                src={getArtworkSrc(item.artwork_url, { size: 160 })}
                                alt={item.title}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            )}
                            {active ? (
                              <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                                <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
                              </div>
                            ) : (
                              <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                <Play className="h-4 w-4 text-white fill-current" />
                              </div>
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <button onClick={() => jumpToIndex(idx)} className="block max-w-full truncate text-sm font-medium text-white hover:underline text-left">
                              {item.title}
                            </button>
                            <p className="truncate text-xs text-[#AAAAAA]">
                              {(item.artists?.length ? item.artists : [{ name: item.artist, id: item.artist_id }]).map((a, i, arr) => (
                                <span key={`${a.id || a.name}-${i}`}>
                                  {a.name && a.name !== "Unknown Artist" ? (
                                    <Link href={`/channel/${encodeURIComponent(a.id || a.name)}`} onClick={() => setNowPlayingOpen(false)} className="hover:text-white hover:underline">
                                      {a.name}
                                    </Link>
                                  ) : (
                                    <span>{a.name}</span>
                                  )}
                                  {i < arr.length - 1 ? ", " : ""}
                                </span>
                              ))}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.duration_text && (
                            <span className="text-xs text-[#AAAAAA] tabular-nums">
                              {item.duration_text}
                            </span>
                          )}
                          {!active && (
                            <button
                              onClick={() => removeFromQueue(idx)}
                              aria-label="Remove from queue"
                              className="opacity-0 group-hover:opacity-100 p-1 text-[#AAAAAA] hover:text-white transition-opacity"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {showMixCard && (
                        <div className="mx-2 my-2 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5">
                          <div className="min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">Auto Mix</p>
                            <p className="truncate text-xs text-white/80">
                              {mixStatus.phase === "mixing" ? "Mixing..." : "Ready to mix"}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={triggerMixNow}
                            disabled={mixStatus.phase === "mixing"}
                            className="shrink-0 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-black transition hover:bg-white/90 disabled:cursor-default disabled:bg-white/15 disabled:text-white/45"
                          >
                            {mixStatus.phase === "mixing" ? "Mixing..." : "Mix Now"}
                          </button>
                        </div>
                      )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {drawerTab === "related" && (
              <div className="space-y-5 pb-6 px-1">
                {currentTrack && (
                  <CompactWanderCard
                    track={currentTrack}
                    onPlay={playTrack}
                    onQueue={addToQueue}
                  />
                )}
                {loadingRelated && !related ? (
                  <div className="flex items-center gap-2.5 px-2 py-8 text-sm text-[#AAAAAA]">
                    <Loader2 className="h-4 w-4 animate-spin text-white/70" />
                    <span>Finding related music...</span>
                  </div>
                ) : !related || related.sections.length === 0 ? (
                  <div className="px-2 py-8 text-sm text-[#AAAAAA] space-y-3">
                    <p>No related suggestions available for this track.</p>
                    {currentTrack && (
                      <button
                        onClick={() => startRadioForTrack(currentTrack)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        Start radio
                      </button>
                    )}
                  </div>
                ) : (
                  related.sections.map((sec, sIdx) => (
                    <section key={`${sec.title}-${sIdx}`} className="space-y-2">
                      <h3 className="px-2 text-xs font-semibold uppercase tracking-wider text-[#AAAAAA]">
                        {sec.title}
                      </h3>

                      {sec.kind === "songs" && sec.tracks.length > 0 && (
                        <div className="divide-y divide-white/[0.06]">
                          {sec.tracks.map((item, idx) => {
                            const active = item.video_id === currentTrack?.video_id;
                            return (
                              <div
                                key={`rel-song-${item.video_id}-${idx}`}
                                className={`group flex items-center justify-between gap-3 px-2 py-2 rounded-md transition-colors ${
                                  active ? "bg-[#212121]" : "hover:bg-white/[0.06]"
                                }`}
                                style={{ contentVisibility: "auto", containIntrinsicSize: "60px" }}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1 text-left">
                                  <button
                                    onClick={() => playTrack(item)}
                                    className="relative h-11 w-11 shrink-0 rounded overflow-hidden bg-[#121212]"
                                    aria-label={`Play ${item.title}`}
                                  >
                                    {item.artwork_url ? (
                                      <img
                                        src={getArtworkSrc(item.artwork_url, { size: 160 })}
                                        alt={item.title}
                                        loading="lazy"
                                        decoding="async"
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <div className="h-full w-full flex items-center justify-center text-[#717171]">
                                        <Music2 className="h-4 w-4" />
                                      </div>
                                    )}
                                    {active ? (
                                      <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                                        <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
                                      </div>
                                    ) : (
                                      <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                        <Play className="h-4 w-4 text-white fill-current ml-0.5" />
                                      </div>
                                    )}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <button onClick={() => playTrack(item)} className="block max-w-full truncate text-sm font-medium text-white hover:underline text-left">
                                      {item.title}
                                    </button>
                                    <p className="truncate text-xs text-[#AAAAAA]">
                                      {(item.artists?.length ? item.artists : [{ name: item.artist, id: item.artist_id }]).map((a, i, arr) => (
                                        <span key={`${a.id || a.name}-${i}`}>
                                          {a.name && a.name !== "Unknown Artist" ? (
                                            <Link href={`/channel/${encodeURIComponent(a.id || a.name)}`} onClick={() => setNowPlayingOpen(false)} className="hover:text-white hover:underline">
                                              {a.name}
                                            </Link>
                                          ) : (
                                            <span>{a.name}</span>
                                          )}
                                          {i < arr.length - 1 ? ", " : ""}
                                        </span>
                                      ))}
                                      {item.album ? ` • ${item.album}` : ""}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity">
                                    <button
                                      onClick={() => openSaveToPlaylistModal(item)}
                                      title="Save to playlist"
                                      aria-label={`Save ${item.title} to playlist`}
                                      className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
                                    >
                                      <BookmarkPlus className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      onClick={() => addToQueue(item)}
                                      title="Add to queue"
                                      aria-label={`Add ${item.title} to queue`}
                                      className="p-1.5 rounded-full text-[#AAAAAA] hover:text-white hover:bg-white/10 transition-colors"
                                    >
                                      <ListPlus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                  {item.duration_text && (
                                    <span className="text-xs text-[#AAAAAA] tabular-nums w-10 text-right">
                                      {item.duration_text}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {(sec.kind === "playlists" ||
                        sec.kind === "albums" ||
                        sec.kind === "artists") &&
                        sec.items.length > 0 && (
                          <div className="grid grid-cols-2 gap-3 px-2 pt-0.5">
                            {sec.items.map((item, idx) => {
                              const isArtist =
                                item.item_type === "artist" || sec.kind === "artists";
                              const href = resolveShelfHref(item);
                              return (
                                <Link
                                  key={`rel-item-${item.browse_id || item.playlist_id || idx}`}
                                  href={href}
                                  onClick={() => setNowPlayingOpen(false)}
                                  className="group space-y-2"
                                >
                                  <div
                                    className={`aspect-square w-full overflow-hidden bg-[#121212] ${
                                      isArtist ? "rounded-full" : "rounded-md"
                                    }`}
                                  >
                                    {item.artwork_url ? (
                                      <img
                                        src={getArtworkSrc(item.artwork_url, { size: 240 })}
                                        alt={item.title}
                                        loading="lazy"
                                        decoding="async"
                                        className="h-full w-full object-cover group-hover:brightness-75 transition-all duration-200"
                                      />
                                    ) : (
                                      <div className="h-full w-full flex items-center justify-center text-[#717171]">
                                        <Music2 className="h-7 w-7" />
                                      </div>
                                    )}
                                  </div>
                                  <div className={isArtist ? "text-center" : "text-left"}>
                                    <p className="truncate text-sm font-medium text-white group-hover:underline">
                                      {item.title}
                                    </p>
                                    {item.subtitle && (
                                      <p className="truncate text-xs text-[#AAAAAA]">
                                        {item.subtitle}
                                      </p>
                                    )}
                                  </div>
                                </Link>
                              );
                            })}
                          </div>
                        )}

                      {sec.kind === "about" && sec.text && (
                        <div className="mx-2 rounded-lg bg-white/[0.04] p-3.5 text-xs leading-relaxed text-[#CCCCCC] whitespace-pre-line">
                          {sec.text}
                        </div>
                      )}
                    </section>
                  ))
                )}
              </div>
            )}
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerTab((prev) => (prev === "upnext" ? null : "upnext"))}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                drawerTab === "upnext"
                  ? "border-white bg-white text-[#030303] font-semibold"
                  : "border-white/15 bg-black/55 text-white/85 hover:bg-white/15 hover:text-white"
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" />
              <span>Up next</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab((prev) => (prev === "related" ? null : "related"))}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                drawerTab === "related"
                  ? "border-white bg-white text-[#030303] font-semibold"
                  : "border-white/15 bg-black/55 text-white/85 hover:bg-white/15 hover:text-white"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>Related</span>
            </button>
          </div>
        </div>
      </div>

      {sheetOpen && fullscreenLocked && (
        <button
          type="button"
          onClick={exitNowPlayingFullscreen}
          aria-label="Exit fullscreen"
          title="Exit fullscreen (Esc)"
          className="fixed bottom-5 right-5 z-[60] inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/70 hover:bg-white/15 hover:text-white transition-colors"
        >
          <Minimize2 className="h-4 w-4" />
        </button>
      )}

      {currentTrack && (
        <MixtapeJCardModal
          key={`${currentTrack.video_id}-${mixtapeModalOpen ? "open" : "closed"}`}
          open={mixtapeModalOpen}
          onClose={() => setMixtapeModalOpen(false)}
          seedTrack={{
            title: currentTrack.title,
            artist: currentTrack.artist,
            video_id: currentTrack.video_id,
            artwork_url: currentTrack.artwork_url,
          }}
        />
      )}
    </div>
  );
}
