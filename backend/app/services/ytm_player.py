import asyncio
import datetime
import logging
import json
import math
import os
import random
import re
import shutil
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import httpx
import yt_dlp
from sqlalchemy import asc, case, desc, func
from sqlalchemy.orm import Session
from yt_dlp.cookies import extract_cookies_from_browser
from ytmusicapi import YTMusic

from ..config import QUALIFIED_PLAY_THRESHOLD_MS, YTDLP_COOKIE_FILE
from ..models import (
    PlayerAlbumDetail,
    PlayerArtistDetail,
    PlayerExploreResponse,
    PlayerHomeResponse,
    PlayerLyricsResponse,
    PlayerMoodCategory,
    PlayerMoodItem,
    PlayerMusicVideoResponse,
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
from .metadata_helpers import make_track_meta_key
from .ytm_client import YTMService, optimize_thumb_url

logger = logging.getLogger("moosik.ytm_player")

_PUBLIC_YTM_CLIENT: Optional[YTMusic] = None
_YTM_EXECUTOR = ThreadPoolExecutor(max_workers=10, thread_name_prefix="moosik-ytm")

# Stream cache: video_id -> dict(url, headers, content_type, content_length, ext, expires_at)
_STREAM_CACHE: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
_STREAM_LOCKS: Dict[str, asyncio.Lock] = {}
_VIDEO_CACHE: "OrderedDict[Tuple[str, int], Dict[str, Any]]" = OrderedDict()
_VIDEO_LOCKS: Dict[Tuple[str, int], asyncio.Lock] = {}
_MV_CACHE: "OrderedDict[str, Tuple[float, PlayerMusicVideoResponse]]" = OrderedDict()
_MV_LOCKS: Dict[str, asyncio.Lock] = {}
STREAM_CACHE_TTL_SECONDS = 5400  # 90 minutes
MV_HIT_TTL_SECONDS = 6 * 3600
MV_MISS_TTL_SECONDS = 30 * 60
MAX_STREAM_CACHE_ITEMS = 256

# Last stream-extraction failure per video, surfaced to the UI so it can show an
# actionable message (verification / rate limit) instead of a generic "unavailable".
_STREAM_ERRORS: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
_STREAM_ERROR_LOCK = threading.Lock()
_STREAM_ERROR_RETRY_SECONDS = 15

# Live browser cookies are exported here once and reused for yt-dlp extractions.
# Google rotates session cookies, so the export is refreshed periodically and on failure.
_COOKIE_FILE = YTDLP_COOKIE_FILE
_COOKIE_FILE_TTL_SECONDS = 300
_COOKIE_FILE_LOCK = threading.Lock()
_COOKIE_SCAN_AT = 0.0

_FRIENDLY_STREAM_ERRORS = {
    "youtube_verification": (
        "YouTube needs verification. Open Settings > Connections and sync YouTube Music."
    ),
    "youtube_format": "YouTube didn't provide a playable stream for this track.",
    "rate_limited": "YouTube is rate-limiting playback. Try again in a minute.",
    "unavailable": "This track isn't available on YouTube Music.",
    "stream_unavailable": "Couldn't load this track from YouTube.",
}


class StreamUnavailableError(RuntimeError):
    def __init__(self, technical_message: str, code: str = "stream_unavailable"):
        super().__init__(technical_message)
        self.code = code
        self.user_message = _FRIENDLY_STREAM_ERRORS.get(
            code, _FRIENDLY_STREAM_ERRORS["stream_unavailable"]
        )


def _classify_stream_error(exc: BaseException) -> StreamUnavailableError:
    if isinstance(exc, StreamUnavailableError):
        return exc
    text = str(exc).lower()
    if "not a bot" in text or "sign in to confirm" in text:
        code = "youtube_verification"
    elif "429" in text or "too many requests" in text:
        code = "rate_limited"
    elif (
        "requested format is not available" in text
        or "only images are available" in text
        or "no audio stream url" in text
        or "no video stream url" in text
    ):
        code = "youtube_format"
    elif (
        "video unavailable" in text
        or "this video is not available" in text
        or "private video" in text
        or "has been removed" in text
        or "members-only" in text
    ):
        code = "unavailable"
    else:
        code = "stream_unavailable"
    return StreamUnavailableError(str(exc), code)


def record_stream_error(video_id: str, exc: StreamUnavailableError) -> None:
    with _STREAM_ERROR_LOCK:
        _STREAM_ERRORS[video_id] = {
            "code": exc.code,
            "message": exc.user_message,
            "ts": time.time(),
        }
        _STREAM_ERRORS.move_to_end(video_id)
        while len(_STREAM_ERRORS) > 64:
            _STREAM_ERRORS.popitem(last=False)


def clear_stream_error(video_id: str) -> None:
    with _STREAM_ERROR_LOCK:
        _STREAM_ERRORS.pop(video_id, None)


def get_last_stream_error(video_id: str) -> Optional[Dict[str, str]]:
    with _STREAM_ERROR_LOCK:
        entry = _STREAM_ERRORS.get(video_id)
        if not entry:
            return None
        return {"code": entry["code"], "message": entry["message"]}


def _ytdlp_js_runtimes() -> Dict[str, Any]:
    """Pick a JavaScript runtime for YouTube signature/n challenge solving.

    Prefers a real node/bun/deno on PATH; the Electron binary can also act as node
    (main.cjs passes itself via MOOSIK_JS_RUNTIME and sets ELECTRON_RUN_AS_NODE=1).
    """
    candidates: List[Tuple[str, str]] = []
    env_runtime = (os.environ.get("MOOSIK_JS_RUNTIME") or "").strip()
    if env_runtime:
        candidates.append(("node", env_runtime))
    for name in ("node", "bun", "deno"):
        path = shutil.which(name)
        if path:
            candidates.append((name, path))
    for name, path in candidates:
        if os.path.isfile(path):
            return {name: {"path": path}}
    return {}


def _youtube_auth_cookie_present(jar: Any) -> bool:
    wanted = {"SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID", "LOGIN_INFO"}
    for cookie in jar:
        if getattr(cookie, "name", None) in wanted and getattr(cookie, "value", None):
            domain = (getattr(cookie, "domain", "") or "").lower()
            if "youtube.com" in domain or "google.com" in domain:
                return True
    return False


def _cookie_file_is_fresh() -> bool:
    try:
        return (time.time() - _COOKIE_FILE.stat().st_mtime) < _COOKIE_FILE_TTL_SECONDS
    except OSError:
        return False


def _refresh_cookie_file(force: bool = False) -> Optional[str]:
    global _COOKIE_SCAN_AT
    with _COOKIE_FILE_LOCK:
        if force:
            # The export failed, so drop it: it may belong to a signed-out account.
            try:
                _COOKIE_FILE.unlink(missing_ok=True)
            except OSError:
                pass
        elif _cookie_file_is_fresh():
            return str(_COOKIE_FILE)
        if not force and not _COOKIE_FILE.exists():
            # The export was removed (logout / manual re-sync): scan again even inside the TTL.
            _COOKIE_SCAN_AT = 0.0
        if not force and (time.time() - _COOKIE_SCAN_AT) < _COOKIE_FILE_TTL_SECONDS:
            return str(_COOKIE_FILE) if _COOKIE_FILE.exists() else None
        _COOKIE_SCAN_AT = time.time()
        for browser, profile in YTMService.get_cookie_sources():
            try:
                jar = extract_cookies_from_browser(browser, profile=profile)
            except Exception as exc:
                logger.debug(f"yt-dlp cookie extraction failed for {browser}: {exc}")
                continue
            if not _youtube_auth_cookie_present(jar):
                continue
            try:
                _COOKIE_FILE.parent.mkdir(parents=True, exist_ok=True)
                jar.save(str(_COOKIE_FILE), ignore_discard=True, ignore_expires=True)
                logger.debug(f"Refreshed yt-dlp cookie file from {browser}.")
                return str(_COOKIE_FILE)
            except Exception as exc:
                logger.debug(f"Could not write yt-dlp cookie file: {exc}")
        return str(_COOKIE_FILE) if _COOKIE_FILE.exists() else None


def _ytdlp_base_opts() -> Dict[str, Any]:
    opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "extract_flat": False,
        "socket_timeout": 15,
    }
    cookie_file = _refresh_cookie_file()
    if cookie_file:
        opts["cookiefile"] = cookie_file
    else:
        stored = YTMService.get_stored_browser_headers()
        http_headers: Dict[str, str] = {}
        if stored.get("cookie"):
            http_headers["Cookie"] = stored["cookie"]
        if stored.get("user-agent"):
            http_headers["User-Agent"] = stored["user-agent"]
        if http_headers:
            opts["http_headers"] = http_headers
    js_runtimes = _ytdlp_js_runtimes()
    if js_runtimes:
        opts["js_runtimes"] = js_runtimes
    return opts


_YTDLP_FAST_EXTRACTOR_ARGS = {
    "youtube": {
        "player_client": ["tv_downgraded"],
        "skip": ["webpage", "dash", "hls", "translated_subs"],
    }
}
_YTDLP_WEB_EXTRACTOR_ARGS = {
    "youtube": {
        "player_client": ["web"],
        "skip": ["dash", "hls", "translated_subs"],
    }
}


def _ytdlp_extract(
    url: str,
    fmt: str,
    exclude_fast: bool = False,
    prefer_web: bool = False,
) -> Dict[str, Any]:
    """Extract info with yt-dlp.

    Audio defaults to the web client (reliable 206, no wasted tv_downgraded 403).
    Video keeps tv_downgraded first so 1080p avc1 stays available, then falls back.
    """
    if exclude_fast:
        attempts = (
            ((_YTDLP_WEB_EXTRACTOR_ARGS, False), (None, False), (None, True))
            if prefer_web
            else ((None, False), (_YTDLP_WEB_EXTRACTOR_ARGS, False), (None, True))
        )
    elif prefer_web:
        attempts = (
            (_YTDLP_WEB_EXTRACTOR_ARGS, False),
            (None, False),
            (None, True),
        )
    else:
        attempts = (
            (_YTDLP_FAST_EXTRACTOR_ARGS, False),
            (None, False),
            (None, True),
        )
    last_exc: Optional[StreamUnavailableError] = None
    for extractor_args, refresh_cookies in attempts:
        if refresh_cookies:
            _refresh_cookie_file(force=True)
        ydl_opts = _ytdlp_base_opts()
        ydl_opts["format"] = fmt
        if extractor_args is not None:
            ydl_opts["extractor_args"] = extractor_args
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                return ydl.extract_info(url, download=False)
        except Exception as exc:
            classified = _classify_stream_error(exc)
            last_exc = classified
            if classified.code not in ("youtube_verification", "youtube_format"):
                raise classified
    raise last_exc or StreamUnavailableError("Stream extraction failed.", "stream_unavailable")


# Short-lived feed and browse caches to keep navigation snappy
_FEED_LOCK = threading.RLock()
_EXPLORE_CACHE: Optional[Tuple[float, str, PlayerExploreResponse]] = None
_HOME_SHELVES_CACHE: Optional[Tuple[float, int, str, List[PlayerShelf]]] = None
_HOME_WARM_IN_FLIGHT = False
_QUICK_PICKS_POOL_CACHE: Dict[int, Tuple[float, List[Tuple[PlayerTrackItem, float]]]] = {}
# Request-path builds are DB-only, but they still take a few hundred ms. Build once
# and let concurrent requests share the result instead of hammering SQLite.
_QUICK_PICKS_BUILD_LOCK = threading.Lock()
_QUICK_PICKS_ENRICH_LOCK = threading.Lock()
_QUICK_PICKS_ENRICH_IN_FLIGHT = False
_LOCAL_SHELVES_CACHE: Optional[Tuple[float, List[PlayerShelf]]] = None
_LOCAL_SHELVES_BUILD_LOCK = threading.Lock()
_PLAYLIST_CACHE: "OrderedDict[Tuple[str, int, int], Tuple[float, YTMPlaylistDetail]]" = OrderedDict()
_ALBUM_CACHE: "OrderedDict[str, Tuple[float, PlayerAlbumDetail]]" = OrderedDict()
_ARTIST_CACHE: "OrderedDict[str, Tuple[float, PlayerArtistDetail]]" = OrderedDict()
_RELATED_CACHE: "OrderedDict[str, Tuple[float, PlayerRelatedResponse]]" = OrderedDict()
_SEARCH_CACHE: "OrderedDict[Tuple[str, str, int], Tuple[float, PlayerSearchResponse]]" = OrderedDict()
_RATING_CACHE: "OrderedDict[Tuple[str, int], Tuple[float, Optional[str]]]" = OrderedDict()
FEED_CACHE_TTL_SECONDS = 900  # 15 minutes
QUICK_PICKS_CACHE_TTL_SECONDS = 300  # 5 minutes
BROWSE_CACHE_TTL_SECONDS = 300  # 5 minutes
RATING_CACHE_TTL_SECONDS = 300  # 5 minutes
SEARCH_CACHE_TTL_SECONDS = 60  # 1 minute
MAX_BROWSE_CACHE_ITEMS = 128
MAX_SEARCH_CACHE_ITEMS = 48


def _lru_put(cache: OrderedDict, key: Any, value: Any, max_items: int) -> None:
    cache[key] = value
    cache.move_to_end(key)
    while len(cache) > max_items:
        cache.popitem(last=False)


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


def _pick_thumb(thumbs: Any, size: int = 240, fallback: Optional[str] = None) -> Optional[str]:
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


