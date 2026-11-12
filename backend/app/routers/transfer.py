import asyncio
import datetime
import json
import logging
import uuid
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session
from ..database import SessionLocal, get_db
from ..models import (
    SpotifyPlaylistItem,
    Stream,
    TransferJob,
    TransferJobResponse,
    TransferStartRequest,
)
from ..services.spotify_api import SpotifyService
from ..services.ytm_client import YTMService

router = APIRouter(prefix="/api/transfer", tags=["transfer"])
logger = logging.getLogger("moosik.transfer_router")

class SpotifyUrlRequest(BaseModel):
    url: str

@router.get("/spotify/playlists", response_model=List[SpotifyPlaylistItem])
def get_user_spotify_playlists(db: Session = Depends(get_db)):
    return SpotifyService.get_user_playlists(db)

@router.post("/spotify/parse-url")
def parse_spotify_playlist_url(req: SpotifyUrlRequest):
    try:
        return SpotifyService.fetch_playlist_from_url(req.url)
    except Exception as e:
        logger.error(f"Error parsing Spotify URL {req.url}: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.get("/history/smart-presets")
def get_smart_presets(db: Session = Depends(get_db)):
    """
    Returns curated preset candidate lists from the 191k Spotify streams in SQLite.
    """
    # 1. All-time Top 100
    top_rows = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            func.count(Stream.id).label("plays"),
        )
        .filter(Stream.platform == "spotify", Stream.is_qualified_play == True)
        .group_by(Stream.track_clean, Stream.artist_clean)
        .order_by(func.count(Stream.id).desc())
        .limit(100)
        .all()
    )

    # 2. Distinct years
    years_rows = (
        db.query(func.strftime("%Y", Stream.played_at).label("yr"))
        .filter(Stream.platform == "spotify")
        .distinct()
        .order_by(func.strftime("%Y", Stream.played_at).desc())
        .all()
    )
    years = [y[0] for y in years_rows if y[0]]

    presets = [
        {
            "id": "top_all_time_100",
            "title": "Top 100 All-Time Spotify Streams",
            "description": "Your most streamed tracks of all time from Spotify history.",
            "track_count": len(top_rows),
            "sample_tracks": [f"{r[1]} - {r[0]}" for r in top_rows[:5]],
        }
    ]

    for yr in years[:3]:
        yr_count = (
            db.query(Stream.track_clean, Stream.artist_clean)
            .filter(
                Stream.platform == "spotify",
                Stream.is_qualified_play == True,
                func.strftime("%Y", Stream.played_at) == yr,
            )
            .group_by(Stream.track_clean, Stream.artist_clean)
            .count()
        )
        presets.append({
            "id": f"top_{yr}_50",
            "title": f"Top Tracks of {yr}",
            "description": f"Your most played songs during {yr}.",
            "track_count": min(50, yr_count),
            "year": yr,
        })

    return presets

