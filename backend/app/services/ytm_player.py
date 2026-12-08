import asyncio
import datetime
import logging
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import yt_dlp
from sqlalchemy import desc, func
from sqlalchemy.orm import Session
from ytmusicapi import YTMusic

from ..config import QUALIFIED_PLAY_THRESHOLD_MS
from ..models import (
    PlayerAlbumDetail,
    PlayerArtistDetail,
    PlayerExploreResponse,
    PlayerHomeResponse,
    PlayerLyricsResponse,
    PlayerMoodCategory,
    PlayerMoodItem,
    PlayerRelatedResponse,
    PlayerRelatedSection,
    PlayerSearchResponse,
    PlayerShelf,
    PlayerShelfItem,
    PlayerTrackItem,
    PlayerWatchResponse,
    Setting,
    Stream,
    TrackMetadata,
    YTMPlaylistDetail,
    YTMPlaylistSummary,
    YTMTrackItem,
)
from ..normalizer.cleaner import clean_artist_name, clean_track_title, generate_stream_id
from .stats import invalidate_stats_cache
from .wrapped import invalidate_wrapped_cache
from .wrapped_enrichment import make_track_meta_key
from .ytm_client import YTMService, optimize_thumb_url

logger = logging.getLogger("moosik.ytm_player")

_PUBLIC_YTM_CLIENT: Optional[YTMusic] = None

# Stream cache: video_id -> dict(url, headers, content_type, content_length, ext, expires_at)
_STREAM_CACHE: Dict[str, Dict[str, Any]] = {}
_STREAM_LOCKS: Dict[str, asyncio.Lock] = {}
_VIDEO_CACHE: Dict[Tuple[str, int], Dict[str, Any]] = {}
_VIDEO_LOCKS: Dict[Tuple[str, int], asyncio.Lock] = {}
STREAM_CACHE_TTL_SECONDS = 5400  # 90 minutes

# Short-lived feed and browse caches to keep navigation snappy
_FEED_LOCK = threading.RLock()
_EXPLORE_CACHE: Optional[Tuple[float, str, PlayerExploreResponse]] = None
_HOME_SHELVES_CACHE: Optional[Tuple[float, int, str, List[PlayerShelf]]] = None
_PLAYLIST_CACHE: Dict[Tuple[str, int, int], Tuple[float, YTMPlaylistDetail]] = {}
_ALBUM_CACHE: Dict[str, Tuple[float, PlayerAlbumDetail]] = {}
_ARTIST_CACHE: Dict[str, Tuple[float, PlayerArtistDetail]] = {}
_RELATED_CACHE: Dict[str, Tuple[float, PlayerRelatedResponse]] = {}
FEED_CACHE_TTL_SECONDS = 900  # 15 minutes
BROWSE_CACHE_TTL_SECONDS = 300  # 5 minutes


def _get_ytm(require_auth: bool = False) -> YTMusic:
    global _PUBLIC_YTM_CLIENT
    client = YTMService.get_client()
    if client is not None:
        return client
    if require_auth:
        raise RuntimeError("YouTube Music is not authenticated.")
    if _PUBLIC_YTM_CLIENT is None:
        _PUBLIC_YTM_CLIENT = YTMusic()
    return _PUBLIC_YTM_CLIENT


def _pick_thumb(thumbs: Any, size: int = 544, fallback: Optional[str] = None) -> Optional[str]:
    if not isinstance(thumbs, list) or not thumbs:
        return optimize_thumb_url(fallback, size=size)
    url = thumbs[-1].get("url")
    if not url:
        return optimize_thumb_url(fallback, size=size)
    return optimize_thumb_url(url, size=size)


def _parse_duration_text(text: Optional[str]) -> Optional[int]:
    if not text or not isinstance(text, str):
        return None
    parts = [p.strip() for p in text.split(":")]
    if not all(p.isdigit() for p in parts):
        return None
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + int(parts[1])
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except ValueError:
        return None
    return None


def _extract_artists(item: Dict[str, Any]) -> Tuple[str, Optional[str]]:
    artists = item.get("artists")
    if isinstance(artists, list) and artists:
        names = [a.get("name", "") for a in artists if isinstance(a, dict) and a.get("name")]
        first_id = next((a.get("id") for a in artists if isinstance(a, dict) and a.get("id")), None)
        if names:
            return ", ".join(names), first_id
    if isinstance(item.get("artist"), str) and item.get("artist"):
        return item["artist"], None
    return "Unknown Artist", None