def _extract_artist_refs(item: Dict[str, Any]) -> List[Dict[str, Optional[str]]]:
    artists = item.get("artists")
    refs: List[Dict[str, Optional[str]]] = []
    if isinstance(artists, list):
        for a in artists:
            if isinstance(a, dict) and a.get("name"):
                refs.append({"name": str(a.get("name")), "id": a.get("id")})
    if not refs and isinstance(item.get("authors"), list):
        for a in item["authors"]:
            if isinstance(a, dict) and a.get("name"):
                refs.append({"name": str(a.get("name")), "id": a.get("id")})
    if not refs and isinstance(item.get("artist"), str) and item.get("artist"):
        refs.append({"name": str(item["artist"]), "id": None})
    if not refs and isinstance(item.get("author"), str) and item.get("author"):
        refs.append({"name": str(item["author"]), "id": None})
    return refs


def _extract_artists(item: Dict[str, Any]) -> Tuple[str, Optional[str]]:
    refs = _extract_artist_refs(item)
    if refs:
        names = [r["name"] for r in refs if r.get("name")]
        first_id = next((r.get("id") for r in refs if r.get("id")), None)
        if names:
            return ", ".join(names), first_id
    return "Unknown Artist", None


def _extract_like_status(raw: Dict[str, Any]) -> Optional[str]:
    status = raw.get("likeStatus")
    if isinstance(status, str):
        norm = status.strip().upper()
        if norm in ("LIKE", "DISLIKE", "INDIFFERENT"):
            return norm
    return None


def _normalize_track(raw: Dict[str, Any], fallback_artwork: Optional[str] = None) -> Optional[PlayerTrackItem]:
    vid = raw.get("videoId")
    if not vid:
        return None

    artist_name, artist_id = _extract_artists(raw)
    artist_refs = _extract_artist_refs(raw)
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
    artwork = _pick_thumb(raw_thumbs, size=160, fallback=fallback_artwork)
    if not artwork:
        artwork = f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"

    return PlayerTrackItem(
        video_id=vid,
        title=raw.get("title") or "Unknown Track",
        artist=artist_name,
        artist_id=artist_id,
        artists=artist_refs,
        album=album_name,
        album_id=album_id,
        duration_seconds=dur_sec,
        duration_text=dur_text,
        artwork_url=artwork,
        is_explicit=bool(raw.get("isExplicit", False)),
        like_status=_extract_like_status(raw),
        source="ytm",
    )


def _normalize_shelf_item(raw: Dict[str, Any]) -> Optional[PlayerShelfItem]:
    if not isinstance(raw, dict):
        return None

    title = raw.get("title") or raw.get("name")
    if not title:
        return None

    artwork = _pick_thumb(raw.get("thumbnails") or raw.get("thumbnail"), size=240)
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
        artwork = f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"

    artist_refs = _extract_artist_refs(raw) if result_type != "artist" else []

    return PlayerShelfItem(
        item_type=result_type,
        title=title,
        subtitle=subtitle,
        video_id=vid,
        playlist_id=pid,
        browse_id=bid,
        artist_id=artist_id or (bid if result_type == "artist" else None),
        artists=artist_refs,
        artwork_url=artwork,
        duration_seconds=dur_sec,
        duration_text=dur_text,
    )


def invalidate_quick_picks_cache() -> None:
    global _LOCAL_SHELVES_CACHE
    with _FEED_LOCK:
        _QUICK_PICKS_POOL_CACHE.clear()
        _LOCAL_SHELVES_CACHE = None


def _build_quick_picks_pool(
    db: Session,
    pool_size: int = 96,
    pending_enrichment: Optional[List[Tuple[str, str]]] = None,
) -> List[Tuple[PlayerTrackItem, float]]:
    now_dt = datetime.datetime.utcnow()
    recent_cutoff = now_dt - datetime.timedelta(days=60)
    recent_expr = func.sum(case((Stream.played_at >= recent_cutoff, 1), else_=0))
    blend_score = func.count(Stream.id) + recent_expr * 2

    rows = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            func.max(Stream.video_id).label("vid"),
            func.max(Stream.duration_ms).label("dur_ms"),
            func.count(Stream.id).label("plays"),
            recent_expr.label("recent_plays"),
            func.max(Stream.played_at).label("last_played"),
        )
        .filter(Stream.is_qualified_play == True)
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc(blend_score))
        .limit(110)
        .all()
    )
    if not rows:
        return []

    meta_keys = list({make_track_meta_key(artist, track) for track, artist, *_ in rows})
    meta_map = {
        m.id: m
        for m in db.query(TrackMetadata).filter(TrackMetadata.id.in_(meta_keys)).all()
    }

    pool: List[Tuple[PlayerTrackItem, float]] = []
    for track, artist, stream_vid, dur_ms, plays, recent_plays, last_played in rows:
        meta = meta_map.get(make_track_meta_key(artist, track))
        # Keep the home request path DB-only. A resolved song id from metadata wins;
        # otherwise reuse the id already recorded with the stream (no YTM search).
        vid = (meta.ytm_video_id if meta and meta.ytm_video_id else None) or stream_vid
        if not vid or _looks_like_video_title(track):
            continue
        raw_artwork = meta.artwork_url if meta and meta.artwork_url else None
        artwork = optimize_thumb_url(raw_artwork, size=160) or f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"
        dur_sec = int(dur_ms / 1000) if dur_ms else None

        total_plays = max(1, int(plays or 0))
        recent_count = max(0, int(recent_plays or 0))
        recency_boost = 0.0
        if isinstance(last_played, datetime.datetime):
            days_ago = max(0.0, (now_dt - last_played).total_seconds() / 86400.0)
            recency_boost = max(0.0, 1.5 - (days_ago / 30.0))

        weight = math.sqrt(total_plays) * (1.0 + recent_count * 0.45 + recency_boost)
        artist_refs = _load_track_artists_from_meta(meta, expected_artist=artist)
        if not artist_refs and pending_enrichment is not None:
            pending_enrichment.append((artist, track))
        if not artist_refs and artist:
            artist_refs = _split_fallback_artist_refs(artist)
        artist_id = next((a.get("id") for a in artist_refs if a.get("id")), None)
        artist_name = ", ".join([a.get("name") for a in artist_refs if a.get("name")]) or artist
        item = PlayerTrackItem(
            video_id=vid,
            title=track,
            artist=artist_name,
            artist_id=artist_id,
            artists=artist_refs,
            album=meta.album_name if meta else None,
            duration_seconds=dur_sec,
            duration_text=f"{dur_sec // 60}:{dur_sec % 60:02d}" if dur_sec else None,
            artwork_url=artwork,
            play_count=total_plays,
            source="history",
        )
        pool.append((item, max(0.1, weight)))

    pool.sort(key=lambda pair: pair[1], reverse=True)
    return pool[:pool_size]


def _sample_quick_picks(pool: List[Tuple[PlayerTrackItem, float]], limit: int) -> List[PlayerTrackItem]:
    if len(pool) <= limit:
        if len(pool) <= 2:
            return [item for item, _ in pool]
        weighted = sorted(
            pool,
            key=lambda pair: random.random() ** (1.0 / max(0.25, pair[1])),
            reverse=True,
        )
        return [item for item, _ in weighted[:limit]]

    remaining = list(pool)
    selected: List[PlayerTrackItem] = []
    artist_counts: Dict[str, int] = {}

    while remaining and len(selected) < limit:
        weights: List[float] = []
        for item, base_w in remaining:
            artist_key = (item.artist or "").strip().lower()
            seen = artist_counts.get(artist_key, 0)
            diversity = 1.0 if seen == 0 else (0.35 if seen == 1 else 0.1)
            weights.append(max(0.05, base_w * diversity))
        chosen = random.choices(range(len(remaining)), weights=weights, k=1)[0]
        item, _ = remaining.pop(chosen)
        selected.append(item)
        artist_key = (item.artist or "").strip().lower()
        artist_counts[artist_key] = artist_counts.get(artist_key, 0) + 1

    return selected


def get_quick_picks_from_db(db: Session, limit: int = 18) -> List[PlayerTrackItem]:
    """Build varied Quick Picks from a cached candidate pool of heavy rotation and recent tracks."""
    bind = db.get_bind()
    pool_key = id(bind) if bind is not None else 0
    now = time.time()

    pool: Optional[List[Tuple[PlayerTrackItem, float]]] = None
    with _FEED_LOCK:
        cached = _QUICK_PICKS_POOL_CACHE.get(pool_key)
        if cached and (now - cached[0]) < QUICK_PICKS_CACHE_TTL_SECONDS:
            pool = cached[1]

    if pool is None:
        with _QUICK_PICKS_BUILD_LOCK:
            # Another request may have finished the build while we waited.
            with _FEED_LOCK:
                cached = _QUICK_PICKS_POOL_CACHE.get(pool_key)
                if cached and (time.time() - cached[0]) < QUICK_PICKS_CACHE_TTL_SECONDS:
                    pool = cached[1]

            if pool is None:
                pending_enrichment: List[Tuple[str, str]] = []
                pool = _build_quick_picks_pool(db, pending_enrichment=pending_enrichment)
                if pool:
                    with _FEED_LOCK:
                        _QUICK_PICKS_POOL_CACHE[pool_key] = (time.time(), pool)
                _schedule_quick_picks_enrichment(pending_enrichment)

    if not pool:
        return []
    return _sample_quick_picks(pool, limit)


_VIDEO_TITLE_HINTS = (
    "official music video", "official video", "music video", "(video)", "[video]",
    "lyric video", "visualizer", "video oficial", "clip officiel", "m/v", " mv ",
    "official audio video", "full video"
)

def _looks_like_video_title(title: Optional[str]) -> bool:
    t = f" {(title or '').lower()} "
    return any(h in t for h in _VIDEO_TITLE_HINTS)


_SONG_ID_RESOLVE_CACHE: Dict[str, str] = {}
_SONG_ARTISTS_RESOLVE_CACHE: Dict[str, List[Dict[str, Optional[str]]]] = {}
_ARTIST_ID_RESOLVE_CACHE: Dict[str, str] = {}


def _resolve_artist_browse_id(artist_name: Optional[str]) -> Optional[str]:
    name = (artist_name or "").strip()
    if not name:
        return None
    key = name.lower()
    cached = _ARTIST_ID_RESOLVE_CACHE.get(key)
    if cached:
        return cached
    try:
        ytm = _get_ytm(require_auth=False)
        results = ytm.search(name, filter="artists", limit=1) or []
        if results:
            browse_id = results[0].get("browseId")
            if browse_id:
                _ARTIST_ID_RESOLVE_CACHE[key] = browse_id
                return browse_id
    except Exception:
        pass
    return None

def _split_artist_tokens(artist_name: Optional[str]) -> List[str]:
    parts = [
        p.strip()
        for p in re.split(r"[,&]|\bfeat\.?\b|\bft\.?\b", artist_name or "", flags=re.IGNORECASE)
        if p and p.strip()
    ]
    return [p for p in parts if p.lower() != "unknown artist"]


def _split_fallback_artist_refs(artist_name: Optional[str]) -> List[Dict[str, Optional[str]]]:
    tokens = _split_artist_tokens(artist_name)
    if not tokens and artist_name:
        tokens = [artist_name.strip()]
    return [{"name": tok, "id": None} for tok in tokens if tok]


def _artist_refs_match_expected(expected_artist: Optional[str], refs: List[Dict[str, Optional[str]]]) -> bool:
    if not expected_artist or not refs:
        return False
    expected_tokens = [t.lower() for t in _split_artist_tokens(expected_artist)]
    if not expected_tokens:
        return False
    ref_names = [(r.get("name") or "").strip().lower() for r in refs if r.get("name")]
    if not ref_names:
        return False
    for et in expected_tokens:
        for rn in ref_names:
            if et == rn or (len(et) >= 3 and (et in rn or rn in et)):
                return True
    return False


def _merge_expected_artists(
    expected_artist: Optional[str],
    refs: List[Dict[str, Optional[str]]],
    resolve_ids: bool = False,
) -> List[Dict[str, Optional[str]]]:
    """Keep all YTM artist refs while ensuring the original expected artist is never dropped."""
    out = [dict(r) for r in refs if r.get("name")]
    for tok in _split_artist_tokens(expected_artist):
        t_low = tok.lower()
        present = any(
            t_low == (r.get("name") or "").strip().lower()
            or (len(t_low) >= 3 and t_low in (r.get("name") or "").strip().lower())
            for r in out
        )
        if not present:
            aid = _resolve_artist_browse_id(tok) if resolve_ids else None
            out.insert(0, {"name": tok, "id": aid})
    return out


def _resolve_song_id_for_history(title: str, artist: str, fallback_vid: Optional[str]) -> Optional[str]:
    key = f"{(artist or '').lower()}::{(title or '').lower()}"
    cached = _SONG_ID_RESOLVE_CACHE.get(key)
    if cached:
        return cached
    try:
        ytm = _get_ytm(require_auth=False)
        q = f"{title} {artist}".strip()
        results = ytm.search(q, filter="songs", limit=5) or []
        chosen = None
        for r in results:
            artists = _extract_artist_refs(r)
            if _artist_refs_match_expected(artist, artists):
                chosen = r
                break
        if chosen:
            vid = chosen.get("videoId")
            artists = _merge_expected_artists(artist, _extract_artist_refs(chosen), resolve_ids=True)
            if artists:
                _SONG_ARTISTS_RESOLVE_CACHE[key] = artists
            if vid and not _looks_like_video_title(chosen.get("title") or title):
                _SONG_ID_RESOLVE_CACHE[key] = vid
                return vid
    except Exception:
        pass
    return fallback_vid


def _resolve_song_artists_for_history(title: str, artist: str) -> List[Dict[str, Optional[str]]]:
    key = f"{(artist or '').lower()}::{(title or '').lower()}"
    cached = _SONG_ARTISTS_RESOLVE_CACHE.get(key)
    if cached and _artist_refs_match_expected(artist, cached):
        return cached
    _resolve_song_id_for_history(title, artist, None)
    cached = _SONG_ARTISTS_RESOLVE_CACHE.get(key)
    if cached and _artist_refs_match_expected(artist, cached):
        return cached
    tokens = _split_artist_tokens(artist)
    if tokens:
        refs = [{"name": tok, "id": _resolve_artist_browse_id(tok)} for tok in tokens]
        _SONG_ARTISTS_RESOLVE_CACHE[key] = refs
        return refs
    return []


