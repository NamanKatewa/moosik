import asyncio
import io
import json
import zipfile
from typing import List, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import IngestResponse, Stream, VideoDuration
from ..normalizer.matcher import TrackMatcher
from ..parsers.spotify import parse_spotify_json
from ..parsers.youtube import parse_youtube_json
from ..services.db_ops import bulk_insert_streams, get_existing_stream_ids
from ..services.genre_service import sync_genres_worker
from ..services.stats import invalidate_stats_cache
from ..services.wrapped import invalidate_wrapped_cache

router = APIRouter(prefix="/api/ingest", tags=["ingest"])


def build_track_matcher_from_db(db: Session) -> TrackMatcher:
    """Build TrackMatcher from Spotify tracks already in SQLite."""
    spotify_tracks = (
        db.query(Stream.artist_clean, Stream.track_clean, Stream.duration_ms)
        .filter(Stream.platform == "spotify", Stream.duration_ms > 0)
        .all()
    )
    matcher = TrackMatcher()
    for row in spotify_tracks:
        matcher.register_track(row.artist_clean, row.track_clean, row.duration_ms)
    return matcher


def build_video_duration_cache(db: Session) -> dict:
    """Load cached video durations from SQLite."""
    durations = db.query(VideoDuration).all()
    return {d.video_id: d.duration_ms for d in durations}


def process_json_content(
    content: str,
    filename: str,
    db: Session,
    matcher: TrackMatcher,
    duration_cache: dict,
) -> List[Stream]:
    """Inspect and route JSON content to Spotify or YouTube parser."""
    try:
        data = json.loads(content)
    except Exception:
        return []

    # Check YouTube structure
    if isinstance(data, list) and len(data) > 0 and isinstance(data[0], dict):
        sample = data[0]
        if "header" in sample or "titleUrl" in sample or "subtitles" in sample:
            return parse_youtube_json(content, duration_cache=duration_cache, track_matcher=matcher)

    # Check Spotify structure
    if (
        "endsong" in filename.lower()
        or "streaming" in filename.lower()
        or isinstance(data, list)
    ):
        return parse_spotify_json(content)

    return []


@router.post("/upload", response_model=IngestResponse)
async def upload_files(
    background_tasks: BackgroundTasks,
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    """Upload Spotify or Google Takeout JSON files or ZIP archives."""
    matcher = build_track_matcher_from_db(db)
    duration_cache = build_video_duration_cache(db)

    all_parsed_streams: List[Stream] = []

    for file in files:
        file_bytes = await file.read()
        filename = file.filename.lower()

        # Handle ZIP archive
        if filename.endswith(".zip"):
            try:
                with zipfile.ZipFile(io.BytesIO(file_bytes)) as z:
                    for name in z.namelist():
                        lower_name = name.lower()
                        if lower_name.endswith(".json"):
                            with z.open(name) as f:
                                json_str = f.read().decode("utf-8", errors="replace")
                                streams = process_json_content(
                                    json_str, lower_name, db, matcher, duration_cache
                                )
                                all_parsed_streams.extend(streams)
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Failed to read ZIP file: {str(e)}")

        # Handle raw JSON file
        elif filename.endswith(".json"):
            json_str = file_bytes.decode("utf-8", errors="replace")
            streams = process_json_content(json_str, filename, db, matcher, duration_cache)
            all_parsed_streams.extend(streams)

    if not all_parsed_streams:
        return IngestResponse(
            success=False,
            imported_streams=0,
            skipped_duplicates=0,
            spotify_streams=0,
            youtube_streams=0,
            total_in_db=db.query(Stream).count(),
            message="No valid Spotify or YouTube Music history records found in uploaded files.",
        )

    # Deduplicate within the uploaded batch first
    unique_candidates = {}
    for s in all_parsed_streams:
        if s.id not in unique_candidates:
            unique_candidates[s.id] = s

    # Query SQLite for existing IDs in safe batches of 500
    existing_ids = get_existing_stream_ids(db, list(unique_candidates.keys()))

    new_streams: List[Stream] = []
    sp_count = 0
    yt_count = 0

    for stream_id, s in unique_candidates.items():
        if stream_id not in existing_ids:
            new_streams.append(s)
            if s.platform == "spotify":
                sp_count += 1
            else:
                yt_count += 1

    # Bulk insert in safe batches of 1,000
    if new_streams:
        bulk_insert_streams(db, new_streams, chunk_size=1000)
        invalidate_stats_cache()
        invalidate_wrapped_cache()

        # Trigger background artist + track genre sync for newly imported streams
        background_tasks.add_task(sync_genres_worker, None, True)

    total_in_db = db.query(Stream).count()
    skipped_count = len(all_parsed_streams) - len(new_streams)

    return IngestResponse(
        success=True,
        imported_streams=len(new_streams),
        skipped_duplicates=skipped_count,
        spotify_streams=sp_count,
        youtube_streams=yt_count,
        total_in_db=total_in_db,
        message=f"Imported {len(new_streams)} streams ({sp_count} Spotify, {yt_count} YouTube Music). Skipped {skipped_count} duplicates.",
    )