def _normalize_track(raw: Dict[str, Any], fallback_artwork: Optional[str] = None) -> Optional[PlayerTrackItem]:
    vid = raw.get("videoId")
    if not vid:
        return None

    artist_name, artist_id = _extract_artists(raw)
    album_obj = raw.get("album")
    album_name = album_obj.get("name") if isinstance(album_obj, dict) else (album_obj if isinstance(album_obj, str) else None)
    album_id = album_obj.get("id") if isinstance(album_obj, dict) else None

    dur_sec = raw.get("duration_seconds")
    if dur_sec is None and raw.get("length"):
        dur_sec = _parse_duration_text(raw.get("length"))
    if dur_sec is None and raw.get("duration"):
        dur_sec = _parse_duration_text(raw.get("duration"))

    dur_text = raw.get("duration") or raw.get("length")
    if not dur_text and isinstance(dur_sec, int) and dur_sec > 0:
        dur_text = f"{dur_sec // 60}:{dur_sec % 60:02d}"

    raw_thumbs = raw.get("thumbnails") or raw.get("thumbnail")
    artwork = _pick_thumb(raw_thumbs, size=544, fallback=fallback_artwork)
    if not artwork:
        artwork = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"

    return PlayerTrackItem(
        video_id=vid,
        title=raw.get("title") or "Unknown Track",
        artist=artist_name,
        artist_id=artist_id,
        album=album_name,
        album_id=album_id,
        duration_seconds=dur_sec,
        duration_text=dur_text,
        artwork_url=artwork,
        is_explicit=bool(raw.get("isExplicit", False)),
        source="ytm",
    )


def _normalize_shelf_item(raw: Dict[str, Any]) -> Optional[PlayerShelfItem]:
    if not isinstance(raw, dict):
        return None

    title = raw.get("title") or raw.get("name")
    if not title:
        return None

    artwork = _pick_thumb(raw.get("thumbnails") or raw.get("thumbnail"), size=544)
    vid = raw.get("videoId")
    pid = raw.get("playlistId")
    bid = raw.get("browseId")

    result_type = raw.get("resultType")
    if not result_type:
        if vid:
            result_type = "song"
        elif pid:
            result_type = "playlist"
        elif bid and str(bid).startswith("MPRE"):
            result_type = "album"
        elif bid and str(bid).startswith("UC"):
            result_type = "artist"
        elif bid and str(bid).startswith("VL"):
            result_type = "playlist"
            pid = str(bid)[2:]
        else:
            result_type = "playlist"

    artist_name, artist_id = _extract_artists(raw)
    subtitle = raw.get("description") or ""
    if not subtitle:
        if result_type in ("song", "video", "album"):
            subtitle = artist_name
            if raw.get("year"):
                subtitle = f"{subtitle} · {raw['year']}" if subtitle else str(raw["year"])
        elif result_type == "artist":
            subtitle = raw.get("subscribers") or "Artist"
        elif raw.get("author"):
            subtitle = str(raw["author"])

    dur_sec = raw.get("duration_seconds") or _parse_duration_text(raw.get("duration"))
    dur_text = raw.get("duration")

    if not artwork and vid:
        artwork = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"

    return PlayerShelfItem(
        item_type=result_type,
        title=title,
        subtitle=subtitle,
        video_id=vid,
        playlist_id=pid,
        browse_id=bid,
        artist_id=artist_id or (bid if result_type == "artist" else None),
        artwork_url=artwork,
        duration_seconds=dur_sec,
        duration_text=dur_text,
    )


def get_quick_picks_from_db(db: Session, limit: int = 18) -> List[PlayerTrackItem]:
    """Build instant Quick Picks from the user's local moosik.db listening history."""
    rows = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            func.max(Stream.video_id).label("vid"),
            func.max(Stream.duration_ms).label("dur_ms"),
            func.count(Stream.id).label("plays"),
        )
        .filter(Stream.is_qualified_play == True)
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc("plays"))
        .limit(limit * 3)
        .all()
    )

    meta_map = {m.id: m for m in db.query(TrackMetadata).all()}
    picks: List[PlayerTrackItem] = []

    for track, artist, stream_vid, dur_ms, plays in rows:
        meta = meta_map.get(make_track_meta_key(artist, track))
        vid = stream_vid or (meta.ytm_video_id if meta else None)
        if not vid:
            continue
        raw_artwork = meta.artwork_url if meta and meta.artwork_url else None
        artwork = optimize_thumb_url(raw_artwork, size=544) or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        dur_sec = int(dur_ms / 1000) if dur_ms else None
        picks.append(
            PlayerTrackItem(
                video_id=vid,
                title=track,
                artist=artist,
                album=meta.album_name if meta else None,
                duration_seconds=dur_sec,
                duration_text=f"{dur_sec // 60}:{dur_sec % 60:02d}" if dur_sec else None,
                artwork_url=artwork,
                play_count=int(plays),
                source="history",
            )
        )
        if len(picks) >= limit:
            break

    return picks