def _enrich_quick_picks_artists_sync(entries: List[Tuple[str, str]]) -> None:
    """Resolve Quick Picks artist links in the background, then persist them.

    Each lookup is a YouTube Music search and a cold library can need dozens, so
    this never runs on the request path.
    """
    global _QUICK_PICKS_ENRICH_IN_FLIGHT
    from app.database import SessionLocal

    db = SessionLocal()
    changed = False
    changed_count = 0
    try:
        for artist, track in entries:
            if not artist or not track:
                continue
            try:
                refs = _resolve_song_artists_for_history(track, artist)
                if refs and any(ref.get("id") for ref in refs):
                    _store_track_artists(db, artist, track, refs)
                    changed = True
                    changed_count += 1
                    if changed_count % 5 == 0:
                        with _FEED_LOCK:
                            _QUICK_PICKS_POOL_CACHE.clear()
            except Exception as e:
                logger.debug(f"Quick pick artist enrichment failed for '{track}': {e}")
    finally:
        db.close()
        with _QUICK_PICKS_ENRICH_LOCK:
            _QUICK_PICKS_ENRICH_IN_FLIGHT = False

    if changed:
        with _FEED_LOCK:
            _QUICK_PICKS_POOL_CACHE.clear()


def _schedule_quick_picks_enrichment(entries: List[Tuple[str, str]]) -> None:
    global _QUICK_PICKS_ENRICH_IN_FLIGHT
    unique = list(dict.fromkeys((artist, track) for artist, track in entries if artist and track))
    if not unique:
        return
    with _QUICK_PICKS_ENRICH_LOCK:
        if _QUICK_PICKS_ENRICH_IN_FLIGHT:
            return
        _QUICK_PICKS_ENRICH_IN_FLIGHT = True
    try:
        _YTM_EXECUTOR.submit(_enrich_quick_picks_artists_sync, unique)
    except Exception:
        with _QUICK_PICKS_ENRICH_LOCK:
            _QUICK_PICKS_ENRICH_IN_FLIGHT = False


def _load_track_artists_from_meta(
    meta: Optional[TrackMetadata],
    expected_artist: Optional[str] = None,
) -> List[Dict[str, Optional[str]]]:
    if not meta or not getattr(meta, "artists_json", None):
        return []
    try:
        raw = json.loads(meta.artists_json)
        if isinstance(raw, list):
            out = []
            for a in raw:
                if isinstance(a, dict) and a.get("name"):
                    out.append({"name": str(a.get("name")), "id": a.get("id")})
            if not out:
                return []
            if expected_artist and not _artist_refs_match_expected(expected_artist, out):
                return []
            # Force re-enrichment if an older cache stored merged multi-artist text in a single entry
            if len(out) == 1 and re.search(r"[,&]|\bfeat\.?\b|\bft\.?\b", out[0]["name"], re.IGNORECASE):
                return []
            return out
    except Exception:
        return []
    return []


def _store_track_artists(db: Session, artist: str, track: str, artist_refs: List[Dict[str, Optional[str]]]) -> None:
    if not artist_refs:
        return
    key = make_track_meta_key(artist, track)
    try:
        meta = db.query(TrackMetadata).filter(TrackMetadata.id == key).first()
        payload = json.dumps([{"name": a.get("name"), "id": a.get("id")} for a in artist_refs if a.get("name")], ensure_ascii=False)
        if meta:
            if meta.artists_json != payload:
                meta.artists_json = payload
                db.commit()
        else:
            db.add(TrackMetadata(id=key, track_clean=track, artist_clean=artist, artists_json=payload, source="ytm"))
            db.commit()
    except Exception:
        db.rollback()


def _db_song_items_from_rows(db: Session, rows, subtitle_fn=None, resolve_missing: bool = True) -> List[PlayerShelfItem]:
    if not rows:
        return []
    meta_keys = list({make_track_meta_key(artist, track) for track, artist, *_ in rows})
    meta_map = {}
    if meta_keys:
        meta_map = {
            m.id: m
            for m in db.query(TrackMetadata).filter(TrackMetadata.id.in_(meta_keys)).all()
        }
    items: List[PlayerShelfItem] = []
    for row in rows:
        track = row[0]
        artist = row[1]
        stream_vid = row[2]
        dur_ms = row[3] if len(row) > 3 else None
        meta = meta_map.get(make_track_meta_key(artist, track))
        # Prefer resolved song metadata ID; if missing, resolve to a song version.
        vid = (meta.ytm_video_id if meta and meta.ytm_video_id else None)
        if not vid and resolve_missing:
            vid = _resolve_song_id_for_history(track, artist, stream_vid)
        if not vid:
            vid = stream_vid
        if not vid or _looks_like_video_title(track):
            continue
        raw_artwork = meta.artwork_url if meta and meta.artwork_url else None
        artwork = optimize_thumb_url(raw_artwork, size=240) or f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"
        dur_sec = int(dur_ms / 1000) if dur_ms else None
        subtitle_base = subtitle_fn(row) if subtitle_fn else artist
        artist_refs = _load_track_artists_from_meta(meta, expected_artist=artist)
        if not artist_refs and resolve_missing:
            artist_refs = _resolve_song_artists_for_history(track, artist)
            if artist_refs and any(a.get("id") for a in artist_refs):
                _store_track_artists(db, artist, track, artist_refs)
        if not artist_refs and artist:
            artist_refs = _split_fallback_artist_refs(artist)
        artist_id = next((a.get("id") for a in artist_refs if a.get("id")), None)
        if not artist_id and resolve_missing:
            artist_id = _resolve_artist_browse_id(artist_refs[0]["name"] if artist_refs else artist)
        artist_name = ", ".join([a.get("name") for a in artist_refs if a.get("name")]) or artist
        subtitle = subtitle_fn(row) if subtitle_fn else artist_name
        items.append(PlayerShelfItem(
            item_type="song",
            title=track,
            subtitle=subtitle,
            video_id=vid,
            artist_id=artist_id,
            artists=artist_refs,
            artwork_url=artwork,
            duration_seconds=dur_sec,
            duration_text=f"{dur_sec // 60}:{dur_sec % 60:02d}" if dur_sec else None,
        ))
    return items


def _db_recent_song_items(db: Session, limit: int = 16, resolve_missing: bool = True) -> List[PlayerShelfItem]:
    rows = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            func.max(Stream.video_id).label("vid"),
            func.max(Stream.duration_ms).label("dur_ms"),
            func.max(Stream.played_at).label("last_played"),
        )
        .filter(Stream.is_qualified_play == True, Stream.video_id.isnot(None))
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc(func.max(Stream.played_at)))
        .limit(limit)
        .all()
    )
    return _db_song_items_from_rows(db, rows, subtitle_fn=lambda r: r[1], resolve_missing=resolve_missing)


def _db_forgotten_favorite_songs(db: Session, limit: int = 16, resolve_missing: bool = True) -> List[PlayerShelfItem]:
    now_dt = datetime.datetime.utcnow()
    stale_before = now_dt - datetime.timedelta(days=30)
    rows = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            func.max(Stream.video_id).label("vid"),
            func.max(Stream.duration_ms).label("dur_ms"),
            func.count(Stream.id).label("plays"),
            func.max(Stream.played_at).label("last_played"),
        )
        .filter(Stream.is_qualified_play == True, Stream.video_id.isnot(None))
        .group_by(Stream.artist_clean, Stream.track_clean)
        .having(func.count(Stream.id) >= 2)
        .having(func.max(Stream.played_at) < stale_before)
        .order_by(desc(func.count(Stream.id)), asc(func.max(Stream.played_at)))
        .limit(limit)
        .all()
    )
    return _db_song_items_from_rows(db, rows, subtitle_fn=lambda r: f"{r[1]} • {int(r[4] or 0)} plays", resolve_missing=resolve_missing)


def _db_top_artists(db: Session, limit: int = 12) -> List[Dict[str, Any]]:
    rows = (
        db.query(
            Stream.artist_clean,
            func.count(Stream.id).label("plays"),
            func.max(Stream.played_at).label("last_played"),
        )
        .filter(Stream.is_qualified_play == True)
        .group_by(Stream.artist_clean)
        .order_by(desc(func.count(Stream.id)), desc(func.max(Stream.played_at)))
        .limit(limit)
        .all()
    )
    return [{"name": name, "plays": int(plays or 0)} for name, plays, _ in rows if name]


def _fetch_home_shelves_sync(on_shelf=None) -> List[PlayerShelf]:
    from app.database import SessionLocal
    db = SessionLocal()
    try:
        return _build_self_home_shelves_sync(db, on_shelf=on_shelf)
    finally:
        db.close()


def _get_local_shelves_cached(db: Session) -> List[PlayerShelf]:
    """Return self-built (no network) shelves, building them at most once per TTL."""
    global _LOCAL_SHELVES_CACHE
    now = time.time()
    with _FEED_LOCK:
        if _LOCAL_SHELVES_CACHE and (now - _LOCAL_SHELVES_CACHE[0]) < FEED_CACHE_TTL_SECONDS:
            return _LOCAL_SHELVES_CACHE[1]

    with _LOCAL_SHELVES_BUILD_LOCK:
        with _FEED_LOCK:
            if _LOCAL_SHELVES_CACHE and (time.time() - _LOCAL_SHELVES_CACHE[0]) < FEED_CACHE_TTL_SECONDS:
                return _LOCAL_SHELVES_CACHE[1]
        shelves = _build_self_home_shelves_sync(db, include_ytm=False)
        with _FEED_LOCK:
            _LOCAL_SHELVES_CACHE = (time.time(), shelves)
        return shelves


