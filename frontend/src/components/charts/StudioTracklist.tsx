"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ListPlus, Loader2, Music2, Play, Search } from "lucide-react";
import { createLibraryPlaylist, PlayerTrackItem, TopTrackItem } from "@/lib/api";
import { formatDuration, formatNumber } from "@/lib/utils";
import { usePlayer } from "@/components/player/PlayerContext";

interface StudioTracklistProps {
  tracks: TopTrackItem[];
  loading: boolean;
  trackArtMap?: Record<string, string | null>;
  timeframeLabel?: string;
}

export default function StudioTracklist({
  tracks,
  loading,
  trackArtMap = {},
  timeframeLabel = "all time",
}: StudioTracklistProps) {
  const [search, setSearch] = useState("");
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [savedPlaylistId, setSavedPlaylistId] = useState<string | null>(null);
  const [playlistErr, setPlaylistErr] = useState<string | null>(null);
  const { playList, playTrack, playTrackByQuery, currentTrack, refreshSidebarLibrary } =
    usePlayer();

  if (loading) {
    return <div className="h-[460px] rounded-xl bg-white/[0.04] animate-pulse" />;
  }

  if (!tracks.length) {
    return (
      <div className="flex h-[240px] items-center justify-center text-xs text-[#737373]">
        No track history logged for this period.
      </div>
    );
  }

  const filtered = tracks.filter(
    (t) =>
      t.track.toLowerCase().includes(search.toLowerCase()) ||
      t.artist.toLowerCase().includes(search.toLowerCase())
  );

  const playableItems: PlayerTrackItem[] = tracks
    .filter((t) => Boolean(t.video_id))
    .map((t) => ({
      video_id: t.video_id!,
      title: t.track,
      artist: t.artist,
      artwork_url: t.artwork_url || trackArtMap[`${t.artist}::${t.track}`] || null,
      source: "ytm",
    }));

  const handlePlayAll = () => {
    if (playableItems.length > 0) {
      playList(playableItems, 0, false);
    } else if (tracks[0]) {
      const first = tracks[0];
      const art = first.artwork_url || trackArtMap[`${first.artist}::${first.track}`] || null;
      playTrackByQuery(first.artist, first.track, art);
    }
  };

  const handlePlayOne = (item: TopTrackItem) => {
    const art = item.artwork_url || trackArtMap[`${item.artist}::${item.track}`] || null;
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

  const handleSavePlaylist = async () => {
    const videoIds = Array.from(
      new Set(tracks.map((t) => t.video_id).filter((id): id is string => Boolean(id)))
    );
    if (videoIds.length === 0) {
      setPlaylistErr("No saved song IDs in this range yet.");
      return;
    }
    setSavingPlaylist(true);
    setPlaylistErr(null);
    setSavedPlaylistId(null);
    try {
      const title =
        timeframeLabel === "all time"
          ? "Top tracks"
          : `Top tracks (${timeframeLabel})`;
      const res = await createLibraryPlaylist({
        title,
        description: `Created from your ${timeframeLabel} listening stats.`,
        privacy_status: "PRIVATE",
        video_ids: videoIds,
      });
      setSavedPlaylistId(res.playlist_id);
      await refreshSidebarLibrary();
    } catch (e) {
      setPlaylistErr(e instanceof Error ? e.message : "Could not create playlist.");
    } finally {
      setSavingPlaylist(false);
    }
  };

  return (
    <div className="flex flex-col h-[520px]">
      <div className="flex flex-col gap-3 pb-4 border-b border-white/[0.08]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white tracking-tight">Top tracks</h2>
            <p className="text-xs text-[#A3A3A3]">Click any song to play it</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePlayAll}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#030303] hover:bg-white/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <Play className="h-3 w-3 fill-current" />
              Play all
            </button>
            <button
              type="button"
              onClick={handleSavePlaylist}
              disabled={savingPlaylist}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/[0.1] disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
            >
              {savingPlaylist ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : savedPlaylistId ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <ListPlus className="h-3.5 w-3.5" />
              )}
              {savedPlaylistId ? "Saved" : "Save playlist"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:w-52">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#737373]" />
            <input
              type="text"
              aria-label="Filter tracks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tracks"
              className="w-full rounded-full border border-white/12 bg-white/[0.03] pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#737373] focus:border-white/35 focus:outline-none transition-colors"
            />
          </div>

          {savedPlaylistId && (
            <Link
              href={`/playlist/${encodeURIComponent(savedPlaylistId)}`}
              className="text-xs text-emerald-300 hover:underline"
            >
              Open playlist
            </Link>
          )}
          {playlistErr && <p className="text-xs text-rose-400">{playlistErr}</p>}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06] pr-1">
        {filtered.map((item) => {
          const key = `${item.artist}::${item.track}`;
          const artUrl = item.artwork_url || trackArtMap[key];
          const originalIndex =
            tracks.findIndex((t) => t.track === item.track && t.artist === item.artist) + 1;
          const isPlayingThis =
            currentTrack?.title.toLowerCase() === item.track.toLowerCase() &&
            currentTrack?.artist.toLowerCase().includes(item.artist.toLowerCase());
          return (
            <div
              key={key}
              className={`py-2 px-1.5 rounded-lg transition-colors group flex items-center justify-between gap-4 ${
                isPlayingThis ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span
                  className={`font-mono text-xs w-5 shrink-0 tabular-nums ${
                    originalIndex <= 3 ? "text-white font-semibold" : "text-[#737373]"
                  }`}
                >
                  {originalIndex}
                </span>

                <button
                  type="button"
                  onClick={() => handlePlayOne(item)}
                  aria-label={`Play ${item.track}`}
                  className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md bg-white/[0.06] flex items-center justify-center text-white/25"
                >
                  {artUrl ? (
                    <img
                      src={artUrl}
                      alt={item.track}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Music2 className="h-4 w-4" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity">
                    <Play className="h-3.5 w-3.5 fill-white text-white ml-0.5" />
                  </span>
                </button>

                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => handlePlayOne(item)}
                    className="block max-w-full truncate text-left text-sm font-medium text-white hover:underline"
                  >
                    {item.track}
                  </button>
                  <p className="text-xs text-[#A3A3A3] truncate">{item.artist}</p>
                </div>
              </div>

              <div className="text-right shrink-0">
                <p className="text-xs font-semibold text-white tabular-nums">
                  {formatDuration(item.total_hours)}
                </p>
                <p className="text-[11px] text-[#737373] tabular-nums">
                  {formatNumber(item.play_count)} plays
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
