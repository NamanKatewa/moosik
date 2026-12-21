import asyncio
import datetime
import json
import logging
import re
from collections import Counter
from typing import Any, Dict, List, Optional, Set, Tuple
import httpx
from rapidfuzz import fuzz
from sqlalchemy import desc, func
from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..models import ArtistGenre, Stream, TrackMetadata
from .musicbrainz import MUSICBRAINZ_RATE_LIMIT_SECONDS, fetch_artist_genres_from_mb

logger = logging.getLogger("moosik.genre_service")

_is_syncing = False
_sync_lock = asyncio.Lock()
_inflight_tracks: Set[str] = set()
_RETRY_EMPTY_AFTER_DAYS = 7


def make_track_meta_key(artist: str, track: str) -> str:
    return f"{(artist or '').strip().lower()}::{(track or '').strip().lower()}"[:510]


def _normalize_for_match(text: str) -> str:
    if not text:
        return ""
    s = re.sub(r"\(.*?\)|\[.*?\]", "", text)
    s = re.sub(r"\b(feat\.|ft\.|with)\b.*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[^\w\s]", " ", s.lower())
    return " ".join(s.split())


def _parse_genres_json(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except Exception:
        pass
    return []


def get_all_genre_maps(db: Session) -> Tuple[Dict[str, List[str]], Dict[str, str]]:
    """Return (artist_genre_map, track_genre_map) with canonicalized genre names."""
    from .wrapped import normalize_genre

    artist_map: Dict[str, List[str]] = {}
    for artist_name, raw_genres in db.query(ArtistGenre.artist_name, ArtistGenre.genres).all():
        if not artist_name:
            continue
        tags = _parse_genres_json(raw_genres)
        normed: List[str] = []
        for t in tags:
            g = normalize_genre(t) or t.strip().title()
            if g and g not in normed:
                normed.append(g)
        if normed:
            artist_map[artist_name.strip().lower()] = normed

    track_map: Dict[str, str] = {}
    for meta_id, raw_genre in db.query(TrackMetadata.id, TrackMetadata.genre).filter(TrackMetadata.genre.isnot(None)).all():
        if not meta_id or not raw_genre:
            continue
        g = normalize_genre(raw_genre) or raw_genre.strip().title()
        if g:
            track_map[meta_id] = g

    return artist_map, track_map


def resolve_genres_for_track(
    artist_map: Dict[str, List[str]],
    track_map: Dict[str, str],
    track: Optional[str],
    artist: Optional[str],
) -> List[str]:
    """Resolve genres for a specific track, preferring track-level genre and falling back to artist."""
    out: List[str] = []
    if track and artist:
        tg = track_map.get(make_track_meta_key(artist, track))
        if tg:
            out.append(tg)
    if artist:
        for ag in artist_map.get(artist.strip().lower(), []):
            if ag not in out:
                out.append(ag)
    return out


def _split_artist_candidates(artist_name: str) -> List[str]:
    """Return primary artist first for multi-artist credits like 'A, B | C' so iTunes matches in 1 call."""
    raw = (artist_name or "").strip()
    if not raw:
        return []
    parts = [p.strip() for p in re.split(r"[,|&]|\bx\b|\bfeat\.?\b|\bft\.?\b", raw, flags=re.IGNORECASE) if p.strip()]
    if len(parts) > 1:
        candidates = parts[:2]
        if raw not in candidates:
            candidates.append(raw)
        return candidates
    return [raw]


async def fetch_itunes_artist_genres(client: httpx.AsyncClient, artist_name: str) -> List[str]:
    if not artist_name or artist_name == "Unknown Artist":
        return []
    for candidate in _split_artist_candidates(artist_name):
        try:
            for country in ("IN", "US"):
                resp = await client.get(
                    "https://itunes.apple.com/search",
                    params={"term": candidate, "entity": "musicArtist", "limit": 3, "country": country},
                    timeout=5.0,
                )
                if resp.status_code in (403, 429):
                    await asyncio.sleep(1.5)
                    continue
                if resp.status_code == 200:
                    for item in resp.json().get("results", []):
                        score = fuzz.token_sort_ratio(
                            _normalize_for_match(candidate),
                            _normalize_for_match(item.get("artistName", "")),
                        )
                        if score >= 75:
                            g = (item.get("primaryGenreName") or "").strip()
                            if g and g.lower() != "music":
                                return [g.lower()]
        except Exception:
            pass
    return []


async def fetch_itunes_track_info(
    client: httpx.AsyncClient,
    track_name: str,
    artist_name: str,
) -> Optional[Dict[str, Any]]:
    if not track_name or not artist_name or artist_name == "Unknown Artist":
        return None
    norm_t = _normalize_for_match(track_name)
    primary_artist = _split_artist_candidates(artist_name)[-1] if "," in artist_name else artist_name
    norm_a = _normalize_for_match(primary_artist)
    if not norm_t:
        return None
    try:
        for country in ("IN", "US"):
            resp = await client.get(
                "https://itunes.apple.com/search",
                params={
                    "term": f"{primary_artist} {track_name}",
                    "entity": "song",
                    "limit": 5,
                    "country": country,
                },
                timeout=5.0,
            )
            if resp.status_code in (403, 429):
                await asyncio.sleep(1.5)
                continue
            if resp.status_code != 200:
                continue
            best_score = 0.0
            best_item = None
            for item in resp.json().get("results", []):
                t_score = fuzz.token_sort_ratio(norm_t, _normalize_for_match(item.get("trackName", "")))
                a_score = fuzz.token_sort_ratio(norm_a, _normalize_for_match(item.get("artistName", "")))
                combo = t_score * 0.65 + a_score * 0.35
                if t_score >= 65 and (a_score >= 55 or t_score >= 88) and combo > best_score:
                    best_score = combo
                    best_item = item
            if best_item and best_item.get("primaryGenreName"):
                rel_date = best_item.get("releaseDate")
                rel_year = None
                if rel_date and len(rel_date) >= 4 and rel_date[:4].isdigit():
                    rel_year = int(rel_date[:4])
                art = best_item.get("artworkUrl100")
                if art:
                    art = re.sub(r"\d+x\d+bb\.(jpg|png)", "600x600bb.jpg", art)
                return {
                    "genre": best_item["primaryGenreName"].strip(),
                    "album_name": best_item.get("collectionName"),
                    "release_date": rel_date[:10] if rel_date else None,
                    "release_year": rel_year,
                    "artwork_url": art,
                    "preview_url": best_item.get("previewUrl"),
                }
    except Exception:
        pass
    return None


def _upsert_artist_genre(db: Session, artist_name: str, genres: List[str], now: datetime.datetime) -> None:
    clean_name = artist_name.strip()
    existing = db.get(ArtistGenre, clean_name)
    if not existing:
        existing = (
            db.query(ArtistGenre)
            .filter(func.lower(ArtistGenre.artist_name) == clean_name.lower())
            .first()
        )
    payload = json.dumps(genres)
    if existing:
        existing.genres = payload
        existing.fetched_at = now
    else:
        db.merge(ArtistGenre(artist_name=clean_name, genres=payload, fetched_at=now))


def _upsert_track_genre(
    db: Session,
    track_name: str,
    artist_name: str,
    info: Optional[Dict[str, Any]],
    fallback_genre: Optional[str],
    video_id: Optional[str],
    now: datetime.datetime,
) -> Optional[str]:
    key = make_track_meta_key(artist_name, track_name)
    genre_val = (info or {}).get("genre") or fallback_genre
    existing = db.query(TrackMetadata).filter(TrackMetadata.id == key).first()
    if existing:
        if genre_val and not existing.genre:
            existing.genre = genre_val[:128]
        if info:
            existing.album_name = existing.album_name or info.get("album_name")
            existing.release_year = existing.release_year or info.get("release_year")
            existing.release_date = existing.release_date or info.get("release_date")
            existing.artwork_url = existing.artwork_url or info.get("artwork_url")
            existing.preview_url = existing.preview_url or info.get("preview_url")
        if video_id and not existing.ytm_video_id:
            existing.ytm_video_id = video_id
        existing.fetched_at = now
        return existing.genre
    if not genre_val:
        return None
    db.add(
        TrackMetadata(
            id=key,
            track_clean=track_name,
            artist_clean=artist_name,
            album_name=(info or {}).get("album_name"),
            release_year=(info or {}).get("release_year"),
            release_date=(info or {}).get("release_date"),
            artwork_url=(info or {}).get("artwork_url"),
            preview_url=(info or {}).get("preview_url"),
            ytm_video_id=video_id,
            genre=genre_val[:128],
            source="itunes" if info else "artist_fallback",
            fetched_at=now,
        )
    )
    return genre_val


def get_genre_sync_status(db: Session) -> Dict[str, Any]:
    """Get count of total, cached, and pending artists and tracks in streams."""
    stream_artists = {
        r[0].strip().lower()
        for r in db.query(Stream.artist_clean)
        .filter(Stream.artist_clean != "", Stream.artist_clean != "Unknown Artist")
        .distinct()
        .all()
        if r[0]
    }
    cached_artist_keys = {
        r[0].strip().lower()
        for r in db.query(ArtistGenre.artist_name)
        .filter(ArtistGenre.genres != "[]", ArtistGenre.genres != "")
        .all()
        if r[0]
    }
    total_artists = len(stream_artists)
    cached_artists = len(stream_artists & cached_artist_keys)
    pending_artists = max(0, total_artists - cached_artists)

    stream_track_keys = {
        make_track_meta_key(r[0], r[1])
        for r in db.query(Stream.artist_clean, Stream.track_clean)
        .filter(
            Stream.track_clean != "",
            Stream.artist_clean != "",
            Stream.artist_clean != "Unknown Artist",
        )
        .distinct()
        .all()
        if r[0] and r[1]
    }
    cached_track_keys = {
        r[0]
        for r in db.query(TrackMetadata.id)
        .filter(TrackMetadata.genre.isnot(None), TrackMetadata.genre != "")
        .all()
        if r[0]
    }
    total_tracks = len(stream_track_keys)
    cached_tracks = len(stream_track_keys & cached_track_keys)
    pending_tracks = max(0, total_tracks - cached_tracks)

    return {
        "total_artists": total_artists,
        "cached_artists": cached_artists,
        "pending_artists": pending_artists,
        "total_tracks": total_tracks,
        "cached_tracks": cached_tracks,
        "pending_tracks": pending_tracks,
        "is_syncing": _is_syncing,
    }


async def sync_genres_worker(
    limit: Optional[int] = None,
    include_tracks: bool = True,
    force_retry_empty: bool = False,
) -> None:
    """Enrich missing or empty artist genres and per-track genres across the DB."""
    global _is_syncing
    if _sync_lock.locked():
        return

    async with _sync_lock:
        _is_syncing = True
        try:
            db = SessionLocal()
            try:
                now = datetime.datetime.utcnow()
                retry_cutoff = now - datetime.timedelta(days=_RETRY_EMPTY_AFTER_DAYS)

                # 1. Collect all artists ordered by play count
                artist_rows = (
                    db.query(Stream.artist_clean, func.count(Stream.id).label("cnt"))
                    .filter(Stream.artist_clean != "", Stream.artist_clean != "Unknown Artist")
                    .group_by(func.lower(Stream.artist_clean))
                    .order_by(desc("cnt"))
                    .all()
                )

                existing_ag: Dict[str, ArtistGenre] = {
                    ag.artist_name.strip().lower(): ag
                    for ag in db.query(ArtistGenre).all()
                    if ag.artist_name
                }

                artists_to_sync: List[str] = []
                for artist_name, _ in artist_rows:
                    ag = existing_ag.get(artist_name.strip().lower())
                    if not ag:
                        artists_to_sync.append(artist_name)
                    else:
                        parsed = _parse_genres_json(ag.genres)
                        if not parsed and (force_retry_empty or not ag.fetched_at or ag.fetched_at < retry_cutoff):
                            artists_to_sync.append(artist_name)

                if limit is not None:
                    artists_to_sync = artists_to_sync[:limit]

                async with httpx.AsyncClient(timeout=8.0) as client:
                    sem = asyncio.Semaphore(5)

                    async def _lookup_artist(name: str) -> Tuple[str, List[str]]:
                        async with sem:
                            g = await fetch_itunes_artist_genres(client, name)
                            await asyncio.sleep(0.05)
                            return name, g

                    # Fast concurrent iTunes sweep for artists in chunks of 25
                    mb_fallback_artists: List[str] = []
                    for start in range(0, len(artists_to_sync), 25):
                        chunk = artists_to_sync[start : start + 25]
                        results = await asyncio.gather(*[_lookup_artist(a) for a in chunk])
                        for artist_name, genres in results:
                            if not genres:
                                track_genres = [
                                    r[0]
                                    for r in db.query(TrackMetadata.genre)
                                    .filter(
                                        func.lower(TrackMetadata.artist_clean) == artist_name.strip().lower(),
                                        TrackMetadata.genre.isnot(None),
                                        TrackMetadata.genre != "",
                                    )
                                    .all()
                                ]
                                if track_genres:
                                    genres = [g.lower() for g, _ in Counter(track_genres).most_common(3)]
                            if genres:
                                _upsert_artist_genre(db, artist_name, genres, datetime.datetime.utcnow())
                            else:
                                mb_fallback_artists.append(artist_name)
                        db.commit()

                    if include_tracks:
                        artist_fallback_map: Dict[str, str] = {}
                        for ag in db.query(ArtistGenre).all():
                            if ag.artist_name:
                                parsed = _parse_genres_json(ag.genres)
                                if parsed:
                                    artist_fallback_map[ag.artist_name.strip().lower()] = parsed[0].title()

                        existing_track_genres = {
                            r[0]
                            for r in db.query(TrackMetadata.id)
                            .filter(TrackMetadata.genre.isnot(None), TrackMetadata.genre != "")
                            .all()
                        }

                        track_rows = (
                            db.query(
                                Stream.track_clean,
                                Stream.artist_clean,
                                func.max(Stream.video_id).label("vid"),
                                func.count(Stream.id).label("cnt"),
                            )
                            .filter(
                                Stream.track_clean != "",
                                Stream.artist_clean != "",
                                Stream.artist_clean != "Unknown Artist",
                            )
                            .group_by(func.lower(Stream.artist_clean), func.lower(Stream.track_clean))
                            .order_by(desc("cnt"))
                            .all()
                        )

                        tracks_to_sync = [
                            (t, a, vid)
                            for t, a, vid, _ in track_rows
                            if make_track_meta_key(a, t) not in existing_track_genres
                        ]
                        if limit is not None:
                            tracks_to_sync = tracks_to_sync[:limit]

                        async def _lookup_track(t_name: str, a_name: str, vid: Optional[str]):
                            async with sem:
                                info = await fetch_itunes_track_info(client, t_name, a_name)
                                await asyncio.sleep(0.05)
                                return t_name, a_name, vid, info

                        for start in range(0, len(tracks_to_sync), 25):
                            chunk = tracks_to_sync[start : start + 25]
                            results = await asyncio.gather(*[_lookup_track(t, a, v) for t, a, v in chunk])
                            for track_name, artist_name, vid, info in results:
                                fallback_g = artist_fallback_map.get(artist_name.strip().lower())
                                _upsert_track_genre(
                                    db,
                                    track_name,
                                    artist_name,
                                    info,
                                    fallback_g,
                                    vid,
                                    datetime.datetime.utcnow(),
                                )
                                if info and info.get("genre") and artist_name.strip().lower() not in artist_fallback_map:
                                    artist_fallback_map[artist_name.strip().lower()] = info["genre"]
                                    _upsert_artist_genre(
                                        db,
                                        artist_name,
                                        [info["genre"].lower()],
                                        datetime.datetime.utcnow(),
                                    )
                            db.commit()

                    # MusicBrainz fallback only for up to 20 remaining misses so slow/blocked MB doesn't stall sync
                    for idx, artist_name in enumerate(mb_fallback_artists[:20]):
                        mb_candidate = _split_artist_candidates(artist_name)[0] if "," in artist_name else artist_name
                        genres = await fetch_artist_genres_from_mb(client, mb_candidate)
                        _upsert_artist_genre(db, artist_name, genres, datetime.datetime.utcnow())
                        if (idx + 1) % 10 == 0:
                            db.commit()
                        await asyncio.sleep(MUSICBRAINZ_RATE_LIMIT_SECONDS)
                    db.commit()

                # Invalidate caches so new genres show up immediately
                try:
                    from .stats import invalidate_stats_cache
                    from .wrapped import invalidate_wrapped_cache
                    from .playground import invalidate_playground_cache

                    invalidate_stats_cache()
                    invalidate_wrapped_cache()
                    invalidate_playground_cache()
                except Exception:
                    pass
            finally:
                db.close()
        finally:
            _is_syncing = False


async def enrich_single_track_and_artist(
    track_name: str,
    artist_name: str,
    video_id: Optional[str] = None,
) -> None:
    """Enrich a single played track + its artist in the background without blocking playback."""
    key = make_track_meta_key(artist_name, track_name)
    if not track_name or not artist_name or artist_name == "Unknown Artist" or key in _inflight_tracks:
        return
    _inflight_tracks.add(key)
    try:
        db = SessionLocal()
        try:
            now = datetime.datetime.utcnow()
            meta = db.query(TrackMetadata).filter(TrackMetadata.id == key).first()
            ag = (
                db.query(ArtistGenre)
                .filter(func.lower(ArtistGenre.artist_name) == artist_name.strip().lower())
                .first()
            )
            has_track_genre = bool(meta and meta.genre)
            has_artist_genre = bool(ag and _parse_genres_json(ag.genres))
            if has_track_genre and has_artist_genre:
                return

            async with httpx.AsyncClient(timeout=6.0) as client:
                artist_genres = _parse_genres_json(ag.genres) if ag else []
                if not artist_genres:
                    artist_genres = await fetch_itunes_artist_genres(client, artist_name)
                    if not artist_genres:
                        artist_genres = await fetch_artist_genres_from_mb(client, artist_name)
                    if artist_genres:
                        _upsert_artist_genre(db, artist_name, artist_genres, now)

                if not has_track_genre:
                    info = await fetch_itunes_track_info(client, track_name, artist_name)
                    fallback_g = artist_genres[0].title() if artist_genres else None
                    resolved_g = _upsert_track_genre(db, track_name, artist_name, info, fallback_g, video_id, now)
                    if resolved_g and not artist_genres:
                        _upsert_artist_genre(db, artist_name, [resolved_g.lower()], now)

                db.commit()
        finally:
            db.close()
    except Exception as e:
        logger.debug(f"Background single-track genre enrichment skipped for {track_name}: {e}")
    finally:
        _inflight_tracks.discard(key)


def schedule_track_genre_enrichment(
    track_name: str,
    artist_name: str,
    video_id: Optional[str] = None,
) -> None:
    """Fire-and-forget scheduler safe from both async event loops and worker threads."""
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(enrich_single_track_and_artist(track_name, artist_name, video_id))
    except RuntimeError:
        pass
