import asyncio
import logging
import re
import time
from collections import OrderedDict
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin

import httpx

from ..models import PlayerAnimatedArtworkResponse
from ..normalizer.cleaner import clean_artist_name, clean_track_title

logger = logging.getLogger("moosik.animated_artwork")

ARTWORK_API_BASE = "https://artwork.boidu.dev"
HIT_TTL_SECONDS = 6 * 3600  # 6 hours for resolved CDN video URLs
MISS_TTL_SECONDS = 15 * 60  # 15 minutes for definitive misses
ERROR_TTL_SECONDS = 60  # 1 minute backoff on upstream 429/502/503
MAX_CACHE_ITEMS = 512

_CACHE: "OrderedDict[Tuple[Any, ...], Tuple[float, float, PlayerAnimatedArtworkResponse]]" = OrderedDict()
_IN_FLIGHT: Dict[Tuple[Any, ...], asyncio.Task[PlayerAnimatedArtworkResponse]] = {}
_HTTP_CLIENT: Optional[httpx.AsyncClient] = None
_HTTP_CLIENT_LOOP: Optional[asyncio.AbstractEventLoop] = None

_STREAM_CODEC_RE = re.compile(r'CODECS="([^"]+)"')
_STREAM_RES_RE = re.compile(r"RESOLUTION=(\d+)x(\d+)")
_STREAM_BW_RE = re.compile(r"(?:AVERAGE-BANDWIDTH|BANDWIDTH)=(\d+)")
_EXT_MAP_RE = re.compile(r'#EXT-X-MAP:[^\n]*URI="([^"]+)"')
_PRIMARY_ARTIST_SPLIT_RE = re.compile(r"\s*(?:,|&|\bx\b|\bfeat\.?\b|\bft\.?\b|\band\b)\s*", re.IGNORECASE)


def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT, _HTTP_CLIENT_LOOP
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None

    if (
        _HTTP_CLIENT is None
        or _HTTP_CLIENT.is_closed
        or (_HTTP_CLIENT_LOOP is not None and _HTTP_CLIENT_LOOP is not current_loop)
    ):
        _HTTP_CLIENT = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=16, max_keepalive_connections=12),
            timeout=httpx.Timeout(10.0, connect=4.0),
            follow_redirects=True,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                ),
                "Accept": "application/json, application/vnd.apple.mpegurl, text/plain, */*",
            },
        )
        _HTTP_CLIENT_LOOP = current_loop
    return _HTTP_CLIENT


async def close_animated_artwork_client() -> None:
    global _HTTP_CLIENT, _HTTP_CLIENT_LOOP
    if _HTTP_CLIENT is not None and not _HTTP_CLIENT.is_closed:
        await _HTTP_CLIENT.aclose()
    _HTTP_CLIENT = None
    _HTTP_CLIENT_LOOP = None


def _normalize_primary_artist(raw_artist: str) -> str:
    cleaned = clean_artist_name(raw_artist)
    parts = [p.strip() for p in _PRIMARY_ARTIST_SPLIT_RE.split(cleaned) if p.strip()]
    return parts[0] if parts else cleaned


def _normalize_album(raw_album: Optional[str]) -> Optional[str]:
    if not raw_album:
        return None
    cleaned = " ".join(raw_album.split()).strip()
    return cleaned or None


def _pick_h264_variant_url(master_m3u8: str, master_url: str) -> Optional[str]:
    lines = [line.strip() for line in master_m3u8.splitlines() if line.strip()]
    candidates: List[Tuple[int, int, int, str]] = []

    for idx, line in enumerate(lines):
        if not line.startswith("#EXT-X-STREAM-INF:") or idx + 1 >= len(lines):
            continue
        uri = lines[idx + 1]
        if uri.startswith("#"):
            continue
        codec_match = _STREAM_CODEC_RE.search(line)
        codecs = (codec_match.group(1) if codec_match else "").lower()
        if "avc1" not in codecs:
            continue

        res_match = _STREAM_RES_RE.search(line)
        width = int(res_match.group(1)) if res_match else 0
        height = int(res_match.group(2)) if res_match else 0
        if width <= 0 or height <= 0:
            continue

        bw_match = _STREAM_BW_RE.search(line)
        bandwidth = int(bw_match.group(1)) if bw_match else 0
        is_square = 1 if abs(width - height) <= 16 else 0

        # Sweet spot: square H.264 720-1080px (~3-9 MB) loads quickly and stays razor-sharp
        if 720 <= width <= 1080:
            tier = 0
            # Prefer ~960-1080px over 768px while avoiding huge 12Mbps masters
            dist = abs(960 - width)
        elif width > 1080:
            tier = 1
            dist = width - 1080
        else:
            tier = 2
            dist = 720 - width

        candidates.append((1 - is_square, tier, dist, f"{bandwidth:010d}|{urljoin(master_url, uri)}"))

    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
    return candidates[0][3].split("|", 1)[1]


