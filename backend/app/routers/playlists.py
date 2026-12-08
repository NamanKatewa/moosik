import datetime
import json
import logging
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import (
    CleanupExecutionRequest,
    CleanupExecutionResponse,
    CreatePlaylistRequest,
    CreatePlaylistResponse,
    DedupAnalysisResponse,
    EditPlaylistRequest,
    PlaylistActionResponse,
    PlaylistSnapshot,
    PlaylistTracksAddRequest,
    PlaylistTracksRemoveRequest,
    SnapshotItem,
    YTMPlaylistDetail,
    YTMPlaylistSummary,
)
from ..services.dedup_engine import analyze_playlist_duplicates
from ..services.ytm_client import YTMService

router = APIRouter(prefix="/api/playlists", tags=["playlists"])
logger = logging.getLogger("moosik.playlists_router")

_VALID_PRIVACY = {"PRIVATE", "UNLISTED", "PUBLIC"}


@router.get("", response_model=List[YTMPlaylistSummary])
def list_library_playlists(limit: int = 100):
    try:
        return YTMService.get_library_playlists(limit=limit)
    except Exception as e:
        logger.error(f"Error fetching YTM playlists: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.post("", response_model=CreatePlaylistResponse)
def create_playlist(req: CreatePlaylistRequest):
    title = (req.title or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail="Playlist title is required.")
    privacy = (req.privacy_status or "PRIVATE").upper()
    if privacy not in _VALID_PRIVACY:
        raise HTTPException(status_code=400, detail="Invalid privacy status.")

    try:
        video_ids = [v.strip() for v in (req.video_ids or []) if v and v.strip()]
        playlist_id = YTMService.create_playlist(
            title=title,
            description=(req.description or "").strip(),
            privacy_status=privacy,
            video_ids=video_ids or None,
        )
        return CreatePlaylistResponse(
            success=True,
            playlist_id=playlist_id,
            title=title,
            track_count=len(video_ids),
            message=f"Created playlist '{title}'.",
        )
    except Exception as e:
        logger.error(f"Error creating playlist '{title}': {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/{playlist_id}", response_model=PlaylistActionResponse)
def edit_playlist(playlist_id: str, req: EditPlaylistRequest):
    title = req.title.strip() if req.title is not None else None
    if title is not None and not title:
        raise HTTPException(status_code=400, detail="Playlist title cannot be empty.")
    privacy = req.privacy_status.upper() if req.privacy_status is not None else None
    if privacy is not None and privacy not in _VALID_PRIVACY:
        raise HTTPException(status_code=400, detail="Invalid privacy status.")

    try:
        YTMService.edit_playlist(
            playlist_id=playlist_id,
            title=title,
            description=req.description.strip() if req.description is not None else None,
            privacy_status=privacy,
        )
        return PlaylistActionResponse(
            success=True,
            playlist_id=playlist_id,
            message="Updated playlist details.",
        )
    except Exception as e:
        logger.error(f"Error editing playlist {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{playlist_id}", response_model=PlaylistActionResponse)
def delete_playlist(playlist_id: str):
    try:
        YTMService.delete_playlist(playlist_id)
        return PlaylistActionResponse(
            success=True,
            playlist_id=playlist_id,
            message="Deleted playlist from YouTube Music.",
        )
    except Exception as e:
        logger.error(f"Error deleting playlist {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/{playlist_id}/tracks", response_model=PlaylistActionResponse)
def add_playlist_tracks(playlist_id: str, req: PlaylistTracksAddRequest):
    clean_ids = [v.strip() for v in (req.video_ids or []) if v and v.strip()]
    if not clean_ids:
        raise HTTPException(status_code=400, detail="No video IDs provided.")
    try:
        YTMService.add_tracks(
            playlist_id=playlist_id,
            video_ids=clean_ids,
            duplicates_ok=req.duplicates_ok,
        )
        return PlaylistActionResponse(
            success=True,
            playlist_id=playlist_id,
            message=f"Added {len(clean_ids)} track(s) to playlist.",
        )
    except Exception as e:
        logger.error(f"Error adding tracks to {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{playlist_id}/tracks", response_model=PlaylistActionResponse)
def remove_playlist_tracks(playlist_id: str, req: PlaylistTracksRemoveRequest):
    if not req.items:
        raise HTTPException(status_code=400, detail="No playlist items provided.")
    try:
        items = [{"videoId": it.video_id, "setVideoId": it.set_video_id} for it in req.items]
        YTMService.remove_tracks(playlist_id=playlist_id, items=items)
        return PlaylistActionResponse(
            success=True,
            playlist_id=playlist_id,
            message=f"Removed {len(items)} track(s) from playlist.",
        )
    except Exception as e:
        logger.error(f"Error removing tracks from {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{playlist_id}", response_model=YTMPlaylistDetail)
def get_playlist_detail(playlist_id: str):
    try:
        return YTMService.get_playlist_detail(playlist_id)
    except Exception as e:
        logger.error(f"Error fetching playlist {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.get("/{playlist_id}/dedup", response_model=DedupAnalysisResponse)
def analyze_duplicates(playlist_id: str):
    try:
        detail = YTMService.get_playlist_detail(playlist_id)
        return analyze_playlist_duplicates(
            playlist_id=detail.id,
            playlist_title=detail.title,
            tracks=detail.tracks,
        )
    except Exception as e:
        logger.error(f"Error analyzing duplicates for {playlist_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.post("/cleanup", response_model=CleanupExecutionResponse)
def execute_cleanup(req: CleanupExecutionRequest, db: Session = Depends(get_db)):
    """
    Performs safe deduplication:
    1. Captures an immutable snapshot of current tracks in SQLite.
    2. Removes the selected set_video_ids from YouTube Music.
    3. Returns the snapshot ID for instant rollback.
    """
    try:
        detail = YTMService.get_playlist_detail(req.playlist_id)
        
        # 1. Capture snapshot before mutation
        snapshot_id = str(uuid.uuid4())
        raw_tracks_dump = [t.model_dump() for t in detail.tracks]
        
        snapshot = PlaylistSnapshot(
            id=snapshot_id,
            playlist_id=req.playlist_id,
            playlist_title=detail.title,
            action_type="dedup",
            track_count=len(detail.tracks),
            snapshot_data=json.dumps(raw_tracks_dump),
            created_at=datetime.datetime.utcnow(),
        )
        db.add(snapshot)
        db.commit()

        # 2. Match set_video_ids to remove
        items_to_remove = []
        set_ids = set(req.set_video_ids_to_remove)
        for t in detail.tracks:
            if t.set_video_id and t.set_video_id in set_ids:
                items_to_remove.append({
                    "videoId": t.video_id,
                    "setVideoId": t.set_video_id,
                })

        if items_to_remove:
            YTMService.remove_tracks(req.playlist_id, items_to_remove)

        return CleanupExecutionResponse(
            success=True,
            playlist_id=req.playlist_id,
            removed_count=len(items_to_remove),
            snapshot_id=snapshot_id,
            message=f"Successfully removed {len(items_to_remove)} duplicate tracks. Snapshot {snapshot_id[:8]} created.",
        )
    except Exception as e:
        logger.error(f"Error executing cleanup: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.get("/{playlist_id}/snapshots", response_model=List[SnapshotItem])
def list_snapshots(playlist_id: str, db: Session = Depends(get_db)):
    rows = (
        db.query(PlaylistSnapshot)
        .filter(PlaylistSnapshot.playlist_id == playlist_id)
        .order_by(PlaylistSnapshot.created_at.desc())
        .all()
    )
    return [
        SnapshotItem(
            id=r.id,
            playlist_id=r.playlist_id,
            playlist_title=r.playlist_title,
            action_type=r.action_type,
            track_count=r.track_count,
            created_at=r.created_at,
            restored_at=r.restored_at,
        )
        for r in rows
    ]

@router.post("/snapshots/{snapshot_id}/restore")
def restore_snapshot(snapshot_id: str, db: Session = Depends(get_db)):
    snapshot = db.query(PlaylistSnapshot).filter(PlaylistSnapshot.id == snapshot_id).first()
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found.")

    try:
        tracks_data = json.loads(snapshot.snapshot_data)
        video_ids = [t["video_id"] for t in tracks_data if "video_id" in t]
        
        # Safe restore: create a new restored playlist or append missing tracks
        restored_title = f"{snapshot.playlist_title} (Restored {snapshot.created_at.strftime('%Y-%m-%d')})"
        new_playlist_id = YTMService.create_playlist(
            title=restored_title,
            description=f"Restored from Moosik snapshot {snapshot_id[:8]}",
            privacy_status="PRIVATE",
            video_ids=video_ids,
        )

        snapshot.restored_at = datetime.datetime.utcnow()
        db.commit()

        return {
            "success": True,
            "restored_playlist_id": new_playlist_id,
            "restored_title": restored_title,
            "tracks_restored": len(video_ids),
            "message": f"Restored {len(video_ids)} tracks into private playlist '{restored_title}'",
        }
    except Exception as e:
        logger.error(f"Error restoring snapshot {snapshot_id}: {e}")
        raise HTTPException(status_code=400, detail=str(e))