def get_home_feed(db: Session) -> PlayerHomeResponse:
    global _HOME_SHELVES_CACHE
    auth_status = YTMService.get_auth_status()
    is_auth = auth_status.is_authenticated
    auth_tag = auth_status.account_name or ("auth" if is_auth else "anon")
    gen = YTMService._generation

    quick_picks = get_quick_picks_from_db(db, limit=16)

    library_playlists: List[YTMPlaylistSummary] = []
    if is_auth:
        try:
            library_playlists = YTMService.get_library_playlists(limit=50)
        except Exception as e:
            logger.warning(f"Failed to fetch library playlists for home: {e}")

    shelves: List[PlayerShelf] = []
    with _FEED_LOCK:
        now = time.time()
        if (
            _HOME_SHELVES_CACHE
            and (now - _HOME_SHELVES_CACHE[0]) < FEED_CACHE_TTL_SECONDS
            and _HOME_SHELVES_CACHE[1] == gen
            and _HOME_SHELVES_CACHE[2] == auth_tag
        ):
            shelves = _HOME_SHELVES_CACHE[3]
        else:
            ytm = _get_ytm(require_auth=False)
            try:
                raw_home = ytm.get_home(limit=6)
                for s in raw_home:
                    title = s.get("title")
                    contents = s.get("contents") or []
                    if not title or not contents:
                        continue
                    items: List[PlayerShelfItem] = []
                    for c in contents:
                        norm = _normalize_shelf_item(c)
                        if norm:
                            items.append(norm)
                    if items:
                        shelves.append(PlayerShelf(title=title, items=items))
            except Exception as e:
                logger.warning(f"ytm.get_home failed: {e}")

            if shelves:
                _HOME_SHELVES_CACHE = (time.time(), gen, auth_tag, shelves)

    return PlayerHomeResponse(
        is_authenticated=is_auth,
        account_name=auth_status.account_name,
        quick_picks=quick_picks,
        library_playlists=library_playlists,
        shelves=shelves,
    )


def get_explore_feed(country: str = "IN") -> PlayerExploreResponse:
    global _EXPLORE_CACHE
    with _FEED_LOCK:
        now = time.time()
        if _EXPLORE_CACHE and (now - _EXPLORE_CACHE[0]) < FEED_CACHE_TTL_SECONDS and _EXPLORE_CACHE[1] == country:
            return _EXPLORE_CACHE[2]

    ytm = _get_ytm(require_auth=False)
    top_songs: List[PlayerTrackItem] = []
    top_videos: List[PlayerTrackItem] = []
    top_artists: List[PlayerShelfItem] = []
    moods: List[PlayerMoodCategory] = []

    try:
        charts = ytm.get_charts(country=country)
        # Charts songs/videos/artists vary slightly across ytmusicapi versions
        videos_list = charts.get("videos")
        if isinstance(videos_list, dict):
            videos_list = videos_list.get("items", [])
        if isinstance(videos_list, list):
            for entry in videos_list[:20]:
                # Some chart entries are playlist links, others are video tracks
                if entry.get("videoId"):
                    t = _normalize_track(entry)
                    if t:
                        top_videos.append(t)
                elif entry.get("playlistId"):
                    # Fetch first chart playlist's tracks as top songs if needed
                    if not top_songs:
                        try:
                            pl = ytm.get_playlist(entry["playlistId"], limit=25)
                            for pt in pl.get("tracks", [])[:20]:
                                t = _normalize_track(pt)
                                if t:
                                    top_songs.append(t)
                        except Exception:
                            pass

        songs_list = charts.get("songs")
        if isinstance(songs_list, dict):
            songs_list = songs_list.get("items", [])
        if isinstance(songs_list, list) and not top_songs:
            for entry in songs_list[:20]:
                t = _normalize_track(entry)
                if t:
                    top_songs.append(t)

        artists_list = charts.get("artists")
        if isinstance(artists_list, dict):
            artists_list = artists_list.get("items", [])
        if isinstance(artists_list, list):
            for entry in artists_list[:16]:
                norm = _normalize_shelf_item({**entry, "resultType": "artist"})
                if norm:
                    top_artists.append(norm)
    except Exception as e:
        logger.warning(f"Failed to load YTM charts: {e}")

    try:
        raw_moods = ytm.get_mood_categories()
        if isinstance(raw_moods, dict):
            for cat, entries in raw_moods.items():
                if not isinstance(entries, list):
                    continue
                mood_items = [
                    PlayerMoodItem(title=m["title"], params=m["params"])
                    for m in entries
                    if isinstance(m, dict) and m.get("title") and m.get("params")
                ]
                if mood_items:
                    moods.append(PlayerMoodCategory(category=cat, items=mood_items))
    except Exception as e:
        logger.warning(f"Failed to load mood categories: {e}")

    resp = PlayerExploreResponse(
        top_songs=top_songs,
        top_videos=top_videos,
        top_artists=top_artists,
        moods=moods,
    )
    with _FEED_LOCK:
        _EXPLORE_CACHE = (time.time(), country, resp)
    return resp


