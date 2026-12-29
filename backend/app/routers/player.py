import asyncio
import datetime
import logging
from typing import List, Optional

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import DEFAULT_TIMEZONE
from ..database import get_db
from ..services.genre_service import enrich_single_track_and_artist
from ..services.track_story import get_track_story
from ..models import (
    PlayerAlbumDetail,
    PlayerAnimatedArtworkResponse,
    PlayerArtistDetail,
    PlayerExploreResponse,
    PlayerHomeResponse,
    PlayerLikeRequest,
    PlayerLyricsResponse,
    PlayerLyricsTranslateRequest,
    PlayerLyricsTranslateResponse,
    PlayerMusicVideoOffsetResponse,
    PlayerMusicVideoResponse,
    PlayerPrefetchRequest,
    PlayerRelatedResponse,
    PlayerScrobbleRequest,
    PlayerScrobbleResponse,
    PlayerSearchResponse,
    PlayerShelfItem,
    PlayerTrackItem,
    PlayerWatchResponse,
    TrackBeatCache,
    YTMPlaylistDetail,
)
from ..services.animated_artwork import get_animated_artwork_for_track
from ..services.artwork_cache import get_cached_artwork, prewarm_artwork_urls
from ..services.lyrics_service import get_rich_lyrics_for_video, translate_lyrics_lines
from ..services.video_offset_service import compute_video_audio_offset_ms
from ..services.ytm_client import YTMService
from ..services.ytm_player import (
    StreamUnavailableError,
    get_browse_album,
    get_browse_artist,
    get_browse_playlist,
    get_explore_feed,
    get_recent_history,
    get_home_feed,
    get_last_stream_error,
    get_liked_tracks,
    get_mood_playlists,
    get_song_related_sections,
    get_track_like_status,
    get_watch_queue,
    invalidate_stream_cache,
    invalidate_video_cache,
    record_live_play,
    record_stream_error,
    resolve_official_music_video,
    resolve_stream_info,
    resolve_track_for_playback,
    resolve_video_info,
    search_music,
    update_cached_track_rating,
)

router = APIRouter(prefix="/api/player", tags=["player"])
logger = logging.getLogger("moosik.player_router")


@router.get("/artwork")
async def player_artwork(url: str = Query(..., min_length=8)):
    """Serve resized music artwork via local RAM+disk cache to avoid repeated CDN round-trips."""
    try:
        data, mime = await get_cached_artwork(url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.debug(f"Artwork proxy fetch failed for {url[:80]}: {e}")
        raise HTTPException(status_code=502, detail="Failed to fetch artwork")

    return Response(
        content=data,
        media_type=mime,
        headers={"Cache-Control": "public, max-age=2592000, immutable"},
    )


@router.get("/animated-artwork/{video_id}", response_model=PlayerAnimatedArtworkResponse)
async def player_animated_artwork(
    video_id: str,
    title: str = Query(..., min_length=1),
    artist: str = Query(..., min_length=1),
    album: Optional[str] = Query(None),
    duration: Optional[int] = Query(None),
):
    """Fetch looping animated album artwork (Apple Music) or Spotify Canvas via artwork.boidu.dev."""
    try:
        return await get_animated_artwork_for_track(
            video_id=video_id,
            title=title,
            artist=artist,
            album=album,
            duration_seconds=duration,
        )
    except Exception as e:
        logger.debug(f"Animated artwork lookup skipped for {video_id}: {e}")
        return PlayerAnimatedArtworkResponse(video_id=video_id, source="none")


@router.get("/music-video/{video_id}/offset", response_model=PlayerMusicVideoOffsetResponse)
async def player_music_video_offset(
    video_id: str,
    music_video_id: str = Query(...),
    duration: Optional[int] = Query(None),
    mv_duration: Optional[int] = Query(None),
):
    """Estimate the audio offset (ms) between a song and its official music video."""
    try:
        res = await compute_video_audio_offset_ms(
            song_id=video_id,
            music_video_id=music_video_id,
            song_duration_sec=duration,
            mv_duration_sec=mv_duration,
        )
        return PlayerMusicVideoOffsetResponse(**res)
    except Exception as e:
        logger.warning(f"Music video offset lookup failed for {video_id} -> {music_video_id}: {e}")
        return PlayerMusicVideoOffsetResponse(
            song_id=video_id,
            music_video_id=music_video_id,
            offset_ms=0,
            confidence=0.0,
            detected=False,
            mode="unknown",
            segments=[],
        )


@router.get("/music-video/{video_id}", response_model=PlayerMusicVideoResponse)
async def player_music_video(
    video_id: str,
    title: Optional[str] = Query(None),
    artist: Optional[str] = Query(None),
    duration: Optional[int] = Query(None),
):
    """Resolve an official MUSIC_VIDEO_TYPE_OMV counterpart for a track, returning available=False when absent."""
    try:
        return await resolve_official_music_video(
            video_id=video_id,
            title=title,
            artist=artist,
            duration_seconds=duration,
        )
    except Exception as e:
        logger.debug(f"Music video lookup skipped for {video_id}: {e}")
        return PlayerMusicVideoResponse(video_id=video_id, available=False)


@router.get("/home", response_model=PlayerHomeResponse)
def player_home(
    background_tasks: BackgroundTasks,
    fast: bool = Query(False),
    db: Session = Depends(get_db),
):
    try:
        home = get_home_feed(db, fast=fast)
        urls = [t.artwork_url for t in home.quick_picks[:12]]
        urls.extend(p.thumbnail_url for p in home.library_playlists[:12])
        for s in home.shelves[:3]:
            urls.extend(it.artwork_url for it in s.items[:6])
        if urls:
            background_tasks.add_task(prewarm_artwork_urls, urls, 36)
        return home
    except Exception as e:
        logger.error(f"Error building player home feed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/history", response_model=List[PlayerTrackItem])
def player_history(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    try:
        return get_recent_history(limit=limit, offset=offset)
    except Exception as e:
        logger.debug(f"Error loading player history: {e}")
        return []


@router.get("/explore", response_model=PlayerExploreResponse)
def player_explore(background_tasks: BackgroundTasks, country: str = Query("IN")):
    try:
        explore = get_explore_feed(country=country)
        urls = [t.artwork_url for t in explore.top_songs[:16]]
        urls.extend(a.artwork_url for a in explore.top_artists[:12])
        background_tasks.add_task(prewarm_artwork_urls, urls, 28)
        return explore
    except Exception as e:
        logger.error(f"Error loading explore feed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/mood/{params}", response_model=List[PlayerShelfItem])
def player_mood_playlists(params: str):
    try:
        return get_mood_playlists(params)
    except Exception as e:
        logger.error(f"Error loading mood playlists: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/search", response_model=PlayerSearchResponse)
def player_search(
    q: str = Query(..., min_length=1),
    filter: str = Query("all"),
    limit: int = Query(20, ge=1, le=50),
):
    try:
        return search_music(query=q.strip(), filter_type=filter, limit=limit)
    except Exception as e:
        logger.error(f"Search failed for '{q}': {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/resolve", response_model=PlayerTrackItem)
def player_resolve_track(
    artist: str = Query(..., min_length=1),
    track: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    resolved = resolve_track_for_playback(db, artist=artist.strip(), track=track.strip())
    if not resolved:
        raise HTTPException(status_code=404, detail=f"Could not resolve '{track}' by '{artist}' on YouTube Music.")
    return resolved


@router.get("/watch/{video_id}", response_model=PlayerWatchResponse)
def player_watch(video_id: str, limit: int = Query(25, ge=1, le=50)):
    try:
        return get_watch_queue(video_id, limit=limit)
    except Exception as e:
        logger.error(f"Failed to fetch watch playlist for {video_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/related/{video_id}", response_model=PlayerRelatedResponse)
def player_related(video_id: str):
    try:
        return get_song_related_sections(video_id)
    except Exception as e:
        logger.error(f"Failed to fetch related sections for {video_id}: {e}")
        return PlayerRelatedResponse(video_id=video_id, sections=[])


@router.get("/lyrics/{video_id}", response_model=PlayerLyricsResponse)
async def player_lyrics(
    video_id: str,
    browse_id: Optional[str] = Query(None),
    title: Optional[str] = Query(None),
    artist: Optional[str] = Query(None),
    duration: Optional[int] = Query(None),
    source: Optional[str] = Query(None),
):
    try:
        return await get_rich_lyrics_for_video(
            video_id=video_id,
            browse_id=browse_id,
            title=title,
            artist=artist,
            duration_seconds=duration,
            preferred_source=source,
        )
    except Exception as e:
        logger.error(f"Failed to fetch lyrics for {video_id}: {e}")
        return PlayerLyricsResponse(video_id=video_id, lyrics=None, has_timestamps=False, sync_type="none")


@router.post("/lyrics/translate", response_model=PlayerLyricsTranslateResponse)
async def player_lyrics_translate(req: PlayerLyricsTranslateRequest):
    try:
        data = await translate_lyrics_lines(
            lines=req.lines,
            target_lang=req.target_lang,
            romanize=req.romanize,
            source_lang=req.source_lang,
        )
        return PlayerLyricsTranslateResponse(**data)
    except Exception as e:
        logger.error(f"Lyrics translation failed: {e}")
        raise HTTPException(status_code=502, detail=f"Lyrics translation failed: {e}")


@router.get("/playlist/{playlist_id}", response_model=YTMPlaylistDetail)
def player_playlist_detail(
    playlist_id: str,
    background_tasks: BackgroundTasks,
    limit: int = Query(200, ge=1, le=8000),
):
    try:
        detail = get_browse_playlist(playlist_id, limit=limit)
        urls = [detail.thumbnail_url]
        urls.extend(t.thumbnail_url for t in (detail.tracks or [])[:30])
        background_tasks.add_task(prewarm_artwork_urls, urls, 31)
        return detail
    except Exception as e:
        logger.error(f"Failed to load playlist {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/album/{browse_id}", response_model=PlayerAlbumDetail)
def player_album_detail(browse_id: str):
    try:
        return get_browse_album(browse_id)
    except Exception as e:
        logger.error(f"Failed to load album {browse_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/artist/{channel_id}", response_model=PlayerArtistDetail)
def player_artist_detail(channel_id: str):
    try:
        return get_browse_artist(channel_id)
    except Exception as e:
        logger.error(f"Failed to load artist {channel_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/artist-library-songs", response_model=List[PlayerTrackItem])
def player_artist_library_songs(
    artist: str = Query(..., min_length=1),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Return songs by this artist from the user's own listening history (including collaborations)."""
    from sqlalchemy import desc, func
    from ..models import Stream, TrackMetadata
    from ..services.playground import (
        _backfill_missing_covers,
        _is_video_thumbnail_url,
        _split_individual_artists,
    )
    from ..services.metadata_helpers import make_track_meta_key

    target_low = artist.strip().lower()
    if not target_low:
        return []

    rows = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            Stream.album_clean,
            func.max(Stream.video_id).label("vid"),
            func.avg(Stream.duration_ms).label("avg_ms"),
            func.count(Stream.id).label("cnt"),
        )
        .filter(
            Stream.is_qualified_play == True,
            Stream.track_clean != "",
            Stream.artist_clean.ilike(f"%{artist.strip()}%"),
        )
        .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
        .order_by(desc("cnt"))
        .limit(max(limit * 3, 60))
        .all()
    )
    if not rows:
        return []

    metas = db.query(TrackMetadata).all()
    meta_map = {m.id: m for m in metas}
    picked: List[tuple] = []
    seen: set = set()
    for track_title, raw_artist, album, vid, avg_ms, _cnt in rows:
        parts = _split_individual_artists(raw_artist or "")
        if not any(p.lower() == target_low for p in parts):
            continue
        dedupe_key = (track_title or "").strip().lower()
        if not dedupe_key or dedupe_key in seen:
            continue
        meta = meta_map.get(make_track_meta_key(raw_artist or "", track_title or ""))
        resolved_vid = vid or (meta.ytm_video_id if meta else None)
        if not resolved_vid:
            continue
        seen.add(dedupe_key)
        picked.append((track_title, raw_artist, album, resolved_vid, avg_ms, parts))
        if len(picked) >= limit:
            break

    cover_pairs = [(raw_artist or artist, track_title) for track_title, raw_artist, *_ in picked]
    fetched_covers = _backfill_missing_covers(db, meta_map, cover_pairs, max_lookups=16)

    out: List[PlayerTrackItem] = []
    for track_title, raw_artist, album, resolved_vid, avg_ms, parts in picked:
        key = make_track_meta_key(raw_artist or "", track_title or "")
        meta = meta_map.get(key)
        art = fetched_covers.get(key) or (meta.artwork_url if meta else None)
        if art and _is_video_thumbnail_url(art):
            art = None
        dur_sec = int((avg_ms or 0) / 1000) if avg_ms else None
        dur_txt = f"{dur_sec // 60}:{dur_sec % 60:02d}" if dur_sec and dur_sec > 0 else None
        out.append(
            PlayerTrackItem(
                video_id=resolved_vid,
                title=track_title,
                artist=raw_artist or artist,
                album=album or (meta.album_name if meta else None),
                duration_seconds=dur_sec,
                duration_text=dur_txt,
                artwork_url=art,
                artists=[{"name": p, "id": None} for p in parts],
                is_explicit=False,
                source="library",
            )
        )
    return out


@router.get("/liked", response_model=List[PlayerTrackItem])
def player_liked_songs(limit: int = Query(100, ge=1, le=1000)):
    try:
        return get_liked_tracks(limit=limit)
    except Exception as e:
        logger.error(f"Failed to load liked songs: {e}")
        raise HTTPException(status_code=401, detail=str(e))


@router.get("/rating/{video_id}")
def player_track_rating(video_id: str):
    return {"video_id": video_id, "like_status": get_track_like_status(video_id)}


_STREAM_HTTP_CLIENT: Optional[httpx.AsyncClient] = None
_UPSTREAM_RANGE_CHUNK_BYTES = 2 * 1024 * 1024  # 2 MB bounded chunks bypass googlevideo open-ended pacing


def _parse_client_range(range_header: Optional[str]) -> tuple[int, Optional[int]]:
    """Parse a single HTTP byte range header (e.g. 'bytes=0-' or 'bytes=100-999')."""
    if not range_header:
        return 0, None
    raw = range_header.strip()
    if not raw.lower().startswith("bytes="):
        return 0, None
    spec = raw[6:].split(",", 1)[0].strip()
    if "-" not in spec:
        return 0, None
    start_s, end_s = spec.split("-", 1)
    start_s, end_s = start_s.strip(), end_s.strip()
    if not start_s:
        return 0, None
    try:
        start = int(start_s)
        end = int(end_s) if end_s else None
    except ValueError:
        return 0, None
    if start < 0 or (end is not None and end < start):
        return 0, None
    return start, end


def _parse_content_range_total(content_range: Optional[str]) -> Optional[int]:
    if not content_range or "/" not in content_range:
        return None
    total_s = content_range.rsplit("/", 1)[-1].strip()
    if total_s == "*":
        return None
    try:
        return int(total_s)
    except ValueError:
        return None


def _get_stream_http_client():
    """Reuse a keep-alive pool for Google CDN range requests unless httpx.AsyncClient is monkeypatched."""
    global _STREAM_HTTP_CLIENT
    if not isinstance(httpx.AsyncClient, type):
        return httpx.AsyncClient(follow_redirects=True, timeout=httpx.Timeout(20.0, read=60.0)), True
    if _STREAM_HTTP_CLIENT is None or _STREAM_HTTP_CLIENT.is_closed:
        _STREAM_HTTP_CLIENT = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=48, max_keepalive_connections=32),
            timeout=httpx.Timeout(20.0, connect=6.0, read=60.0),
            follow_redirects=True,
        )
    return _STREAM_HTTP_CLIENT, False