def _build_self_home_shelves_sync(db: Session, include_ytm: bool = True, on_shelf=None) -> List[PlayerShelf]:
    shelves: List[PlayerShelf] = []

    def publish(shelf: PlayerShelf, first: bool = False) -> None:
        if first:
            shelves.insert(0, shelf)
        else:
            shelves.append(shelf)
        if on_shelf:
            on_shelf(list(shelves))

    try:
        jump_back = _db_recent_song_items(db, limit=16, resolve_missing=False)
        if jump_back:
            publish(PlayerShelf(title="Jump back in", items=jump_back))
    except Exception as e:
        logger.debug(f"Jump back in shelf failed: {e}")

    try:
        forgotten = _db_forgotten_favorite_songs(db, limit=16, resolve_missing=False)
        if forgotten:
            publish(PlayerShelf(title="Forgotten favorites", items=forgotten))
    except Exception as e:
        logger.debug(f"Forgotten favorites shelf failed: {e}")

    top_artists = []
    try:
        top_artists = _db_top_artists(db, limit=10)
    except Exception as e:
        logger.debug(f"Top artists query failed: {e}")

    # On repeat this week (last 7 days)
    try:
        now_dt = datetime.datetime.utcnow()
        week_cutoff = now_dt - datetime.timedelta(days=7)
        rows = (
            db.query(
                Stream.track_clean,
                Stream.artist_clean,
                func.max(Stream.video_id).label("vid"),
                func.max(Stream.duration_ms).label("dur_ms"),
                func.count(Stream.id).label("plays"),
            )
            .filter(Stream.is_qualified_play == True, Stream.video_id.isnot(None), Stream.played_at >= week_cutoff)
            .group_by(Stream.artist_clean, Stream.track_clean)
            .order_by(desc(func.count(Stream.id)), desc(func.max(Stream.played_at)))
            .limit(16)
            .all()
        )
        items = _db_song_items_from_rows(db, rows, subtitle_fn=lambda r: f"{r[1]} • {int(r[4] or 0)} plays this week", resolve_missing=False)
        if items:
            publish(PlayerShelf(title="On repeat this week", items=items), first=True)
    except Exception as e:
        logger.debug(f"On repeat shelf failed: {e}")

    # Time-of-day vibe from your own history
    try:
        hour = datetime.datetime.utcnow().hour
        if 5 <= hour < 12:
            label, h1, h2 = "Your morning vibe", 5, 12
        elif 12 <= hour < 18:
            label, h1, h2 = "Your afternoon vibe", 12, 18
        elif 18 <= hour < 23:
            label, h1, h2 = "Your evening vibe", 18, 23
        else:
            label, h1, h2 = "Your late night vibe", 23, 5
        if h1 < h2:
            hour_filter = (func.strftime('%H', Stream.played_at) >= str(h1).zfill(2)) & (func.strftime('%H', Stream.played_at) < str(h2).zfill(2))
        else:
            hour_filter = (func.strftime('%H', Stream.played_at) >= str(h1).zfill(2)) | (func.strftime('%H', Stream.played_at) < str(h2).zfill(2))
        rows = (
            db.query(
                Stream.track_clean, Stream.artist_clean,
                func.max(Stream.video_id).label("vid"), func.max(Stream.duration_ms).label("dur_ms"),
                func.count(Stream.id).label("plays"),
            )
            .filter(Stream.is_qualified_play == True, Stream.video_id.isnot(None))
            .filter(hour_filter)
            .group_by(Stream.artist_clean, Stream.track_clean)
            .order_by(desc(func.count(Stream.id)), desc(func.max(Stream.played_at)))
            .limit(16)
            .all()
        )
        items = _db_song_items_from_rows(db, rows, subtitle_fn=lambda r: r[1], resolve_missing=False)
        if items:
            publish(PlayerShelf(title=label, items=items))
    except Exception as e:
        logger.debug(f"Time-of-day shelf failed: {e}")

    # Everything past here needs YouTube Music; the DB-only build stops now.
    if not include_ytm:
        return shelves

    # Self-built "Albums for you" from top listened artists.
    try:
        ytm = _get_ytm(require_auth=False)
        album_items: List[PlayerShelfItem] = []
        seen_browse: set[str] = set()
        for artist in top_artists[:4]:
            name = artist.get("name")
            if not name:
                continue
            try:
                search_results = ytm.search(name, filter="artists", limit=1) or []
            except Exception:
                search_results = []
            if not search_results:
                continue
            artist_browse = search_results[0].get("browseId")
            if not artist_browse:
                continue
            try:
                artist_detail = ytm.get_artist(artist_browse)
            except Exception:
                continue
            for album in (artist_detail.get("albums", {}) or {}).get("results", [])[:6]:
                raw_album = {**album, "resultType": "album"}
                if not raw_album.get("artists") and name:
                    raw_album["artists"] = [{"name": name, "id": artist_browse}]
                norm = _normalize_shelf_item(raw_album)
                if not norm:
                    continue
                key = norm.browse_id or norm.playlist_id or norm.title
                if not key or key in seen_browse:
                    continue
                seen_browse.add(key)
                if not norm.subtitle:
                    norm.subtitle = name
                album_items.append(norm)
                if len(album_items) >= 16:
                    break
            if len(album_items) >= 16:
                break
        if album_items:
            publish(PlayerShelf(title="Albums for you", items=album_items))
    except Exception as e:
        logger.debug(f"Albums for you shelf failed: {e}")

    # More from your top artists (songs)
    try:
        ytm = _get_ytm(require_auth=False)
        song_items: List[PlayerShelfItem] = []
        seen_vid: set[str] = set()
        for artist in top_artists[:3]:
            name = artist.get("name")
            if not name:
                continue
            try:
                search_results = ytm.search(name, filter="artists", limit=1) or []
            except Exception:
                search_results = []
            if not search_results:
                continue
            artist_browse = search_results[0].get("browseId")
            if not artist_browse:
                continue
            try:
                artist_detail = ytm.get_artist(artist_browse)
            except Exception:
                continue
            for song in (artist_detail.get("songs", {}) or {}).get("results", [])[:6]:
                raw_song = {**song, "resultType": "song"}
                if not raw_song.get("artists") and name:
                    raw_song["artists"] = [{"name": name, "id": artist_browse}]
                norm = _normalize_shelf_item(raw_song)
                if not norm or not norm.video_id or norm.video_id in seen_vid or _looks_like_video_title(norm.title):
                    continue
                seen_vid.add(norm.video_id)
                song_items.append(norm)
                if len(song_items) >= 16:
                    break
            if len(song_items) >= 16:
                break
        if song_items:
            publish(PlayerShelf(title="More from your top artists", items=song_items))
    except Exception as e:
        logger.debug(f"Top artist songs shelf failed: {e}")

    # Your top artists (artist cards)
    try:
        ytm = _get_ytm(require_auth=False)
        artist_items: List[PlayerShelfItem] = []
        for artist in top_artists[:8]:
            name = artist.get("name")
            if not name:
                continue
            try:
                search_results = ytm.search(name, filter="artists", limit=1) or []
            except Exception:
                search_results = []
            if not search_results:
                continue
            r = search_results[0]
            norm = _normalize_shelf_item({**r, "resultType": "artist"})
            if norm:
                norm.subtitle = f"{artist.get('plays', 0)} plays"
                artist_items.append(norm)
        if artist_items:
            publish(PlayerShelf(title="Your top artists", items=artist_items))
    except Exception as e:
        logger.debug(f"Top artists shelf failed: {e}")

    # Because you played {artist} spotlight
    try:
        if top_artists:
            spotlight = top_artists[0].get("name")
            if spotlight:
                ytm = _get_ytm(require_auth=False)
                search_results = ytm.search(spotlight, filter="artists", limit=1) or []
                if search_results:
                    browse = search_results[0].get("browseId")
                    if browse:
                        detail = ytm.get_artist(browse)
                        items = []
                        for song in (detail.get("songs", {}) or {}).get("results", [])[:12]:
                            raw_song = {**song, "resultType": "song"}
                            if not raw_song.get("artists"):
                                raw_song["artists"] = [{"name": spotlight, "id": browse}]
                            norm = _normalize_shelf_item(raw_song)
                            if norm and norm.video_id and not _looks_like_video_title(norm.title):
                                items.append(norm)
                        if items:
                            publish(PlayerShelf(title=f"Because you listen to {spotlight}", items=items))
    except Exception as e:
        logger.debug(f"Spotlight shelf failed: {e}")

    # New releases from your top artists
    try:
        ytm = _get_ytm(require_auth=False)
        items = []
        seen = set()
        for artist in top_artists[:4]:
            name = artist.get("name")
            if not name:
                continue
            try:
                search_results = ytm.search(name, filter="artists", limit=1) or []
            except Exception:
                search_results = []
            if not search_results:
                continue
            browse = search_results[0].get("browseId")
            if not browse:
                continue
            try:
                detail = ytm.get_artist(browse)
            except Exception:
                continue
            # singles/albums often contain recent releases
            for section_name in ("albums", "singles"):
                section = (detail.get(section_name, {}) or {}).get("results", [])[:4]
                for rel in section:
                    raw_item = {**rel, "resultType": "album"}
                    if not raw_item.get("artists"):
                        raw_item["artists"] = [{"name": name, "id": browse}]
                    norm = _normalize_shelf_item(raw_item)
                    if not norm:
                        continue
                    key = norm.browse_id or norm.playlist_id or norm.title
                    if not key or key in seen:
                        continue
                    seen.add(key)
                    if not norm.subtitle:
                        norm.subtitle = name
                    items.append(norm)
                    if len(items) >= 16:
                        break
                if len(items) >= 16:
                    break
            if len(items) >= 16:
                break
        if items:
            publish(PlayerShelf(title="Releases from your top artists", items=items))
    except Exception as e:
        logger.debug(f"Releases shelf failed: {e}")

    # Deep cuts from favorites (lower-played songs by top artists from YTM)
    try:
        ytm = _get_ytm(require_auth=False)
        played_vids = {vid for (vid,) in db.query(Stream.video_id).filter(Stream.video_id.isnot(None)).distinct().all() if vid}
        items = []
        seen_vid = set()
        for artist in top_artists[1:5]:
            name = artist.get("name")
            if not name:
                continue
            try:
                search_results = ytm.search(name, filter="artists", limit=1) or []
            except Exception:
                search_results = []
            if not search_results:
                continue
            browse = search_results[0].get("browseId")
            if not browse:
                continue
            try:
                detail = ytm.get_artist(browse)
            except Exception:
                continue
            songs = (detail.get("songs", {}) or {}).get("results", [])[:10]
            for song in songs[3:]:  # skip top hits a bit
                raw_song = {**song, "resultType": "song"}
                if not raw_song.get("artists"):
                    raw_song["artists"] = [{"name": name, "id": browse}]
                norm = _normalize_shelf_item(raw_song)
                if not norm or not norm.video_id or norm.video_id in seen_vid or norm.video_id in played_vids or _looks_like_video_title(norm.title):
                    continue
                seen_vid.add(norm.video_id)
                items.append(norm)
                if len(items) >= 16:
                    break
            if len(items) >= 16:
                break
        if items:
            publish(PlayerShelf(title="Deep cuts from your favorites", items=items))
    except Exception as e:
        logger.debug(f"Deep cuts shelf failed: {e}")

    # Continue an album (albums you touched but didn't play much)
    try:
        rows = (
            db.query(
                Stream.album_clean, Stream.artist_clean,
                func.count(Stream.id).label("plays"),
                func.max(Stream.video_id).label("vid"),
                func.max(Stream.played_at).label("last_played"),
            )
            .filter(Stream.is_qualified_play == True, Stream.album_clean.isnot(None), Stream.album_clean != "")
            .group_by(Stream.artist_clean, Stream.album_clean)
            .having(func.count(Stream.id) >= 1)
            .having(func.count(Stream.id) <= 4)
            .order_by(desc(func.max(Stream.played_at)))
            .limit(12)
            .all()
        )
        ytm = _get_ytm(require_auth=False)
        items = []
        seen = set()
        for album_name, artist_name, _plays, _vid, _last in rows:
            if not album_name:
                continue
            q = f"{album_name} {artist_name or ''}".strip()
            try:
                res = ytm.search(q, filter="albums", limit=1) or []
            except Exception:
                res = []
            if not res:
                continue
            norm = _normalize_shelf_item({**res[0], "resultType": "album"})
            if not norm:
                continue
            key = norm.browse_id or norm.playlist_id or norm.title
            if not key or key in seen:
                continue
            seen.add(key)
            items.append(norm)
            if len(items) >= 12:
                break
        if items:
            publish(PlayerShelf(title="Continue an album", items=items))
    except Exception as e:
        logger.debug(f"Continue an album shelf failed: {e}")

    # Recently liked songs (from YTM if connected)
    try:
        liked = YTMService.get_liked_songs(limit=20)
        items = []
        for t in liked[:16]:
            if not t.video_id:
                continue
            items.append(PlayerShelfItem(
                item_type="song",
                title=t.title,
                subtitle=t.artist,
                video_id=t.video_id,
                artwork_url=t.artwork_url,
                duration_seconds=t.duration_seconds,
                duration_text=t.duration_text,
            ))
        if items:
            publish(PlayerShelf(title="Your liked songs", items=items))
    except Exception as e:
        logger.debug(f"Liked songs shelf failed: {e}")

    return shelves


_HOME_WARM_EVENT: Optional[threading.Event] = None


def warm_home_feed_sync() -> None:
    global _HOME_SHELVES_CACHE, _HOME_WARM_IN_FLIGHT, _HOME_WARM_EVENT
    with _FEED_LOCK:
        if _HOME_WARM_IN_FLIGHT:
            return
        _HOME_WARM_IN_FLIGHT = True
        warm_event = threading.Event()
        _HOME_WARM_EVENT = warm_event
    try:
        auth_status = YTMService.get_auth_status()
        is_auth = auth_status.is_authenticated
        auth_tag = auth_status.account_name or ("auth" if is_auth else "anon")
        gen = YTMService._generation

        has_shelves = False
        with _FEED_LOCK:
            now = time.time()
            has_shelves = bool(
                _HOME_SHELVES_CACHE
                and (now - _HOME_SHELVES_CACHE[0]) < FEED_CACHE_TTL_SECONDS
                and _HOME_SHELVES_CACHE[1] == gen
                and _HOME_SHELVES_CACHE[2] == auth_tag
            )

        need_playlists = is_auth and YTMService.get_cached_library_playlists(50) is None
        playlists_future = (
            _YTM_EXECUTOR.submit(YTMService.get_library_playlists, 50)
            if need_playlists
            else None
        )
        def publish_shelves(shelves: List[PlayerShelf]) -> None:
            global _HOME_SHELVES_CACHE
            with _FEED_LOCK:
                _HOME_SHELVES_CACHE = (time.time(), gen, auth_tag, shelves)

        shelves_future = (
            _YTM_EXECUTOR.submit(_fetch_home_shelves_sync, publish_shelves)
            if not has_shelves
            else None
        )

        if playlists_future is not None:
            try:
                playlists_future.result()
            except Exception as e:
                logger.debug(f"Background playlists warmup failed: {e}")

        if shelves_future is not None:
            shelves = shelves_future.result()
            if shelves:
                with _FEED_LOCK:
                    _HOME_SHELVES_CACHE = (time.time(), gen, auth_tag, shelves)
    except Exception as e:
        logger.debug(f"Background home warmup failed: {e}")
    finally:
        warm_event.set()
        with _FEED_LOCK:
            _HOME_WARM_IN_FLIGHT = False
            if _HOME_WARM_EVENT is warm_event:
                _HOME_WARM_EVENT = None