def get_mood_playlists(params: str) -> List[PlayerShelfItem]:
    ytm = _get_ytm(require_auth=False)
    raw = ytm.get_mood_playlists(params)
    items: List[PlayerShelfItem] = []
    for entry in raw or []:
        norm = _normalize_shelf_item({**entry, "resultType": "playlist"})
        if norm:
            items.append(norm)
    return items


def search_music(query: str, filter_type: str = "all", limit: int = 20) -> PlayerSearchResponse:
    ytm = _get_ytm(require_auth=False)
    songs: List[PlayerTrackItem] = []
    videos: List[PlayerTrackItem] = []
    albums: List[PlayerShelfItem] = []
    playlists: List[PlayerShelfItem] = []
    artists: List[PlayerShelfItem] = []

    if filter_type == "all":
        raw = ytm.search(query, limit=30)
        for item in raw:
            rtype = item.get("resultType")
            if rtype == "song" and len(songs) < 12:
                t = _normalize_track(item)
                if t:
                    songs.append(t)
            elif rtype == "video" and len(videos) < 8:
                t = _normalize_track(item)
                if t:
                    videos.append(t)
            elif rtype == "album" and len(albums) < 8:
                s = _normalize_shelf_item(item)
                if s:
                    albums.append(s)
            elif rtype == "playlist" and len(playlists) < 8:
                s = _normalize_shelf_item(item)
                if s:
                    playlists.append(s)
            elif rtype == "artist" and len(artists) < 6:
                s = _normalize_shelf_item(item)
                if s:
                    artists.append(s)

        # Ensure songs is populated even if general search returned mostly videos/top results
        if len(songs) < 5:
            extra_songs = ytm.search(query, filter="songs", limit=10)
            seen = {s.video_id for s in songs}
            for item in extra_songs:
                t = _normalize_track(item)
                if t and t.video_id not in seen:
                    seen.add(t.video_id)
                    songs.append(t)
    elif filter_type == "songs":
        for item in ytm.search(query, filter="songs", limit=limit):
            t = _normalize_track(item)
            if t:
                songs.append(t)
    elif filter_type == "videos":
        for item in ytm.search(query, filter="videos", limit=limit):
            t = _normalize_track(item)
            if t:
                videos.append(t)
    elif filter_type == "albums":
        for item in ytm.search(query, filter="albums", limit=limit):
            s = _normalize_shelf_item({**item, "resultType": "album"})
            if s:
                albums.append(s)
    elif filter_type == "playlists":
        for item in ytm.search(query, filter="playlists", limit=limit):
            s = _normalize_shelf_item({**item, "resultType": "playlist"})
            if s:
                playlists.append(s)
    elif filter_type == "artists":
        for item in ytm.search(query, filter="artists", limit=limit):
            s = _normalize_shelf_item({**item, "resultType": "artist"})
            if s:
                artists.append(s)

    return PlayerSearchResponse(
        query=query,
        filter=filter_type,
        songs=songs,
        videos=videos,
        albums=albums,
        playlists=playlists,
        artists=artists,
    )


