"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowUpRight,
  Eye,
  Loader2,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  ArtistCreditsResponse,
  BlindFlightResponse,
  buildMomentMixtape,
  getArtistCredits,
  getArtworkSrc,
  getBlindFlight,
  getHistoryPlayground,
  getPlayerHistory,
  HistoryPlaygroundResponse,
  MomentMixtapeResponse,
  PlayerTrackItem,
  searchPlayer,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

const SPOT_GRADIENTS = [
  "from-indigo-500/20 via-slate-900/10 to-transparent",
  "from-amber-400/20 via-orange-900/10 to-transparent",
  "from-emerald-400/18 via-teal-900/10 to-transparent",
  "from-rose-400/20 via-purple-900/10 to-transparent",
  "from-sky-400/20 via-blue-900/10 to-transparent",
  "from-fuchsia-400/18 via-violet-900/10 to-transparent",
];

function CoverTile({
  url,
  alt,
  className = "h-full w-full",
  iconClass = "h-5 w-5",
}: {
  url?: string | null;
  alt: string;
  className?: string;
  iconClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);
  if (url && !failed) {
    return (
      <img
        src={getArtworkSrc(url, { size: 320 })}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`${className} object-cover`}
      />
    );
  }
  return (
    <div className={`${className} flex items-center justify-center bg-white/[0.05] text-white/30`}>
      <Music2 className={iconClass} />
    </div>
  );
}

function cleanSpotReason(reason?: string, genre?: string): string {
  const raw = (reason || genre || "").trim();
  const decadeMatch = /0\s+enriched\s+(\d{4}s)/i.exec(raw);
  if (decadeMatch) return `Nothing from the ${decadeMatch[1]} yet`;
  if (/near-zero plays in/i.test(raw)) return raw.replace(/near-zero plays in/i, "Barely played");
  return raw;
}

