import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, func
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import (
    Stream,
    TrackMetadata,
    WrappedAIPersona,
    WrappedEnrichResponse,
    WrappedExportRequest,
    WrappedExportResponse,
    WrappedResponse,
)
from ..services.wrapped import (
    build_wrapped_report,
    get_ai_context_for_year,
    invalidate_wrapped_cache,
)
from ..services.wrapped_enrichment import (
    enrich_wrapped_year_async,
    generate_wrapped_ai_persona,
    make_track_meta_key,
)
from ..services.ytm_client import YTMService

router = APIRouter(prefix="/api/wrapped", tags=["wrapped"])
logger = logging.getLogger("moosik.wrapped_router")


@router.get("", response_model=WrappedResponse)
def read_wrapped(
    year: Optional[int] = Query(None, description="Target year, e.g. 2026"),
    refresh: bool = Query(False),
    db: Session = Depends(get_db),
):
    try:
        return build_wrapped_report(db, year=year, force_refresh_cache=refresh)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error(f"Failed to build wrapped report: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to build Wrapped: {e}")


@router.post("/enrich", response_model=WrappedEnrichResponse)
async def enrich_wrapped(
    year: int = Query(2026),
    with_ai: bool = Query(True),
    db: Session = Depends(get_db),
):
    try:
        tracks_cnt, genres_cnt = await enrich_wrapped_year_async(db, year=year)
        invalidate_wrapped_cache()

        ai_done = False
        if with_ai:
            ctx = get_ai_context_for_year(db, year)
            persona = generate_wrapped_ai_persona(db, ctx, force_refresh=True)
            ai_done = persona.source != "heuristic"
            invalidate_wrapped_cache()

        return WrappedEnrichResponse(
            year=year,
            tracks_enriched=tracks_cnt,
            genres_enriched=genres_cnt,
            ai_generated=ai_done,
            message=f"Enriched {tracks_cnt} tracks and {genres_cnt} artist genre profiles for {year}.",
        )
    except Exception as e:
        logger.error(f"Wrapped enrichment failed for {year}: {e}")
        raise HTTPException(status_code=500, detail=f"Enrichment failed: {e}")


@router.post("/ai", response_model=WrappedAIPersona)
def generate_wrapped_ai(
    year: int = Query(2026),
    db: Session = Depends(get_db),
):
    try:
        ctx = get_ai_context_for_year(db, year)
        persona = generate_wrapped_ai_persona(db, ctx, force_refresh=True)
        invalidate_wrapped_cache()
        return persona
    except Exception as e:
        logger.error(f"Wrapped AI persona failed: {e}")
        raise HTTPException(status_code=500, detail=f"AI generation failed: {e}")


@router.post("/export-playlist", response_model=WrappedExportResponse)
def export_wrapped_playlist(
    req: WrappedExportRequest,
    db: Session = Depends(get_db),
):
    import datetime

    status = YTMService.get_auth_status()
    if not status.is_authenticated:
        raise HTTPException(
            status_code=401,
            detail="YouTube Music is not authenticated. Connect it on the Settings page first.",
        )

    start_dt = datetime.datetime(req.year, 1, 1)
    end_dt = datetime.datetime(req.year, 12, 31, 23, 59, 59, 999999)

    top_rows = (
        db.query(
            Stream.artist_clean,
            Stream.track_clean,
            func.max(Stream.video_id).label("vid"),
            func.count(Stream.id).label("plays"),
        )
        .filter(
            Stream.played_at >= start_dt,
            Stream.played_at <= end_dt,
            Stream.is_qualified_play == True,
        )
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc("plays"))
        .limit(min(max(req.limit, 5), 100))
        .all()
    )

    if not top_rows:
        raise HTTPException(status_code=404, detail=f"No tracks found for {req.year}.")

    meta_map = {
        m.id: m
        for m in db.query(TrackMetadata).all()
    }

    video_ids: List[str] = []
    seen_vids = set()

    for artist, track, stream_vid, _ in top_rows:
        vid = stream_vid
        if not vid:
            m = meta_map.get(make_track_meta_key(artist, track))
            if m and m.ytm_video_id:
                vid = m.ytm_video_id
        if not vid:
            hit = YTMService.search_track(f"{artist} - {track}")
            if hit and hit.get("video_id"):
                vid = hit["video_id"]
        if vid and vid not in seen_vids:
            seen_vids.add(vid)
            video_ids.append(vid)

    if not video_ids:
        raise HTTPException(status_code=400, detail="Could not resolve any YouTube Music tracks for export.")

    title = req.title or f"[moosik] Wrapped {req.year} Top {len(video_ids)}"
    desc_text = f"Generated from your unified Spotify & YouTube Music {req.year} listening telemetry via moosik."
    playlist_id = YTMService.create_playlist(
        title=title,
        description=desc_text,
        privacy_status=req.privacy_status,
        video_ids=video_ids,
    )

    return WrappedExportResponse(
        success=True,
        playlist_id=playlist_id,
        title=title,
        matched_count=len(video_ids),
        total_requested=len(top_rows),
        message=f"Created '{title}' ({req.privacy_status}) on YouTube Music with {len(video_ids)} tracks.",
    )