def resolve_track_for_playback(db: Session, artist: str, track: str) -> Optional[PlayerTrackItem]:
    """Resolve an artist + track title (e.g. from Wrapped or Dashboard) to a playable YTM track."""
    key = make_track_meta_key(artist, track)
    meta = db.query(TrackMetadata).filter(TrackMetadata.id == key).first()
    if meta and meta.ytm_video_id:
        art = optimize_thumb_url(meta.artwork_url, size=544) if meta.artwork_url else None
        return PlayerTrackItem(
            video_id=meta.ytm_video_id,
            title=track,
            artist=artist,
            album=meta.album_name,
            artwork_url=art or f"https://i.ytimg.com/vi/{meta.ytm_video_id}/hqdefault.jpg",
            source="cache",
        )

    stream_hit = (
        db.query(Stream)
        .filter(
            Stream.artist_clean == artist,
            Stream.track_clean == track,
            Stream.video_id.isnot(None),
        )
        .order_by(desc(Stream.played_at))
        .first()
    )
    if stream_hit and stream_hit.video_id:
        art = optimize_thumb_url(meta.artwork_url, size=544) if (meta and meta.artwork_url) else None
        return PlayerTrackItem(
            video_id=stream_hit.video_id,
            title=track,
            artist=artist,
            album=meta.album_name if meta else stream_hit.album_clean,
            duration_seconds=int(stream_hit.duration_ms / 1000) if stream_hit.duration_ms else None,
            artwork_url=art or f"https://i.ytimg.com/vi/{stream_hit.video_id}/hqdefault.jpg",
            source="history",
        )

    hit = YTMService.search_track(f"{artist} - {track}")
    if not hit or not hit.get("video_id"):
        return None

    vid = hit["video_id"]
    if meta:
        meta.ytm_video_id = vid
        if not meta.artwork_url and hit.get("thumbnail_url"):
            meta.artwork_url = hit["thumbnail_url"]
        db.commit()
    else:
        try:
            db.add(
                TrackMetadata(
                    id=key,
                    track_clean=track,
                    artist_clean=artist,
                    artwork_url=hit.get("thumbnail_url"),
                    ytm_video_id=vid,
                    source="ytm",
                )
            )
            db.commit()
        except Exception:
            db.rollback()

    dur = hit.get("duration_seconds")
    return PlayerTrackItem(
        video_id=vid,
        title=hit.get("title") or track,
        artist=hit.get("artist") or artist,
        duration_seconds=dur,
        duration_text=f"{dur // 60}:{dur % 60:02d}" if isinstance(dur, int) and dur > 0 else None,
        artwork_url=optimize_thumb_url(hit.get("thumbnail_url"), size=544)
        or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        source="ytm",
    )


def get_watch_queue(video_id: str, limit: int = 25) -> PlayerWatchResponse:
    ytm = _get_ytm(require_auth=False)
    wp = ytm.get_watch_playlist(videoId=video_id, limit=limit)
    tracks: List[PlayerTrackItem] = []
    for raw_t in wp.get("tracks", []):
        norm = _normalize_track(raw_t)
        if norm:
            tracks.append(norm)
    return PlayerWatchResponse(
        video_id=video_id,
        tracks=tracks,
        lyrics_browse_id=wp.get("lyrics"),
    )


def get_song_related_sections(video_id: str) -> PlayerRelatedResponse:
    with _FEED_LOCK:
        cached = _RELATED_CACHE.get(video_id)
        if cached and (time.time() - cached[0]) < FEED_CACHE_TTL_SECONDS:
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    wp = ytm.get_watch_playlist(videoId=video_id, limit=5)
    related_browse_id = wp.get("related")
    if not related_browse_id:
        resp = PlayerRelatedResponse(video_id=video_id, sections=[])
        with _FEED_LOCK:
            _RELATED_CACHE[video_id] = (time.time(), resp)
        return resp

    raw_sections = ytm.get_song_related(related_browse_id) or []
    sections: List[PlayerRelatedSection] = []

    for sec in raw_sections:
        if not isinstance(sec, dict):
            continue
        title = (sec.get("title") or "").strip()
        contents = sec.get("contents")
        if not title or not contents:
            continue

        if isinstance(contents, str):
            text = contents.strip()
            if text:
                sections.append(PlayerRelatedSection(title=title, kind="about", text=text))
            continue

        if not isinstance(contents, list):
            continue

        tracks: List[PlayerTrackItem] = []
        items: List[PlayerShelfItem] = []
        for entry in contents:
            if not isinstance(entry, dict):
                continue
            if entry.get("videoId"):
                t = _normalize_track(entry)
                if t:
                    tracks.append(t)
            else:
                norm_item = _normalize_shelf_item(entry)
                if norm_item:
                    items.append(norm_item)

        if tracks:
            sections.append(PlayerRelatedSection(title=title, kind="songs", tracks=tracks))
        elif items:
            first_type = items[0].item_type
            kind = (
                "artists"
                if first_type == "artist"
                else ("albums" if first_type == "album" else "playlists")
            )
            sections.append(PlayerRelatedSection(title=title, kind=kind, items=items))

    resp = PlayerRelatedResponse(video_id=video_id, sections=sections)
    with _FEED_LOCK:
        _RELATED_CACHE[video_id] = (time.time(), resp)
    return resp