async def _resolve_hls_mp4_url(client: httpx.AsyncClient, master_url: str) -> Optional[str]:
    try:
        master_resp = await client.get(master_url)
        if master_resp.status_code != 200 or not master_resp.text:
            return None

        variant_url = _pick_h264_variant_url(master_resp.text, master_url)
        if not variant_url:
            return None

        variant_resp = await client.get(variant_url)
        if variant_resp.status_code != 200 or not variant_resp.text:
            return None

        map_match = _EXT_MAP_RE.search(variant_resp.text)
        if not map_match:
            return None

        mp4_url = urljoin(variant_url, map_match.group(1).strip())
        if mp4_url.startswith("https://") and ".mp4" in mp4_url:
            return mp4_url
        return None
    except Exception as e:
        logger.debug(f"Apple HLS MP4 resolution skipped: {e}")
        return None


async def _fetch_apple_artwork(
    client: httpx.AsyncClient,
    params: Dict[str, Any],
) -> Tuple[Optional[Dict[str, Any]], bool]:
    """Return (payload, had_transient_error)."""
    try:
        resp = await client.get(f"{ARTWORK_API_BASE}/", params=params)
        if resp.status_code in (429, 502, 503):
            return None, True
        if resp.status_code != 200:
            return None, False
        data = resp.json()
        if not isinstance(data, dict) or data.get("error"):
            return None, False
        return data, False
    except Exception as e:
        logger.debug(f"Apple artwork lookup failed: {e}")
        return None, True


async def _fetch_spotify_canvas(
    client: httpx.AsyncClient,
    params: Dict[str, Any],
) -> Tuple[Optional[str], bool]:
    """Return (video_url, had_transient_error)."""
    try:
        resp = await client.get(f"{ARTWORK_API_BASE}/canvas", params=params)
        if resp.status_code in (429, 502, 503):
            return None, True
        if resp.status_code != 200:
            return None, False
        data = resp.json()
        if not isinstance(data, dict):
            return None, False
        video_url = data.get("videoUrl")
        if isinstance(video_url, str) and video_url.startswith("https://"):
            return video_url, False
        return None, False
    except Exception as e:
        logger.debug(f"Spotify canvas lookup failed: {e}")
        return None, True