async def close_player_http_client() -> None:
    global _STREAM_HTTP_CLIENT
    if _STREAM_HTTP_CLIENT is not None and not _STREAM_HTTP_CLIENT.is_closed:
        await _STREAM_HTTP_CLIENT.aclose()
    _STREAM_HTTP_CLIENT = None


async def _prefetch_worker(video_ids: List[str], video_video_ids: List[str], quality: int):
    # One video extraction populates both audio and video caches, so skip duplicate audio calls.
    video_set = set(video_video_ids[:3])
    tasks = [resolve_stream_info(vid) for vid in video_ids[:3] if vid not in video_set]
    tasks.extend(resolve_video_info(vid, quality=quality) for vid in video_video_ids[:3])
    await asyncio.gather(*tasks, return_exceptions=True)


@router.post("/prefetch")
async def player_prefetch(req: PlayerPrefetchRequest, background_tasks: BackgroundTasks):
    clean_ids = list(dict.fromkeys(v.strip() for v in req.video_ids if v and v.strip()))
    clean_video_ids = list(dict.fromkeys(v.strip() for v in req.video_video_ids if v and v.strip()))
    if clean_ids or clean_video_ids:
        background_tasks.add_task(_prefetch_worker, clean_ids, clean_video_ids, req.video_quality)
    return {"queued": min(len(clean_ids), 3) + min(len(clean_video_ids), 3)}