def get_lyrics_for_video(video_id: str, browse_id: Optional[str] = None) -> PlayerLyricsResponse:
    ytm = _get_ytm(require_auth=False)
    if not browse_id:
        try:
            wp = ytm.get_watch_playlist(videoId=video_id, limit=1)
            browse_id = wp.get("lyrics")
        except Exception as e:
            logger.warning(f"Failed watch_playlist for lyrics {video_id}: {e}")
            browse_id = None

    if not browse_id:
        return PlayerLyricsResponse(video_id=video_id, lyrics=None, has_timestamps=False)

    try:
        data = ytm.get_lyrics(browse_id)
        if not data:
            return PlayerLyricsResponse(video_id=video_id, lyrics=None, has_timestamps=False)

        raw_lyrics = data.get("lyrics")
        has_ts = bool(data.get("hasTimestamps", False))
        synced_lines = None
        plain_text = None

        if isinstance(raw_lyrics, list):
            synced_lines = []
            text_lines = []
            for line in raw_lyrics:
                if isinstance(line, dict):
                    synced_lines.append(
                        {
                            "text": line.get("text", ""),
                            "start_ms": line.get("start_time"),
                            "end_ms": line.get("end_time"),
                        }
                    )
                    text_lines.append(line.get("text", ""))
                else:
                    text_lines.append(str(line))
            plain_text = "\n".join(text_lines)
        elif isinstance(raw_lyrics, str):
            plain_text = raw_lyrics

        return PlayerLyricsResponse(
            video_id=video_id,
            lyrics=plain_text,
            synced_lines=synced_lines,
            has_timestamps=has_ts,
            source=data.get("source"),
        )
    except Exception as e:
        logger.warning(f"Failed to fetch lyrics for {video_id}: {e}")
        return PlayerLyricsResponse(video_id=video_id, lyrics=None, has_timestamps=False)


def get_browse_playlist(playlist_id: str, limit: int = 200) -> YTMPlaylistDetail:
    gen = YTMService._generation
    cache_key = (playlist_id, limit, gen)
    with _FEED_LOCK:
        cached = _PLAYLIST_CACHE.get(cache_key)
        if cached and (time.time() - cached[0]) < BROWSE_CACHE_TTL_SECONDS:
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    raw = ytm.get_playlist(playlist_id, limit=limit)
    thumb_url = _pick_thumb(raw.get("thumbnails"), size=544)

    tracks: List[YTMTrackItem] = []
    for t in raw.get("tracks") or []:
        vid = t.get("videoId")
        if not vid:
            continue
        artist_name, _ = _extract_artists(t)
        album_obj = t.get("album")
        album_name = album_obj.get("name") if isinstance(album_obj, dict) else None
        dur_sec = t.get("duration_seconds") or _parse_duration_text(t.get("duration"))
        tracks.append(
            YTMTrackItem(
                video_id=vid,
                title=t.get("title") or "Unknown Track",
                artist=artist_name,
                album=album_name,
                duration_seconds=dur_sec,
                set_video_id=t.get("setVideoId"),
                thumbnail_url=_pick_thumb(t.get("thumbnails"), size=544)
                or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                is_explicit=bool(t.get("isExplicit", False)),
                is_available=bool(t.get("isAvailable", True)),
            )
        )

    detail = YTMPlaylistDetail(
        id=playlist_id,
        title=raw.get("title") or "Playlist",
        description=raw.get("description"),
        privacy=raw.get("privacy", "PUBLIC"),
        track_count=len(tracks),
        thumbnail_url=thumb_url,
        tracks=tracks,
    )
    with _FEED_LOCK:
        _PLAYLIST_CACHE[cache_key] = (time.time(), detail)
    return detail


def get_browse_album(browse_id: str) -> PlayerAlbumDetail:
    with _FEED_LOCK:
        cached = _ALBUM_CACHE.get(browse_id)
        if cached and (time.time() - cached[0]) < FEED_CACHE_TTL_SECONDS:
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    raw = ytm.get_album(browse_id)
    album_art_hero = _pick_thumb(raw.get("thumbnails"), size=544)
    album_art_row = _pick_thumb(raw.get("thumbnails"), size=544)
    artist_name, artist_id = _extract_artists(raw)

    tracks: List[PlayerTrackItem] = []
    for t in raw.get("tracks", []):
        norm = _normalize_track(t, fallback_artwork=album_art_row)
        if norm:
            if not norm.album:
                norm.album = raw.get("title")
            if not norm.album_id:
                norm.album_id = browse_id
            tracks.append(norm)

    detail = PlayerAlbumDetail(
        browse_id=browse_id,
        title=raw.get("title") or "Album",
        artist=artist_name,
        artist_id=artist_id,
        year=str(raw.get("year")) if raw.get("year") else None,
        duration=raw.get("duration"),
        artwork_url=album_art_hero,
        description=raw.get("description"),
        tracks=tracks,
    )
    with _FEED_LOCK:
        _ALBUM_CACHE[browse_id] = (time.time(), detail)
    return detail


