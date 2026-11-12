import datetime
import re
from typing import Dict, List, Optional
import httpx
from sqlalchemy.orm import Session
from ..models import VideoDuration

ISO_DURATION_RE = re.compile(
    r"^PT(?:(?P<hours>\d+)H)?(?:(?P<minutes>\d+)M)?(?:(?P<seconds>\d+)S)?$",
    re.IGNORECASE,
)


def parse_iso8601_duration_to_ms(duration_str: str) -> int:
    """Convert YouTube ISO 8601 duration string (PT3M45S) to milliseconds."""
    if not duration_str:
        return 0
    match = ISO_DURATION_RE.match(duration_str.strip())
    if not match:
        return 0
    hours = int(match.group("hours") or 0)
    minutes = int(match.group("minutes") or 0)
    seconds = int(match.group("seconds") or 0)
    total_seconds = hours * 3600 + minutes * 60 + seconds
    return total_seconds * 1000


async def fetch_youtube_video_durations(
    api_key: str, video_ids: List[str], db: Session
) -> Dict[str, int]:
    """Fetch video durations from YouTube Data API v3 in batches of 50 and cache in SQLite."""
    if not api_key or not video_ids:
        return {}

    # Check which IDs are already cached in SQLite in batches of 500
    result_map: Dict[str, int] = {}
    chunk_size = 500
    for i in range(0, len(video_ids), chunk_size):
        chunk = video_ids[i : i + chunk_size]
        cached_records = (
            db.query(VideoDuration)
            .filter(VideoDuration.video_id.in_(chunk))
            .all()
        )
        for rec in cached_records:
            result_map[rec.video_id] = rec.duration_ms
    missing_ids = [vid for vid in video_ids if vid not in result_map]

    if not missing_ids:
        return result_map

    # Query in batches of 50
    batch_size = 50
    async with httpx.AsyncClient(timeout=10.0) as client:
        for i in range(0, len(missing_ids), batch_size):
            batch = missing_ids[i : i + batch_size]
            url = "https://www.googleapis.com/youtube/v3/videos"
            params = {
                "part": "contentDetails",
                "id": ",".join(batch),
                "key": api_key,
            }
            try:
                resp = await client.get(url, params=params)
                if resp.status_code == 200:
                    data = resp.json()
                    items = data.get("items", [])
                    now = datetime.datetime.utcnow()
                    for item in items:
                        vid = item.get("id")
                        dur_str = item.get("contentDetails", {}).get("duration", "")
                        dur_ms = parse_iso8601_duration_to_ms(dur_str)
                        if vid and dur_ms > 0:
                            result_map[vid] = dur_ms
                            existing = db.query(VideoDuration).filter(VideoDuration.video_id == vid).first()
                            if not existing:
                                db.add(VideoDuration(video_id=vid, duration_ms=dur_ms, fetched_at=now))
                    db.commit()
                else:
                    # Non-200 (e.g. invalid key or quota exhausted), break gracefully
                    break
            except Exception:
                break

    return result_map