function SongPicker({
  label,
  value,
  onChange,
  currentTrack,
  recentTracks,
  placeholder = "Search for a song...",
}: {
  label: string;
  value: PlayerTrackItem | null;
  onChange: (track: PlayerTrackItem | null) => void;
  currentTrack: PlayerTrackItem | null;
  recentTracks: PlayerTrackItem[];
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlayerTrackItem[]>([]);
  const [searching, setSearching] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchPlayer(q, "songs", 6)
        .then((res) => {
          if (!cancelled) setResults(res.songs || []);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const suggestions = query.trim().length >= 2 ? results : recentTracks;

  return (
    <div ref={rootRef} className="relative space-y-1.5">
      <span className="text-[11px] font-medium text-white/45">{label}</span>

      {value ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.06] p-2">
          <div className="h-9 w-9 shrink-0 rounded-md overflow-hidden bg-white/[0.06]">
            <CoverTile url={value.artwork_url} alt={value.title} iconClass="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-white truncate">{value.title}</p>
            <p className="text-[11px] text-white/50 truncate">{value.artist}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setQuery("");
              setOpen(true);
            }}
            aria-label={`Clear ${label.toLowerCase()}`}
            className="shrink-0 rounded-full p-1 text-white/45 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40" />
          <input
            type="text"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            placeholder={placeholder}
            className="w-full h-11 rounded-xl border border-white/10 bg-white/[0.05] pl-8 pr-8 text-xs text-white placeholder-white/35 focus:border-white/30 focus:outline-none transition-colors"
          />
          {searching && (
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-white/45" />
            </span>
          )}
        </div>
      )}

      {open && !value && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-2xl border border-white/15 bg-[#121212]/95 backdrop-blur-2xl p-1.5 shadow-2xl max-h-64 overflow-y-auto">
          {query.trim().length < 2 && currentTrack && (
            <button
              type="button"
              onClick={() => {
                onChange(currentTrack);
                setQuery("");
                setOpen(false);
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-white/[0.08] transition-colors"
            >
              <div className="h-8 w-8 shrink-0 rounded-md overflow-hidden bg-white/[0.06]">
                <CoverTile url={currentTrack.artwork_url} alt={currentTrack.title} iconClass="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-white truncate">{currentTrack.title}</p>
                <p className="text-[11px] text-white/50 truncate">Current song · {currentTrack.artist}</p>
              </div>
            </button>
          )}

          {suggestions.map((track, idx) => (
            <button
              key={`${track.video_id}-${idx}`}
              type="button"
              onClick={() => {
                onChange(track);
                setQuery("");
                setOpen(false);
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-white/[0.08] transition-colors"
            >
              <div className="h-8 w-8 shrink-0 rounded-md overflow-hidden bg-white/[0.06]">
                <CoverTile url={track.artwork_url} alt={track.title} iconClass="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-white truncate">{track.title}</p>
                <p className="text-[11px] text-white/50 truncate">{track.artist}</p>
              </div>
            </button>
          ))}

          {!searching && query.trim().length >= 2 && suggestions.length === 0 && (
            <p className="px-3 py-3 text-xs text-white/40 text-center">No matching songs found.</p>
          )}
          {query.trim().length < 2 && !currentTrack && suggestions.length === 0 && (
            <p className="px-3 py-3 text-xs text-white/40 text-center">Type to search for a song.</p>
          )}
        </div>
      )}
    </div>
  );
}

function ArtistPicker({
  value,
  onSelect,
  loading,
  placeholder = "Search for an artist...",
}: {
  value: string;
  onSelect: (artistName: string) => void;
  loading: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<Array<{ title: string; artwork_url?: string | null }>>([]);
  const [searching, setSearching] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchPlayer(q, "artists", 6)
        .then((res) => {
          if (!cancelled) setResults(res.artists || []);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  return (
    <div ref={rootRef} className="relative">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40" />
      <input
        type="text"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        placeholder={placeholder}
        className="w-full h-10 rounded-full border border-white/10 bg-white/[0.05] pl-9 pr-9 text-xs text-white placeholder-white/35 focus:border-white/30 focus:outline-none transition-colors"
      />
      {(searching || loading) && (
        <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center justify-center">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-white/45" />
        </span>
      )}

      {open && query.trim().length >= 2 && (
        <div className="absolute left-0 right-0 z-30 mt-1.5 rounded-2xl border border-white/15 bg-[#121212]/95 backdrop-blur-2xl p-1.5 shadow-2xl max-h-60 overflow-y-auto">
          {results.map((artist, idx) => (
            <button
              key={`${artist.title}-${idx}`}
              type="button"
              onClick={() => {
                setQuery(artist.title);
                setOpen(false);
                onSelect(artist.title);
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-white/[0.08] transition-colors"
            >
              <div className="h-8 w-8 shrink-0 rounded-full overflow-hidden bg-white/[0.06]">
                <CoverTile url={artist.artwork_url} alt={artist.title} iconClass="h-3.5 w-3.5" />
              </div>
              <span className="text-xs font-medium text-white truncate">{artist.title}</span>
            </button>
          ))}
          {!searching && results.length === 0 && (
            <p className="px-3 py-3 text-xs text-white/40 text-center">No matching artists found.</p>
          )}
        </div>
      )}
    </div>
  );
}

export default function CrateDigLab() {
  const { currentTrack, playTrack, playTrackByQuery, playList, addToQueue } = usePlayer();

  // Mystery picks
  const [flight, setFlight] = useState<BlindFlightResponse | null>(null);
  const [loadingFlight, setLoadingFlight] = useState(false);
  const [flightError, setFlightError] = useState<string | null>(null);
  const [revealedSleeves, setRevealedSleeves] = useState<Record<string, boolean>>({});

  // Bridge two songs
  const [bridgeStart, setBridgeStart] = useState<PlayerTrackItem | null>(currentTrack || null);
  const [bridgeEnd, setBridgeEnd] = useState<PlayerTrackItem | null>(null);
  const [recentTracks, setRecentTracks] = useState<PlayerTrackItem[]>([]);
  const [bridgeResult, setBridgeResult] = useState<MomentMixtapeResponse | null>(null);
  const [bridging, setBridging] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [playingSpot, setPlayingSpot] = useState<string | null>(null);

  // Forgotten songs + unexplored styles
  const [pgData, setPgData] = useState<HistoryPlaygroundResponse | null>(null);

  // People behind the music
  const [creditArtistInput, setCreditArtistInput] = useState(currentTrack?.artist || "");
  const [credits, setCredits] = useState<ArtistCreditsResponse | null>(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [creditsError, setCreditsError] = useState<string | null>(null);

  const loadBlindFlight = async () => {
    setLoadingFlight(true);
    setFlightError(null);
    setRevealedSleeves({});
    try {
      const res = await getBlindFlight(6);
      setFlight(res);
    } catch (err) {
      setFlightError(err instanceof Error ? err.message : "Could not load mystery picks.");
    } finally {
      setLoadingFlight(false);
    }
  };

  useEffect(() => {
    void loadBlindFlight();
    getHistoryPlayground().then(setPgData).catch(() => {});
    getPlayerHistory(16)
      .then((items) => {
        const seen = new Set<string>();
        const unique: PlayerTrackItem[] = [];
        for (const t of items || []) {
          if (!t.video_id || seen.has(t.video_id)) continue;
          seen.add(t.video_id);
          unique.push(t);
          if (unique.length >= 6) break;
        }
        setRecentTracks(unique);
      })
      .catch(() => {});
  }, []);

  const handleBuildBridge = async () => {
    if (!bridgeStart || !bridgeEnd) return;
    setBridging(true);
    setBridgeError(null);
    try {
      const res = await buildMomentMixtape({
        seed_track: bridgeStart.title,
        seed_artist: bridgeStart.artist,
        seed_video_id: bridgeStart.video_id,
        bridge_target: { title: bridgeEnd.title, artist: bridgeEnd.artist },
      });
      setBridgeResult(res);
      if (!res.tracks?.length) {
        setBridgeError("Could not find songs connecting those two tracks.");
      }
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : "Could not build that mix.");
    } finally {
      setBridging(false);
    }
  };

  const handlePlaySpot = async (bucket: string, seedQuery: string) => {
    setPlayingSpot(bucket);
    try {
      const res = await searchPlayer(seedQuery, "songs", 1);
      const song = res.songs?.[0];
      if (song) {
        await playTrack(song);
      } else {
        await playTrackByQuery("", seedQuery);
      }
    } catch {
      void playTrackByQuery("", seedQuery);
    } finally {
      setPlayingSpot(null);
    }
  };

  const handleFetchCredits = async (artistOverride?: string) => {
    const target = (artistOverride ?? creditArtistInput).trim();
    if (!target) return;
    setCreditArtistInput(target);
    setLoadingCredits(true);
    setCreditsError(null);
    try {
      const res = await getArtistCredits(target);
      setCredits(res);
    } catch (err) {
      setCreditsError(err instanceof Error ? err.message : "Could not load connections for this artist.");
    } finally {
      setLoadingCredits(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Mystery picks — vinyl sleeve grid */}
      <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white tracking-tight">Mystery picks</h2>
            <p className="text-xs text-white/55 mt-0.5">
              Unheard recommendations hidden until you play them. Listen first, then reveal.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingFlight}
            onClick={() => void loadBlindFlight()}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 transition-colors self-start sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingFlight ? "animate-spin" : ""}`} />
            New picks
          </button>
        </div>

        {flightError && <p className="text-xs text-rose-400">{flightError}</p>}

        {loadingFlight && !flight ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <div className="aspect-square rounded-xl bg-white/[0.05] animate-pulse" />
                <div className="h-3 w-2/3 rounded bg-white/[0.05] animate-pulse" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {(flight?.items || []).map((item) => {
              const revealed = Boolean(revealedSleeves[item.sleeve_label]);
              const isCur = currentTrack?.video_id === item.track.video_id;
              return (
                <div key={item.sleeve_label} className="flex flex-col gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => void playTrack(item.track)}
                    className="group relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.04] flex items-center justify-center"
                    aria-label={revealed ? `Play ${item.track.title}` : `Play hidden song ${item.sleeve_label}`}
                  >
                    {revealed ? (
                      <CoverTile url={item.track.artwork_url} alt={item.track.title} />
                    ) : (
                      <div className="relative h-[78%] w-[78%] rounded-full bg-gradient-to-br from-[#232328] via-[#101014] to-[#1D1D22] border border-white/10 shadow-inner flex items-center justify-center">
                        <div className="absolute inset-[14%] rounded-full border border-white/[0.06]" />
                        <div className="absolute inset-[26%] rounded-full border border-white/[0.05]" />
                        <div className="h-[34%] w-[34%] rounded-full bg-white/90 flex items-center justify-center">
                          <div className="h-2 w-2 rounded-full bg-[#0B0B0E]" />
                        </div>
                      </div>
                    )}
                    <div
                      className={`absolute inset-0 bg-black/45 flex items-center justify-center transition-opacity ${
                        isCur ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#030303]">
                        <Play className="h-4 w-4 fill-current ml-0.5" />
                      </span>
                    </div>
                  </button>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    {revealed ? (
                      <>
                        <p className="text-xs font-medium text-white truncate">{item.track.title}</p>
                        <Link
                          href={`/channel/${encodeURIComponent(item.track.artist)}`}
                          className="block text-[11px] text-white/50 hover:text-white hover:underline truncate"
                        >
                          {item.track.artist}
                        </Link>
                      </>
                    ) : (
                      <>
                        <p className="text-xs font-medium text-white/85 truncate">{item.sleeve_label}</p>
                        <p className="text-[11px] text-white/45 truncate">{item.clue}</p>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!revealed ? (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedSleeves((prev) => ({ ...prev, [item.sleeve_label]: true }))
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] px-2.5 py-1 text-[11px] font-medium text-white transition-colors"
                      >
                        <Eye className="h-3 w-3" />
                        Reveal
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => addToQueue(item.track)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] px-2.5 py-1 text-[11px] font-medium text-white transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        Queue
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Haven't played in a while — visual cover art grid */}
      {pgData && (
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">Haven&apos;t played in a while</h3>
            <p className="text-xs text-white/55 mt-0.5">
              Songs you used to replay a lot that have gone quiet recently.
            </p>
          </div>
          {pgData.forgotten_gems.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
              {pgData.forgotten_gems.slice(0, 6).map((g) => {
                const playGem = () => {
                  if (g.video_id) {
                    void playTrack({
                      video_id: g.video_id,
                      title: g.track,
                      artist: g.artist,
                      artwork_url: g.artwork_url || undefined,
                      artists: [],
                      is_explicit: false,
                      source: "history",
                    });
                  } else {
                    void playTrackByQuery(g.artist, g.track, g.artwork_url);
                  }
                };
                return (
                <div key={`${g.track}-${g.artist}`} className="group space-y-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={playGem}
                    className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.05] block"
                    aria-label={`Play ${g.track}`}
                  >
                    <CoverTile url={g.artwork_url} alt={g.track} />
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#030303]">
                        <Play className="h-4 w-4 fill-current ml-0.5" />
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={playGem}
                    className="block w-full truncate text-left text-xs font-medium text-white hover:underline"
                  >
                    {g.track}
                  </button>
                  <Link
                    href={`/channel/${encodeURIComponent(g.artist)}`}
                    className="block truncate text-[11px] text-white/50 hover:text-white hover:underline"
                  >
                    {g.artist}
                  </Link>
                </div>
                );
              })}
            </div>
          ) : (
            <p className="py-6 text-xs text-white/40">
              No old favorites have gone quiet yet. Keep listening.
            </p>
          )}
        </section>
      )}

      {/* 3. Bridge two songs + People behind the music */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">Bridge two songs</h3>
            <p className="text-xs text-white/55 mt-0.5">
              Pick a start song and an end song to build a playlist that transitions between them.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <SongPicker
              label="Start song"
              value={bridgeStart}
              onChange={setBridgeStart}
              currentTrack={currentTrack}
              recentTracks={recentTracks}
              placeholder="Search start song..."
            />
            <SongPicker
              label="End song"
              value={bridgeEnd}
              onChange={setBridgeEnd}
              currentTrack={currentTrack}
              recentTracks={recentTracks}
              placeholder="Search end song..."
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bridging || !bridgeStart || !bridgeEnd}
              onClick={() => void handleBuildBridge()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 disabled:opacity-45 transition-colors"
            >
              {bridging && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Make bridge
            </button>
            <button
              type="button"
              disabled={!bridgeStart && !bridgeEnd}
              onClick={() => {
                setBridgeStart(bridgeEnd);
                setBridgeEnd(bridgeStart);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] px-3 py-1.5 text-xs text-white disabled:opacity-40 transition-colors"
            >
              <ArrowLeftRight className="h-3 w-3" />
              Swap
            </button>
            {bridgeResult?.tracks?.length ? (
              <button
                type="button"
                onClick={() => playList(bridgeResult.tracks, 0, false)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
              >
                <Play className="h-3 w-3 fill-current" />
                Play mix
              </button>
            ) : null}
          </div>

          {bridgeError && <p className="text-xs text-rose-400">{bridgeError}</p>}

          {bridgeResult?.tracks?.length ? (
            <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.06] pr-1">
              {bridgeResult.tracks.map((t, i) => (
                <div
                  key={`${t.video_id}-${i}`}
                  className="group flex items-center gap-3 py-2 px-1 rounded-lg hover:bg-white/[0.05] transition-colors"
                >
                  <span className="font-mono text-[11px] text-white/35 w-4 shrink-0 tabular-nums">
                    {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => void playTrack(t)}
                    className="relative h-9 w-9 shrink-0 rounded-md overflow-hidden bg-white/[0.05]"
                    aria-label={`Play ${t.title}`}
                  >
                    <CoverTile url={t.artwork_url} alt={t.title} iconClass="h-3.5 w-3.5" />
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Play className="h-3.5 w-3.5 text-white fill-current ml-0.5" />
                    </div>
                  </button>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => void playTrack(t)}
                      className="block max-w-full truncate text-xs font-medium text-white hover:underline text-left"
                    >
                      {t.title}
                    </button>
                    <Link
                      href={`/channel/${encodeURIComponent(t.artist)}`}
                      className="block max-w-full truncate text-[11px] text-white/50 hover:text-white hover:underline"
                    >
                      {t.artist}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">People behind the music</h3>
            <p className="text-xs text-white/55 mt-0.5">
              See band members, collaborators, and side projects for any artist.
            </p>
          </div>

          <ArtistPicker
            value={creditArtistInput}
            loading={loadingCredits}
            onSelect={(name) => void handleFetchCredits(name)}
            placeholder="Search an artist..."
          />

          {!credits && !loadingCredits && pgData?.obsessions?.length ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-white/40 mr-1">Try:</span>
              {pgData.obsessions.slice(0, 4).map((o) => (
                <button
                  key={o.artist}
                  type="button"
                  onClick={() => void handleFetchCredits(o.artist)}
                  className="rounded-full bg-white/[0.06] hover:bg-white/[0.12] px-3 py-1 text-[11px] text-white/75 hover:text-white transition-colors"
                >
                  {o.artist}
                </button>
              ))}
            </div>
          ) : null}

          {creditsError && <p className="text-xs text-rose-400">{creditsError}</p>}

          {credits && (
            <div className="space-y-3">
              {credits.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {credits.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-white/75"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.06] pr-1">
                {credits.relations.map((rel, i) => (
                  <div
                    key={`${rel.name}-${i}`}
                    className="group flex items-center justify-between gap-3 py-2 px-1 rounded-lg hover:bg-white/[0.05] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => void handleFetchCredits(rel.name)}
                        className="text-xs font-medium text-white hover:underline truncate block text-left"
                      >
                        {rel.name}
                      </button>
                      <p className="text-[11px] text-white/50 truncate">
                        {rel.relation}
                        {rel.attributes?.length ? ` · ${rel.attributes.join(", ")}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Link
                        href={`/channel/${encodeURIComponent(rel.name)}`}
                        aria-label={`Open ${rel.name}`}
                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-full text-white/50 hover:text-white hover:bg-white/10 transition-all"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                      {rel.sample_track && (
                        <button
                          type="button"
                          onClick={() => void playTrack(rel.sample_track!)}
                          className="rounded-full bg-white text-[#030303] p-1.5 hover:bg-white/90 transition-colors"
                          title={`Play ${rel.sample_track.title}`}
                        >
                          <Play className="h-3 w-3 fill-current" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {credits.relations.length === 0 && (
                  <p className="py-4 text-xs text-white/40">
                    No band members or collaborators listed for this artist.
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 4. You haven't explored — tinted visual tiles */}
      {pgData && pgData.blind_spots.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-white">You haven&apos;t explored</h3>
            <p className="text-xs text-white/55 mt-0.5">
              Styles and eras you rarely play. Click one to hear a sample.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {pgData.blind_spots.map((spot, idx) => (
              <button
                key={spot.bucket}
                type="button"
                disabled={playingSpot === spot.bucket}
                onClick={() => void handlePlaySpot(spot.bucket, spot.seed_query)}
                className={`group rounded-2xl bg-gradient-to-br ${SPOT_GRADIENTS[idx % SPOT_GRADIENTS.length]} border border-white/[0.08] hover:border-white/25 p-4 text-left transition-colors flex items-center justify-between gap-3`}
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-white truncate">{spot.bucket}</p>
                  <p className="text-xs text-white/55 truncate">
                    {cleanSpotReason(spot.reason, spot.genre)}
                  </p>
                </div>
                <span className="shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white opacity-70 group-hover:opacity-100 transition-opacity">
                  {playingSpot === spot.bucket ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                  )}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
