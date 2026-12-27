"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Music2, Play } from "lucide-react";
import {
  BehaviorResponse,
  getArtworkSrc,
  getBehaviorStats,
  getSummaryStats,
  getTopArtists,
  getTopGenres,
  getTopTracks,
  getTrends,
  searchPlayer,
  SummaryStats,
  TopArtistItem,
  TopGenreItem,
  TopTrackItem,
  TrendItem,
} from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";
import { usePlayer } from "@/components/player/PlayerContext";
import PlatformTimeline from "@/components/charts/PlatformTimeline";
import SoundwaveActivity from "@/components/charts/SoundwaveActivity";
import TopArtistsCrate from "@/components/charts/TopArtistsCrate";
import GenreFrequencies from "@/components/charts/GenreFrequencies";
import StudioTracklist from "@/components/charts/StudioTracklist";

const TIMEFRAMES = [
  { label: "4 Weeks", value: "4w" },
  { label: "6 Months", value: "6m" },
  { label: "1 Year", value: "1y" },
  { label: "All Time", value: "all" },
] as const;

const VARIANT_PENALTY_WORDS = [
  "live",
  "karaoke",
  "instrumental",
  "tribute",
  "cover",
  "acoustic",
  "made popular",
  "made famous",
  "originally performed",
  "parody",
  "orchestra",
];

function formatHourLabel(hour: number): string {
  if (hour === 0) return "midnight";
  if (hour === 12) return "noon";
  return hour < 12 ? `${hour}am` : `${hour - 12}pm`;
}

function normalizeMatch(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(feat|ft|with|official|audio|video|lyrics|lyric|remastered|version)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function upgradeItunesArtwork(url?: string | null): string | null {
  if (!url) return null;
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, "/600x600bb.$1");
}

function scoreCandidate(
  candTitle: string,
  candArtist: string,
  candAlbum: string,
  targetTitle: string,
  targetArtist: string
): number {
  const rawTargetTitle = (targetTitle || "").toLowerCase();
  const rawMeta = `${candTitle} ${candAlbum}`.toLowerCase();
  const nt = normalizeMatch(targetTitle);
  const na = normalizeMatch(targetArtist);
  const st = normalizeMatch(candTitle);
  const sa = normalizeMatch(candArtist);

  if (!nt || !st) return -999;

  let score = 0;
  if (st === nt) score += 8;
  else if (st.startsWith(nt) || nt.startsWith(st)) score += 4.5;
  else if (st.includes(nt) || nt.includes(st)) score += 2;
  else return -999;

  if (na && sa) {
    if (sa === na) score += 7;
    else if (sa.includes(na) || na.includes(sa)) score += 5;
    else {
      const targetWords = na.split(" ").filter((w) => w.length > 2);
      const hits = targetWords.filter((w) => sa.includes(w)).length;
      if (hits > 0) score += 2.5 * (hits / targetWords.length);
      else score -= 6;
    }
  }

  for (const word of VARIANT_PENALTY_WORDS) {
    if (rawMeta.includes(word) && !rawTargetTitle.includes(word)) {
      score -= 8;
    }
  }

  return score;
}

