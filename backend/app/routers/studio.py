import logging
from fastapi import APIRouter, HTTPException
from ..models import (
    CreatePlaylistRequest,
    CreatePlaylistResponse,
    StudioGenerateRequest,
    StudioGenerateResponse,
)
from ..services.agy_curator import generate_curated_playlist
from ..services.ytm_client import YTMService

router = APIRouter(prefix="/api/studio", tags=["studio"])
logger = logging.getLogger("moosik.studio_router")

@router.post("/generate", response_model=StudioGenerateResponse)
def generate_vibe_tracklist(req: StudioGenerateRequest):
    try:
        return generate_curated_playlist(
            prompt=req.prompt,
            track_count=req.track_count,
            include_ytm_search=req.include_ytm_search,
            use_history=req.use_history,
            adventurousness=req.adventurousness,
        )
    except Exception as e:
        logger.error(f"Studio generation failed: {e}")
        raise HTTPException(status_code=500, detail=f"Generation failed: {e}")

@router.post("/create-playlist", response_model=CreatePlaylistResponse)
def push_studio_playlist(req: CreatePlaylistRequest):
    try:
        if not req.video_ids:
            raise HTTPException(status_code=400, detail="Cannot create an empty playlist.")

        playlist_id = YTMService.create_playlist(
            title=req.title,
            description=req.description or "Generated with Moosik AI Companion",
            privacy_status=req.privacy_status,
            video_ids=req.video_ids,
        )

        return CreatePlaylistResponse(
            success=True,
            playlist_id=playlist_id,
            title=req.title,
            track_count=len(req.video_ids),
            message=f"Created '{req.title}' ({req.privacy_status}) with {len(req.video_ids)} tracks.",
        )
    except Exception as e:
        logger.error(f"Failed to create playlist: {e}")
        raise HTTPException(status_code=400, detail=f"Failed to create playlist on YouTube Music: {e}")
