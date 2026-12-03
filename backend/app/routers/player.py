import asyncio
import logging
from typing import List, Optional

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    PlayerAlbumDetail,
    PlayerArtistDetail,
    PlayerExploreResponse,
    PlayerHomeResponse,
    PlayerLikeRequest,
    PlayerLyricsResponse,
    PlayerPrefetchRequest,
    PlayerScrobbleRequest,
    PlayerScrobbleResponse,
    PlayerSearchResponse,
    PlayerShelfItem,
    PlayerTrackItem,
    PlayerWatchResponse,
    YTMPlaylistDetail,
)
from ..services.artwork_cache import get_cached_artwork, prewarm_artwork_urls
from ..services.ytm_client import YTMService
from ..services.ytm_player import (
    get_browse_album,
    get_browse_artist,
    get_browse_playlist,
    get_explore_feed,
    get_home_feed,
    get_liked_tracks,
    get_lyrics_for_video,
    get_mood_playlists,
    get_watch_queue,
    invalidate_stream_cache,
    record_live_play,
    resolve_stream_info,
    resolve_track_for_playback,
    search_music,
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


@router.get("/home", response_model=PlayerHomeResponse)
def player_home(background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    try:
        home = get_home_feed(db)
        urls = [t.artwork_url for t in home.quick_picks[:12]]
        urls.extend(p.thumbnail_url for p in home.library_playlists[:12])
        for s in home.shelves[:3]:
            urls.extend(it.artwork_url for it in s.items[:6])
        background_tasks.add_task(prewarm_artwork_urls, urls, 36)
        return home
    except Exception as e:
        logger.error(f"Error building player home feed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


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


@router.get("/lyrics/{video_id}", response_model=PlayerLyricsResponse)
def player_lyrics(video_id: str, browse_id: Optional[str] = Query(None)):
    try:
        return get_lyrics_for_video(video_id, browse_id=browse_id)
    except Exception as e:
        logger.error(f"Failed to fetch lyrics for {video_id}: {e}")
        return PlayerLyricsResponse(video_id=video_id, lyrics=None, has_timestamps=False)


@router.get("/playlist/{playlist_id}", response_model=YTMPlaylistDetail)
def player_playlist_detail(
    playlist_id: str,
    background_tasks: BackgroundTasks,
    limit: int = Query(200, ge=1, le=2000),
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


@router.get("/liked", response_model=List[PlayerTrackItem])
def player_liked_songs(limit: int = Query(100, ge=1, le=500)):
    try:
        return get_liked_tracks(limit=limit)
    except Exception as e:
        logger.error(f"Failed to load liked songs: {e}")
        raise HTTPException(status_code=401, detail=str(e))


async def _prefetch_worker(video_ids: List[str]):
    for vid in video_ids[:3]:
        try:
            await resolve_stream_info(vid)
        except Exception as e:
            logger.debug(f"Prefetch skipped for {vid}: {e}")


@router.post("/prefetch")
async def player_prefetch(req: PlayerPrefetchRequest, background_tasks: BackgroundTasks):
    clean_ids = [v.strip() for v in req.video_ids if v and v.strip()]
    if clean_ids:
        background_tasks.add_task(_prefetch_worker, clean_ids)
    return {"queued": len(clean_ids[:3])}


@router.get("/stream/{video_id}")
async def player_stream_audio(video_id: str, request: Request):
    """Stream audio bytes with HTTP Range support for instant seeking."""
    if not video_id or len(video_id) > 32:
        raise HTTPException(status_code=400, detail="Invalid video_id")

    range_header = request.headers.get("range")

    async def open_upstream(force_refresh: bool = False):
        info = await resolve_stream_info(video_id, force_refresh=force_refresh)
        upstream_headers = dict(info.get("headers") or {})
        if range_header:
            upstream_headers["Range"] = range_header

        client = httpx.AsyncClient(follow_redirects=True, timeout=httpx.Timeout(20.0, read=60.0))
        req = client.build_request("GET", info["url"], headers=upstream_headers)
        resp = await client.send(req, stream=True)
        return client, resp, info

    try:
        client, upstream_resp, info = await open_upstream(force_refresh=False)
        if upstream_resp.status_code in (403, 410):
            await upstream_resp.aclose()
            await client.aclose()
            invalidate_stream_cache(video_id)
            client, upstream_resp, info = await open_upstream(force_refresh=True)
    except Exception as e:
        logger.error(f"Stream resolution failed for {video_id}: {e}")
        raise HTTPException(status_code=502, detail=f"Audio extraction failed: {e}")

    if upstream_resp.status_code >= 400:
        status = upstream_resp.status_code
        await upstream_resp.aclose()
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"Upstream audio error ({status})")

    response_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=3600",
    }
    if upstream_resp.headers.get("content-range"):
        response_headers["Content-Range"] = upstream_resp.headers["content-range"]
    if upstream_resp.headers.get("content-length"):
        response_headers["Content-Length"] = upstream_resp.headers["content-length"]

    content_type = upstream_resp.headers.get("content-type") or info.get("content_type") or "audio/mp4"

    async def stream_body():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream_resp.aclose()
            await client.aclose()

    return StreamingResponse(
        stream_body(),
        status_code=upstream_resp.status_code,
        media_type=content_type,
        headers=response_headers,
    )


@router.post("/scrobble", response_model=PlayerScrobbleResponse)
def player_scrobble(req: PlayerScrobbleRequest, db: Session = Depends(get_db)):
    logged, reason = record_live_play(
        db=db,
        video_id=req.video_id,
        title=req.title,
        artist=req.artist,
        album=req.album,
        duration_ms=req.duration_ms,
        played_ms=req.played_ms,
    )
    return PlayerScrobbleResponse(logged=logged, reason=reason)


@router.post("/like")
def player_like_track(req: PlayerLikeRequest):
    client = YTMService.get_client()
    if not client:
        raise HTTPException(status_code=401, detail="Connect YouTube Music in Settings to rate tracks.")
    try:
        rating = req.rating.upper()
        if rating not in ("LIKE", "DISLIKE", "INDIFFERENT"):
            rating = "LIKE"
        client.rate_song(req.video_id, rating)
        return {"success": True, "video_id": req.video_id, "rating": rating}
    except Exception as e:
        logger.error(f"Failed to rate track {req.video_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))