def run_transfer_worker(job_id: str):
    """
    Background worker that runs track matching and batch playlist addition.
    """
    db = SessionLocal()
    try:
        job = db.query(TransferJob).filter(TransferJob.id == job_id).first()
        if not job:
            return

        job.status = "matching"
        db.commit()

        # Step 1: Collect tracks to transfer
        tracks_to_process: List[Dict[str, str]] = []

        if job.source == "spotify_liked":
            liked = SpotifyService.get_user_liked_tracks(db, limit=job.total_tracks or 200)
            tracks_to_process = [{"title": t["title"], "artist": t["artist"]} for t in liked]

        elif job.source == "spotify_playlist":
            if job.source_id and job.source_id.startswith("http"):
                parsed = SpotifyService.fetch_playlist_from_url(job.source_id)
                tracks_to_process = parsed.get("tracks", [])
            else:
                sp_client = SpotifyService.get_client(db)
                if sp_client and job.source_id:
                    res = sp_client.playlist_tracks(job.source_id, limit=100)
                    for item in res.get("items", []):
                        track = item.get("track", {})
                        artists = ", ".join([a["name"] for a in track.get("artists", [])])
                        tracks_to_process.append({"title": track.get("name", ""), "artist": artists})

        elif job.source == "history_smart":
            if "top_all_time" in job.source_name.lower():
                top_rows = (
                    db.query(Stream.track_clean, Stream.artist_clean)
                    .filter(Stream.platform == "spotify", Stream.is_qualified_play == True)
                    .group_by(Stream.track_clean, Stream.artist_clean)
                    .order_by(func.count(Stream.id).desc())
                    .limit(job.total_tracks or 100)
                    .all()
                )
                tracks_to_process = [{"title": r[0], "artist": r[1]} for r in top_rows]
            else:
                # Year-based
                for yr in ["2026", "2025", "2024", "2023", "2022"]:
                    if yr in job.source_name:
                        top_rows = (
                            db.query(Stream.track_clean, Stream.artist_clean)
                            .filter(
                                Stream.platform == "spotify",
                                Stream.is_qualified_play == True,
                                func.strftime("%Y", Stream.played_at) == yr,
                            )
                            .group_by(Stream.track_clean, Stream.artist_clean)
                            .order_by(func.count(Stream.id).desc())
                            .limit(job.total_tracks or 50)
                            .all()
                        )
                        tracks_to_process = [{"title": r[0], "artist": r[1]} for r in top_rows]
                        break

        job.total_tracks = len(tracks_to_process)
        db.commit()

        # Step 2: Match each track on YouTube Music
        matched_video_ids = []
        enriched_results = []

        for idx, item in enumerate(tracks_to_process):
            q = f"{item.get('artist', '')} - {item.get('title', '')}"
            res = YTMService.search_track(q)
            
            if res and res.get("video_id"):
                matched_video_ids.append(res["video_id"])
                enriched_results.append({
                    "orig_title": item.get("title"),
                    "orig_artist": item.get("artist"),
                    "matched_video_id": res["video_id"],
                    "matched_title": res["title"],
                    "matched_artist": res["artist"],
                    "status": "matched",
                })
            else:
                enriched_results.append({
                    "orig_title": item.get("title"),
                    "orig_artist": item.get("artist"),
                    "status": "not_found",
                })

            job.processed_tracks = idx + 1
            job.matched_tracks = len(matched_video_ids)
            job.updated_at = datetime.datetime.utcnow()
            if (idx + 1) % 5 == 0:
                job.tracks_data = json.dumps(enriched_results)
                db.commit()

        # Step 3: Create target playlist in YouTube Music with matched tracks
        if matched_video_ids:
            playlist_id = YTMService.create_playlist(
                title=job.target_playlist_title,
                description=f"Migrated from {job.source_name} via Moosik",
                privacy_status="PRIVATE",
                video_ids=matched_video_ids,
            )
            job.target_playlist_id = playlist_id
            job.status = "completed"
        else:
            job.status = "failed"
            job.error_message = "No tracks could be matched on YouTube Music."

        job.tracks_data = json.dumps(enriched_results)
        job.updated_at = datetime.datetime.utcnow()
        db.commit()

    except Exception as e:
        logger.error(f"Transfer job {job_id} encountered error: {e}")
        try:
            job = db.query(TransferJob).filter(TransferJob.id == job_id).first()
            if job:
                job.status = "failed"
                job.error_message = str(e)
                job.updated_at = datetime.datetime.utcnow()
                db.commit()
        except Exception:
            pass
    finally:
        db.close()

@router.post("/start", response_model=TransferJobResponse)
def start_transfer_job(req: TransferStartRequest, bg_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    job_id = str(uuid.uuid4())
    job = TransferJob(
        id=job_id,
        source=req.source_type,
        source_id=req.source_id,
        source_name=req.source_name,
        target_playlist_title=req.target_playlist_title,
        status="pending",
        total_tracks=req.limit_tracks or 0,
        processed_tracks=0,
        matched_tracks=0,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    # Launch background worker
    bg_tasks.add_task(run_transfer_worker, job_id)

    return TransferJobResponse(
        id=job.id,
        source=job.source,
        source_name=job.source_name,
        target_playlist_title=job.target_playlist_title,
        status=job.status,
        total_tracks=job.total_tracks,
        processed_tracks=job.processed_tracks,
        matched_tracks=job.matched_tracks,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )

@router.get("/jobs", response_model=List[TransferJobResponse])
def list_transfer_jobs(db: Session = Depends(get_db)):
    jobs = db.query(TransferJob).order_by(TransferJob.created_at.desc()).limit(20).all()
    return [
        TransferJobResponse(
            id=j.id,
            source=j.source,
            source_name=j.source_name,
            target_playlist_title=j.target_playlist_title,
            status=j.status,
            total_tracks=j.total_tracks,
            processed_tracks=j.processed_tracks,
            matched_tracks=j.matched_tracks,
            error_message=j.error_message,
            created_at=j.created_at,
            updated_at=j.updated_at,
        )
        for j in jobs
    ]

@router.get("/jobs/{job_id}", response_model=TransferJobResponse)
def get_transfer_job(job_id: str, db: Session = Depends(get_db)):
    job = db.query(TransferJob).filter(TransferJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return TransferJobResponse(
        id=job.id,
        source=job.source,
        source_name=job.source_name,
        target_playlist_title=job.target_playlist_title,
        status=job.status,
        total_tracks=job.total_tracks,
        processed_tracks=job.processed_tracks,
        matched_tracks=job.matched_tracks,
        error_message=job.error_message,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )
