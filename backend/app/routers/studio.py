import logging
from fastapi import APIRouter, HTTPException
from ..models import (
    CreatePlaylistRequest,
    CreatePlaylistResponse,
)
from ..services.ytm_client import YTMService

router = APIRouter(prefix="/api/studio", tags=["studio"])
logger = logging.getLogger("moosik.studio_router")


@router.post("/create-playlist", response_model=CreatePlaylistResponse)
def push_studio_playlist(req: CreatePlaylistRequest):
    try:
        if not req.video_ids:
            raise HTTPException(status_code=400, detail="Cannot create an empty playlist.")

        playlist_id = YTMService.create_playlist(
            title=req.title,
            description=req.description or "Created in moosik",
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
