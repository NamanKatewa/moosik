"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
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
import PlaylistModals from "@/components/ytm/PlaylistModals";
import OnboardingDialog from "@/components/layout/OnboardingDialog";
import KawarpBackdrop from "@/components/player/KawarpBackdrop";
import { getArtworkSrc } from "@/lib/api";

export default function YTMShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    currentTrack,
    isPlaying,
    audioElement,
    videoElement,
    videoError,
    playMode,
    resolvingQuery,
    nowPlayingOpen,
    setNowPlayingOpen,
    libraryPlaylists,
    isYtmAuthed,
    accountName,
    openNewPlaylistModal,
  } = usePlayer();

  const [railExpanded, setRailExpanded] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const [desktopUpdate, setDesktopUpdate] = useState<{ version: string; url: string; kind: string } | null>(null);
  const [showDesktopWindowControls, setShowDesktopWindowControls] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fullVisualizer = nowPlayingOpen && Boolean(currentTrack);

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
      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const hasBottomBar = Boolean(currentTrack || resolvingQuery);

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
    <div className="relative isolate min-h-screen bg-[#030303] text-[#F1F1F1]">
      {currentTrack?.artwork_url && (
        <div className="pointer-events-none fixed inset-0 z-[-1] overflow-hidden" aria-hidden="true">
          <KawarpBackdrop
            artworkUrl={getArtworkSrc(currentTrack.artwork_url, { size: 128 })}
            audioElement={audioElement}
            videoElement={playMode === "video" && !videoError ? videoElement : null}
            active={!nowPlayingOpen}
            isPlaying={isPlaying}
            opacity={0.5}
          />
        </div>
      )}
      {/* Fixed YTM Top Bar */}
      <header
        className={`fixed top-0 inset-x-0 z-50 h-16 backdrop-blur-md border-b pl-3 pr-3 sm:pl-4 sm:pr-4 flex items-center justify-between gap-3 transition-colors duration-200 app-drag-region ${
          fullVisualizer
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
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#FF0000]">
              <Play className="h-3.5 w-3.5 text-white fill-current ml-0.5" />
            </span>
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
              fullVisualizer
                ? "bg-black/35 border-white/15 focus-within:bg-black/60 focus-within:border-white/35"
                : "bg-[#1A1A1A] border-white/10 focus-within:bg-[#030303] focus-within:border-white/30"
            }`}
          >
            <Search
              className={`h-4 w-4 shrink-0 mr-2.5 ${
                fullVisualizer ? "text-white/75" : "text-[#AAAAAA]"
              }`}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              placeholder="Search songs, albums, artists, playlists"
              className={`w-full bg-transparent text-sm text-white focus:outline-none ${
                fullVisualizer ? "placeholder-white/60" : "placeholder-[#AAAAAA]"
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

        {/* Right: Settings & Connection indicator */}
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
              className={`hidden sm:inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold text-white transition-colors ${
                fullVisualizer
                  ? "bg-white/20 hover:bg-white/30"
                  : "bg-[#272727] hover:bg-[#3A3A3A]"
              }`}
            >
              {(accountName || "M").slice(0, 1).toUpperCase()}
            </Link>
          )}

          <Link
            href="/settings"
            onClick={() => setNowPlayingOpen(false)}
            aria-label="Settings and moosik tools"
            title="Settings & moosik tools"
            className={`p-2 rounded-full transition-colors ${
              pathname?.startsWith("/settings") && !nowPlayingOpen
                ? "bg-white/15 text-white"
                : fullVisualizer
                ? "text-white/80 hover:text-white hover:bg-white/15"
                : "text-[#AAAAAA] hover:text-white hover:bg-white/10"
            }`}
          >
            <Settings className="h-5 w-5" />
          </Link>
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
        className={`fixed top-16 left-0 z-40 flex flex-col bg-[#030303]/75 backdrop-blur-lg border-r border-white/[0.08] transition-all duration-150 ${
          hasBottomBar ? "bottom-[72px]" : "bottom-0"
        } ${
          mobileMenuOpen ? "translate-x-0 w-[240px]" : "-translate-x-full md:translate-x-0"
        } ${railExpanded ? "md:w-[240px]" : "md:w-[72px]"}`}
      >
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-1">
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
                className={`flex items-center rounded-lg transition-colors ${
                  railExpanded
                    ? "gap-5 px-3 py-2.5"
                    : "md:flex-col md:justify-center md:gap-1 md:py-3 md:px-1 gap-5 px-3 py-2.5"
                } ${
                  active
                    ? "bg-[#212121] text-white font-medium"
                    : "text-[#AAAAAA] hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span
                  className={
                    railExpanded
                      ? "text-sm truncate"
                      : "text-sm md:text-[10px] truncate"
                  }
                >
                  {item.label}
                </span>
              </Link>
            );
          })}

          {railExpanded && (
            <>
              <div className="my-3 border-t border-white/10" />

              <div className="px-1 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openNewPlaylistModal();
                  }}
                  className="flex items-center justify-center gap-2 w-full rounded-full bg-[#212121] hover:bg-[#303030] px-3 py-2 text-xs font-medium text-white transition-colors mb-2"
                >
                  <Plus className="h-4 w-4" />
                  <span>New playlist</span>
                </button>

                {isYtmAuthed && (
                  <Link
                    href="/playlist/LM"
                    onClick={() => {
                      setNowPlayingOpen(false);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                      pathname === "/playlist/LM"
                        ? "bg-[#212121] text-white"
                        : "text-[#AAAAAA] hover:bg-white/[0.08] hover:text-white"
                    }`}
                  >
                    <Heart className="h-4 w-4 shrink-0 text-[#AAAAAA]" />
                    <span className="truncate">Liked Music</span>
                  </Link>
                )}

                {libraryPlaylists.slice(0, 18).map((pl) => {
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
                      className={`block rounded-lg px-3 py-2 transition-colors ${
                        active
                          ? "bg-[#212121] text-white"
                          : "text-[#AAAAAA] hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      <p className="truncate text-sm text-white/90">{pl.title}</p>
                      <p className="truncate text-[11px] text-[#717171]">
                        Playlist · {pl.track_count} songs
                      </p>
                    </Link>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Bottom Settings Link */}
        <div className="border-t border-white/[0.08] p-2">
          <Link
            href="/settings"
            onClick={() => {
              setNowPlayingOpen(false);
              setMobileMenuOpen(false);
            }}
            className={`flex items-center rounded-lg transition-colors ${
              railExpanded
                ? "gap-4 px-3 py-2.5"
                : "md:flex-col md:justify-center md:gap-1 md:py-2.5 md:px-1 gap-4 px-3 py-2.5"
            } ${
              pathname?.startsWith("/settings") && !nowPlayingOpen
                ? "bg-[#212121] text-white font-medium"
                : "text-[#AAAAAA] hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            <Settings className="h-5 w-5 shrink-0" />
            <span
              className={
                railExpanded ? "text-sm truncate" : "text-sm md:text-[10px] truncate"
              }
            >
              Settings
            </span>
          </Link>
        </div>
      </aside>

      {/* Main Scrollable Viewport */}
      <main
        className={`pt-16 min-h-screen transition-[padding] duration-150 ${
          railExpanded ? "md:pl-[240px]" : "md:pl-[72px]"
        } ${hasBottomBar ? "pb-24" : "pb-8"}`}
      >
        <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8">{children}</div>
      </main>

      <NowPlayingSheet />
      {desktopUpdate && <div className="fixed bottom-24 right-5 z-[90] max-w-sm rounded-xl border border-white/15 bg-[#151515] p-4 shadow-xl"><p className="text-sm font-medium text-white">moosik {desktopUpdate.version} is available</p><p className="mt-1 text-xs text-[#aaa]">{desktopUpdate.kind} to update.</p><button onClick={() => window.moosik?.openRelease(desktopUpdate.url)} className="mt-3 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black">Download update</button><button onClick={() => setDesktopUpdate(null)} className="ml-2 rounded-full px-3 py-1.5 text-xs text-[#aaa]">Later</button></div>}
      <PlaylistModals />
      <OnboardingDialog />
      <PlayerBar />
    </div>
  );
}