async def _proxy_range_stream(
    video_id: str,
    request: Request,
    resolver,
    invalidator,
    default_mime: str,
    kind_label: str,
):
    if not video_id or len(video_id) > 32:
        raise HTTPException(status_code=400, detail="Invalid video_id")

    raw_range_header = request.headers.get("range")
    req_start, req_end = _parse_client_range(raw_range_header)
    use_chunked_upstream = raw_range_header is None or req_end is None or (
        req_end - req_start + 1 > _UPSTREAM_RANGE_CHUNK_BYTES
    )

    def _build_upstream_range(start: int, end: Optional[int]) -> Optional[str]:
        if not use_chunked_upstream:
            return raw_range_header
        chunk_end = start + _UPSTREAM_RANGE_CHUNK_BYTES - 1
        if end is not None:
            chunk_end = min(chunk_end, end)
        return f"bytes={start}-{chunk_end}"

    async def open_upstream(
        byte_range: Optional[str],
        force_refresh: bool = False,
        minimal_headers: bool = False,
        exclude_fast: bool = False,
    ):
        try:
            info = await resolver(force_refresh=force_refresh, exclude_fast=exclude_fast)
        except TypeError:
            info = await resolver(force_refresh=force_refresh)
        if minimal_headers:
            # googlevideo sometimes rejects browser navigation headers (Accept: text/html, Sec-Fetch-Mode).
            upstream_headers = {"Accept-Encoding": "identity"}
        else:
            upstream_headers = {}
            for header, value in (info.get("headers") or {}).items():
                low = header.lower()
                # Strip navigation/compression headers that trigger 403s or break byte-range offsets.
                if low == "accept-encoding" or low == "accept" or low.startswith("sec-fetch-"):
                    continue
                upstream_headers[header] = value
            upstream_headers["Accept-Encoding"] = "identity"
        if byte_range:
            upstream_headers["Range"] = byte_range

        client, should_close = _get_stream_http_client()
        req = client.build_request("GET", info["url"], headers=upstream_headers)
        resp = await client.send(req, stream=True)
        return client, should_close, resp, info

    first_range = _build_upstream_range(req_start, req_end)
    try:
        client, should_close, upstream_resp, info = await open_upstream(
            first_range, force_refresh=False
        )
        if upstream_resp.status_code in (403, 410):
            await upstream_resp.aclose()
            if should_close:
                await client.aclose()
            client, should_close, upstream_resp, info = await open_upstream(
                first_range, force_refresh=False, minimal_headers=True
            )
        if upstream_resp.status_code in (403, 410):
            await upstream_resp.aclose()
            if should_close:
                await client.aclose()
            invalidator()
            client, should_close, upstream_resp, info = await open_upstream(
                first_range, force_refresh=True, minimal_headers=True, exclude_fast=True
            )
    except Exception as e:
        logger.error(f"{kind_label} resolution failed for {video_id}: {e}")
        detail = e.user_message if isinstance(e, StreamUnavailableError) else f"{kind_label} extraction failed: {e}"
        raise HTTPException(status_code=502, detail=detail)

    if upstream_resp.status_code >= 400:
        status = upstream_resp.status_code
        await upstream_resp.aclose()
        if should_close:
            await client.aclose()
        if kind_label == "Audio":
            err_code = "rate_limited" if status in (403, 429) else "stream_unavailable"
            record_stream_error(
                video_id,
                StreamUnavailableError(f"Upstream {kind_label.lower()} error ({status})", err_code),
            )
        raise HTTPException(status_code=502, detail=f"Upstream {kind_label.lower()} error ({status})")

    total_size = _parse_content_range_total(upstream_resp.headers.get("content-range"))
    if total_size is None and info.get("content_length"):
        try:
            total_size = int(info["content_length"])
        except (TypeError, ValueError):
            total_size = None

    # Compute the full client-facing range when we split upstream into bounded 2 MB requests.
    response_status = upstream_resp.status_code
    response_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=3600",
    }
    client_end: Optional[int] = req_end
    if use_chunked_upstream and total_size is not None and total_size > 0:
        if req_start >= total_size:
            await upstream_resp.aclose()
            if should_close:
                await client.aclose()
            raise HTTPException(status_code=416, detail="Requested range not satisfiable")
        client_end = min(req_end, total_size - 1) if req_end is not None else total_size - 1
        response_headers["Content-Range"] = f"bytes {req_start}-{client_end}/{total_size}"
        response_headers["Content-Length"] = str(client_end - req_start + 1)
        response_status = 206 if raw_range_header else 200
    else:
        if upstream_resp.headers.get("content-range"):
            response_headers["Content-Range"] = upstream_resp.headers["content-range"]
        if upstream_resp.headers.get("content-length"):
            response_headers["Content-Length"] = upstream_resp.headers["content-length"]

    if info.get("height"):
        response_headers["X-Video-Quality"] = str(info["height"])

    content_type = upstream_resp.headers.get("content-type") or info.get("content_type") or default_mime

    async def stream_body():
        nonlocal client, should_close, upstream_resp
        pos = req_start
        retries = 0
        max_retries = 2
        try:
            while True:
                got_from_window = 0
                try:
                    # Larger chunks reduce proxy overhead and keep video buffering smooth.
                    async for chunk in upstream_resp.aiter_bytes(chunk_size=262144):
                        if not chunk:
                            continue
                        if use_chunked_upstream and client_end is not None:
                            remaining = client_end - pos + 1
                            if remaining <= 0:
                                return
                            if len(chunk) > remaining:
                                chunk = chunk[:remaining]
                        got_from_window += len(chunk)
                        pos += len(chunk)
                        yield chunk
                except Exception as e:
                    if client_end is None or pos > client_end or retries >= max_retries:
                        logger.debug(f"{kind_label} stream ended early for {video_id} at byte {pos}: {e}")
                        raise
                    retries += 1
                    logger.debug(f"{kind_label} stream retry {retries}/{max_retries} for {video_id} at byte {pos}: {e}")
                finally:
                    await upstream_resp.aclose()
                    if should_close:
                        await client.aclose()

                if not use_chunked_upstream or client_end is None or pos > client_end:
                    return
                if got_from_window == 0:
                    if retries >= max_retries:
                        raise RuntimeError(
                            f"{kind_label} stream ended early for {video_id} at byte {pos}/{client_end}"
                        )
                    retries += 1

                next_end = min(pos + _UPSTREAM_RANGE_CHUNK_BYTES - 1, client_end)
                next_range = f"bytes={pos}-{next_end}"
                client, should_close, upstream_resp, _ = await open_upstream(
                    next_range, force_refresh=False
                )
                if upstream_resp.status_code in (403, 410):
                    await upstream_resp.aclose()
                    if should_close:
                        await client.aclose()
                    client, should_close, upstream_resp, _ = await open_upstream(
                        next_range, force_refresh=False, minimal_headers=True
                    )
                if upstream_resp.status_code in (403, 410):
                    await upstream_resp.aclose()
                    if should_close:
                        await client.aclose()
                    invalidator()
                    client, should_close, upstream_resp, _ = await open_upstream(
                        next_range, force_refresh=True, minimal_headers=True, exclude_fast=True
                    )
                if upstream_resp.status_code >= 400:
                    status = upstream_resp.status_code
                    await upstream_resp.aclose()
                    if should_close:
                        await client.aclose()
                    raise RuntimeError(
                        f"Upstream {kind_label.lower()} error ({status}) for {video_id} at byte {pos}"
                    )
        except Exception as e:
            logger.debug(f"{kind_label} stream ended early for {video_id} at byte {pos}: {e}")
            raise

    return StreamingResponse(
        stream_body(),
        status_code=response_status,
        media_type=content_type,
        headers=response_headers,
    )