def get_browse_artist(channel_id: str) -> PlayerArtistDetail:
    with _FEED_LOCK:
        cached = _ARTIST_CACHE.get(channel_id)
        if cached and (time.time() - cached[0]) < FEED_CACHE_TTL_SECONDS:
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    raw = ytm.get_artist(channel_id)
    artwork_hero = _pick_thumb(raw.get("thumbnails"), size=544)
    artwork_row = _pick_thumb(raw.get("thumbnails"), size=544)

    top_songs: List[PlayerTrackItem] = []
    songs_section = raw.get("songs") or {}
    for t in songs_section.get("results", []):
        norm = _normalize_track(t, fallback_artwork=artwork_row)
        if norm:
            top_songs.append(norm)

    albums: List[PlayerShelfItem] = []
    for a in (raw.get("albums") or {}).get("results", []):
        s = _normalize_shelf_item({**a, "resultType": "album"})
        if s:
            albums.append(s)

    singles: List[PlayerShelfItem] = []
    for a in (raw.get("singles") or {}).get("results", []):
        s = _normalize_shelf_item({**a, "resultType": "album"})
        if s:
            singles.append(s)

    related: List[PlayerShelfItem] = []
    for r in (raw.get("related") or {}).get("results", []):
        s = _normalize_shelf_item({**r, "resultType": "artist"})
        if s:
            related.append(s)

    detail = PlayerArtistDetail(
        channel_id=channel_id,
        name=raw.get("name") or "Artist",
        description=raw.get("description"),
        subscribers=raw.get("subscribers"),
        monthly_listeners=raw.get("monthlyListeners"),
        artwork_url=artwork_hero,
        radio_id=raw.get("radioId"),
        shuffle_id=raw.get("shuffleId"),
        top_songs=top_songs,
        albums=albums,
        singles=singles,
        related=related,
    )
    with _FEED_LOCK:
        _ARTIST_CACHE[channel_id] = (time.time(), detail)
    return detail


def get_liked_tracks(limit: int = 100) -> List[PlayerTrackItem]:
    raw = YTMService.call_authed(lambda ytm: ytm.get_liked_songs(limit=limit))
    tracks: List[PlayerTrackItem] = []
    for t in raw.get("tracks", []):
        norm = _normalize_track(t)
        if norm:
            tracks.append(norm)
    return tracks


def _extract_ytdlp_stream_sync(video_id: str) -> Dict[str, Any]:
    ydl_opts = {
        "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "extract_flat": False,
    }
    url = f"https://music.youtube.com/watch?v={video_id}"
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
        stream_url = info.get("url")
        if not stream_url:
            raise RuntimeError("No audio stream URL extracted.")
        ext = info.get("ext") or "m4a"
        content_type = "audio/mp4" if ext == "m4a" else ("audio/webm" if ext == "webm" else "audio/mpeg")
        content_length = info.get("filesize") or info.get("filesize_approx")
        return {
            "url": stream_url,
            "headers": info.get("http_headers") or {},
            "content_type": content_type,
            "content_length": int(content_length) if content_length else None,
            "ext": ext,
            "expires_at": time.time() + STREAM_CACHE_TTL_SECONDS,
        }


async def resolve_stream_info(video_id: str, force_refresh: bool = False) -> Dict[str, Any]:
    now = time.time()
    if not force_refresh:
        cached = _STREAM_CACHE.get(video_id)
        if cached and cached["expires_at"] > now:
            return cached

    lock = _STREAM_LOCKS.setdefault(video_id, asyncio.Lock())
    async with lock:
        if not force_refresh:
            cached = _STREAM_CACHE.get(video_id)
            if cached and cached["expires_at"] > time.time():
                return cached
        info = await asyncio.to_thread(_extract_ytdlp_stream_sync, video_id)
        _STREAM_CACHE[video_id] = info
        return info


def invalidate_stream_cache(video_id: str):
    _STREAM_CACHE.pop(video_id, None)


def _normalize_video_quality(quality: int) -> int:
    for q in (360, 480, 720, 1080):
        if quality <= q:
            return q
    return 1080