async def _lookup_animated_artwork(
    video_id: str,
    title: str,
    artist: str,
    album: Optional[str],
    duration_seconds: Optional[int],
) -> Tuple[PlayerAnimatedArtworkResponse, float]:
    client = _get_http_client()
    base_params: Dict[str, Any] = {"s": title, "a": artist}
    if album:
        base_params["al"] = album
    if duration_seconds and duration_seconds > 0:
        base_params["d"] = int(duration_seconds)

    (am_data, am_err), (canvas_url, sp_err) = await asyncio.gather(
        _fetch_apple_artwork(client, base_params),
        _fetch_spotify_canvas(client, base_params),
    )

    # Retry without album if YTM album title (e.g. Deluxe/Remaster) caused a strict miss
    if not am_data and not canvas_url and album and not (am_err and sp_err):
        fallback_params: Dict[str, Any] = {"s": title, "a": artist}
        if duration_seconds and duration_seconds > 0:
            fallback_params["d"] = int(duration_seconds)
        (am_data, am_err2), (canvas_url, sp_err2) = await asyncio.gather(
            _fetch_apple_artwork(client, fallback_params),
            _fetch_spotify_canvas(client, fallback_params),
        )
        am_err = am_err or am_err2
        sp_err = sp_err or sp_err2

    static_url: Optional[str] = None
    am_hls: Optional[str] = None
    am_raw_mp4: Optional[str] = None
    if isinstance(am_data, dict):
        raw_static = am_data.get("static")
        if isinstance(raw_static, str) and raw_static.startswith("https://"):
            static_url = raw_static
        raw_hls = am_data.get("animated")
        if isinstance(raw_hls, str) and raw_hls.startswith("https://"):
            am_hls = raw_hls
        raw_mp4 = am_data.get("videoUrl")
        if isinstance(raw_mp4, str) and raw_mp4.startswith("https://"):
            am_raw_mp4 = raw_mp4

    if am_hls or am_raw_mp4:
        h264_mp4 = await _resolve_hls_mp4_url(client, am_hls) if am_hls else None
        primary_url = h264_mp4 or am_raw_mp4
        apple_fallback = am_raw_mp4 if h264_mp4 and am_raw_mp4 and h264_mp4 != am_raw_mp4 else None
        fallback_url = apple_fallback if apple_fallback else canvas_url
        return (
            PlayerAnimatedArtworkResponse(
                video_id=video_id,
                source="apple_music",
                aspect="square",
                video_url=primary_url,
                fallback_video_url=fallback_url,
                hls_url=am_hls,
                static_url=static_url,
                apple_video_url=primary_url,
                apple_fallback_url=apple_fallback,
                spotify_canvas_url=canvas_url,
            ),
            HIT_TTL_SECONDS,
        )

    if canvas_url:
        return (
            PlayerAnimatedArtworkResponse(
                video_id=video_id,
                source="spotify_canvas",
                aspect="portrait",
                video_url=canvas_url,
                fallback_video_url=None,
                hls_url=None,
                static_url=static_url,
                apple_video_url=None,
                apple_fallback_url=None,
                spotify_canvas_url=canvas_url,
            ),
            HIT_TTL_SECONDS,
        )

    ttl = ERROR_TTL_SECONDS if (am_err or sp_err) else MISS_TTL_SECONDS
    return (
        PlayerAnimatedArtworkResponse(
            video_id=video_id,
            source="none",
            aspect="square",
            video_url=None,
            fallback_video_url=None,
            hls_url=None,
            static_url=static_url,
            apple_video_url=None,
            apple_fallback_url=None,
            spotify_canvas_url=None,
        ),
        ttl,
    )


async def get_animated_artwork_for_track(
    video_id: str,
    title: str,
    artist: str,
    album: Optional[str] = None,
    duration_seconds: Optional[int] = None,
) -> PlayerAnimatedArtworkResponse:
    norm_title = clean_track_title(title) or title.strip()
    norm_artist = _normalize_primary_artist(artist)
    norm_album = _normalize_album(album)
    dur_key = int(duration_seconds) if duration_seconds and duration_seconds > 0 else 0

    if not norm_title or not norm_artist or norm_artist.lower() == "unknown artist":
        return PlayerAnimatedArtworkResponse(video_id=video_id, source="none")

    cache_key = (norm_title.lower(), norm_artist.lower(), (norm_album or "").lower(), dur_key)
    now = time.time()
    cached = _CACHE.get(cache_key)
    if cached is not None:
        ts, ttl, payload = cached
        if now - ts < ttl:
            _CACHE.move_to_end(cache_key)
            if payload.video_id != video_id:
                return payload.model_copy(update={"video_id": video_id})
            return payload
        _CACHE.pop(cache_key, None)

    async def _run() -> PlayerAnimatedArtworkResponse:
        result, ttl = await _lookup_animated_artwork(
            video_id=video_id,
            title=norm_title,
            artist=norm_artist,
            album=norm_album,
            duration_seconds=dur_key or None,
        )
        _CACHE[cache_key] = (time.time(), ttl, result)
        _CACHE.move_to_end(cache_key)
        while len(_CACHE) > MAX_CACHE_ITEMS:
            _CACHE.popitem(last=False)
        return result

    task = _IN_FLIGHT.get(cache_key)
    if task is None:
        task = asyncio.create_task(_run())
        _IN_FLIGHT[cache_key] = task

    try:
        res = await task
        if res.video_id != video_id:
            return res.model_copy(update={"video_id": video_id})
        return res
    finally:
        if _IN_FLIGHT.get(cache_key) is task and task.done():
            _IN_FLIGHT.pop(cache_key, None)