async function fetchItunesTrackArtwork(
  artist: string,
  track: string
): Promise<string | null> {
  try {
    const query = encodeURIComponent(`${artist} ${track}`.trim());
    const resp = await fetch(
      `https://itunes.apple.com/search?term=${query}&entity=song&limit=8`
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const results: Array<{
      trackName?: string;
      artistName?: string;
      collectionName?: string;
      artworkUrl100?: string;
    }> = Array.isArray(data?.results) ? data.results : [];

    let bestUrl: string | null = null;
    let bestScore = 0;
    for (const r of results) {
      if (!r.artworkUrl100) continue;
      const sc = scoreCandidate(
        r.trackName || "",
        r.artistName || "",
        r.collectionName || "",
        track,
        artist
      );
      if (sc > bestScore) {
        bestScore = sc;
        bestUrl = upgradeItunesArtwork(r.artworkUrl100);
      }
    }
    return bestScore >= 7 ? bestUrl : null;
  } catch {
    return null;
  }
}

export interface ArtistMediaInfo {
  artwork_url: string | null;
  browse_id: string | null;
}

export default function StatsPanel() {
  const { playTrack, playTrackByQuery } = usePlayer();
  const [timeframe, setTimeframe] = useState("all");
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<SummaryStats | null>(null);
  const [artists, setArtists] = useState<TopArtistItem[]>([]);
  const [tracks, setTracks] = useState<TopTrackItem[]>([]);
  const [genres, setGenres] = useState<TopGenreItem[]>([]);
  const [behavior, setBehavior] = useState<BehaviorResponse | null>(null);
  const [trends, setTrends] = useState<TrendItem[]>([]);

  const trackArtCacheRef = useRef<Map<string, string | null>>(new Map());
  const artistInfoCacheRef = useRef<Map<string, ArtistMediaInfo>>(new Map());
  const [trackArt, setTrackArt] = useState<Record<string, string | null>>({});
  const [artistInfoMap, setArtistInfoMap] = useState<Record<string, ArtistMediaInfo>>({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      getSummaryStats(timeframe),
      getTopArtists(timeframe, 50),
      getTopTracks(timeframe, 50),
      getTopGenres(timeframe, 20),
      getBehaviorStats(timeframe),
      getTrends(timeframe),
    ])
      .then(([sum, art, trk, gen, beh, trd]) => {
        if (!active) return;
        setSummary(sum);
        setArtists(art);
        setTracks(trk);
        setGenres(gen);
        setBehavior(beh);
        setTrends(trd);
      })
      .catch((err) => console.error("Stats fetch error:", err))
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [timeframe]);

  // Resolve track artwork for all top tracks (stored DB first, batched fallback)
  useEffect(() => {
    let cancelled = false;
    if (tracks.length === 0) return;

    const seeded: Record<string, string | null> = {};
    const missing: TopTrackItem[] = [];

    tracks.forEach((t) => {
      const key = `${t.artist}::${t.track}`;
      if (t.artwork_url) {
        trackArtCacheRef.current.set(key, t.artwork_url);
        seeded[key] = t.artwork_url;
      } else if (trackArtCacheRef.current.has(key)) {
        seeded[key] = trackArtCacheRef.current.get(key) ?? null;
      } else {
        missing.push(t);
      }
    });

    if (Object.keys(seeded).length > 0) {
      setTrackArt((prev) => ({ ...prev, ...seeded }));
    }

    if (missing.length === 0) return;

    (async () => {
      const BATCH_SIZE = 5;
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batch = missing.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(
          batch.map(async (t) => {
            const key = `${t.artist}::${t.track}`;
            let url = await fetchItunesTrackArtwork(t.artist, t.track);
            if (!url) {
              try {
                const res = await searchPlayer(`${t.artist} ${t.track}`, "songs", 6);
                let bestUrl: string | null = null;
                let bestScore = 0;
                for (const s of res.songs || []) {
                  if (!s.artwork_url) continue;
                  const sc = scoreCandidate(
                    s.title,
                    s.artist || "",
                    s.album || "",
                    t.track,
                    t.artist
                  );
                  if (sc > bestScore) {
                    bestScore = sc;
                    bestUrl = s.artwork_url;
                  }
                }
                if (bestScore >= 7) url = bestUrl;
              } catch {
                // Keep null placeholder rather than wrong artwork.
              }
            }
            trackArtCacheRef.current.set(key, url);
            if (!cancelled) {
              setTrackArt((prev) => ({ ...prev, [key]: url }));
            }
          })
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tracks]);

  // Resolve artist avatars and channel browse IDs for all Top artists in batches
  useEffect(() => {
    let cancelled = false;
    if (artists.length === 0) return;

    const seeded: Record<string, ArtistMediaInfo> = {};
    const missing: TopArtistItem[] = [];

    artists.forEach((a) => {
      if (artistInfoCacheRef.current.has(a.artist)) {
        seeded[a.artist] = artistInfoCacheRef.current.get(a.artist)!;
      } else {
        missing.push(a);
      }
    });

    if (Object.keys(seeded).length > 0) {
      setArtistInfoMap((prev) => ({ ...prev, ...seeded }));
    }

    if (missing.length === 0) return;

    (async () => {
      const BATCH_SIZE = 5;
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batch = missing.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(
          batch.map(async (a) => {
            try {
              const res = await searchPlayer(a.artist, "artists", 4);
              const target = normalizeMatch(a.artist);
              const match = (res.artists || []).find((cand) => {
                const name = normalizeMatch(cand.title);
                return name === target || name.includes(target) || target.includes(name);
              });
              const info: ArtistMediaInfo = {
                artwork_url: match?.artwork_url || null,
                browse_id: match?.browse_id || match?.artist_id || null,
              };
              artistInfoCacheRef.current.set(a.artist, info);
              if (!cancelled) {
                setArtistInfoMap((prev) => ({ ...prev, [a.artist]: info }));
              }
            } catch {
              const fallback: ArtistMediaInfo = { artwork_url: null, browse_id: null };
              artistInfoCacheRef.current.set(a.artist, fallback);
            }
          })
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [artists]);

  const topArtist = artists[0] ?? null;
  const topArtistInfo = topArtist ? artistInfoMap[topArtist.artist] : null;
  const topTrack = tracks[0] ?? null;
  const runnerUpTracks = tracks.slice(1, 5);
  const topTrackKey = topTrack ? `${topTrack.artist}::${topTrack.track}` : "";
  const topTrackArt = topTrack ? topTrack.artwork_url || trackArt[topTrackKey] : null;

  const peakMoment = useMemo(() => {
    if (!behavior) return null;
    const peakHour = behavior.hourly?.reduce(
      (best, cur) => (cur.plays > best.plays ? cur : best),
      behavior.hourly[0]
    );
    const peakDay = behavior.day_of_week?.reduce(
      (best, cur) => (cur.plays > best.plays ? cur : best),
      behavior.day_of_week[0]
    );
    if (!peakHour && !peakDay) return null;
    return {
      hour: peakHour && peakHour.plays > 0 ? formatHourLabel(peakHour.hour) : null,
      day: peakDay && peakDay.plays > 0 ? peakDay.day_name : null,
    };
  }, [behavior]);

  const timeframeLabel =
    TIMEFRAMES.find((t) => t.value === timeframe)?.label.toLowerCase() ?? "all time";

  const handlePlayTopTrack = (item: TopTrackItem) => {
    const key = `${item.artist}::${item.track}`;
    const art = item.artwork_url || trackArt[key] || null;
    if (item.video_id) {
      playTrack({
        video_id: item.video_id,
        title: item.track,
        artist: item.artist,
        artwork_url: art,
        source: "ytm",
      });
    } else {
      playTrackByQuery(item.artist, item.track, art);
    }
  };

  const topArtistHref = topArtistInfo?.browse_id
    ? `/channel/${encodeURIComponent(topArtistInfo.browse_id)}`
    : null;

  return (
    <div className="space-y-12 pb-12 pt-2">
      {/* Open hero header directly on the canvas */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <p className="text-sm font-medium text-white/70">Stats</p>

          <nav aria-label="Stats timeframe" className="flex items-center gap-5">
            {TIMEFRAMES.map((opt) => {
              const active = timeframe === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTimeframe(opt.value)}
                  className={`relative pb-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 rounded ${
                    active ? "text-white" : "text-white/45 hover:text-white/85"
                  }`}
                >
                  {opt.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-white rounded-full" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="max-w-4xl space-y-3 pt-2">
          <h1 className="text-5xl sm:text-6xl lg:text-[72px] font-bold tracking-[-0.04em] text-white leading-[0.98] tabular-nums">
            {loading || !summary ? (
              <span className="inline-block h-16 w-72 rounded-lg bg-white/10 animate-pulse" />
            ) : (
              <>
                {formatDuration(summary.total_playtime_hours)}{" "}
                <span
                  className="font-normal italic text-white/75 tracking-[-0.01em]"
                  style={{ fontFamily: "var(--font-poster-serif), Georgia, serif" }}
                >
                  of listening.
                </span>
              </>
            )}
          </h1>

          {!loading && summary && (
            <p className="text-sm sm:text-base leading-relaxed text-[#A3A3A3] max-w-[62ch]">
              <span className="font-medium text-white tabular-nums">
                {formatNumber(summary.total_plays)}
              </span>{" "}
              plays across{" "}
              <span className="font-medium text-white tabular-nums">
                {formatNumber(summary.unique_artists)}
              </span>{" "}
              artists and{" "}
              <span className="font-medium text-white tabular-nums">
                {formatNumber(summary.unique_tracks)}
              </span>{" "}
              songs
              {peakMoment?.hour && peakMoment?.day ? (
                <>
                  . Most active on{" "}
                  <span className="text-white">{peakMoment.day}s</span> around{" "}
                  <span className="text-white">{peakMoment.hour}</span>.
                </>
              ) : (
                <> ({timeframeLabel}).</>
              )}
            </p>
          )}
        </div>
      </section>

      {/* Top song & Top artist */}
      {!loading && (topTrack || topArtist) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14">
          {topTrack && (
            <div className="group flex items-center gap-6">
              <div className="relative h-32 w-32 sm:h-36 sm:w-36 shrink-0 overflow-hidden rounded-2xl bg-white/[0.06] shadow-[0_24px_48px_-12px_rgba(0,0,0,0.85)]">
                {topTrackArt ? (
                  <img
                    src={topTrackArt}
                    alt={topTrack.track}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-white/25">
                    <Music2 className="h-10 w-10" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => handlePlayTopTrack(topTrack)}
                  aria-label={`Play ${topTrack.track}`}
                  className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#030303] shadow-lg ring-1 ring-black/15 transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  <Play className="h-4 w-4 fill-current ml-0.5" />
                </button>
              </div>

              <div className="min-w-0 space-y-1">
                <p className="text-xs text-[#A3A3A3]">Top song</p>
                <button
                  type="button"
                  onClick={() => handlePlayTopTrack(topTrack)}
                  className="block max-w-full text-left text-2xl sm:text-3xl font-bold tracking-tight text-white hover:underline underline-offset-4 truncate"
                >
                  {topTrack.track}
                </button>
                <p
                  className="text-lg italic text-white/70 truncate"
                  style={{ fontFamily: "var(--font-poster-serif), Georgia, serif" }}
                >
                  {topTrack.artist}
                </p>
                <p className="pt-1.5 text-xs text-[#A3A3A3] tabular-nums">
                  {formatNumber(topTrack.play_count)} plays · {formatDuration(topTrack.total_hours)}
                </p>
              </div>
            </div>
          )}

          {topArtist && (
            <div className="group flex items-center gap-6">
              {topArtistHref ? (
                <Link
                  href={topArtistHref}
                  aria-label={`Open ${topArtist.artist} artist page`}
                  className="relative h-32 w-32 sm:h-36 sm:w-36 shrink-0 overflow-hidden rounded-full bg-white/[0.06] shadow-[0_24px_48px_-12px_rgba(0,0,0,0.85)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  {topArtistInfo?.artwork_url ? (
                    <img
                      src={getArtworkSrc(topArtistInfo.artwork_url, { size: 544 })}
                      alt={topArtist.artist}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-3xl font-semibold text-white/30">
                      {topArtist.artist.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </Link>
              ) : (
                <div className="relative h-32 w-32 sm:h-36 sm:w-36 shrink-0 overflow-hidden rounded-full bg-white/[0.06] shadow-[0_24px_48px_-12px_rgba(0,0,0,0.85)]">
                  {topArtistInfo?.artwork_url ? (
                    <img
                      src={getArtworkSrc(topArtistInfo.artwork_url, { size: 544 })}
                      alt={topArtist.artist}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-3xl font-semibold text-white/30">
                      {topArtist.artist.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
              )}

              <div className="min-w-0 space-y-1">
                <p className="text-xs text-[#A3A3A3]">Top artist</p>
                {topArtistHref ? (
                  <Link
                    href={topArtistHref}
                    className="block max-w-full text-2xl sm:text-3xl font-bold tracking-tight text-white hover:underline underline-offset-4 truncate"
                  >
                    {topArtist.artist}
                  </Link>
                ) : (
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white truncate">
                    {topArtist.artist}
                  </h2>
                )}
                {topArtist.genres && topArtist.genres.length > 0 && (
                  <p
                    className="text-lg italic text-white/70 truncate"
                    style={{ fontFamily: "var(--font-poster-serif), Georgia, serif" }}
                  >
                    {topArtist.genres[0]}
                  </p>
                )}
                <p className="pt-1.5 text-xs text-[#A3A3A3] tabular-nums">
                  {formatNumber(topArtist.play_count)} plays · {formatDuration(topArtist.total_hours)}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Most played tracks #2-#5 */}
      {!loading && runnerUpTracks.length > 0 && (
        <section className="space-y-5">
          <div className="border-b border-white/[0.08] pb-3">
            <h2 className="text-base font-semibold tracking-tight text-white">Most played</h2>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
            {runnerUpTracks.map((t, i) => {
              const key = `${t.artist}::${t.track}`;
              const artUrl = t.artwork_url || trackArt[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handlePlayTopTrack(t)}
                  className="group text-left space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 rounded-xl"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.05]">
                    {artUrl ? (
                      <img
                        src={artUrl}
                        alt={t.track}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-white/25">
                        <Music2 className="h-7 w-7" />
                      </div>
                    )}
                    <span className="absolute bottom-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#030303] shadow-lg ring-1 ring-black/15 opacity-0 translate-y-1 transition-all duration-200 group-hover:opacity-100 group-hover:translate-y-0">
                      <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                    </span>
                  </div>

                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className="text-3xl leading-[0.9] italic font-normal text-white/85 tabular-nums shrink-0"
                      style={{ fontFamily: "var(--font-poster-serif), Georgia, serif" }}
                    >
                      {i + 2}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white leading-tight">
                        {t.track}
                      </p>
                      <p className="truncate text-xs text-[#A3A3A3] mt-0.5">{t.artist}</p>
                      <p className="text-[11px] text-[#737373] mt-1 tabular-nums">
                        {formatNumber(t.play_count)} plays
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Visual rhythm clock & weekly spread */}
      <section className="border-t border-white/[0.08] pt-10">
        <SoundwaveActivity
          hourly={behavior?.hourly || []}
          dayOfWeek={behavior?.day_of_week || []}
          timezone={Intl.DateTimeFormat().resolvedOptions().timeZone || "local"}
          loading={loading}
        />
      </section>

      {/* Listening over time wave */}
      <section className="border-t border-white/[0.08] pt-10">
        <PlatformTimeline trends={trends} loading={loading} timeframe={timeframe} />
      </section>

      {/* Your sound: proportional ribbon + typographic scale */}
      <section className="border-t border-white/[0.08] pt-10">
        <GenreFrequencies genres={genres} loading={loading} />
      </section>

      {/* Full archive ledgers */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-12 border-t border-white/[0.08] pt-10">
        <TopArtistsCrate artists={artists} loading={loading} artistInfoMap={artistInfoMap} />
        <StudioTracklist
          tracks={tracks}
          loading={loading}
          trackArtMap={trackArt}
          timeframeLabel={timeframeLabel}
        />
      </section>
    </div>
  );
}
