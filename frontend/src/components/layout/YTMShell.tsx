"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BarChart3,
  Bookmark,
  Compass,
  Copy,
  Heart,
  Home,
  ListMusic,
  Menu,
  Minus,
  Music2,
  Orbit,
  Play,
  Plus,
  Search,
  Settings,
  Square,
  X,
} from "lucide-react";
import { usePlayer } from "@/components/player/PlayerContext";
import PlayerBar from "@/components/player/PlayerBar";
import NowPlayingSheet from "@/components/player/NowPlayingSheet";
import OnboardingDialog from "@/components/layout/OnboardingDialog";
import type { DesktopUpdateInfo } from "@/types/electron";
import LyricsSyncSetupModal from "@/components/layout/LyricsSyncSetupModal";
import KawarpBackdrop from "@/components/player/KawarpBackdrop";
import DimRoomOverlay from "@/components/player/DimRoomOverlay";
import ParallelVisualizer from "@/components/player/ParallelVisualizer";
import { getArtworkSrc, getBrowsePlaylist, PlayerTrackItem } from "@/lib/api";
import { isParallelVisualizer, useRoomMood } from "@/lib/roomMood";

const PlaylistModals = dynamic(() => import("@/components/ytm/PlaylistModals"));

export default function YTMShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    sessionHydrated,
    currentTrack,
    isPlaying,
    audioElement,
    isBuffering,
    playMode,
    effectiveEngine,
    visualizerVideoElement,
    artworkStageRef,
    roomBackdropRef,
    getRoomCanvas,
    resolvingQuery,
    nowPlayingOpen,
    nowPlayingFullscreen,
    setNowPlayingOpen,
    libraryPlaylists,
    isYtmAuthed,
    openNewPlaylistModal,
    playList,
    togglePlay,
    newPlaylistModalOpen,
    editPlaylistTarget,
    saveTrackTarget,
  } = usePlayer();

  const [railExpanded, setRailExpanded] = useState(true);
  const [isDesktopMd, setIsDesktopMd] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateInfo | null>(null);
  const [installingDesktopUpdate, setInstallingDesktopUpdate] = useState(false);
  const [showDesktopWindowControls, setShowDesktopWindowControls] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [roomMood] = useRoomMood();
  const hasRestoredSession = sessionHydrated;
  const fullVisualizer = hasRestoredSession && nowPlayingOpen && Boolean(currentTrack);
  const hasVisualizerBackdrop = Boolean(currentTrack?.artwork_url) || fullVisualizer;
  const showEmbedFallback = effectiveEngine === "embed";
  const showCustomVideo = !showEmbedFallback && playMode === "video";

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 768px)");
    setIsDesktopMd(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktopMd(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const bgLeftOffsetPx = isDesktopMd ? (railExpanded ? 240 : 72) : 0;

  useEffect(() => {
    const q = searchParams?.get("q");
    if (pathname === "/search" && q) {
      setSearchValue(q);
    }
  }, [pathname, searchParams]);

  useEffect(() => {
    setNowPlayingOpen(false);
  }, [pathname, setNowPlayingOpen]);

  useEffect(() => {
    window.moosik?.getPendingUpdate?.().then((u) => { if (u) setDesktopUpdate(u); }).catch(() => {});
    return window.moosik?.onUpdateAvailable(setDesktopUpdate);
  }, []);

  useEffect(() => {
    const desktop = window.moosik;
    if (!desktop || desktop.platform === "darwin") return;
    setShowDesktopWindowControls(true);
    void desktop.isWindowMaximized().then(setIsWindowMaximized);
    return desktop.onWindowMaximized(setIsWindowMaximized);
  }, []);

  useEffect(() => {
    const isTypingTarget = (target: HTMLElement | null) => {
      if (!target) return false;
      if (target.isContentEditable) return true;
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      // Also treat role=textbox/searchbox as typing targets.
      const role = target.getAttribute("role");
      return role === "textbox" || role === "searchbox";
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target)) return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // Space should control playback globally (not activate focused buttons).
      if (e.code === "Space" || e.key === " ") {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        togglePlay();
      }
    };

    // Prevent mouse/touch clicks from leaving buttons focused (which makes Space "click" them later).
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (isTypingTarget(target)) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || active === document.documentElement) return;
      if (isTypingTarget(active)) return;
      // Blur focused controls after pointer interaction so Space is reserved for playback.
      requestAnimationFrame(() => {
        const current = document.activeElement as HTMLElement | null;
        if (current && !isTypingTarget(current)) {
          current.blur();
        }
      });
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [togglePlay]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = searchValue.trim();
    if (!q) return;
    setNowPlayingOpen(false);
    setMobileMenuOpen(false);
    router.push(`/search?q=${encodeURIComponent(q)}`);
  };

  const navItems = [
    { label: "Home", href: "/", icon: Home },
    { label: "Explore", href: "/explore", icon: Compass },
    { label: "Atlas (Beta)", href: "/wander", icon: Orbit },
    { label: "Library", href: "/library", icon: Bookmark },
  ];

  const isNavActive = (href: string) => {
    if (nowPlayingOpen) return false;
    if (href === "/") return pathname === "/";
    return pathname?.startsWith(href);
  };

  // Shared row styling for sidebar entries (nav items, New playlist,
  // Liked Music, and library playlist rows). When the rail is collapsed
  // the row stays the same height and centers its icon or artwork.
  const sidebarItemClass = (active: boolean) =>
    `flex h-10 w-full items-center rounded-lg transition-colors ${
      railExpanded
        ? "gap-5 px-3 py-2.5"
        : "justify-center gap-0 px-0 py-0"
    } ${
      active
        ? "bg-[#212121] text-white font-medium"
        : "text-[#AAAAAA] hover:bg-white/[0.08] hover:text-white"
    }`;

  const sidebarItemLabelClass = () =>
    railExpanded ? "text-sm truncate" : "text-sm md:text-[10px] truncate";

  const hasBottomBar = Boolean((hasRestoredSession && currentTrack) || resolvingQuery);

  useEffect(() => {
    if (!fullVisualizer) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
    };
  }, [fullVisualizer]);

  if (pathname === "/mini") {
    return <>{children}</>;
  }

  return (
    <div className="relative isolate h-dvh overflow-hidden bg-[#030303] text-[#F1F1F1]">
      {currentTrack?.artwork_url && (
        <div
          className={`pointer-events-none fixed inset-0 overflow-hidden ${
            fullVisualizer ? "z-[42] bg-[#030303]" : "z-[-1]"
          }`}
          aria-hidden="true"
        >
          <KawarpBackdrop
            artworkUrl={getArtworkSrc(currentTrack.artwork_url, { size: 128 })}
            audioElement={showEmbedFallback ? null : audioElement}
            videoElement={visualizerVideoElement}
            artworkStageRef={
              fullVisualizer && !showEmbedFallback ? artworkStageRef : undefined
            }
            backdropContainerRef={roomBackdropRef}
            active={true}
            isPlaying={isPlaying}
            isBuffering={isBuffering}
            opacity={
              fullVisualizer
                ? roomMood === "dim"
                  ? 0.26
                  : roomMood === "swarm"
                  ? 0.86
                  : roomMood === "ink"
                  ? 0.92
                  : 0.95
                : roomMood === "dim"
                ? 0.22
                : roomMood === "swarm"
                ? 0.55
                : roomMood === "ink"
                ? 0.62
                : 0.5
            }
          />
          {roomMood === "dim" && (
            <DimRoomOverlay
              artworkUrl={getArtworkSrc(currentTrack.artwork_url, { size: 128 })}
              videoElement={visualizerVideoElement}
              getRoomCanvas={getRoomCanvas}
              audioElement={showEmbedFallback ? null : audioElement}
              isPlaying={isPlaying}
              active={true}
              leftOffsetPx={fullVisualizer ? 0 : bgLeftOffsetPx}
            />
          )}
          {isParallelVisualizer(roomMood) && (
            <ParallelVisualizer
              variant={roomMood}
              artworkUrl={getArtworkSrc(currentTrack.artwork_url, { size: 128 })}
              videoElement={visualizerVideoElement}
              getRoomCanvas={getRoomCanvas}
              audioElement={showEmbedFallback ? null : audioElement}
              isPlaying={isPlaying}
              active={true}
              fullVisualizer={fullVisualizer}
              leftOffsetPx={fullVisualizer ? 0 : bgLeftOffsetPx}
            />
          )}
        </div>
      )}
      {/* Fixed YTM Top Bar */}
      <header
        className={`fixed top-0 inset-x-0 z-50 h-16 backdrop-blur-md border-b pl-3 pr-3 sm:pl-4 sm:pr-4 flex items-center justify-between gap-3 transition-[transform,colors] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] app-drag-region ${
          nowPlayingFullscreen ? "-translate-y-full pointer-events-none" : "translate-y-0"
        } ${
          hasVisualizerBackdrop
            ? "bg-[#030303]/40 border-white/[0.12] shadow-[0_4px_24px_rgba(0,0,0,0.28)]"
            : "bg-[#030303]/95 border-white/[0.08]"
        }`}
        style={{ paddingLeft: "calc(0.75rem + env(titlebar-area-x, 0px))" }}
      >
        {/* Left: Menu + Brand */}
        <div className="flex items-center gap-3 shrink-0 app-no-drag">
          <button
            onClick={() => {
              if (nowPlayingOpen) {
                setNowPlayingOpen(false);
                if (window.innerWidth < 768) {
                  setMobileMenuOpen(true);
                } else {
                  setRailExpanded(true);
                }
                return;
              }
              if (window.innerWidth < 768) {
                setMobileMenuOpen((v) => !v);
              } else {
                setRailExpanded((v) => !v);
              }
            }}
            aria-label="Toggle navigation sidebar"
            className="p-2 rounded-full text-white hover:bg-white/10 transition-colors"
          >
            <Menu className="h-5 w-5" />
          </button>

          <Link
            href="/"
            onClick={() => {
              setNowPlayingOpen(false);
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2"
          >
            <Image src="/logo.svg" alt="" width={28} height={28} priority className="h-7 w-7 object-contain" />
            <span className="text-lg font-semibold tracking-tight text-white">
              moosik
            </span>
          </Link>
        </div>

        {/* Center: YTM Search Bar */}
        <form
          onSubmit={handleSearchSubmit}
          className="flex-1 max-w-xl mx-auto app-no-drag"
        >
          <div
            className={`flex items-center h-10 rounded-lg border px-3 transition-colors ${
              hasVisualizerBackdrop
                ? "bg-black/35 border-white/15 focus-within:bg-black/60 focus-within:border-white/35"
                : "bg-[#1A1A1A] border-white/10 focus-within:bg-[#030303] focus-within:border-white/30"
            }`}
          >
            <Search
              className={`h-4 w-4 shrink-0 mr-2.5 ${
                hasVisualizerBackdrop ? "text-white/75" : "text-[#AAAAAA]"
              }`}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              placeholder="Search songs, albums, artists, playlists"
              className={`w-full bg-transparent text-sm text-white focus:outline-none ${
                hasVisualizerBackdrop ? "placeholder-white/60" : "placeholder-[#AAAAAA]"
              }`}
            />
            {searchValue && (
              <button
                type="button"
                onClick={() => setSearchValue("")}
                aria-label="Clear search"
                className="p-1 text-white/70 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </form>



        {showDesktopWindowControls && (
          <div className="flex h-16 shrink-0 items-stretch app-no-drag">
            <button
              type="button"
              onClick={() => window.moosik?.minimizeWindow()}
              aria-label="Minimize window"
              title="Minimize"
              className="flex w-11 items-center justify-center text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={async () => setIsWindowMaximized(await window.moosik?.toggleMaximizeWindow() ?? false)}
              aria-label={isWindowMaximized ? "Restore window" : "Maximize window"}
              title={isWindowMaximized ? "Restore" : "Maximize"}
              className="flex w-11 items-center justify-center text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              {isWindowMaximized ? <Copy className="h-3.5 w-3.5" /> : <Square className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => window.moosik?.closeWindow()}
              aria-label="Close window"
              title="Close"
              className="flex w-12 items-center justify-center text-white/80 transition-colors hover:bg-[#C42B1C] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </header>

      {/* Mobile Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/70 md:hidden"
        />
      )}

      {/* Left Collapsible Sidebar Rail */}
      <aside
        className={`fixed top-16 left-0 z-40 flex flex-col backdrop-blur-lg border-r border-white/[0.08] transition-all duration-150 ${
          hasVisualizerBackdrop ? "bg-[#030303]/45" : "bg-[#030303]/75"
        } ${
          hasBottomBar ? "bottom-[72px]" : "bottom-0"
        } ${
          mobileMenuOpen ? "translate-x-0 w-[240px]" : "-translate-x-full md:translate-x-0"
        } ${railExpanded ? "md:w-[240px]" : "md:w-[72px]"}`}
      >
        <div className="shrink-0 px-2 py-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => {
                  setNowPlayingOpen(false);
                  setMobileMenuOpen(false);
                }}
                className={sidebarItemClass(active)}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {railExpanded && <span className={sidebarItemLabelClass()}>{item.label}</span>}
              </Link>
            );
          })}

          {isYtmAuthed && (
            <Link
              href="/playlist/LM"
              onClick={() => {
                setNowPlayingOpen(false);
                setMobileMenuOpen(false);
              }}
              className={sidebarItemClass(pathname === "/playlist/LM")}
            >
              <Heart className="h-5 w-5 shrink-0" />
              {railExpanded && <span className={sidebarItemLabelClass()}>Liked Music</span>}
            </Link>
          )}

          <Link
            href="/stats"
            onClick={() => {
              setNowPlayingOpen(false);
              setMobileMenuOpen(false);
            }}
            className={sidebarItemClass(isNavActive("/stats"))}
            title="Stats"
          >
            <BarChart3 className="h-5 w-5 shrink-0" />
            {railExpanded && <span className={sidebarItemLabelClass()}>Stats</span>}
          </Link>

          <div className="my-3 border-t border-white/10" />
        </div>

        <div className="no-scrollbar flex-1 overflow-y-auto px-2 pb-3 space-y-1">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              openNewPlaylistModal();
            }}
            className={`flex items-center justify-center gap-2 w-full rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] backdrop-blur-md px-3 h-10 text-xs font-medium text-white/90 hover:text-white transition-all duration-200 ${
              railExpanded ? "mb-2" : ""
            }`}
          >
            <Plus className="h-4 w-4 shrink-0" />
            {railExpanded && <span className={sidebarItemLabelClass()}>New playlist</span>}
          </button>
          {libraryPlaylists.map((pl) => {
            const plHref = `/playlist/${encodeURIComponent(pl.id)}`;
            const active = pathname === plHref;
            return (
              <Link
                key={pl.id}
                href={plHref}
                onClick={() => {
                  setNowPlayingOpen(false);
                  setMobileMenuOpen(false);
                }}
                className={`${sidebarItemClass(active)} group/playlist`}
              >
                <div className="relative h-7 w-7 min-h-7 min-w-7 max-h-7 max-w-7 flex-none">
                  {pl.thumbnail_url ? (
                    <img
                      src={getArtworkSrc(pl.thumbnail_url, { size: 96 })}
                      alt={pl.title}
                      className="h-7 w-7 min-h-7 min-w-7 max-h-7 max-w-7 rounded object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="h-7 w-7 flex items-center justify-center rounded bg-white/5">
                      <Music2 className="h-4 w-4" />
                    </div>
                  )}
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`Play ${pl.title}`}
                    className="absolute inset-0 flex items-center justify-center rounded bg-black/55 opacity-0 group-hover/playlist:opacity-100 transition-opacity"
                    onClick={async (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      try {
                        const detail = await getBrowsePlaylist(pl.id);
                        const tracks: PlayerTrackItem[] = (detail.tracks || []).map((t) => ({
                          video_id: t.video_id,
                          title: t.title,
                          artist: t.artist,
                          album: t.album ?? null,
                          duration_seconds: t.duration_seconds ?? null,
                          duration_text: t.duration_seconds
                            ? `${Math.floor(t.duration_seconds / 60)}:${String(t.duration_seconds % 60).padStart(2, "0")}`
                            : undefined,
                          artwork_url: t.thumbnail_url ?? null,
                          is_explicit: t.is_explicit,
                          like_status: (t as { like_status?: string | null }).like_status ?? null,
                        }));
                        if (tracks.length > 0) playList(tracks, 0);
                      } catch {
                        // ignore play errors from sidebar quick action
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        (e.currentTarget as HTMLElement).click();
                      }
                    }}
                  >
                    <Play className="h-3.5 w-3.5 text-white fill-current" />
                  </span>
                </div>
                {railExpanded && <span className={sidebarItemLabelClass()}>{pl.title}</span>}
              </Link>
            );
          })}
        </div>

        {/* Bottom Settings Link */}
        <div className="shrink-0 border-t border-white/[0.08] p-2">
          <Link
            href="/settings"
            onClick={() => {
              setNowPlayingOpen(false);
              setMobileMenuOpen(false);
            }}
            className={sidebarItemClass(
              Boolean(pathname?.startsWith("/settings")) && !nowPlayingOpen
            )}
            title="Settings"
          >
            <Settings className="h-5 w-5 shrink-0" />
            {railExpanded && <span className={sidebarItemLabelClass()}>Settings</span>}
          </Link>
        </div>
      </aside>

      {/* Main Scrollable Viewport */}
      <main
        className={`no-scrollbar h-full overflow-y-auto pt-16 transition-[padding] duration-150 ${
          railExpanded ? "md:pl-[240px]" : "md:pl-[72px]"
        } ${hasBottomBar ? "pb-24" : "pb-8"}`}
      >
        <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8">{children}</div>
      </main>

      <NowPlayingSheet />
      {desktopUpdate && (
        <div className="fixed bottom-24 right-5 z-[90] w-[340px] max-w-[calc(100vw-2.5rem)] rounded-2xl border border-white/[0.12] bg-[#0B0B0D]/95 p-5 shadow-2xl backdrop-blur-xl">
          <p className="text-sm font-semibold text-white">moosik {desktopUpdate.version} is available</p>
          <p className="mt-1 text-xs leading-5 text-white/65">{desktopUpdate.kind}</p>
          {desktopUpdate.status === "downloading" && (
            <div className="mt-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-white/75 tabular-nums">
                <span>
                  {desktopUpdate.total && desktopUpdate.total > 0
                    ? `${(desktopUpdate.transferred! / 1024 / 1024).toFixed(1)} MB / ${(desktopUpdate.total / 1024 / 1024).toFixed(1)} MB`
                    : "Downloading update..."}
                </span>
                <span>{desktopUpdate.percent ?? 0}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-white transition-all duration-300"
                  style={{ width: `${Math.max(4, desktopUpdate.percent ?? 0)}%` }}
                />
              </div>
            </div>
          )}
          {desktopUpdate.status === "error" && desktopUpdate.error && (
            <p className="mt-2 text-xs text-red-400">{desktopUpdate.error}</p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {desktopUpdate.status === "downloaded" ? (
              <button
                disabled={installingDesktopUpdate}
                onClick={() => {
                  if (installingDesktopUpdate) return;
                  setInstallingDesktopUpdate(true);
                  void window.moosik?.installUpdate?.();
                }}
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 disabled:opacity-50 transition-colors"
              >
                {installingDesktopUpdate ? "Restarting…" : "Restart & install"}
              </button>
            ) : desktopUpdate.canAutoInstall && desktopUpdate.status !== "error" ? (
              desktopUpdate.status !== "downloading" && (
                <button
                  onClick={() => void window.moosik?.downloadUpdate?.()}
                  className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
                >
                  Download &amp; install
                </button>
              )
            ) : (
              <button
                onClick={() => window.moosik?.openRelease(desktopUpdate.url)}
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors"
              >
                Download from GitHub
              </button>
            )}
            <button
              onClick={() => setDesktopUpdate(null)}
              className="rounded-full px-3.5 py-1.5 text-xs font-medium text-white/65 hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              {desktopUpdate.status === "downloading" ? "Hide" : "Later"}
            </button>
          </div>
        </div>
      )}
      {(newPlaylistModalOpen || editPlaylistTarget || saveTrackTarget) && <PlaylistModals />}
      <OnboardingDialog />
      <LyricsSyncSetupModal />
      <PlayerBar />
    </div>
  );
}