def _extract_ytdlp_video_sync(video_id: str, quality: int = 720) -> Dict[str, Any]:
    q = _normalize_video_quality(quality)
    fmt = (
        f"bestvideo[ext=mp4][vcodec^=avc1][height<={q}][protocol^=http]/"
        f"bestvideo[ext=mp4][height<={q}][protocol^=http]/"
        f"bestvideo[height<={q}][protocol^=http]/"
        f"best[ext=mp4][height<={q}][protocol^=http]/"
        f"best[height<={q}]/best"
    )
    ydl_opts = {
        "format": fmt,
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "extract_flat": False,
    }
    url = f"https://www.youtube.com/watch?v={video_id}"
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
        stream_url = info.get("url")
        if not stream_url:
            raise RuntimeError("No video stream URL extracted.")
        ext = info.get("ext") or "mp4"
        content_type = "video/mp4" if ext == "mp4" else ("video/webm" if ext == "webm" else "video/mp4")
        content_length = info.get("filesize") or info.get("filesize_approx")
        height = info.get("height") or q

        avail_heights = sorted(
            {
                int(f["height"])
                for f in (info.get("formats") or [])
                if isinstance(f, dict)
                and f.get("vcodec") not in (None, "none")
                and str(f.get("protocol", "")).startswith("http")
                and isinstance(f.get("height"), (int, float))
                and int(f["height"]) in (360, 480, 720, 1080)
            }
        )

        # Opportunistically cache direct HTTP H.264 MP4 variants for instant quality switching
        base_headers = info.get("http_headers") or {}
        expires_at = time.time() + STREAM_CACHE_TTL_SECONDS
        for f in info.get("formats") or []:
            if not isinstance(f, dict):
                continue
            fh = f.get("height")
            furl = f.get("url")
            if (
                fh in (360, 480, 720, 1080)
                and furl
                and f.get("ext") == "mp4"
                and str(f.get("vcodec") or "").startswith("avc1")
                and str(f.get("protocol") or "").startswith("http")
            ):
                key = (video_id, int(fh))
                if key not in _VIDEO_CACHE:
                    flen = f.get("filesize") or f.get("filesize_approx")
                    _VIDEO_CACHE[key] = {
                        "url": furl,
                        "headers": f.get("http_headers") or base_headers,
                        "content_type": "video/mp4",
                        "content_length": int(flen) if flen else None,
                        "ext": "mp4",
                        "height": int(fh),
                        "available_qualities": avail_heights,
                        "expires_at": expires_at,
                    }

        return {
            "url": stream_url,
            "headers": base_headers,
            "content_type": content_type,
            "content_length": int(content_length) if content_length else None,
            "ext": ext,
            "height": int(height) if height else q,
            "available_qualities": avail_heights,
            "expires_at": expires_at,
        }


async def resolve_video_info(
    video_id: str, quality: int = 720, force_refresh: bool = False
) -> Dict[str, Any]:
    q = _normalize_video_quality(quality)
    key = (video_id, q)
    now = time.time()
    if not force_refresh:
        cached = _VIDEO_CACHE.get(key)
        if cached and cached["expires_at"] > now:
            return cached

    lock = _VIDEO_LOCKS.setdefault(key, asyncio.Lock())
    async with lock:
        if not force_refresh:
            cached = _VIDEO_CACHE.get(key)
            if cached and cached["expires_at"] > time.time():
                return cached
        info = await asyncio.to_thread(_extract_ytdlp_video_sync, video_id, q)
        _VIDEO_CACHE[key] = info
        return info


def invalidate_video_cache(video_id: str, quality: Optional[int] = None):
    if quality is not None:
        _VIDEO_CACHE.pop((video_id, _normalize_video_quality(quality)), None)
    else:
        for k in [k for k in _VIDEO_CACHE if k[0] == video_id]:
            _VIDEO_CACHE.pop(k, None)


def record_live_play(
    db: Session,
    video_id: str,
    title: str,
    artist: str,
    album: Optional[str],
    duration_ms: int,
    played_ms: int,
) -> Tuple[bool, str]:
    setting = db.query(Setting).filter(Setting.key == "live_scrobble_enabled").first()
    if setting and setting.value.strip().lower() in ("false", "0", "off", "no"):
        return False, "Live play logging is disabled in Settings."

    if played_ms < QUALIFIED_PLAY_THRESHOLD_MS:
        return False, f"Playback under {QUALIFIED_PLAY_THRESHOLD_MS // 1000}s threshold."

    track_clean = clean_track_title(title)
    artist_clean = clean_artist_name(artist)
    now = datetime.datetime.utcnow()

    # Prevent accidental duplicate scrobbles within 45 seconds for the same track
    recent_cutoff = now - datetime.timedelta(seconds=45)
    existing = (
        db.query(Stream)
        .filter(
            Stream.platform == "youtube_music",
            Stream.video_id == video_id,
            Stream.played_at >= recent_cutoff,
        )
        .first()
    )
    if existing:
        return False, "Already logged recently."

    effective_duration_ms = max(played_ms, duration_ms if duration_ms > 0 else played_ms)
    stream_id = generate_stream_id("youtube_music", now, title, artist)

    row = Stream(
        id=stream_id,
        platform="youtube_music",
        played_at=now,
        track_clean=track_clean,
        artist_clean=artist_clean,
        album_clean=album,
        duration_ms=effective_duration_ms,
        is_estimated_duration=duration_ms <= 0,
        is_qualified_play=True,
        raw_track=title,
        raw_artist=artist,
        video_id=video_id,
    )
    db.add(row)
    db.commit()
    invalidate_stats_cache()
    invalidate_wrapped_cache()
    return True, f"Logged '{track_clean}' to moosik.db"
