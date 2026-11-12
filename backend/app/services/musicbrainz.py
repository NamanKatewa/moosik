import asyncio
import datetime
import json
import logging
from typing import Any, Dict, List, Optional
import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session
from ..config import MUSICBRAINZ_RATE_LIMIT_SECONDS
from ..database import SessionLocal
from ..models import ArtistGenre, Stream

logger = logging.getLogger(__name__)

HEADERS = {
    "User-Agent": "moosik/1.0.0 ( local-music-analytics-dashboard; contact@local.dev )",
    "Accept": "application/json",
}

_is_syncing = False


async def fetch_artist_genres_from_mb(client: httpx.AsyncClient, artist_name: str) -> List[str]:
    """Query MusicBrainz API for artist genres and tags."""
    if not artist_name or artist_name == "Unknown Artist":
        return []
    url = "https://musicbrainz.org/ws/2/artist/"
    params = {
        "query": f'artist:"{artist_name}"',
        "fmt": "json",
        "limit": "1",
    }
    try:
        resp = await client.get(url, params=params, headers=HEADERS)
        if resp.status_code == 200:
            data = resp.json()
            artists = data.get("artists", [])
            if artists:
                primary = artists[0]
                tags = primary.get("tags", [])
                genres = [t["name"] for t in tags if "name" in t and t.get("count", 0) > 0]
                # If no tags with count, take all tags
                if not genres and tags:
                    genres = [t["name"] for t in tags if "name" in t]
                return genres[:5]
    except Exception as e:
        logger.warning(f"Error querying MusicBrainz for {artist_name}: {e}")
    return []


def get_genre_sync_status(db: Session) -> Dict[str, Any]:
    """Get count of total, cached, and pending artists."""
    total_artists = db.query(func.count(func.distinct(Stream.artist_clean))).scalar() or 0
    cached_artists = db.query(func.count(ArtistGenre.artist_name)).scalar() or 0
    pending_artists = max(0, total_artists - cached_artists)
    return {
        "total_artists": total_artists,
        "cached_artists": cached_artists,
        "pending_artists": pending_artists,
        "is_syncing": _is_syncing,
    }


async def sync_genres_worker(limit: int = 50):
    """Background worker that queries MusicBrainz at 1 request per second for top un-cached artists."""
    global _is_syncing
    if _is_syncing:
        return
    _is_syncing = True

    try:
        db = SessionLocal()
        try:
            # Find top artists by play count who lack a cache entry
            cached_subquery = db.query(ArtistGenre.artist_name)
            un_cached_artists = (
                db.query(Stream.artist_clean, func.count(Stream.id).label("cnt"))
                .filter(~Stream.artist_clean.in_(cached_subquery))
                .group_by(Stream.artist_clean)
                .order_by(func.count(Stream.id).desc())
                .limit(limit)
                .all()
            )

            if not un_cached_artists:
                return

            async with httpx.AsyncClient(timeout=10.0) as client:
                for row in un_cached_artists:
                    artist = row[0]
                    genres = await fetch_artist_genres_from_mb(client, artist)
                    now = datetime.datetime.utcnow()
                    record = ArtistGenre(
                        artist_name=artist,
                        genres=json.dumps(genres),
                        fetched_at=now,
                    )
                    db.merge(record)
                    db.commit()
                    # MusicBrainz rate limit: 1 call per second
                    await asyncio.sleep(MUSICBRAINZ_RATE_LIMIT_SECONDS)
        finally:
            db.close()
    finally:
        _is_syncing = False