@router.get("/stream/{video_id}")
async def player_stream_audio(video_id: str, request: Request):
    """Stream audio bytes with HTTP Range support for instant seeking."""
    return await _proxy_range_stream(
        video_id=video_id,
        request=request,
        resolver=lambda force_refresh=False, exclude_fast=False: resolve_stream_info(
            video_id, force_refresh=force_refresh, exclude_fast=exclude_fast
        ),
        invalidator=lambda: invalidate_stream_cache(video_id),
        default_mime="audio/mp4",
        kind_label="Audio",
    )


@router.get("/stream-status/{video_id}")
async def player_stream_status(video_id: str):
    """Report the last stream-extraction failure so the UI can show an actionable message."""
    error = get_last_stream_error(video_id)
    if not error:
        return {"video_id": video_id, "ok": True, "code": None, "message": None}
    return {"video_id": video_id, "ok": False, **error}


@router.get("/video/{video_id}")
async def player_stream_video(
    video_id: str,
    request: Request,
    quality: int = Query(720, ge=144, le=2160),
):
    """Stream direct video bytes with HTTP Range support for custom <video> playback."""
    return await _proxy_range_stream(
        video_id=video_id,
        request=request,
        resolver=lambda force_refresh=False, exclude_fast=False: resolve_video_info(
            video_id, quality=quality, force_refresh=force_refresh, exclude_fast=exclude_fast
        ),
        invalidator=lambda: invalidate_video_cache(video_id, quality=quality),
        default_mime="video/mp4",
        kind_label="Video",
    )


