"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Bookmark,
  Compass,
  Copy,
  Heart,
  Home,
  ListMusic,
  Menu,
  Minus,
  Music2,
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
import KawarpBackdrop from "@/components/player/KawarpBackdrop";
import { getArtworkSrc, getBrowsePlaylist, PlayerTrackItem } from "@/lib/api";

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
    visualizerVideoElement,
    resolvingQuery,
    nowPlayingOpen,
    setNowPlayingOpen,
    libraryPlaylists,
    isYtmAuthed,
    accountName,
    accountPhotoUrl,
    openNewPlaylistModal,
    playList,
    togglePlay,
    newPlaylistModalOpen,
    editPlaylistTarget,
    saveTrackTarget,
  } = usePlayer();

  const [railExpanded, setRailExpanded] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const [desktopUpdate, setDesktopUpdate] = useState<{ version: string; url: string; kind: string } | null>(null);
  const [showDesktopWindowControls, setShowDesktopWindowControls] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const hasRestoredSession = sessionHydrated;
  const fullVisualizer = hasRestoredSession && nowPlayingOpen && Boolean(currentTrack);
  const hasVisualizerBackdrop = Boolean(currentTrack?.artwork_url) || fullVisualizer;

  useEffect(() => {
    const q = searchParams?.get("q");
    if (pathname === "/search" && q) {
      setSearchValue(q);
    }
  }, [pathname, searchParams]);

  useEffect(() => window.moosik?.onUpdateAvailable(setDesktopUpdate), []);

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

  return (
    <div className="relative isolate h-dvh overflow-hidden bg-[#030303] text-[#F1F1F1]">
      {currentTrack?.artwork_url && (
        <div className="pointer-events-none fixed inset-0 z-[-1] overflow-hidden" aria-hidden="true">
          <KawarpBackdrop
            artworkUrl={getArtworkSrc(currentTrack.artwork_url, { size: 128 })}
            audioElement={audioElement}
            videoElement={visualizerVideoElement}
            active={!nowPlayingOpen}
            isPlaying={isPlaying}
            opacity={0.5}
          />
        </div>
      )}
      {/* Fixed YTM Top Bar */}
      <header
        className={`fixed top-0 inset-x-0 z-50 h-16 backdrop-blur-md border-b pl-3 pr-3 sm:pl-4 sm:pr-4 flex items-center justify-between gap-3 transition-colors duration-200 app-drag-region ${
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
            <Image src="/cow-logo-cutout.png" alt="" width={28} height={28} priority className="h-7 w-7 object-contain" />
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

        {/* Right: Connection indicator */}
        <div className="flex items-center gap-2 shrink-0 app-no-drag">
          {!isYtmAuthed ? (
            <Link
              href="/settings?tab=connections"
              onClick={() => setNowPlayingOpen(false)}
              className="hidden sm:inline-flex items-center rounded-full bg-white text-[#030303] px-3.5 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
            >
              Connect YTM
            </Link>
          ) : (
            <Link
              href="/settings?tab=connections"
              onClick={() => setNowPlayingOpen(false)}
              title={`Connected: ${accountName || "YouTube Music"}`}
              className={`hidden sm:inline-flex h-7 w-7 items-center justify-center rounded-full overflow-hidden text-white transition-colors ${
                hasVisualizerBackdrop
                  ? "bg-white/20 hover:bg-white/30"
                  : "bg-[#272727] hover:bg-[#3A3A3A]"
              }`}
            >
              {accountPhotoUrl ? (
                <img
                  src={getArtworkSrc(accountPhotoUrl, { size: 128 })}
                  alt={accountName || "Account"}
                  className="h-full w-full object-cover"
                />
              ) : (
                (accountName || "M").slice(0, 1).toUpperCase()
              )}
            </Link>
          )}
        </div>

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

          <div className="my-3 border-t border-white/10" />

          <div className="px-1 space-y-1">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                openNewPlaylistModal();
              }}
              className={`flex items-center justify-center gap-2 w-full rounded-full bg-[#212121] hover:bg-[#303030] px-3 h-10 text-xs font-medium text-white transition-colors ${
                railExpanded ? "mb-2" : ""
              }`}
            >
              <Plus className="h-4 w-4 shrink-0" />
              {railExpanded && <span>New playlist</span>}
            </button>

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
          </div>
        </div>

        <div className="no-scrollbar flex-1 overflow-y-auto px-2 pb-3 space-y-1">
          {libraryPlaylists.length > 0 && <div className="mx-1 mb-2 border-t border-white/10" />}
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
      {desktopUpdate && <div className="fixed bottom-24 right-5 z-[90] max-w-sm rounded-xl border border-white/15 bg-[#151515] p-4 shadow-xl"><p className="text-sm font-medium text-white">moosik {desktopUpdate.version} is available</p><p className="mt-1 text-xs text-[#aaa]">{desktopUpdate.kind} to update.</p><button onClick={() => window.moosik?.openRelease(desktopUpdate.url)} className="mt-3 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black">Download update</button><button onClick={() => setDesktopUpdate(null)} className="ml-2 rounded-full px-3 py-1.5 text-xs text-[#aaa]">Later</button></div>}
      {(newPlaylistModalOpen || editPlaylistTarget || saveTrackTarget) && <PlaylistModals />}
      <OnboardingDialog />
      <PlayerBar />
    </div>
  );
}
