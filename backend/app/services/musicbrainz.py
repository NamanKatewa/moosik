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


_MB_REL_CACHE: Dict[str, Dict[str, Any]] = {}


async def fetch_artist_relationships_from_mb(artist_name: str) -> Dict[str, Any]:
    """Fetch MusicBrainz artist relations (members, collaborators, producers, tags) with caching."""
    key = (artist_name or "").strip().lower()
    if not key or key == "unknown artist":
        return {"artist": artist_name, "mbid": None, "tags": [], "relations": []}
    if key in _MB_REL_CACHE:
        return _MB_REL_CACHE[key]

    result: Dict[str, Any] = {
        "artist": artist_name,
        "mbid": None,
        "country": None,
        "type": None,
        "disambiguation": None,
        "tags": [],
        "relations": [],
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            search_resp = await client.get(
                "https://musicbrainz.org/ws/2/artist/",
                params={"query": f'artist:"{artist_name}"', "fmt": "json", "limit": "1"},
                headers=HEADERS,
            )
            if search_resp.status_code != 200:
                return result
            artists = search_resp.json().get("artists", [])
            if not artists:
                _MB_REL_CACHE[key] = result
                return result
            primary = artists[0]
            mbid = primary.get("id")
            result["mbid"] = mbid
            result["country"] = primary.get("country")
            result["type"] = primary.get("type")
            result["disambiguation"] = primary.get("disambiguation")
            tags = primary.get("tags", [])
            result["tags"] = [t["name"] for t in tags if t.get("name")][:8]

            if mbid:
                await asyncio.sleep(MUSICBRAINZ_RATE_LIMIT_SECONDS)
                detail_resp = await client.get(
                    f"https://musicbrainz.org/ws/2/artist/{mbid}",
                    params={"inc": "artist-rels+tags", "fmt": "json"},
                    headers=HEADERS,
                )
                if detail_resp.status_code == 200:
                    detail = detail_resp.json()
                    rels = []
                    seen_rel = set()
                    for rel in detail.get("relations", []):
                        target_artist = rel.get("artist") or {}
                        target_name = (target_artist.get("name") or "").strip()
                        rel_type = (rel.get("type") or "related").strip()
                        if not target_name or target_name.lower() == key:
                            continue
                        dedup_key = (target_name.lower(), rel_type.lower())
                        if dedup_key in seen_rel:
                            continue
                        seen_rel.add(dedup_key)
                        rels.append({
                            "name": target_name,
                            "mbid": target_artist.get("id"),
                            "relation": rel_type,
                            "direction": rel.get("direction") or "forward",
                            "attributes": rel.get("attributes") or [],
                        })
                    result["relations"] = rels[:24]
                    if not result["tags"]:
                        result["tags"] = [t["name"] for t in detail.get("tags", []) if t.get("name")][:8]
    except Exception as e:
        logger.warning(f"Error querying MusicBrainz relationships for {artist_name}: {e}")

    _MB_REL_CACHE[key] = result
    return result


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
        resp = await client.get(url, params=params, headers=HEADERS, timeout=6.0)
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
        logger.warning(f"Error querying MusicBrainz for {artist_name}: {type(e).__name__}: {e}")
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