@router.get("/track-story")
def player_track_story(
    title: str = Query(..., min_length=1),
    artist: str = Query(""),
    video_id: Optional[str] = Query(None),
    tz: str = Query(DEFAULT_TIMEZONE),
    db: Session = Depends(get_db),
):
    return get_track_story(db, title=title, artist=artist, video_id=video_id, tz_name=tz)


@router.post("/scrobble", response_model=PlayerScrobbleResponse)
def player_scrobble(
    req: PlayerScrobbleRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    logged, reason = record_live_play(
        db=db,
        video_id=req.video_id,
        title=req.title,
        artist=req.artist,
        album=req.album,
        duration_ms=req.duration_ms,
        played_ms=req.played_ms,
    )
    if logged:
        background_tasks.add_task(
            enrich_single_track_and_artist,
            req.title,
            req.artist,
            req.video_id,
        )
    return PlayerScrobbleResponse(logged=logged, reason=reason)


@router.post("/like")
def player_like_track(req: PlayerLikeRequest):
    try:
        rating = req.rating.upper()
        if rating not in ("LIKE", "DISLIKE", "INDIFFERENT"):
            rating = "LIKE"
        YTMService.call_authed(lambda client: client.rate_song(req.video_id, rating))
        update_cached_track_rating(req.video_id, rating)
        return {"success": True, "video_id": req.video_id, "rating": rating}
    except RuntimeError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except Exception as e:
        logger.error(f"Failed to rate track {req.video_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


class TrackBeatAnalysisPayload(BaseModel):
    bpm: float
    confidence: float = 0.0
    beatPeriodSec: float
    beatOffsetSec: float = 0.0
    downbeatOffsetSec: float = 0.0
    introEntrySec: float = 0.0
    outroStartSec: float = 0.0
    rmsLoudness: float = 0.0
    headVocalRatio: float = 0.0
    durationSec: float = 0.0


@router.get("/beat-analysis/{video_id}")
def get_beat_analysis(video_id: str, db: Session = Depends(get_db)):
    row = db.query(TrackBeatCache).filter(TrackBeatCache.video_id == video_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Beat analysis not cached.")
    return {
        "videoId": row.video_id,
        "bpm": row.bpm,
        "confidence": row.confidence,
        "beatPeriodSec": row.beat_period_sec,
        "beatOffsetSec": row.beat_offset_sec,
        "downbeatOffsetSec": row.downbeat_offset_sec,
        "introEntrySec": row.intro_entry_sec,
        "outroStartSec": row.outro_start_sec,
        "rmsLoudness": row.rms_loudness,
        "headVocalRatio": row.head_vocal_ratio,
        "durationSec": row.duration_sec,
    }


@router.put("/beat-analysis/{video_id}")
def save_beat_analysis(
    video_id: str,
    payload: TrackBeatAnalysisPayload,
    db: Session = Depends(get_db),
):
    if payload.bpm <= 0 or payload.beatPeriodSec <= 0:
        raise HTTPException(status_code=400, detail="Invalid BPM or beat period.")
    row = db.query(TrackBeatCache).filter(TrackBeatCache.video_id == video_id).first()
    if row:
        row.bpm = payload.bpm
        row.confidence = payload.confidence
        row.beat_period_sec = payload.beatPeriodSec
        row.beat_offset_sec = payload.beatOffsetSec
        row.downbeat_offset_sec = payload.downbeatOffsetSec
        row.intro_entry_sec = payload.introEntrySec
        row.outro_start_sec = payload.outroStartSec
        row.rms_loudness = payload.rmsLoudness
        row.head_vocal_ratio = payload.headVocalRatio
        row.duration_sec = payload.durationSec
        row.updated_at = datetime.datetime.utcnow()
    else:
        row = TrackBeatCache(
            video_id=video_id,
            bpm=payload.bpm,
            confidence=payload.confidence,
            beat_period_sec=payload.beatPeriodSec,
            beat_offset_sec=payload.beatOffsetSec,
            downbeat_offset_sec=payload.downbeatOffsetSec,
            intro_entry_sec=payload.introEntrySec,
            outro_start_sec=payload.outroStartSec,
            rms_loudness=payload.rmsLoudness,
            head_vocal_ratio=payload.headVocalRatio,
            duration_sec=payload.durationSec,
        )
        db.add(row)
    db.commit()
    return {"saved": True, "videoId": video_id}