def get_home_feed(db: Session, fast: bool = False) -> PlayerHomeResponse:
    quick_picks = get_quick_picks_from_db(db, limit=16)

    if fast:
        cached_auth = YTMService.get_cached_auth_status()
        if cached_auth is None:
            _YTM_EXECUTOR.submit(warm_home_feed_sync)
            return PlayerHomeResponse(
                is_authenticated=False,
                account_name=None,
                account_photo_url=None,
                quick_picks=quick_picks,
                library_playlists=[],
                shelves=[],
                ytm_shelves_ready=False,
            )

        is_auth = cached_auth.is_authenticated
        auth_tag = cached_auth.account_name or ("auth" if is_auth else "anon")
        gen = YTMService._generation

        cached_shelves: Optional[List[PlayerShelf]] = None
        with _FEED_LOCK:
            now = time.time()
            if (
                _HOME_SHELVES_CACHE
                and (now - _HOME_SHELVES_CACHE[0]) < FEED_CACHE_TTL_SECONDS
                and _HOME_SHELVES_CACHE[1] == gen
                and _HOME_SHELVES_CACHE[2] == auth_tag
            ):
                cached_shelves = _HOME_SHELVES_CACHE[3]

        cached_playlists = (
            (YTMService.get_cached_library_playlists(50) or []) if is_auth else []
        )
        missing_playlists = is_auth and YTMService.get_cached_library_playlists(50) is None
        if cached_shelves is None or missing_playlists:
            _YTM_EXECUTOR.submit(warm_home_feed_sync)
        if cached_shelves is None:
            try:
                cached_shelves = _get_local_shelves_cached(db)
            except Exception as e:
                logger.debug(f"Fast local home shelves failed: {e}")

        return PlayerHomeResponse(
            is_authenticated=is_auth,
            account_name=cached_auth.account_name,
            account_photo_url=cached_auth.account_photo_url,
            quick_picks=quick_picks,
            library_playlists=cached_playlists,
            shelves=cached_shelves or [],
            ytm_shelves_ready=cached_shelves is not None and not _HOME_WARM_IN_FLIGHT,
        )

    auth_status = YTMService.get_auth_status()
    is_auth = auth_status.is_authenticated
    auth_tag = auth_status.account_name or ("auth" if is_auth else "anon")
    gen = YTMService._generation

    cached_shelves = None
    with _FEED_LOCK:
        now = time.time()
        if (
            _HOME_SHELVES_CACHE
            and (now - _HOME_SHELVES_CACHE[0]) < FEED_CACHE_TTL_SECONDS
            and _HOME_SHELVES_CACHE[1] == gen
            and _HOME_SHELVES_CACHE[2] == auth_tag
        ):
            cached_shelves = _HOME_SHELVES_CACHE[3]

    library_playlists: List[YTMPlaylistSummary] = []
    if is_auth:
        cached_playlists = YTMService.get_cached_library_playlists(50)
        if cached_playlists is not None:
            library_playlists = cached_playlists
        else:
            # Never hold the home response hostage to a cold YouTube Music call.
            # Wait briefly, then let the warm task and the frontend poll fill this in.
            playlists_future = _YTM_EXECUTOR.submit(YTMService.get_library_playlists, 50)
            try:
                library_playlists = playlists_future.result(timeout=5.0)
            except Exception as e:
                logger.debug(f"Library playlists not ready for home yet: {e}")

    if cached_shelves is not None:
        shelves = cached_shelves
    else:
        # Return the DB-only shelves immediately and let warm_home_feed_sync fill
        # the cache with the full list. Writing these partial shelves to
        # _HOME_SHELVES_CACHE would make the warm task think the feed is already
        # complete and skip the YouTube Music shelves for the whole TTL.
        try:
            shelves = _get_local_shelves_cached(db)
            _YTM_EXECUTOR.submit(warm_home_feed_sync)
        except Exception as e:
            logger.warning(f"Failed to build self home shelves: {e}")
            shelves = []

    return PlayerHomeResponse(
        is_authenticated=is_auth,
        account_name=auth_status.account_name,
        account_photo_url=auth_status.account_photo_url,
        quick_picks=quick_picks,
        library_playlists=library_playlists,
        shelves=shelves,
        ytm_shelves_ready=cached_shelves is not None and not _HOME_WARM_IN_FLIGHT,
    )


def _fetch_explore_charts_sync(country: str) -> Tuple[List[PlayerTrackItem], List[PlayerTrackItem], List[PlayerShelfItem]]:
    ytm = _get_ytm(require_auth=False)
    top_songs: List[PlayerTrackItem] = []
    top_videos: List[PlayerTrackItem] = []
    top_artists: List[PlayerShelfItem] = []
    try:
        charts = ytm.get_charts(country=country)
        videos_list = charts.get("videos")
        if isinstance(videos_list, dict):
            videos_list = videos_list.get("items", [])
        if isinstance(videos_list, list):
            for entry in videos_list[:20]:
                if entry.get("videoId"):
                    t = _normalize_track(entry)
                    if t:
                        top_videos.append(t)
                elif entry.get("playlistId") and not top_songs:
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
    return top_songs, top_videos, top_artists


def _fetch_explore_moods_sync() -> List[PlayerMoodCategory]:
    ytm = _get_ytm(require_auth=False)
    moods: List[PlayerMoodCategory] = []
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
    return moods


def _fetch_explore_discover_sync() -> Tuple[List[PlayerTrackItem], List[PlayerShelfItem]]:
    """Recommend unheard tracks and artists based on the user's listening history."""
    from sqlalchemy import func
    from ..database import SessionLocal
    from ..models import Stream

    db = SessionLocal()
    try:
        top_artists_rows = (
            db.query(Stream.artist_clean, func.count(Stream.id).label("cnt"))
            .filter(Stream.artist_clean.isnot(None), Stream.artist_clean != "")
            .group_by(Stream.artist_clean)
            .order_by(func.count(Stream.id).desc())
            .limit(8)
            .all()
        )
        heard_artists = {
            (r[0] or "").strip().lower()
            for r in db.query(Stream.artist_clean).distinct().all()
            if r[0]
        }
        heard_tracks = {
            ((r[0] or "").strip().lower(), (r[1] or "").strip().lower())
            for r in db.query(Stream.track_clean, Stream.artist_clean).distinct().all()
            if r[0] and r[1]
        }
        seed_videos: List[str] = []
    except Exception as e:
        logger.debug(f"Discover history query failed: {e}")
        return [], []
    finally:
        db.close()

    if not top_artists_rows and not seed_videos:
        # Fallback: use YouTube Music charts as seeds when local history is empty
        try:
            top_songs, _, _ = _fetch_explore_charts_sync("IN")
            seed_videos = [t.video_id for t in top_songs[:2] if t.video_id]
        except Exception:
            return [], []

    ytm = _get_ytm(require_auth=False)
    discover_tracks: List[PlayerTrackItem] = []
    discover_artists: List[PlayerShelfItem] = []
    seen_video_ids = set()
    seen_artist_names = set()

    def _fetch_tracks_task() -> List[PlayerTrackItem]:
        local_tracks: List[PlayerTrackItem] = []
        local_seen = set()
        seeds = list(seed_videos)
        if not seeds and top_artists_rows:
            try:
                res = ytm.search(top_artists_rows[0][0], filter="songs", limit=3)
                seeds = [r["videoId"] for r in (res or []) if r.get("videoId")]
            except Exception as e:
                logger.debug(f"Discover seed search failed: {e}")

        for vid in seeds[:2]:
            try:
                watch = ytm.get_watch_playlist(videoId=vid, limit=15)
                for raw in (watch or {}).get("tracks") or []:
                    norm = _normalize_track(raw)
                    if not norm or norm.video_id in local_seen:
                        continue
                    t_key = (norm.title.strip().lower(), norm.artist.strip().lower())
                    if t_key in heard_tracks:
                        continue
                    local_seen.add(norm.video_id)
                    local_tracks.append(norm)
                    if len(local_tracks) >= 12:
                        break
            except Exception as e:
                logger.debug(f"Discover watch playlist failed for {vid}: {e}")
            if len(local_tracks) >= 12:
                break
        return local_tracks

    def _fetch_related_for_artist(artist_name: str) -> List[PlayerShelfItem]:
        items: List[PlayerShelfItem] = []
        try:
            res = ytm.search(artist_name, filter="artists", limit=1)
            browse_id = (res or [{}])[0].get("browseId")
            if not browse_id:
                return items
            artist_data = ytm.get_artist(browse_id)
            related = ((artist_data or {}).get("related") or {}).get("results") or []
            for entry in related:
                norm_artist = _normalize_shelf_item({**entry, "resultType": "artist"})
                if norm_artist:
                    items.append(norm_artist)
        except Exception as e:
            logger.debug(f"Discover related artists failed for {artist_name}: {e}")
        return items

    tracks_future = _YTM_EXECUTOR.submit(_fetch_tracks_task)
    artist_futures = [
        _YTM_EXECUTOR.submit(_fetch_related_for_artist, artist_name)
        for artist_name, _ in top_artists_rows[:2]
    ]

    discover_tracks = tracks_future.result()
    for fut in artist_futures:
        for norm_artist in fut.result():
            n_low = norm_artist.title.strip().lower()
            if n_low in heard_artists or n_low in seen_artist_names:
                continue
            seen_artist_names.add(n_low)
            discover_artists.append(norm_artist)
            if len(discover_artists) >= 10:
                break
        if len(discover_artists) >= 10:
            break

    return discover_tracks, discover_artists


_HISTORY_TRACK_CACHE: "OrderedDict[Tuple[str, str], PlayerTrackItem]" = OrderedDict()


def get_recent_history(limit: int = 50, offset: int = 0) -> List[PlayerTrackItem]:
    """Return chronological recent listening history from the local moosik database."""
    from ..database import SessionLocal
    from ..models import Stream

    db = SessionLocal()
    try:
        rows = (
            db.query(Stream.track_clean, Stream.artist_clean, Stream.duration_ms)
            .filter(Stream.track_clean.isnot(None), Stream.track_clean != "")
            .order_by(Stream.played_at.desc())
            .limit((offset + limit) * 3)
            .all()
        )
    finally:
        db.close()

    tracks: List[PlayerTrackItem] = []
    seen = set()
    candidates: List[Tuple[str, str, Optional[int]]] = []
    for track_clean, artist_clean, duration_ms in rows:
        title = (track_clean or "").strip()
        artist = (artist_clean or "").strip() or "Unknown Artist"
        key = (title.lower(), artist.lower())
        if not title or key in seen:
            continue
        seen.add(key)
        candidates.append((title, artist, int(duration_ms / 1000) if duration_ms else None))
        if len(candidates) >= offset + limit:
            break

    page_candidates = candidates[offset : offset + limit]

    def _resolve_hist_item(idx: int, title: str, artist: str, dur: Optional[int]) -> PlayerTrackItem:
        cache_key = (title.lower(), artist.lower())
        with _FEED_LOCK:
            cached = _HISTORY_TRACK_CACHE.get(cache_key)
            if cached:
                _HISTORY_TRACK_CACHE.move_to_end(cache_key)
                return cached
        try:
            ytm = _get_ytm(require_auth=False)
            res = ytm.search(f"{title} {artist}", filter="songs", limit=1)
            if res:
                norm = _normalize_track(res[0])
                if norm:
                    with _FEED_LOCK:
                        _lru_put(_HISTORY_TRACK_CACHE, cache_key, norm, MAX_BROWSE_CACHE_ITEMS)
                    return norm
        except Exception:
            pass
        return PlayerTrackItem(
            video_id=f"local:{idx}:{title[:24]}",
            title=title,
            artist=artist,
            duration_seconds=dur,
        )

    futures = [
        _YTM_EXECUTOR.submit(_resolve_hist_item, offset + idx, title, artist, dur)
        for idx, (title, artist, dur) in enumerate(page_candidates)
    ]
    for f in futures:
        tracks.append(f.result())
    return tracks


def get_explore_feed(country: str = "IN") -> PlayerExploreResponse:
    global _EXPLORE_CACHE
    with _FEED_LOCK:
        now = time.time()
        if _EXPLORE_CACHE and (now - _EXPLORE_CACHE[0]) < FEED_CACHE_TTL_SECONDS and _EXPLORE_CACHE[1] == country:
            return _EXPLORE_CACHE[2]

    charts_future = _YTM_EXECUTOR.submit(_fetch_explore_charts_sync, country)
    moods_future = _YTM_EXECUTOR.submit(_fetch_explore_moods_sync)
    discover_future = _YTM_EXECUTOR.submit(_fetch_explore_discover_sync)
    top_songs, top_videos, top_artists = charts_future.result()
    moods = moods_future.result()
    discover_tracks, discover_artists = discover_future.result()

    resp = PlayerExploreResponse(
        top_songs=top_songs,
        top_videos=top_videos,
        top_artists=top_artists,
        moods=moods,
        discover_tracks=discover_tracks,
        discover_artists=discover_artists,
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


_SEARCH_DERIVATIVE_RE = re.compile(
    r"\b(?:karaoke|tribute|covers?|lullaby|lullabies|nightcore|slowed|reverb|sped up|8d|ringtone|workout|made popular by|originally performed by|instrumental|piano version|string quartet|rock version|metal cover|vocal version|remix|live|acoustic)\b",
    re.IGNORECASE,
)


def _normalize_search_text(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()


def _is_derivative_track(query_norm: str, track: PlayerTrackItem) -> bool:
    haystack = " ".join(
        p for p in (track.title or "", track.artist or "", track.album or "") if p
    )
    for m in _SEARCH_DERIVATIVE_RE.finditer(haystack):
        term_norm = _normalize_search_text(m.group(0))
        if term_norm and term_norm not in query_norm:
            return True
    return False


def _artist_matches_preferred(track: PlayerTrackItem, preferred_artists: set) -> bool:
    if not preferred_artists:
        return False
    t_artist = _normalize_search_text(track.artist)
    if t_artist and t_artist in preferred_artists:
        return True
    for ref in track.artists or []:
        raw_name = ref.get("name") if isinstance(ref, dict) else getattr(ref, "name", "")
        name_norm = _normalize_search_text(raw_name or "")
        if name_norm and name_norm in preferred_artists:
            return True
    return False


def _track_search_rank(
    query: str,
    track: PlayerTrackItem,
    orig_idx: int,
    views: float = 0.0,
    preferred_artists: Optional[set] = None,
) -> Tuple[int, int, int, int, float, int, int]:
    q_norm = _normalize_search_text(query)
    if not q_norm:
        return (0, 0, 0, 0, -views, 0, orig_idx)
    t_norm = _normalize_search_text(track.title)
    a_norm = _normalize_search_text(track.artist)
    combined = f"{t_norm} {a_norm}".strip()
    artist_title = f"{a_norm} {t_norm}".strip()
    q_tokens = q_norm.split()
    t_tokens = set(t_norm.split())
    c_tokens = set(combined.split())

    exact_match = 1 if (t_norm == q_norm or combined == q_norm or artist_title == q_norm) else 0
    all_in_combined = 1 if all(tok in c_tokens for tok in q_tokens) else 0
    is_derivative = 1 if _is_derivative_track(q_norm, track) else 0
    artist_match = 1 if (preferred_artists and _artist_matches_preferred(track, preferred_artists)) else 0
    matched_tokens = sum(1 for tok in q_tokens if tok in t_tokens) + sum(
        1 for tok in q_tokens if tok in c_tokens
    )
    return (
        -exact_match,
        -all_in_combined,
        is_derivative,
        -artist_match,
        -views,
        -matched_tokens,
        orig_idx,
    )


def _rerank_tracks_for_query(
    query: str,
    tracks: List[PlayerTrackItem],
    limit: int,
    views_by_id: Optional[Dict[str, float]] = None,
    preferred_artists: Optional[set] = None,
) -> List[PlayerTrackItem]:
    if not tracks:
        return []
    views_map = views_by_id or {}
    ranked = sorted(
        enumerate(tracks),
        key=lambda pair: _track_search_rank(
            query,
            pair[1],
            pair[0],
            views=views_map.get((pair[1].video_id or "").strip(), 0.0),
            preferred_artists=preferred_artists,
        ),
    )
    out: List[PlayerTrackItem] = []
    seen_ids: set = set()
    seen_meta: set = set()
    for _, t in ranked:
        vid = (t.video_id or "").strip()
        if vid and vid in seen_ids:
            continue
        meta_key = (_normalize_search_text(t.title), _normalize_search_text(t.artist))
        if meta_key != ("", "") and meta_key in seen_meta:
            continue
        if vid:
            seen_ids.add(vid)
        seen_meta.add(meta_key)
        out.append(t)
        if len(out) >= limit:
            break
    return out


def search_music(query: str, filter_type: str = "all", limit: int = 20) -> PlayerSearchResponse:
    cache_key = (query.lower(), filter_type, limit)
    with _FEED_LOCK:
        cached = _SEARCH_CACHE.get(cache_key)
        if cached and (time.time() - cached[0]) < SEARCH_CACHE_TTL_SECONDS:
            _SEARCH_CACHE.move_to_end(cache_key)
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    songs: List[PlayerTrackItem] = []
    videos: List[PlayerTrackItem] = []
    albums: List[PlayerShelfItem] = []
    playlists: List[PlayerShelfItem] = []
    artists: List[PlayerShelfItem] = []

    if filter_type == "all":
        raw_future = _YTM_EXECUTOR.submit(ytm.search, query, limit=30)
        songs_future = _YTM_EXECUTOR.submit(ytm.search, query, filter="songs", limit=32)
        raw = raw_future.result()
        raw_songs = songs_future.result()

        song_candidates: List[PlayerTrackItem] = []
        song_views: Dict[str, float] = {}
        for item in raw_songs or []:
            t = _normalize_track(item)
            if t:
                song_candidates.append(t)
                vid = (t.video_id or "").strip()
                if vid:
                    song_views[vid] = max(song_views.get(vid, 0.0), _parse_mv_views(item.get("views")))

        for item in raw or []:
            rtype = item.get("resultType")
            if rtype == "song":
                t = _normalize_track(item)
                if t:
                    song_candidates.append(t)
                    vid = (t.video_id or "").strip()
                    if vid:
                        song_views[vid] = max(song_views.get(vid, 0.0), _parse_mv_views(item.get("views")))
            elif rtype == "album" and len(albums) < 8:
                s = _normalize_shelf_item(item)
                if s:
                    albums.append(s)
            elif rtype == "playlist" and len(playlists) < 8:
                s = _normalize_shelf_item(item)
                if s:
                    playlists.append(s)
            elif rtype == "artist" and len(artists) < 6:
                artist_entry = dict(item)
                if not artist_entry.get("title") and isinstance(artist_entry.get("artists"), list) and artist_entry["artists"]:
                    first_a = artist_entry["artists"][0]
                    if isinstance(first_a, dict):
                        artist_entry["title"] = first_a.get("name")
                        artist_entry["browseId"] = artist_entry.get("browseId") or first_a.get("id")
                s = _normalize_shelf_item(artist_entry)
                if s:
                    artists.append(s)

        if not artists:
            for item in ytm.search(query, filter="artists", limit=4):
                s = _normalize_shelf_item({
                    **item,
                    "resultType": "artist",
                    "title": item.get("title") or item.get("artist"),
                })
                if s:
                    artists.append(s)

        preferred_artists = {
            _normalize_search_text(a.title)
            for a in artists[:2]
            if _normalize_search_text(a.title)
        }
        top_artist_name = artists[0].title.strip() if artists and artists[0].title else ""
        if top_artist_name:
            top_artist_norm = _normalize_search_text(top_artist_name)
            has_top_artist = any(
                _artist_matches_preferred(t, {top_artist_norm}) for t in song_candidates
            )
            if not has_top_artist and top_artist_norm not in _normalize_search_text(query):
                for item in ytm.search(f"{top_artist_name} {query}", filter="songs", limit=10) or []:
                    t = _normalize_track(item)
                    if t:
                        song_candidates.append(t)
                        vid = (t.video_id or "").strip()
                        if vid:
                            song_views[vid] = max(song_views.get(vid, 0.0), _parse_mv_views(item.get("views")))

        songs = _rerank_tracks_for_query(
            query,
            song_candidates,
            max(12, min(limit, 24)),
            views_by_id=song_views,
            preferred_artists=preferred_artists,
        )
    elif filter_type == "songs":
        fetch_limit = max(limit, 32)
        song_candidates: List[PlayerTrackItem] = []
        song_views: Dict[str, float] = {}
        for item in ytm.search(query, filter="songs", limit=fetch_limit):
            t = _normalize_track(item)
            if t:
                song_candidates.append(t)
                vid = (t.video_id or "").strip()
                if vid:
                    song_views[vid] = max(song_views.get(vid, 0.0), _parse_mv_views(item.get("views")))
        songs = _rerank_tracks_for_query(query, song_candidates, limit, views_by_id=song_views)
    elif filter_type == "videos":
        fetch_limit = max(limit, 24)
        video_candidates: List[PlayerTrackItem] = []
        video_views: Dict[str, float] = {}
        for item in ytm.search(query, filter="videos", limit=fetch_limit):
            t = _normalize_track(item)
            if t:
                video_candidates.append(t)
                vid = (t.video_id or "").strip()
                if vid:
                    video_views[vid] = max(video_views.get(vid, 0.0), _parse_mv_views(item.get("views")))
        videos = _rerank_tracks_for_query(query, video_candidates, limit, views_by_id=video_views)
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
            s = _normalize_shelf_item({
                **item,
                "resultType": "artist",
                "title": item.get("title") or item.get("artist"),
            })
            if s:
                artists.append(s)

    resp = PlayerSearchResponse(
        query=query,
        filter=filter_type,
        songs=songs,
        videos=videos,
        albums=albums,
        playlists=playlists,
        artists=artists,
    )
    with _FEED_LOCK:
        _lru_put(_SEARCH_CACHE, cache_key, (time.time(), resp), MAX_SEARCH_CACHE_ITEMS)
    return resp


def resolve_track_for_playback(db: Session, artist: str, track: str) -> Optional[PlayerTrackItem]:
    """Resolve an artist + track title (e.g. from Wrapped or Dashboard) to a playable YTM track."""
    key = make_track_meta_key(artist, track)
    meta = db.query(TrackMetadata).filter(TrackMetadata.id == key).first()
    if meta and meta.ytm_video_id:
        art = optimize_thumb_url(meta.artwork_url, size=240) if meta.artwork_url else None
        return PlayerTrackItem(
            video_id=meta.ytm_video_id,
            title=track,
            artist=artist,
            album=meta.album_name,
            artwork_url=art or f"https://i.ytimg.com/vi/{meta.ytm_video_id}/mqdefault.jpg",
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
        art = optimize_thumb_url(meta.artwork_url, size=240) if (meta and meta.artwork_url) else None
        return PlayerTrackItem(
            video_id=stream_hit.video_id,
            title=track,
            artist=artist,
            album=meta.album_name if meta else stream_hit.album_clean,
            duration_seconds=int(stream_hit.duration_ms / 1000) if stream_hit.duration_ms else None,
            artwork_url=art or f"https://i.ytimg.com/vi/{stream_hit.video_id}/mqdefault.jpg",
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
        artwork_url=hit.get("thumbnail_url") or f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg",
        source="ytm",
    )


def get_watch_queue(video_id: str, limit: int = 25) -> PlayerWatchResponse:
    ytm = _get_ytm(require_auth=False)
    is_authed = YTMService.get_client() is not None
    gen = YTMService._generation
    wp = ytm.get_watch_playlist(videoId=video_id, limit=limit)
    tracks: List[PlayerTrackItem] = []
    now = time.time()
    for raw_t in wp.get("tracks", []):
        norm = _normalize_track(raw_t)
        if norm:
            tracks.append(norm)
            if is_authed and norm.like_status:
                with _FEED_LOCK:
                    _lru_put(_RATING_CACHE, (norm.video_id, gen), (now, norm.like_status), 512)
    return PlayerWatchResponse(
        video_id=video_id,
        tracks=tracks,
        lyrics_browse_id=wp.get("lyrics"),
    )


def get_song_related_sections(video_id: str) -> PlayerRelatedResponse:
    with _FEED_LOCK:
        cached = _RELATED_CACHE.get(video_id)
        if cached and (time.time() - cached[0]) < FEED_CACHE_TTL_SECONDS:
            _RELATED_CACHE.move_to_end(video_id)
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    wp = ytm.get_watch_playlist(videoId=video_id, limit=5)
    related_browse_id = wp.get("related")
    if not related_browse_id:
        resp = PlayerRelatedResponse(video_id=video_id, sections=[])
        with _FEED_LOCK:
            _lru_put(_RELATED_CACHE, video_id, (time.time(), resp), MAX_BROWSE_CACHE_ITEMS)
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
        _lru_put(_RELATED_CACHE, video_id, (time.time(), resp), MAX_BROWSE_CACHE_ITEMS)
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
            _PLAYLIST_CACHE.move_to_end(cache_key)
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    raw = ytm.get_playlist(playlist_id, limit=limit)
    thumb_url = _pick_thumb(raw.get("thumbnails"), size=544)

    tracks: List[YTMTrackItem] = []
    for t in raw.get("tracks") or []:
        vid = t.get("videoId")
        if not vid:
            continue
        artist_name, artist_id = _extract_artists(t)
        artist_refs = [
            {"name": a.get("name", ""), "id": a.get("id")}
            for a in (t.get("artists") or [])
            if isinstance(a, dict) and a.get("name")
        ]
        album_obj = t.get("album")
        album_name = album_obj.get("name") if isinstance(album_obj, dict) else None
        album_id = album_obj.get("id") if isinstance(album_obj, dict) else None
        dur_sec = t.get("duration_seconds") or _parse_duration_text(t.get("duration"))
        like_status = _extract_like_status(t) or ("LIKE" if playlist_id == "LM" else None)
        tracks.append(
            YTMTrackItem(
                video_id=vid,
                title=t.get("title") or "Unknown Track",
                artist=artist_name,
                artist_id=artist_id,
                artists=artist_refs,
                album=album_name,
                album_id=album_id,
                duration_seconds=dur_sec,
                set_video_id=t.get("setVideoId"),
                thumbnail_url=_pick_thumb(t.get("thumbnails"), size=160)
                or f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg",
                is_explicit=bool(t.get("isExplicit", False)),
                is_available=bool(t.get("isAvailable", True)),
                like_status=like_status,
            )
        )

    detail = YTMPlaylistDetail(
        id=playlist_id,
        title=raw.get("title") or "Playlist",
        description=raw.get("description"),
        privacy=raw.get("privacy", "PUBLIC"),
        track_count=len(tracks),
        total_track_count=raw.get("trackCount"),
        thumbnail_url=thumb_url,
        tracks=tracks,
    )
    with _FEED_LOCK:
        _lru_put(_PLAYLIST_CACHE, cache_key, (time.time(), detail), MAX_BROWSE_CACHE_ITEMS)
    return detail


def get_browse_album(browse_id: str) -> PlayerAlbumDetail:
    with _FEED_LOCK:
        cached = _ALBUM_CACHE.get(browse_id)
        if cached and (time.time() - cached[0]) < FEED_CACHE_TTL_SECONDS:
            _ALBUM_CACHE.move_to_end(browse_id)
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    raw = ytm.get_album(browse_id)
    album_art_hero = _pick_thumb(raw.get("thumbnails"), size=544)
    album_art_row = _pick_thumb(raw.get("thumbnails"), size=160)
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
        _lru_put(_ALBUM_CACHE, browse_id, (time.time(), detail), MAX_BROWSE_CACHE_ITEMS)
    return detail


def get_browse_artist(channel_id: str) -> PlayerArtistDetail:
    with _FEED_LOCK:
        cached = _ARTIST_CACHE.get(channel_id)
        if cached and (time.time() - cached[0]) < FEED_CACHE_TTL_SECONDS:
            _ARTIST_CACHE.move_to_end(channel_id)
            return cached[1]

    ytm = _get_ytm(require_auth=False)
    if not (channel_id.startswith("UC") or channel_id.startswith("MP")):
        try:
            search_res = ytm.search(channel_id, filter="artists", limit=1) or []
            if search_res and search_res[0].get("browseId"):
                channel_id = search_res[0]["browseId"]
        except Exception:
            pass
    raw = ytm.get_artist(channel_id)
    artwork_hero = _pick_thumb(raw.get("thumbnails"), size=544)
    artwork_row = _pick_thumb(raw.get("thumbnails"), size=160)

    top_songs: List[PlayerTrackItem] = []
    songs_section = raw.get("songs") or {}
    songs_browse_id = songs_section.get("browseId")
    if songs_browse_id:
        try:
            pl_id = str(songs_browse_id)
            if pl_id.startswith("VL"):
                pl_id = pl_id[2:]
            songs_pl = ytm.get_playlist(pl_id, limit=10)
            for t in (songs_pl or {}).get("tracks") or []:
                norm = _normalize_track(t, fallback_artwork=artwork_row)
                if norm:
                    top_songs.append(norm)
                if len(top_songs) >= 10:
                    break
        except Exception as e:
            logger.debug(f"Artist top songs playlist fetch failed for {channel_id}: {e}")
    if not top_songs:
        for t in songs_section.get("results", []):
            norm = _normalize_track(t, fallback_artwork=artwork_row)
            if norm:
                top_songs.append(norm)

    artist_name = raw.get("name") or "Artist"
    fallback_artists = [{"name": artist_name, "id": channel_id}]

    albums_section = raw.get("albums") or {}
    singles_section = raw.get("singles") or {}

    def _fetch_full_discog(section: dict) -> List[dict]:
        bid = section.get("browseId")
        params = section.get("params")
        if bid and params:
            try:
                full = ytm.get_artist_albums(bid, params)
                if full:
                    return full
            except Exception as e:
                logger.debug(f"Full discography fetch failed for {channel_id}: {e}")
        return section.get("results") or []

    al_future = _YTM_EXECUTOR.submit(_fetch_full_discog, albums_section)
    sg_future = _YTM_EXECUTOR.submit(_fetch_full_discog, singles_section)
    raw_albums = al_future.result()
    raw_singles = sg_future.result()

    albums: List[PlayerShelfItem] = []
    seen_albums: set = set()
    for a in raw_albums:
        s = _normalize_shelf_item({
            **a,
            "resultType": "album",
            "artists": a.get("artists") or fallback_artists,
        })
        if s:
            key = s.browse_id or s.title.lower()
            if key not in seen_albums:
                seen_albums.add(key)
                albums.append(s)

    singles: List[PlayerShelfItem] = []
    seen_singles: set = set()
    for a in raw_singles:
        s = _normalize_shelf_item({
            **a,
            "resultType": "album",
            "artists": a.get("artists") or fallback_artists,
        })
        if s:
            key = s.browse_id or s.title.lower()
            if key not in seen_singles:
                seen_singles.add(key)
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
        _lru_put(_ARTIST_CACHE, channel_id, (time.time(), detail), MAX_BROWSE_CACHE_ITEMS)
    return detail


def get_liked_tracks(limit: int = 100) -> List[PlayerTrackItem]:
    raw = YTMService.call_authed(lambda ytm: ytm.get_liked_songs(limit=limit))
    tracks: List[PlayerTrackItem] = []
    gen = YTMService._generation
    now = time.time()
    for t in raw.get("tracks", []):
        norm = _normalize_track(t)
        if norm:
            if not norm.like_status:
                norm.like_status = "LIKE"
            tracks.append(norm)
            with _FEED_LOCK:
                _lru_put(_RATING_CACHE, (norm.video_id, gen), (now, norm.like_status), 512)
    return tracks


def get_track_like_status(video_id: str) -> Optional[str]:
    if not video_id or YTMService.get_client() is None:
        return None
    gen = YTMService._generation
    cache_key = (video_id, gen)
    with _FEED_LOCK:
        cached = _RATING_CACHE.get(cache_key)
        if cached and (time.time() - cached[0]) < RATING_CACHE_TTL_SECONDS:
            _RATING_CACHE.move_to_end(cache_key)
            return cached[1]
    try:
        wp = YTMService.call_authed(lambda ytm: ytm.get_watch_playlist(videoId=video_id, limit=1))
        tracks = wp.get("tracks", []) if isinstance(wp, dict) else []
        match = next((t for t in tracks if t.get("videoId") == video_id), None)
        if match is None and tracks:
            match = tracks[0]
        status = _extract_like_status(match) if isinstance(match, dict) else None
        with _FEED_LOCK:
            _lru_put(_RATING_CACHE, cache_key, (time.time(), status), 512)
        return status
    except Exception:
        return None


def update_cached_track_rating(video_id: str, rating: str) -> None:
    gen = YTMService._generation
    with _FEED_LOCK:
        _lru_put(_RATING_CACHE, (video_id, gen), (time.time(), rating), 512)
        lm_keys = [k for k in list(_PLAYLIST_CACHE.keys()) if k[0] == "LM"]
        for k in lm_keys:
            _PLAYLIST_CACHE.pop(k, None)


def _cache_formats_from_info(video_id: str, info: Dict[str, Any], expires_at: float) -> List[int]:
    """Opportunistically cache both audio-only and H.264 MP4 video formats from one yt-dlp extract."""
    formats = [f for f in (info.get("formats") or []) if isinstance(f, dict)]
    base_headers = info.get("http_headers") or {}

    avail_heights = sorted(
        {
            int(f["height"])
            for f in formats
            if f.get("vcodec") not in (None, "none")
            and str(f.get("protocol", "")).startswith("http")
            and isinstance(f.get("height"), (int, float))
            and int(f["height"]) in (360, 480, 720, 1080)
        }
    )

    for f in formats:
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
            existing = _VIDEO_CACHE.get(key)
            if not existing or existing["expires_at"] <= time.time():
                flen = f.get("filesize") or f.get("filesize_approx")
                _lru_put(
                    _VIDEO_CACHE,
                    key,
                    {
                        "url": furl,
                        "headers": f.get("http_headers") or base_headers,
                        "content_type": "video/mp4",
                        "content_length": int(flen) if flen else None,
                        "ext": "mp4",
                        "height": int(fh),
                        "available_qualities": avail_heights,
                        "expires_at": expires_at,
                    },
                    MAX_STREAM_CACHE_ITEMS,
                )

    # Also cache the best direct HTTP audio-only format so switching to Video mode or playing
    # an MV's audio doesn't trigger a second 7-15s yt-dlp extraction.
    existing_audio = _STREAM_CACHE.get(video_id)
    if not existing_audio or existing_audio["expires_at"] <= time.time():
        audio_candidates = [
            f
            for f in formats
            if f.get("url")
            and f.get("acodec") not in (None, "none")
            and f.get("vcodec") in (None, "none")
            and str(f.get("protocol") or "").startswith("http")
        ]
        if audio_candidates:
            def _audio_rank(f: Dict[str, Any]):
                ext = f.get("ext") or ""
                pref = 2 if ext == "m4a" else (1 if ext == "webm" else 0)
                abr = float(f.get("abr") or f.get("tbr") or 0)
                return (pref, abr)

            best_a = max(audio_candidates, key=_audio_rank)
            a_ext = best_a.get("ext") or "m4a"
            a_mime = "audio/mp4" if a_ext == "m4a" else ("audio/webm" if a_ext == "webm" else "audio/mpeg")
            a_len = best_a.get("filesize") or best_a.get("filesize_approx")
            _lru_put(
                _STREAM_CACHE,
                video_id,
                {
                    "url": best_a["url"],
                    "headers": best_a.get("http_headers") or base_headers,
                    "content_type": a_mime,
                    "content_length": int(a_len) if a_len else None,
                    "ext": a_ext,
                    "expires_at": expires_at,
                },
                MAX_STREAM_CACHE_ITEMS,
            )

    return avail_heights


def _extract_ytdlp_stream_sync(video_id: str, exclude_fast: bool = False) -> Dict[str, Any]:
    # Use www.youtube.com with the web client: tv_downgraded consistently 403s audio without PO tokens.
    url = f"https://www.youtube.com/watch?v={video_id}"
    info = _ytdlp_extract(
        url,
        "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
        exclude_fast=exclude_fast,
        prefer_web=True,
    )
    stream_url = info.get("url")
    if not stream_url:
        raise StreamUnavailableError("No audio stream URL extracted.", "youtube_format")
    ext = info.get("ext") or "m4a"
    content_type = "audio/mp4" if ext in ("m4a", "mp4") else ("audio/webm" if ext == "webm" else "audio/mpeg")
    content_length = info.get("filesize") or info.get("filesize_approx")
    expires_at = time.time() + STREAM_CACHE_TTL_SECONDS
    _cache_formats_from_info(video_id, info, expires_at)
    return {
        "url": stream_url,
        "headers": info.get("http_headers") or {},
        "content_type": content_type,
        "content_length": int(content_length) if content_length else None,
        "ext": ext,
        "expires_at": expires_at,
    }


async def resolve_stream_info(
    video_id: str,
    force_refresh: bool = False,
    exclude_fast: bool = False,
) -> Dict[str, Any]:
    now = time.time()
    if not force_refresh:
        cached = _STREAM_CACHE.get(video_id)
        if cached and cached["expires_at"] > now:
            _STREAM_CACHE.move_to_end(video_id)
            return cached
        with _STREAM_ERROR_LOCK:
            recent = _STREAM_ERRORS.get(video_id)
        if recent and (now - float(recent.get("ts") or 0)) < _STREAM_ERROR_RETRY_SECONDS:
            raise StreamUnavailableError(recent["message"], recent["code"])

    lock = _STREAM_LOCKS.setdefault(video_id, asyncio.Lock())
    async with lock:
        if not force_refresh:
            cached = _STREAM_CACHE.get(video_id)
            if cached and cached["expires_at"] > time.time():
                _STREAM_CACHE.move_to_end(video_id)
                return cached
        try:
            info = await asyncio.to_thread(_extract_ytdlp_stream_sync, video_id, exclude_fast)
        except StreamUnavailableError as exc:
            record_stream_error(video_id, exc)
            raise
        clear_stream_error(video_id)
        _lru_put(_STREAM_CACHE, video_id, info, MAX_STREAM_CACHE_ITEMS)
        return info


def invalidate_stream_cache(video_id: str):
    _STREAM_CACHE.pop(video_id, None)


def _normalize_video_quality(quality: int) -> int:
    for q in (360, 480, 720, 1080):
        if quality <= q:
            return q
    return 1080


def _extract_ytdlp_video_sync(
    video_id: str, quality: int = 720, exclude_fast: bool = False
) -> Dict[str, Any]:
    q = _normalize_video_quality(quality)
    fmt = (
        f"bestvideo[ext=mp4][vcodec^=avc1][height<={q}][protocol^=http]/"
        f"bestvideo[ext=mp4][height<={q}][protocol^=http]/"
        f"bestvideo[height<={q}][protocol^=http]/"
        f"best[ext=mp4][height<={q}][protocol^=http]/"
        f"best[height<={q}]/best"
    )
    url = f"https://www.youtube.com/watch?v={video_id}"
    info = _ytdlp_extract(url, fmt, exclude_fast=exclude_fast)
    stream_url = info.get("url")
    if not stream_url:
        raise StreamUnavailableError("No video stream URL extracted.", "youtube_format")
    ext = info.get("ext") or "mp4"
    content_type = "video/mp4" if ext == "mp4" else ("video/webm" if ext == "webm" else "video/mp4")
    content_length = info.get("filesize") or info.get("filesize_approx")
    height = info.get("height") or q

    expires_at = time.time() + STREAM_CACHE_TTL_SECONDS
    avail_heights = _cache_formats_from_info(video_id, info, expires_at)

    return {
        "url": stream_url,
        "headers": info.get("http_headers") or {},
        "content_type": content_type,
        "content_length": int(content_length) if content_length else None,
        "ext": ext,
        "height": int(height) if height else q,
        "available_qualities": avail_heights,
        "expires_at": expires_at,
    }


async def resolve_video_info(
    video_id: str,
    quality: int = 720,
    force_refresh: bool = False,
    exclude_fast: bool = False,
) -> Dict[str, Any]:
    q = _normalize_video_quality(quality)
    key = (video_id, q)
    now = time.time()
    if not force_refresh:
        cached = _VIDEO_CACHE.get(key)
        if cached and cached["expires_at"] > now:
            _VIDEO_CACHE.move_to_end(key)
            return cached

    lock = _VIDEO_LOCKS.setdefault(key, asyncio.Lock())
    async with lock:
        if not force_refresh:
            cached = _VIDEO_CACHE.get(key)
            if cached and cached["expires_at"] > time.time():
                _VIDEO_CACHE.move_to_end(key)
                return cached
        info = await asyncio.to_thread(_extract_ytdlp_video_sync, video_id, q, exclude_fast)
        _lru_put(_VIDEO_CACHE, key, info, MAX_STREAM_CACHE_ITEMS)
        return info


def invalidate_video_cache(video_id: str, quality: Optional[int] = None):
    if quality is not None:
        _VIDEO_CACHE.pop((video_id, _normalize_video_quality(quality)), None)
    else:
        for k in [k for k in _VIDEO_CACHE if k[0] == video_id]:
            _VIDEO_CACHE.pop(k, None)


_MV_PRIMARY_ARTIST_SPLIT_RE = re.compile(
    r"\s*(?:,|&|\bx\b|\bfeat\.?\b|\bft\.?\b|\band\b)\s*", re.IGNORECASE
)
_MV_TITLE_NOISE_RE = re.compile(
    r"\s*[\(\[](?:feat\.?|ft\.?|with|official\s*audio|audio|explicit|clean|remaster(?:ed)?|deluxe)[^\)\]]*[\)\]]",
    re.IGNORECASE,
)
_MV_DISQUALIFY_TERM_RE = re.compile(
    r"\b(?:lyric|lyrics|letra|tradu[çc][ãa]o|legendado|sub\s*espa[ñn]ol|official\s*audio|audio\s*only|audio|"
    r"slowed|reverb|sped\s*up|nightcore|remix|instrumental|karaoke|mashup|reaction|cover|acoustic|piano|"
    r"8d|16d|short\s*film|teaser|trailer|behind\s*the\s*scenes|live\s+at|live\s+on|live\s+from|live\s+in|"
    r"tiny\s*desk|concert|tour|visualizer)\b",
    re.IGNORECASE,
)
_MV_OFFICIAL_BOOST_RE = re.compile(
    r"(?:official\s*(?:music\s*)?video|\[\s*music\s*video\s*\]|\(\s*music\s*video\s*\))",
    re.IGNORECASE,
)
_MV_TRUSTED_LABEL_RE = re.compile(
    r"(?:vevo|t-series|zee\s*music|sony\s*music|yrf|yash\s*raj|saregama|tips\s*official|coke\s*studio|"
    r"speed\s*records|white\s*hill|jass\s*records|geet\s*mp3|atlantic|republic|interscope|columbia|warner)",
    re.IGNORECASE,
)


def _norm_mv_text(text: Optional[str]) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"[^\w\s]", " ", text.lower())
    return " ".join(cleaned.split())


def _parse_mv_views(views_raw: Any) -> float:
    if isinstance(views_raw, (int, float)):
        return float(views_raw)
    if not isinstance(views_raw, str):
        return 0.0
    m = re.search(r"([\d.]+)\s*([kmb])?", views_raw.strip(), re.IGNORECASE)
    if not m:
        return 0.0
    val = float(m.group(1))
    suffix = (m.group(2) or "").lower()
    if suffix == "b":
        return val * 1_000_000_000
    if suffix == "m":
        return val * 1_000_000
    if suffix == "k":
        return val * 1_000
    return val


def _has_disqualifying_mv_term(cand_title: str, track_title_lower: str) -> bool:
    for m in _MV_DISQUALIFY_TERM_RE.finditer(cand_title):
        term = m.group(0).lower().strip()
        if term not in track_title_lower:
            return True
    return False


def _mv_title_matches(clean_title: str, cand_title: str) -> bool:
    base_words = [w for w in _norm_mv_text(clean_title).split() if len(w) > 1 or w.isdigit()]
    if not base_words:
        base_words = _norm_mv_text(clean_title).split()
    if not base_words:
        return False
    cand_norm = _norm_mv_text(cand_title)
    cand_words = set(cand_norm.split())
    matched = sum(1 for w in base_words if w in cand_words)
    return matched == len(base_words) or (len(base_words) >= 3 and matched >= len(base_words) - 1)


def _mv_artist_matches(
    primary_artist: str,
    ytm_artists: List[str],
    song_author: Optional[str],
    oembed_author: Optional[str],
    oembed_title: Optional[str],
) -> Tuple[bool, int]:
    norm_primary = _norm_mv_text(primary_artist).replace(" ", "")
    if not norm_primary or norm_primary == "unknownartist":
        return False, 0

    all_authors = [*ytm_artists]
    if song_author:
        all_authors.append(song_author)
    if oembed_author:
        all_authors.append(oembed_author)

    for auth in all_authors:
        na = _norm_mv_text(auth).replace(" ", "").replace("vevo", "").replace("topic", "")
        if not na:
            continue
        if norm_primary in na or na in norm_primary:
            bonus = 15 if (oembed_author and "vevo" in oembed_author.lower()) or _norm_mv_text(auth) == _norm_mv_text(primary_artist) else 8
            return True, bonus

    # Trusted label / Coke Studio / film channels when title or YTM artist credits match
    if oembed_author and _MV_TRUSTED_LABEL_RE.search(oembed_author):
        if norm_primary in _norm_mv_text(oembed_title or "").replace(" ", ""):
            return True, 10
        for ya in ytm_artists:
            na = _norm_mv_text(ya).replace(" ", "")
            if na and (norm_primary in na or na in norm_primary):
                return True, 10

    return False, 0


async def _fetch_youtube_oembed(client: httpx.AsyncClient, video_id: str) -> Dict[str, Any]:
    try:
        resp = await client.get(
            "https://www.youtube.com/oembed",
            params={"url": f"https://www.youtube.com/watch?v={video_id}", "format": "json"},
        )
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _fetch_song_details_sync(video_id: str) -> Dict[str, Any]:
    try:
        ytm = _get_ytm(require_auth=False)
        data = ytm.get_song(video_id)
        if isinstance(data, dict):
            return data.get("videoDetails") or {}
    except Exception:
        pass
    return {}


def _search_mv_candidates_sync(primary_artist: str, clean_title: str) -> List[Dict[str, Any]]:
    ytm = _get_ytm(require_auth=False)
    queries = [
        (f"{primary_artist} {clean_title} Official Video", "videos", 6),
        (f"{primary_artist} {clean_title}", "videos", 6),
    ]

    def _run_q(args: Tuple[str, str, int]) -> List[Dict[str, Any]]:
        q, filt, lim = args
        try:
            return ytm.search(q, filter=filt, limit=lim) or []
        except Exception:
            return []

    batches = list(_YTM_EXECUTOR.map(_run_q, queries))
    seen: set[str] = set()
    candidates: List[Dict[str, Any]] = []
    for raw in batches:
        for item in raw:
            if not isinstance(item, dict):
                continue
            vid = item.get("videoId")
            if vid and vid not in seen:
                seen.add(vid)
                candidates.append(item)
    return candidates


def _search_studio_song_counterpart_sync(
    primary_artist: str,
    clean_title: str,
    exclude_video_id: str,
) -> Optional[Dict[str, Any]]:
    if not clean_title or not primary_artist or primary_artist.lower() == "unknown artist":
        return None
    try:
        ytm = _get_ytm(require_auth=False)
        results = ytm.search(f"{primary_artist} {clean_title}", filter="songs", limit=6) or []
    except Exception:
        return None

    track_title_lower = clean_title.lower()
    norm_p = _norm_mv_text(primary_artist).replace(" ", "")
    for item in results:
        if not isinstance(item, dict):
            continue
        cand_vid = item.get("videoId")
        cand_title = item.get("title") or ""
        if not cand_vid or cand_vid == exclude_video_id:
            continue
        if _has_disqualifying_mv_term(cand_title, track_title_lower):
            continue
        if not _mv_title_matches(clean_title, cand_title):
            continue
        cand_artists = [
            a.get("name", "")
            for a in (item.get("artists") or [])
            if isinstance(a, dict) and a.get("name")
        ]
        if cand_artists:
            artist_hit = any(
                norm_p in _norm_mv_text(ca).replace(" ", "")
                or _norm_mv_text(ca).replace(" ", "") in norm_p
                for ca in cand_artists
            )
            if not artist_hit:
                continue
        dur_sec = item.get("duration_seconds")
        if dur_sec is None and item.get("duration"):
            dur_sec = _parse_duration_text(item.get("duration"))
        return {"video_id": cand_vid, "duration_seconds": dur_sec}
    return None


async def resolve_official_music_video(
    video_id: str,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration_seconds: Optional[int] = None,
) -> PlayerMusicVideoResponse:
    now = time.time()
    cached = _MV_CACHE.get(video_id)
    if cached is not None:
        ts, payload = cached
        ttl = MV_HIT_TTL_SECONDS if payload.available else MV_MISS_TTL_SECONDS
        if (now - ts) < ttl:
            _MV_CACHE.move_to_end(video_id)
            return payload

    lock = _MV_LOCKS.setdefault(video_id, asyncio.Lock())
    async with lock:
        cached = _MV_CACHE.get(video_id)
        if cached is not None:
            ts, payload = cached
            ttl = MV_HIT_TTL_SECONDS if payload.available else MV_MISS_TTL_SECONDS
            if (time.time() - ts) < ttl:
                _MV_CACHE.move_to_end(video_id)
                return payload

        base_details = await asyncio.to_thread(_fetch_song_details_sync, video_id)
        base_mvt = base_details.get("musicVideoType")
        eff_title = title or base_details.get("title") or ""
        eff_artist = artist or base_details.get("author") or ""
        eff_dur = duration_seconds
        if not eff_dur and base_details.get("lengthSeconds"):
            try:
                eff_dur = int(base_details["lengthSeconds"])
            except (TypeError, ValueError):
                eff_dur = None

        clean_title = _MV_TITLE_NOISE_RE.sub("", clean_track_title(eff_title) or eff_title).strip()
        track_title_lower = clean_title.lower()
        cleaned_artist = clean_artist_name(eff_artist)
        artist_parts = [p.strip() for p in _MV_PRIMARY_ARTIST_SPLIT_RE.split(cleaned_artist) if p.strip()]
        primary_artist = artist_parts[0] if artist_parts else cleaned_artist

        async with httpx.AsyncClient(timeout=httpx.Timeout(4.0, connect=2.5), follow_redirects=True) as client:
            # If the playing track itself is already an OMV video (e.g., played from Videos search or Takeout history),
            # verify via oEmbed and also find a studio audio counterpart for song mode and lyric alignment.
            if base_mvt == "MUSIC_VIDEO_TYPE_OMV":
                oe = await _fetch_youtube_oembed(client, video_id)
                oe_title = oe.get("title") or eff_title
                if not _has_disqualifying_mv_term(oe_title, track_title_lower):
                    studio = await asyncio.to_thread(
                        _search_studio_song_counterpart_sync,
                        primary_artist,
                        clean_title,
                        video_id,
                    )
                    res = PlayerMusicVideoResponse(
                        video_id=video_id,
                        available=True,
                        music_video_id=video_id,
                        audio_video_id=studio["video_id"] if studio else None,
                        title=oe_title,
                        artist=oe.get("author_name") or eff_artist,
                        duration_seconds=eff_dur,
                        audio_duration_seconds=studio.get("duration_seconds") if studio else None,
                    )
                    _lru_put(_MV_CACHE, video_id, (time.time(), res), MAX_STREAM_CACHE_ITEMS)
                    return res

            if not clean_title or not primary_artist or primary_artist.lower() == "unknown artist":
                res = PlayerMusicVideoResponse(video_id=video_id, available=False)
                _lru_put(_MV_CACHE, video_id, (time.time(), res), MAX_STREAM_CACHE_ITEMS)
                return res

            raw_candidates = await asyncio.to_thread(_search_mv_candidates_sync, primary_artist, clean_title)

            # Fast pre-filter before calling get_song/oembed
            shortlist: List[Dict[str, Any]] = []
            for item in raw_candidates:
                cand_vid = item.get("videoId")
                cand_title = item.get("title") or ""
                if not cand_vid or cand_vid == video_id:
                    continue
                if _has_disqualifying_mv_term(cand_title, track_title_lower):
                    continue
                if not _mv_title_matches(clean_title, cand_title):
                    continue
                cand_artists = [
                    a.get("name", "")
                    for a in (item.get("artists") or [])
                    if isinstance(a, dict) and a.get("name")
                ]
                if cand_artists:
                    norm_p = _norm_mv_text(primary_artist).replace(" ", "")
                    artist_hit = any(
                        norm_p in _norm_mv_text(ca).replace(" ", "")
                        or _norm_mv_text(ca).replace(" ", "") in norm_p
                        for ca in cand_artists
                    )
                    if not artist_hit:
                        continue
                shortlist.append(item)

            shortlist.sort(
                key=lambda it: (
                    1 if _MV_OFFICIAL_BOOST_RE.search(it.get("title") or "") else 0,
                    _parse_mv_views(it.get("views")),
                ),
                reverse=True,
            )
            shortlist = shortlist[:4]

            if not shortlist:
                res = PlayerMusicVideoResponse(video_id=video_id, available=False)
                _lru_put(_MV_CACHE, video_id, (time.time(), res), MAX_STREAM_CACHE_ITEMS)
                return res

            details_tasks = [asyncio.to_thread(_fetch_song_details_sync, c["videoId"]) for c in shortlist]
            oembed_tasks = [_fetch_youtube_oembed(client, c["videoId"]) for c in shortlist]
            details_list = await asyncio.gather(*details_tasks, return_exceptions=True)
            oembed_list = await asyncio.gather(*oembed_tasks, return_exceptions=True)

        best_score = -1.0
        best_res: Optional[PlayerMusicVideoResponse] = None

        for item, det, oe in zip(shortlist, details_list, oembed_list):
            if not isinstance(det, dict) or not isinstance(oe, dict):
                continue
            cand_vid = item["videoId"]
            if det.get("musicVideoType") != "MUSIC_VIDEO_TYPE_OMV":
                continue

            oe_title = oe.get("title") or item.get("title") or ""
            oe_author = oe.get("author_name")
            if _has_disqualifying_mv_term(oe_title, track_title_lower):
                continue
            if not _mv_title_matches(clean_title, oe_title) and not _mv_title_matches(clean_title, item.get("title") or ""):
                continue

            cand_dur: Optional[int] = None
            if det.get("lengthSeconds"):
                try:
                    cand_dur = int(det["lengthSeconds"])
                except (TypeError, ValueError):
                    cand_dur = None
            if cand_dur is None and item.get("duration"):
                cand_dur = _parse_duration_text(item.get("duration"))

            if eff_dur and eff_dur > 0 and cand_dur and cand_dur > 0:
                min_dur = max(45, int(eff_dur * 0.65))
                max_dur = min(600, max(int(eff_dur * 2.25), eff_dur + 120))
                if cand_dur < min_dur or cand_dur > max_dur:
                    continue

            cand_artists = [
                a.get("name", "")
                for a in (item.get("artists") or [])
                if isinstance(a, dict) and a.get("name")
            ]
            ok_artist, artist_bonus = _mv_artist_matches(
                primary_artist, cand_artists, det.get("author"), oe_author, oe_title
            )
            if not ok_artist:
                continue

            views = _parse_mv_views(det.get("viewCount") or item.get("views"))
            score = float(artist_bonus)
            if _MV_OFFICIAL_BOOST_RE.search(oe_title):
                score += 50.0
            if views > 0:
                score += min(35.0, math.log10(max(views, 10.0)) * 3.5)

            if score > best_score:
                best_score = score
                best_res = PlayerMusicVideoResponse(
                    video_id=video_id,
                    available=True,
                    music_video_id=cand_vid,
                    title=oe_title,
                    artist=oe_author or det.get("author") or primary_artist,
                    duration_seconds=cand_dur,
                )

        final_res = best_res or PlayerMusicVideoResponse(video_id=video_id, available=False)
        _lru_put(_MV_CACHE, video_id, (time.time(), final_res), MAX_STREAM_CACHE_ITEMS)
        return final_res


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
    invalidate_quick_picks_cache()
    return True, f"Logged '{track_clean}' to moosik.db"
