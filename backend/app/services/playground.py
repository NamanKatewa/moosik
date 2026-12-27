import datetime
import json
import logging
import math
import random
import re
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import httpx
from rapidfuzz import fuzz
from sqlalchemy import Integer, case, desc, func, text
from sqlalchemy.orm import Session

from ..config import DEFAULT_TIMEZONE
from ..models import (
    ArtistGenre,
    LocalPlaylistTrack,
    PlayerTrackItem,
    Stream,
    SyncedLyricsCache,
    TrackMetadata,
)
from ..normalizer.cleaner import clean_artist_name, clean_track_title
from .genre_service import get_all_genre_maps, resolve_genres_for_track
from .musicbrainz import fetch_artist_relationships_from_mb
from .stats import get_timezone_modifier
from .wrapped import normalize_genre
from .wrapped_enrichment import make_track_meta_key
from .ytm_player import _get_ytm, _normalize_track

logger = logging.getLogger("moosik.playground")

_PLAYGROUND_CACHE: Dict[str, Any] = {}
_TRACK_RESOLVE_CACHE: Dict[Tuple[str, str], PlayerTrackItem] = {}
_COVER_ART_CACHE: Dict[str, Optional[str]] = {}
_RESOLVE_POOL = ThreadPoolExecutor(max_workers=6)


def _is_video_thumbnail_url(url: Optional[str]) -> bool:
    if not url:
        return True
    low = url.lower()
    return "i.ytimg.com/vi/" in low or "img.youtube.com/vi/" in low


def _norm_cover_query(text_val: str) -> str:
    s = re.sub(r"\(.*?\)|\[.*?\]", "", text_val or "")
    s = re.sub(r"\b(feat\.|ft\.|with)\b.*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[^\w\s]", " ", s.lower())
    return " ".join(s.split())


def _fetch_itunes_cover_art(track_name: str, artist_name: str) -> Optional[str]:
    """Fetch official square album cover art from iTunes (never YouTube video thumbnails)."""
    key = make_track_meta_key(artist_name, track_name)
    if key in _COVER_ART_CACHE:
        return _COVER_ART_CACHE[key]
    norm_t = _norm_cover_query(track_name)
    primary_artist = re.split(r"[,|&]|\bx\b|\bfeat\.?\b|\bft\.?\b", artist_name or "", flags=re.IGNORECASE)[0].strip()
    norm_a = _norm_cover_query(primary_artist)
    if not norm_t or not primary_artist or primary_artist.lower() == "unknown artist":
        _COVER_ART_CACHE[key] = None
        return None
    try:
        with httpx.Client(timeout=4.0) as client:
            for country in ("IN", "US"):
                resp = client.get(
                    "https://itunes.apple.com/search",
                    params={
                        "term": f"{primary_artist} {track_name}",
                        "entity": "song",
                        "limit": 5,
                        "country": country,
                    },
                )
                if resp.status_code != 200:
                    continue
                best_score = 0.0
                best_art: Optional[str] = None
                for item in resp.json().get("results", []):
                    art = item.get("artworkUrl100")
                    if not art:
                        continue
                    t_score = fuzz.token_sort_ratio(norm_t, _norm_cover_query(item.get("trackName", "")))
                    a_score = fuzz.token_sort_ratio(norm_a, _norm_cover_query(item.get("artistName", "")))
                    combo = t_score * 0.65 + a_score * 0.35
                    if t_score >= 68 and a_score >= 60 and combo > best_score:
                        best_score = combo
                        best_art = re.sub(r"\d+x\d+bb\.(jpg|png)", "600x600bb.jpg", art)
                if best_art:
                    _COVER_ART_CACHE[key] = best_art
                    return best_art
    except Exception as e:
        logger.debug(f"iTunes cover art lookup failed for {artist_name} - {track_name}: {e}")
    _COVER_ART_CACHE[key] = None
    return None


def _genre_weather_profile(top_genre: Optional[str]) -> Optional[Dict[str, str]]:
    """Map dominant genre to a sky palette and fallback mood so sound shapes the atmosphere."""
    g = (top_genre or "").strip().lower()
    if not g or g == "mixed signals":
        return None
    if any(k in g for k in ("r&b", "soul", "jazz", "ambient", "lo-fi", "lofi", "shoegaze", "dream pop", "neo-classical")):
        return {
            "sky_top": "#0B132B",
            "sky_bottom": "#2E1F5E",
            "glow": "#A5B4FC",
            "condition": "haze",
            "particle": "stars",
            "title": "Velvet Drift",
        }
    if any(k in g for k in ("hip hop", "hip-hop", "rap", "trap", "drill")):
        return {
            "sky_top": "#1D0D1A",
            "sky_bottom": "#5C1D2E",
            "glow": "#FB7185",
            "condition": "storm",
            "particle": "lightning",
            "title": "Low-End Pulse",
        }
    if any(k in g for k in ("electronic", "house", "techno", "dance", "synth", "garage", "afro", "edm", "dubstep")):
        return {
            "sky_top": "#072227",
            "sky_bottom": "#0F4C5C",
            "glow": "#2DD4BF",
            "condition": "prism",
            "particle": "rain",
            "title": "Neon Current",
        }
    if any(k in g for k in ("rock", "metal", "punk", "grunge", "alt rock", "indie rock")):
        return {
            "sky_top": "#1F110F",
            "sky_bottom": "#5B1E1A",
            "glow": "#F97316",
            "condition": "storm",
            "particle": "lightning",
            "title": "Static Front",
        }
    if any(k in g for k in ("bollywood", "hindi", "punjabi", "filmi", "pop", "indie", "folk", "acoustic", "bossa", "singer")):
        return {
            "sky_top": "#261509",
            "sky_bottom": "#6B3112",
            "glow": "#FBBF24",
            "condition": "golden",
            "particle": "sunbeams",
            "title": "Warm Horizon",
        }
    return None


def _resolve_album_cover_for_track(
    track_name: str,
    artist_name: str,
    existing_art: Optional[str],
) -> Optional[str]:
    if existing_art and not _is_video_thumbnail_url(existing_art):
        return existing_art
    art = _fetch_itunes_cover_art(track_name, artist_name)
    if art:
        return art
    # Fallback to YTM song search only if it returns square lh3/yt3 cover art, never a video thumbnail
    try:
        resolved = _resolve_ytm_track_cached(track_name, artist_name)
        if resolved and resolved.artwork_url and not _is_video_thumbnail_url(resolved.artwork_url):
            return re.sub(r"=w\d+-h\d+", "=w544-h544", resolved.artwork_url)
    except Exception:
        pass
    return existing_art if existing_art and not _is_video_thumbnail_url(existing_art) else None


def _backfill_missing_covers(
    db: Session,
    meta_map: Dict[str, TrackMetadata],
    pairs: List[Tuple[str, str]],
    max_lookups: int = 16,
) -> Dict[str, str]:
    """Concurrently fetch missing square album covers and cache them in TrackMetadata."""
    missing: List[Tuple[str, str, str]] = []
    seen: set = set()
    for artist, track in pairs:
        if not artist or not track:
            continue
        key = make_track_meta_key(artist, track)
        if key in seen:
            continue
        seen.add(key)
        meta = meta_map.get(key)
        existing = meta.artwork_url if meta else None
        if existing and not _is_video_thumbnail_url(existing):
            continue
        missing.append((key, artist, track))
        if len(missing) >= max_lookups:
            break

    if not missing:
        return {}

    fetched: Dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [
            (key, artist, track, pool.submit(_resolve_album_cover_for_track, track, artist, None))
            for key, artist, track in missing
        ]
        for key, artist, track, fut in futures:
            try:
                art = fut.result(timeout=6.0)
            except Exception:
                art = None
            if art:
                fetched[key] = art
                meta = meta_map.get(key)
                if meta:
                    meta.artwork_url = art
                else:
                    new_meta = TrackMetadata(
                        id=key,
                        artist_clean=artist,
                        track_clean=track,
                        artwork_url=art,
                        fetched_at=datetime.datetime.utcnow(),
                    )
                    db.add(new_meta)
                    meta_map[key] = new_meta
    if fetched:
        try:
            db.commit()
        except Exception:
            db.rollback()
    return fetched

GENRE_HUE_MAP: List[Tuple[str, int]] = [
    ("hip hop", 265),
    ("rap", 272),
    ("trap", 280),
    ("r&b", 328),
    ("soul", 336),
    ("pop", 348),
    ("indie", 168),
    ("rock", 14),
    ("shoegaze", 215),
    ("electronic", 190),
    ("house", 184),
    ("ambient", 205),
    ("bollywood", 38),
    ("punjabi", 28),
    ("jazz", 45),
    ("classical", 55),
]

BLIND_SPOT_SEEDS = [
    {"bucket": "1970s Soul & Funk", "decade": 1970, "genre": "Soul", "seed_query": "Marvin Gaye What's Going On"},
    {"bucket": "1980s Synth & New Wave", "decade": 1980, "genre": "New Wave", "seed_query": "Depeche Mode Enjoy the Silence"},
    {"bucket": "1990s Trip-Hop & Shoegaze", "decade": 1990, "genre": "Shoegaze & Dream Pop", "seed_query": "Portishead Glory Box"},
    {"bucket": "Jazz & Fusion", "decade": None, "genre": "Jazz", "seed_query": "Miles Davis So What"},
    {"bucket": "Ambient & Neo-Classical", "decade": None, "genre": "Ambient", "seed_query": "Nils Frahm Says"},
    {"bucket": "Bossa Nova & MPB", "decade": 1960, "genre": "Bossa Nova", "seed_query": "Stan Getz The Girl From Ipanema"},
    {"bucket": "UK Garage & 2-Step", "decade": None, "genre": "UK Garage", "seed_query": "Burial Archangel"},
    {"bucket": "Desert Blues & Afrobeat", "decade": None, "genre": "Afrobeat", "seed_query": "Tinariwen Cler Achel"},
]


def invalidate_playground_cache() -> None:
    _PLAYGROUND_CACHE.clear()


def _tz_modifier(tz_name: str) -> str:
    """Return a single SQLite-safe bound modifier string like '+330 minutes'."""
    raw = get_timezone_modifier(tz_name)
    # get_timezone_modifier returns e.g. "+5 hours', '+30 minutes" for f-string interpolation;
    # convert into a single "+330 minutes" modifier safe for bound :tz parameters.
    import re
    total_mins = 0
    for sign_s, val_s, unit in re.findall(r"([+-])(\d+)\s+(hour|minute)", raw):
        sign = -1 if sign_s == "-" else 1
        val = int(val_s)
        total_mins += sign * (val * 60 if unit == "hour" else val)
    return f"{'+' if total_mins >= 0 else '-'}{abs(total_mins)} minutes"


def _format_duration_text(seconds: Optional[int]) -> Optional[str]:
    if not seconds or seconds <= 0:
        return None
    m, s = divmod(int(seconds), 60)
    return f"{m}:{s:02d}"


def _genre_to_hue(genre: Optional[str]) -> int:
    if not genre:
        return 215
    low = genre.lower()
    for needle, hue in GENRE_HUE_MAP:
        if needle in low:
            return hue
    return (sum(ord(c) for c in low) * 29) % 360


def _time_window_label(hour: int) -> str:
    if 5 <= hour < 12:
        return "morning"
    if 12 <= hour < 17:
        return "afternoon"
    if 17 <= hour < 22:
        return "evening"
    return "late at night"


def _clean_for_match(value: Optional[str]) -> str:
    return (value or "").strip().lower()


def _get_artist_genre_map(db: Session) -> Dict[str, List[str]]:
    rows = db.query(ArtistGenre.artist_name, ArtistGenre.genres).all()
    out: Dict[str, List[str]] = {}
    for artist_name, raw_genres in rows:
        if not artist_name:
            continue
        try:
            tags = json.loads(raw_genres or "[]")
        except Exception:
            tags = []
        normed: List[str] = []
        for t in tags:
            g = normalize_genre(t)
            if g and g not in normed:
                normed.append(g)
        if normed:
            out[artist_name.strip().lower()] = normed
    return out


def _get_track_meta_map(db: Session) -> Dict[str, TrackMetadata]:
    rows = db.query(TrackMetadata).all()
    return {r.id: r for r in rows if r.id}


def _resolve_ytm_track_cached(
    title: str,
    artist: str,
    fallback_duration_sec: Optional[int] = None,
    fallback_artwork: Optional[str] = None,
) -> Optional[PlayerTrackItem]:
    key = (_clean_for_match(artist), _clean_for_match(title))
    if key in _TRACK_RESOLVE_CACHE:
        return _TRACK_RESOLVE_CACHE[key]
    norm_t = _norm_cover_query(title)
    primary_artist = re.split(r"[,|&]|\bx\b|\bfeat\.?\b|\bft\.?\b", artist or "", flags=re.IGNORECASE)[0].strip()
    norm_a = _norm_cover_query(primary_artist) if primary_artist and primary_artist.lower() != "unknown artist" else ""
    try:
        ytm = _get_ytm(require_auth=False)
        query = f"{artist} - {title}" if artist and artist != "Unknown Artist" else title
        results = ytm.search(query, filter="songs", limit=5) or []
        best_norm: Optional[PlayerTrackItem] = None
        best_score = 0.0
        for raw in results:
            norm = _normalize_track(raw, fallback_artwork=fallback_artwork)
            if not norm or not norm.video_id:
                continue
            cand_t = _norm_cover_query(norm.title or "")
            cand_a = _norm_cover_query(norm.artist or "")
            if not cand_t or not norm_t:
                continue
            t_score = fuzz.token_sort_ratio(norm_t, cand_t)
            if norm_t in cand_t or cand_t in norm_t:
                t_score = max(t_score, 85.0)
            a_score = fuzz.partial_ratio(norm_a, cand_a) if norm_a and cand_a else 0.0
            if norm_a:
                if t_score < 68 or a_score < 60:
                    continue
                combo = t_score * 0.65 + a_score * 0.35
            else:
                if t_score < 80:
                    continue
                combo = t_score
            if combo > best_score:
                best_score = combo
                best_norm = norm
        if best_norm:
            if not best_norm.duration_seconds and fallback_duration_sec:
                best_norm.duration_seconds = fallback_duration_sec
                best_norm.duration_text = _format_duration_text(fallback_duration_sec)
            if len(_TRACK_RESOLVE_CACHE) > 600:
                _TRACK_RESOLVE_CACHE.clear()
            _TRACK_RESOLVE_CACHE[key] = best_norm
            return best_norm
    except Exception as e:
        logger.debug(f"YTM resolve skipped for {artist} - {title}: {e}")
    return None


def _resolve_items_parallel(
    candidates: List[Dict[str, Any]],
    max_items: int = 8,
) -> List[PlayerTrackItem]:
    """Resolve a list of {title, artist, duration_seconds?, artwork_url?, video_id?} into playable tracks."""
    picked = candidates[:max_items]
    out: List[Optional[PlayerTrackItem]] = [None] * len(picked)

    def _work(idx: int, item: Dict[str, Any]) -> Tuple[int, Optional[PlayerTrackItem]]:
        vid = item.get("video_id")
        title = (item.get("title") or "").strip()
        artist = (item.get("artist") or "Unknown Artist").strip()
        dur = item.get("duration_seconds")
        art = item.get("artwork_url")
        if vid and art:
            return idx, PlayerTrackItem(
                video_id=vid,
                title=title,
                artist=artist,
                album=item.get("album"),
                duration_seconds=dur,
                duration_text=_format_duration_text(dur),
                artwork_url=art,
                source="history",
            )
        resolved = _resolve_ytm_track_cached(title, artist, dur, art)
        if vid and resolved:
            if not resolved.artwork_url:
                resolved.artwork_url = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
            return idx, PlayerTrackItem(
                video_id=vid,
                title=title or resolved.title,
                artist=artist or resolved.artist,
                album=resolved.album or item.get("album"),
                duration_seconds=dur or resolved.duration_seconds,
                duration_text=_format_duration_text(dur or resolved.duration_seconds),
                artwork_url=resolved.artwork_url,
                source="history",
            )
        if vid and not resolved:
            return idx, PlayerTrackItem(
                video_id=vid,
                title=title,
                artist=artist,
                album=item.get("album"),
                duration_seconds=dur,
                duration_text=_format_duration_text(dur),
                artwork_url=f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                source="history",
            )
        return idx, resolved

    futures = [_RESOLVE_POOL.submit(_work, i, c) for i, c in enumerate(picked)]
    for fut in futures:
        try:
            idx, track = fut.result(timeout=10)
            out[idx] = track
        except Exception:
            pass
    return [t for t in out if t is not None]


# ---------------------------------------------------------------------------
# 1. "You and this song" card
# ---------------------------------------------------------------------------

def get_track_story(
    db: Session,
    title: str,
    artist: str,
    video_id: Optional[str] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    tz_mod = _tz_modifier(tz_name)
    cleaned_title = clean_track_title(title)
    cleaned_artist = clean_artist_name(artist) if artist else ""
    t_low = _clean_for_match(cleaned_title or title)
    a_low = _clean_for_match(cleaned_artist or artist)
    raw_t_low = _clean_for_match(title)
    raw_a_low = _clean_for_match(artist)

    # Prefer cleaned (track_clean, artist_clean) match, fall back to raw, video_id, or primary artist
    rows = []
    for cand_t, cand_a in [(t_low, a_low), (raw_t_low, raw_a_low)]:
        if cand_t and cand_a:
            rows = (
                db.query(
                    Stream.played_at,
                    Stream.duration_ms,
                    Stream.is_qualified_play,
                    Stream.album_clean,
                    Stream.artist_clean,
                    Stream.track_clean,
                )
                .filter(
                    func.lower(Stream.track_clean) == cand_t,
                    func.lower(Stream.artist_clean) == cand_a,
                )
                .order_by(Stream.played_at.asc())
                .all()
            )
            if rows:
                break
    if not rows and video_id:
        rows = (
            db.query(
                Stream.played_at,
                Stream.duration_ms,
                Stream.is_qualified_play,
                Stream.album_clean,
                Stream.artist_clean,
                Stream.track_clean,
            )
            .filter(Stream.video_id == video_id)
            .order_by(Stream.played_at.asc())
            .all()
        )
    if not rows and t_low:
        # Handle feat. differences by checking cleaned track match + primary artist substring
        primary_artist = a_low.split(",")[0].split("&")[0].strip()
        if primary_artist:
            rows = (
                db.query(
                    Stream.played_at,
                    Stream.duration_ms,
                    Stream.is_qualified_play,
                    Stream.album_clean,
                    Stream.artist_clean,
                    Stream.track_clean,
                )
                .filter(
                    func.lower(Stream.track_clean) == t_low,
                    func.lower(Stream.artist_clean).contains(primary_artist),
                )
                .order_by(Stream.played_at.asc())
                .all()
            )

    artist_total_plays = 0
    if a_low:
        primary_artist = a_low.split(",")[0].split("&")[0].strip()
        artist_total_plays = (
            db.query(func.count(Stream.id))
            .filter(
                Stream.is_qualified_play == True,
                func.lower(Stream.artist_clean) == (primary_artist or a_low),
            )
            .scalar()
            or 0
        )

    if not rows:
        return {
            "found": False,
            "play_count": 0,
            "qualified_plays": 0,
            "total_minutes": 0.0,
            "completion_rate": None,
            "first_played_at": None,
            "last_played_at": None,
            "peak_hour": None,
            "time_of_day_label": None,
            "artist_total_plays": artist_total_plays,
            "companion_track": None,
            "headline": (
                f"First listen to this track · {artist_total_plays} plays for {cleaned_artist or artist}"
                if artist_total_plays > 0
                else "Fresh discovery, not in your archive yet"
            ),
        }

    # Shift timestamps to user's timezone via SQLite datetime modifier for accurate hour buckets
    hour_sql = text(
        "SELECT CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) as hr, COUNT(*) as cnt "
        "FROM streams WHERE lower(track_clean) = :t AND lower(artist_clean) = :a "
        "GROUP BY hr ORDER BY cnt DESC LIMIT 1"
    )
    hr_row = None
    try:
        hr_row = db.execute(
            hour_sql,
            {"tz": tz_mod, "t": _clean_for_match(rows[0].track_clean), "a": _clean_for_match(rows[0].artist_clean)},
        ).fetchone()
    except Exception:
        hr_row = None

    total_streams = len(rows)
    qualified = sum(1 for r in rows if r.is_qualified_play)
    total_ms = sum(r.duration_ms or 0 for r in rows)
    first_dt = rows[0].played_at
    last_dt = rows[-1].played_at
    peak_hour = int(hr_row[0]) if hr_row and hr_row[0] is not None else first_dt.hour
    tod_label = _time_window_label(peak_hour)
    completion_rate = round((qualified / total_streams) * 100) if total_streams else 100

    # Find what track most often immediately preceded or followed this one
    companion = None
    try:
        sample_ts = [r.played_at for r in rows[-12:]]
        sibling_counts: Counter[Tuple[str, str]] = Counter()
        for ts in sample_ts:
            lo = ts - datetime.timedelta(minutes=8)
            hi = ts + datetime.timedelta(minutes=8)
            nearby = (
                db.query(Stream.track_clean, Stream.artist_clean)
                .filter(Stream.played_at >= lo, Stream.played_at <= hi, Stream.is_qualified_play == True)
                .limit(10)
                .all()
            )
            for nt, na in nearby:
                if _clean_for_match(nt) not in (t_low, raw_t_low):
                    sibling_counts[(nt, na)] += 1
        if sibling_counts:
            (sib_t, sib_a), sib_c = sibling_counts.most_common(1)[0]
            if sib_c >= 2:
                companion = {"track": sib_t, "artist": sib_a, "co_plays": sib_c}
    except Exception:
        pass

    display_count = qualified if qualified > 0 else total_streams
    first_str = first_dt.strftime("%b %Y")
    headline = f"{display_count} play{'s' if display_count != 1 else ''} · First heard {first_str} · Usually {tod_label}"

    return {
        "found": True,
        "play_count": display_count,
        "total_attempts": total_streams,
        "qualified_plays": qualified,
        "total_minutes": round(total_ms / 60000.0, 1),
        "completion_rate": completion_rate,
        "first_played_at": first_dt.isoformat(),
        "last_played_at": last_dt.isoformat(),
        "peak_hour": peak_hour,
        "time_of_day_label": tod_label,
        "artist_total_plays": artist_total_plays,
        "companion_track": companion,
        "headline": headline,
    }


# ---------------------------------------------------------------------------
# 2. "Your listening, as weather"
# ---------------------------------------------------------------------------

def get_listening_weather(
    db: Session,
    scope: str = "month",
    target: Optional[str] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    tz_mod = _tz_modifier(tz_name)
    genre_map, track_genre_map = get_all_genre_maps(db)
    meta_map = _get_track_meta_map(db)

    # Determine available months & notable days
    month_rows = db.execute(
        text(
            "SELECT strftime('%Y-%m', datetime(played_at, :tz)) as ym, COUNT(*) as cnt "
            "FROM streams WHERE is_qualified_play = 1 "
            "GROUP BY ym HAVING ym IS NOT NULL ORDER BY ym DESC LIMIT 36"
        ),
        {"tz": tz_mod},
    ).fetchall()
    available_months = [{"ym": r[0], "plays": r[1]} for r in month_rows if r[0]]

    day_rows = db.execute(
        text(
            "SELECT strftime('%Y-%m-%d', datetime(played_at, :tz)) as d, COUNT(*) as cnt "
            "FROM streams WHERE is_qualified_play = 1 "
            "GROUP BY d HAVING d IS NOT NULL ORDER BY cnt DESC LIMIT 12"
        ),
        {"tz": tz_mod},
    ).fetchall()
    notable_days = [{"date": r[0], "plays": r[1]} for r in day_rows if r[0]]

    if not available_months:
        return {
            "empty": True,
            "scope": scope,
            "target": target,
            "condition": "clear",
            "title": "Nothing here yet",
            "summary": "Play some music or import your history to see this.",
            "metrics": {"repeat_pct": 0, "late_night_pct": 0, "variety_pct": 0, "hours": 0, "plays": 0},
            "palette": {"sky_top": "#0D1321", "sky_bottom": "#1D2D44", "glow": "#748CAB", "particle": "stars"},
            "featured_tracks": [],
            "featured_artists": [],
            "available_months": [],
            "notable_days": [],
        }

    if scope == "day":
        chosen = target or (notable_days[0]["date"] if notable_days else datetime.date.today().isoformat())
        fmt = "%Y-%m-%d"
    else:
        scope = "month"
        chosen = target or available_months[0]["ym"]
        fmt = "%Y-%m"

    rows = db.execute(
        text(
            "SELECT track_clean, artist_clean, duration_ms, is_qualified_play, platform, "
            "CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) as hr, video_id "
            "FROM streams WHERE strftime(:fmt, datetime(played_at, :tz)) = :chosen "
            "ORDER BY played_at ASC"
        ),
        {"tz": tz_mod, "fmt": fmt, "chosen": chosen},
    ).fetchall()

    if not rows:
        return {
            "empty": True,
            "scope": scope,
            "target": chosen,
            "condition": "clear",
            "title": "Nothing played",
            "summary": f"No listening found for {chosen}. Try another date or month.",
            "metrics": {"repeat_pct": 0, "late_night_pct": 0, "variety_pct": 0, "hours": 0, "plays": 0},
            "palette": {"sky_top": "#0D1321", "sky_bottom": "#1D2D44", "glow": "#748CAB", "particle": "stars"},
            "featured_tracks": [],
            "featured_artists": [],
            "available_months": available_months,
            "notable_days": notable_days,
        }

    qualified_rows = [r for r in rows if r[3]]
    active_rows = qualified_rows or rows
    total_plays = len(active_rows)
    total_ms = sum(r[2] or 0 for r in active_rows)
    hours = round(total_ms / 3600000.0, 1)

    track_counter: Counter[Tuple[str, str]] = Counter()
    artist_counter: Counter[str] = Counter()
    track_vids: Dict[Tuple[str, str], str] = {}
    late_night_count = 0
    genre_counter: Counter[str] = Counter()

    for track_c, artist_c, _dur, _qual, _plat, hr, vid in active_rows:
        t = (track_c or "").strip()
        a = (artist_c or "Unknown Artist").strip()
        if t:
            track_counter[(t, a)] += 1
            if vid and (t, a) not in track_vids:
                track_vids[(t, a)] = vid
        if a:
            artist_counter[a] += 1
            for g in resolve_genres_for_track(genre_map, track_genre_map, t, a)[:2]:
                genre_counter[g] += 1
        if hr is not None and (hr >= 22 or hr < 5):
            late_night_count += 1

    unique_tracks = len(track_counter)
    repeat_ratio = max(0.0, 1.0 - (unique_tracks / max(1, total_plays)))
    repeat_pct = round(repeat_ratio * 100)
    late_night_pct = round((late_night_count / max(1, total_plays)) * 100)
    unique_artists = len(artist_counter)
    variety_pct = min(100, round((unique_artists / max(1, total_plays)) * 180))
    skip_pct = round(((len(rows) - len(qualified_rows)) / max(1, len(rows))) * 100)

    top_track_item = track_counter.most_common(1)[0] if track_counter else None
    top_artist_item = artist_counter.most_common(1)[0] if artist_counter else None
    top_genre = genre_counter.most_common(1)[0][0] if genre_counter else "Mixed Signals"

    # Combine listening behavior (motion/trigger) with dominant genre (sky palette & fallback mood)
    genre_profile = _genre_weather_profile(top_genre)
    artist_ratio = unique_artists / max(1, total_plays)
    if repeat_pct >= 50 and total_plays >= 10:
        condition = "storm"
        title = "On repeat"
        summary = (
            f"You played the same songs a lot in {chosen}: {repeat_pct}% of your {hours} hours of {top_genre} were repeats, "
            f"led by {top_track_item[0][0]} ({top_track_item[1]} plays)."
            if top_track_item
            else f"You played the same {top_genre} songs a lot across {hours} hours."
        )
        palette = {"sky_top": "#1E1038", "sky_bottom": "#4C1D95", "glow": "#FB7185", "particle": "lightning"}
    elif late_night_pct >= 45:
        condition = "haze"
        title = "Late-night mood"
        summary = (
            f"{late_night_pct}% of your {hours} hours was after 10 PM, mostly {top_genre}"
            f"{f", with {top_artist_item[0]} on repeat." if top_artist_item else "."}"
        )
        palette = {"sky_top": "#0B132B", "sky_bottom": "#1C2541", "glow": "#A5B4FC", "particle": "stars"}
    elif (artist_ratio >= 0.45 and total_plays >= 8) or skip_pct >= 32:
        condition = "prism"
        title = "All over the place"
        summary = (
            f"You bounced around a lot: {unique_artists} different artists in {total_plays} plays, mostly {top_genre}."
        )
        palette = {"sky_top": "#0A2239", "sky_bottom": "#1D4E89", "glow": "#38BDF8", "particle": "rain"}
    elif repeat_pct <= 28 and total_plays >= 6:
        condition = "golden"
        title = "Easy mix"
        summary = (
            f"A relaxed mix: {hours} hours and {unique_tracks} different songs, mostly {top_genre}."
        )
        palette = {"sky_top": "#2B1608", "sky_bottom": "#7C2D12", "glow": "#FBBF24", "particle": "sunbeams"}
    elif genre_profile:
        condition = genre_profile["condition"]
        title = genre_profile["title"]
        summary = (
            f"A steady {top_genre} stretch: {total_plays} plays over {hours} hours"
            f"{f", led by {top_artist_item[0]}." if top_artist_item else "."}"
        )
        palette = {
            "sky_top": genre_profile["sky_top"],
            "sky_bottom": genre_profile["sky_bottom"],
            "glow": genre_profile["glow"],
            "particle": genre_profile["particle"],
        }
    else:
        condition = "clear"
        title = "Steady listening"
        summary = (
            f"A steady mix: {total_plays} plays over {hours} hours, mostly {top_genre}"
            f"{f" with {top_artist_item[0]} showing up most." if top_artist_item else "."}"
        )
        palette = {"sky_top": "#06281E", "sky_bottom": "#115E59", "glow": "#34D399", "particle": "breeze"}

    # Tint the sky palette with the dominant genre while keeping the behavioral animation
    if genre_profile:
        palette = {
            **palette,
            "sky_top": genre_profile["sky_top"],
            "sky_bottom": genre_profile["sky_bottom"],
            "glow": genre_profile["glow"],
        }

    top_featured = track_counter.most_common(6)
    missing_cover_items: List[Tuple[str, str, Optional[str]]] = []
    for (t_name, a_name), _cnt in top_featured:
        meta = meta_map.get(make_track_meta_key(a_name, t_name))
        existing_art = meta.artwork_url if meta else None
        if not existing_art or _is_video_thumbnail_url(existing_art):
            missing_cover_items.append((t_name, a_name, existing_art))

    fetched_covers: Dict[str, Optional[str]] = {}
    if missing_cover_items:
        futures = [
            (
                make_track_meta_key(a_name, t_name),
                t_name,
                a_name,
                _RESOLVE_POOL.submit(_resolve_album_cover_for_track, t_name, a_name, existing_art),
            )
            for t_name, a_name, existing_art in missing_cover_items
        ]
        dirty = False
        now = datetime.datetime.utcnow()
        for key, t_name, a_name, fut in futures:
            try:
                art = fut.result(timeout=6.0)
            except Exception:
                art = None
            fetched_covers[key] = art
            if art:
                meta = meta_map.get(key)
                if meta:
                    meta.artwork_url = art
                    dirty = True
                else:
                    new_meta = TrackMetadata(
                        id=key,
                        track_clean=t_name,
                        artist_clean=a_name,
                        artwork_url=art,
                        source="itunes",
                        fetched_at=now,
                    )
                    db.add(new_meta)
                    meta_map[key] = new_meta
                    dirty = True
        if dirty:
            try:
                db.commit()
            except Exception:
                db.rollback()

    featured_tracks = []
    for (t_name, a_name), cnt in top_featured:
        key = make_track_meta_key(a_name, t_name)
        meta = meta_map.get(key)
        art = fetched_covers.get(key) or (meta.artwork_url if meta else None)
        if _is_video_thumbnail_url(art):
            art = None
        featured_tracks.append({
            "title": t_name,
            "artist": a_name,
            "plays": cnt,
            "video_id": track_vids.get((t_name, a_name)) or (meta.ytm_video_id if meta else None),
            "artwork_url": art,
        })

    featured_artists = []
    for a_name, cnt in artist_counter.most_common(6):
        featured_artists.append({
            "artist": a_name,
            "plays": cnt,
            "genres": genre_map.get(a_name.lower(), [])[:2],
        })

    return {
        "empty": False,
        "scope": scope,
        "target": chosen,
        "condition": condition,
        "title": title,
        "summary": summary,
        "top_genre": top_genre,
        "metrics": {
            "repeat_pct": repeat_pct,
            "late_night_pct": late_night_pct,
            "variety_pct": variety_pct,
            "skip_pct": skip_pct,
            "hours": hours,
            "plays": total_plays,
            "unique_artists": unique_artists,
            "unique_tracks": unique_tracks,
        },
        "palette": palette,
        "featured_tracks": featured_tracks,
        "featured_artists": featured_artists,
        "available_months": available_months,
        "notable_days": notable_days,
    }


# ---------------------------------------------------------------------------
# 3. Listening Constellations
# ---------------------------------------------------------------------------

_MULTI_ARTIST_SPLIT_RE = re.compile(r",|\||\bfeat\.?\b|\bft\.?\b|\s+x\s+", flags=re.IGNORECASE)
_ARTISTS_WITH_COMMAS = (
    "Tyler, The Creator",
    "Portugal. The Man",
    "Crosby, Stills, Nash & Young",
    "Earth, Wind & Fire",
    "Black Country, New Road",
)


def _split_individual_artists(raw_artist: str) -> List[str]:
    """Split collaboration credits into individual artist names without breaking '&' bands or known comma names."""
    raw = (raw_artist or "").strip()
    if not raw:
        return []
    working = raw
    placeholders: Dict[str, str] = {}
    for idx, known in enumerate(_ARTISTS_WITH_COMMAS):
        if known.lower() in working.lower():
            token = f"__ARTIST_KEEP_{idx}__"
            working = re.sub(re.escape(known), token, working, flags=re.IGNORECASE)
            placeholders[token] = known
    seen: set = set()
    out: List[str] = []
    for part in _MULTI_ARTIST_SPLIT_RE.split(working):
        cleaned = part.strip(" \t\r\n,;:-–—")
        for token, original in placeholders.items():
            if token in cleaned:
                cleaned = cleaned.replace(token, original)
        if not cleaned:
            continue
        low = cleaned.lower()
        if low == "unknown artist" or low in seen:
            continue
        seen.add(low)
        out.append(cleaned)
    return out


def get_constellation(db: Session, limit: int = 0) -> Dict[str, Any]:
    """Map all individual artists (or top `limit` when > 0) positioned by a weighted blend of all their genres."""
    genre_map, track_genre_map = get_all_genre_maps(db)
    meta_map = _get_track_meta_map(db)

    t_rows = (
        db.query(
            Stream.artist_clean,
            Stream.track_clean,
            func.count(Stream.id).label("cnt"),
            func.sum(Stream.duration_ms).label("ms"),
            func.max(Stream.video_id).label("vid"),
        )
        .filter(Stream.is_qualified_play == True, Stream.artist_clean != "", Stream.artist_clean != "Unknown Artist")
        .group_by(Stream.artist_clean, Stream.track_clean)
        .all()
    )
    if not t_rows:
        return {"nodes": [], "edges": [], "genres": [], "clusters": []}

    # Aggregate plays, hours, canonical display names, top tracks, genres, and collaborations per individual artist
    artist_plays: Counter[str] = Counter()
    artist_ms: Counter[str] = Counter()
    display_scores: Dict[str, Dict[Tuple[str, bool], int]] = defaultdict(Counter)
    top_track_by_low: Dict[str, Dict[str, Any]] = {}
    artist_genre_weights: Dict[str, Counter[str]] = defaultdict(Counter)
    collab_edges: Counter[Tuple[str, str]] = Counter()
    collab_track: Dict[Tuple[str, str], Tuple[int, str]] = {}

    for raw_artist, track, cnt, ms, vid in t_rows:
        parts = _split_individual_artists(raw_artist)
        if not parts:
            continue
        is_solo = len(parts) == 1
        play_cnt = int(cnt or 0)
        dur_ms = int(ms or 0)

        t_genres = resolve_genres_for_track(genre_map, track_genre_map, track, raw_artist)
        meta = meta_map.get(make_track_meta_key(raw_artist, track))
        art = meta.artwork_url if meta else None
        if _is_video_thumbnail_url(art):
            art = None
        track_vid = vid or (meta.ytm_video_id if meta else None)

        part_lows: List[str] = []
        for part in parts:
            a_low = part.lower()
            part_lows.append(a_low)
            artist_plays[a_low] += play_cnt
            artist_ms[a_low] += dur_ms
            display_scores[a_low][(part, is_solo)] += max(1, play_cnt)

            for g in t_genres:
                artist_genre_weights[a_low][g] += max(1, play_cnt)

            prev = top_track_by_low.get(a_low)
            if (
                prev is None
                or play_cnt > prev["plays"]
                or (play_cnt == prev["plays"] and art and not prev.get("artwork_url"))
            ):
                top_track_by_low[a_low] = {
                    "title": track,
                    "plays": play_cnt,
                    "video_id": track_vid,
                    "artwork_url": art,
                }

        if len(part_lows) > 1:
            sorted_lows = sorted(set(part_lows))
            for i in range(len(sorted_lows)):
                for j in range(i + 1, len(sorted_lows)):
                    pair = (sorted_lows[i], sorted_lows[j])
                    collab_edges[pair] += max(1, play_cnt)
                    prev_ct = collab_track.get(pair)
                    if track and (prev_ct is None or play_cnt > prev_ct[0]):
                        collab_track[pair] = (play_cnt, track)

    # Pick canonical display name per artist (prefer solo credit, then mixed case over ALL CAPS, then play count)
    display_by_low: Dict[str, str] = {}
    for a_low, candidates in display_scores.items():
        best_name = max(
            candidates.items(),
            key=lambda item: (1 if item[0][1] else 0, 0 if item[0][0].isupper() else 1, item[1]),
        )[0][0]
        display_by_low[a_low] = best_name

    # Fall back to artist-level genres when an artist has no track-level tags
    for a_low in artist_plays:
        if not artist_genre_weights[a_low]:
            for g in genre_map.get(a_low, []):
                artist_genre_weights[a_low][g] += 1

    # Rank individual artists by listening hours descending, then apply optional limit
    ordered_lows = sorted(artist_plays.keys(), key=lambda k: (-artist_ms[k], -artist_plays[k], display_by_low[k].lower()))
    if limit and limit > 0:
        ordered_lows = ordered_lows[:min(1000, limit)]
    selected_low_set = set(ordered_lows)

    # Rank all genres by primary artist count (tie-broken by total weighted tag occurrences)
    global_genre_counts: Counter[str] = Counter()
    primary_genre_counts: Counter[str] = Counter()
    for a_low in ordered_lows:
        gw = artist_genre_weights[a_low]
        if gw:
            pg = gw.most_common(1)[0][0]
            primary_genre_counts[pg] += 1
        for g, w in gw.items():
            global_genre_counts[g] += w
    ranked_all_genres = sorted(
        global_genre_counts.keys(),
        key=lambda g: (-primary_genre_counts[g], -global_genre_counts[g], g.lower()),
    )
    ordered_genres = ranked_all_genres[:16]
    if not ordered_genres:
        ordered_genres = ["Unclassified"]

    genre_angle_base: Dict[str, float] = {
        g: (idx / max(1, len(ordered_genres))) * math.tau
        for idx, g in enumerate(ordered_genres)
    }
    genre_unit: Dict[str, Tuple[float, float]] = {
        g: (math.cos(ang), math.sin(ang)) for g, ang in genre_angle_base.items()
    }

    # Build session co-occurrence edges from recent 20k streams using individual artist keys
    recent_streams = (
        db.query(Stream.artist_clean, Stream.played_at)
        .filter(Stream.is_qualified_play == True, Stream.artist_clean != "", Stream.artist_clean != "Unknown Artist")
        .order_by(Stream.played_at.desc())
        .limit(20000)
        .all()
    )
    session_edges: Counter[Tuple[str, str]] = Counter()
    split_cache: Dict[str, List[str]] = {}
    for i in range(len(recent_streams) - 1):
        r1, t1 = recent_streams[i]
        r2, t2 = recent_streams[i + 1]
        if not r1 or not r2 or r1 == r2:
            continue
        if abs((t1 - t2).total_seconds()) > 1500:
            continue
        k1s = split_cache.get(r1)
        if k1s is None:
            k1s = [p.lower() for p in _split_individual_artists(r1)]
            split_cache[r1] = k1s
        k2s = split_cache.get(r2)
        if k2s is None:
            k2s = [p.lower() for p in _split_individual_artists(r2)]
            split_cache[r2] = k2s
        for k1 in k1s:
            if k1 not in selected_low_set:
                continue
            for k2 in k2s:
                if k2 == k1 or k2 not in selected_low_set:
                    continue
                pair = (k1, k2) if k1 < k2 else (k2, k1)
                session_edges[pair] += 1

    # Playlist co-occurrence edges
    playlist_edges: Counter[Tuple[str, str]] = Counter()
    pl_rows = db.query(LocalPlaylistTrack.playlist_id, LocalPlaylistTrack.artist).all()
    by_pl: Dict[str, set] = defaultdict(set)
    for pid, art in pl_rows:
        if not art:
            continue
        keys = split_cache.get(art)
        if keys is None:
            keys = [p.lower() for p in _split_individual_artists(art)]
            split_cache[art] = keys
        for k in keys:
            if k in selected_low_set:
                by_pl[pid].add(k)
    for arts in by_pl.values():
        sorted_arts = sorted(arts)
        for i in range(len(sorted_arts)):
            for j in range(i + 1, min(len(sorted_arts), i + 8)):
                playlist_edges[(sorted_arts[i], sorted_arts[j])] += 1

    # Place each artist using a weighted vector blend of ALL their genres (golden-angle jitter prevents stacking)
    nodes = []
    max_ms = max((artist_ms[k] or 1) for k in ordered_lows)
    cluster_artists: Counter[str] = Counter()
    golden_angle = 2.399963229728653
    for idx, a_low in enumerate(ordered_lows):
        artist_name = display_by_low[a_low]
        plays = artist_plays[a_low]
        total_ms = artist_ms[a_low]
        gw = artist_genre_weights[a_low]
        ranked_gs = [g for g, _ in gw.most_common(6)]
        pg = ranked_gs[0] if ranked_gs else "Unclassified"
        cluster_artists[pg] += 1

        # Circular weighted centroid across all mapped genres
        vx = 0.0
        vy = 0.0
        w_sum = 0.0
        for g, w in gw.items():
            vec = genre_unit.get(g)
            if vec:
                vx += vec[0] * w
                vy += vec[1] * w
                w_sum += w
        if w_sum > 0:
            vx /= w_sum
            vy /= w_sum
            blend_ang = math.atan2(vy, vx)
            blend_strength = min(1.0, math.hypot(vx, vy))
        else:
            blend_ang = (idx * golden_angle) % math.tau
            blend_strength = 0.4

        # Artists with more listening hours sit closer to the core; mixed-genre artists drift inward toward bridges
        ms_ratio = min(1.0, math.sqrt((total_ms or 0) / max_ms))
        spread = (idx * golden_angle) % math.tau
        base_r = 0.14 + (1.0 - ms_ratio) * 0.30
        bridge_pull = 0.68 + 0.32 * blend_strength
        r_final = base_r * bridge_pull

        jx = math.cos(spread) * (0.018 + (1.0 - ms_ratio) * 0.042)
        jy = math.sin(spread) * (0.018 + (1.0 - ms_ratio) * 0.042)
        x = 0.5 + math.cos(blend_ang) * r_final + jx
        y = 0.5 + math.sin(blend_ang) * r_final + jy

        sig = top_track_by_low.get(a_low, {})
        nodes.append({
            "id": artist_name,
            "artist": artist_name,
            "plays": plays,
            "hours": round((total_ms or 0) / 3600000.0, 1),
            "primary_genre": pg,
            "genres": ranked_gs,
            "hue": _genre_to_hue(pg),
            "top_track": sig.get("title"),
            "video_id": sig.get("video_id"),
            "artwork_url": sig.get("artwork_url"),
            "x": round(max(0.05, min(0.95, x)), 4),
            "y": round(max(0.05, min(0.95, y)), 4),
        })

    # Cluster nebula anchors from the top genre wheel
    clusters = []
    for g in ordered_genres[:10]:
        cnt = cluster_artists.get(g, 0)
        if cnt <= 0:
            continue
        ang = genre_angle_base[g]
        clusters.append({
            "genre": g,
            "hue": _genre_to_hue(g),
            "x": round(0.5 + math.cos(ang) * 0.36, 4),
            "y": round(0.5 + math.sin(ang) * 0.36, 4),
            "count": cnt,
        })

    # Fast edges: keep top 4 strongest connections per artist using collaboration + session + playlist + genre overlap
    per_artist_candidates: Dict[str, List[Tuple[int, str, str, str]]] = defaultdict(list)

    # First index all real co-occurrence pairs (collaborations, sessions, playlists)
    co_pairs = set(session_edges.keys()) | set(playlist_edges.keys()) | set(collab_edges.keys())
    for k1, k2 in co_pairs:
        if k1 not in selected_low_set or k2 not in selected_low_set:
            continue
        collab_cnt = collab_edges.get((k1, k2), 0)
        sess_cnt = session_edges.get((k1, k2), 0)
        pl_cnt = playlist_edges.get((k1, k2), 0)
        g1 = set(artist_genre_weights[k1].keys())
        g2 = set(artist_genre_weights[k2].keys())
        shared_g = sorted(g1 & g2)
        score = min(12, collab_cnt * 4) + len(shared_g) * 2 + min(8, sess_cnt * 2) + pl_cnt * 3
        if score >= 2:
            reasons = []
            if collab_cnt >= 1:
                ct = collab_track.get((k1, k2))
                if ct and ct[1]:
                    reasons.append(f"Collaborated on {ct[1]}")
                else:
                    reasons.append("Collaborated")
            if shared_g:
                reasons.append(f"Shared {', '.join(shared_g[:2])}")
            if sess_cnt >= 1:
                reasons.append(f"{sess_cnt} back-to-back")
            if pl_cnt >= 1:
                reasons.append("Same playlist")
            reason_str = " · ".join(reasons)
            a1 = display_by_low[k1]
            a2 = display_by_low[k2]
            per_artist_candidates[k1].append((score, a1, a2, reason_str))
            per_artist_candidates[k2].append((score, a2, a1, reason_str))

    # Add multi-genre links for artists with fewer than 3 co-occurrence links
    genre_to_artists: Dict[str, List[str]] = defaultdict(list)
    for k in ordered_lows:
        for g in list(artist_genre_weights[k].keys())[:4]:
            genre_to_artists[g].append(k)
    for k in ordered_lows:
        if len(per_artist_candidates[k]) >= 3:
            continue
        g_set = set(artist_genre_weights[k].keys())
        scored_neighbors: Dict[str, Tuple[int, List[str]]] = {}
        for g in g_set:
            for peer in genre_to_artists[g][:24]:
                if peer == k or peer in scored_neighbors:
                    continue
                shared_g = sorted(g_set & set(artist_genre_weights[peer].keys()))
                if shared_g:
                    scored_neighbors[peer] = (len(shared_g) * 2, shared_g)
        a_src = display_by_low[k]
        for peer, (sc, sg) in sorted(scored_neighbors.items(), key=lambda x: -x[1][0])[:3]:
            per_artist_candidates[k].append((sc, a_src, display_by_low[peer], f"Shared {', '.join(sg[:2])}"))

    edge_map: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for _, cands in per_artist_candidates.items():
        cands.sort(key=lambda x: -x[0])
        for score, src, tgt, reason in cands[:4]:
            pair = (src, tgt) if src < tgt else (tgt, src)
            prev = edge_map.get(pair)
            if not prev or score > prev["weight"]:
                edge_map[pair] = {
                    "source": src,
                    "target": tgt,
                    "weight": score,
                    "reason": reason,
                }

    edges = sorted(edge_map.values(), key=lambda e: -e["weight"])[:750]
    return {
        "nodes": nodes,
        "edges": edges,
        "genres": [
            {"genre": g, "hue": _genre_to_hue(g)}
            for g in ordered_genres[:10]
        ],
        "clusters": clusters,
    }


# ---------------------------------------------------------------------------
# 4. History Playground (Split-Brain, Obsessions, Loyalty, Sonics Calendar,
#    Forgotten Gems, Blind-Spot Map)
# ---------------------------------------------------------------------------

def get_history_playground(
    db: Session,
    tz_name: str = DEFAULT_TIMEZONE,
    calendar_year: Optional[int] = None,
) -> Dict[str, Any]:
    tz_mod = _tz_modifier(tz_name)
    total_count = db.query(func.count(Stream.id)).scalar() or 0
    cache_key = f"pg:{total_count}:{tz_mod}:{calendar_year or 'latest'}"
    if cache_key in _PLAYGROUND_CACHE:
        return _PLAYGROUND_CACHE[cache_key]

    genre_map, track_genre_map = get_all_genre_maps(db)
    meta_map = _get_track_meta_map(db)

    if total_count == 0:
        return {
            "empty": True,
            "split_brain": [],
            "obsessions": [],
            "loyalty": {"never_skip": [], "false_starts": []},
            "calendar": {"year": datetime.date.today().year, "available_years": [], "days": []},
            "forgotten_gems": [],
            "blind_spots": BLIND_SPOT_SEEDS[:6],
        }

    # --- A. 2 AM vs 2 PM Split-Brain ---
    win_rows = db.execute(
        text(
            "SELECT "
            "CASE "
            "  WHEN CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) BETWEEN 5 AND 11 THEN 'morning' "
            "  WHEN CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) BETWEEN 12 AND 16 THEN 'afternoon' "
            "  WHEN CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) BETWEEN 17 AND 21 THEN 'evening' "
            "  ELSE 'night' "
            "END as win, artist_clean, COUNT(*) as cnt "
            "FROM streams WHERE is_qualified_play = 1 AND artist_clean != '' AND artist_clean != 'Unknown Artist' "
            "GROUP BY win, artist_clean"
        ),
        {"tz": tz_mod},
    ).fetchall()

    win_totals: Counter[str] = Counter()
    artist_totals: Counter[str] = Counter()
    win_artist: Dict[str, Counter[str]] = defaultdict(Counter)
    for win, artist_c, cnt in win_rows:
        win_totals[win] += cnt
        artist_totals[artist_c] += cnt
        win_artist[win][artist_c] += cnt

    grand_total = sum(win_totals.values()) or 1
    window_meta = [
        ("night", "Late Night", "10 PM - 5 AM"),
        ("morning", "Morning", "5 AM - 12 PM"),
        ("afternoon", "Afternoon", "12 PM - 5 PM"),
        ("evening", "Evening", "5 PM - 10 PM"),
    ]
    split_brain = []
    min_window_plays = 5 if grand_total >= 5000 else 2
    min_artist_total = 12 if grand_total >= 5000 else 3
    for wid, label, span in window_meta:
        w_tot = win_totals.get(wid, 0)
        if w_tot == 0:
            continue
        scored = []
        for art, cnt in win_artist[wid].items():
            if cnt < min_window_plays or artist_totals[art] < min_artist_total:
                continue
            win_share = cnt / w_tot
            global_share = artist_totals[art] / grand_total
            lift = win_share / max(1e-6, global_share)
            scored.append((lift * math.log1p(cnt), lift, cnt, art))
        scored.sort(reverse=True)
        g_counts: Counter[str] = Counter()
        for _, _, cnt, art in scored[:15]:
            for g in genre_map.get(art.lower(), [])[:2]:
                g_counts[g] += cnt
        split_brain.append({
            "window": wid,
            "label": label,
            "span": span,
            "plays": w_tot,
            "share_pct": round((w_tot / grand_total) * 100),
            "top_genre": g_counts.most_common(1)[0][0] if g_counts else None,
            "signature_artists": [
                {
                    "artist": art,
                    "plays": cnt,
                    "lift": round(lift, 1),
                    "genres": genre_map.get(art.lower(), [])[:2],
                }
                for _, lift, cnt, art in scored[:5]
            ],
        })

    # --- B. Obsession Spikes vs Lifers + Gateway Tracks ---
    top_35 = [a for a, _ in artist_totals.most_common(35)]
    # Determine whether the archive spans enough months for monthly buckets, or use daily buckets
    archive_month_count = (
        db.execute(
            text(
                "SELECT COUNT(DISTINCT strftime('%Y-%m', datetime(played_at, :tz))) "
                "FROM streams WHERE is_qualified_play = 1"
            ),
            {"tz": tz_mod},
        ).scalar()
        or 0
    )
    use_daily_buckets = archive_month_count < 5
    bucket_fmt = "%Y-%m-%d" if use_daily_buckets else "%Y-%m"

    obs_rows = (
        db.execute(
            text(
                f"SELECT artist_clean, strftime('{bucket_fmt}', datetime(played_at, :tz)) as bucket, COUNT(*) as cnt "
                "FROM streams WHERE is_qualified_play = 1 AND artist_clean IN ("
                + ",".join([f":a{i}" for i in range(len(top_35))])
                + ") GROUP BY artist_clean, bucket ORDER BY bucket ASC"
            ),
            {"tz": tz_mod, **{f"a{i}": a for i, a in enumerate(top_35)}},
        ).fetchall()
        if top_35
        else []
    )
    by_artist_month: Dict[str, List[Tuple[str, int]]] = defaultdict(list)
    for a, bucket, cnt in obs_rows:
        if bucket:
            by_artist_month[a].append((bucket, cnt))

    # First stream ever ("Gateway Track") per top artist
    gateway_rows = (
        db.execute(
            text(
                "SELECT s.artist_clean, s.track_clean, s.played_at "
                "FROM streams s INNER JOIN ("
                "  SELECT artist_clean, MIN(played_at) as first_at "
                "  FROM streams WHERE is_qualified_play = 1 AND artist_clean IN ("
                + ",".join([f":a{i}" for i in range(len(top_35))])
                + ") GROUP BY artist_clean"
                ") m ON s.artist_clean = m.artist_clean AND s.played_at = m.first_at"
            ),
            {f"a{i}": a for i, a in enumerate(top_35)},
        ).fetchall()
        if top_35
        else []
    )
    gateway_map: Dict[str, Dict[str, Any]] = {}
    for a, t, dt_val in gateway_rows:
        if a not in gateway_map:
            gateway_map[a] = {
                "track": t,
                "first_played_at": str(dt_val)[:10],
            }

    obsessions = []
    for a in top_35[:20]:
        series = by_artist_month.get(a, [])
        if not series:
            continue
        counts = [c for _, c in series]
        peak_ym, peak_cnt = max(series, key=lambda x: x[1])
        avg_cnt = sum(counts) / len(counts)
        burstiness = round(peak_cnt / max(1.0, avg_cnt), 2)
        if use_daily_buckets:
            archetype = "Fever Spike" if burstiness >= 2.0 or len(counts) <= 2 else "Lifer"
        else:
            archetype = "Fever Spike" if burstiness >= 2.6 or len(counts) <= 4 else "Lifer"
        obsessions.append({
            "artist": a,
            "total_plays": artist_totals[a],
            "active_months": len(counts),
            "peak_month": peak_ym,
            "peak_plays": peak_cnt,
            "burstiness": burstiness,
            "archetype": archetype,
            "gateway": gateway_map.get(a),
            "timeline": [{"ym": ym, "plays": cnt} for ym, cnt in series[-24:]],
        })

    # --- C. Never-Skip Loyalty vs False-Start Hall of Shame ---
    min_loyalty_tot = 10 if grand_total >= 5000 else 3
    loyalty_rows = db.execute(
        text(
            "SELECT track_clean, artist_clean, COUNT(*) as total_cnt, "
            "SUM(CASE WHEN is_qualified_play = 1 THEN 1 ELSE 0 END) as qual_cnt "
            "FROM streams WHERE track_clean != '' AND artist_clean != '' "
            "GROUP BY lower(track_clean), lower(artist_clean) "
            "HAVING total_cnt >= :min_tot"
        ),
        {"min_tot": min_loyalty_tot},
    ).fetchall()
    never_skip = []
    false_starts = []
    min_ns_qual = 10 if grand_total >= 5000 else 3
    min_fs_skips = 4 if grand_total >= 5000 else 1
    for t, a, tot, qual in loyalty_rows:
        rate = qual / tot
        if qual >= min_ns_qual and rate >= 0.90:
            never_skip.append((rate, qual, tot, t, a))
        if (tot - qual) >= min_fs_skips and rate <= 0.72:
            false_starts.append((1.0 - rate, tot - qual, tot, t, a))
    never_skip.sort(key=lambda x: (-x[0], -x[1]))
    false_starts.sort(key=lambda x: (-x[0], -x[1]))

    # Resolve missing covers for loyalty tracks + obsession gateway tracks
    def _pack_loyalty(items, is_skip: bool):
        res = []
        for metric, part, tot, t, a in items[:8]:
            meta = meta_map.get(make_track_meta_key(a, t))
            art = meta.artwork_url if meta and not _is_video_thumbnail_url(meta.artwork_url) else None
            res.append({
                "track": t,
                "artist": a,
                "total_attempts": tot,
                "qualified_plays": tot - part if is_skip else part,
                "skip_count": part if is_skip else tot - part,
                "rate_pct": round(metric * 100),
                "artwork_url": art,
                "video_id": meta.ytm_video_id if meta else None,
            })
        return res

    cover_pairs: List[Tuple[str, str]] = []
    for _, _, _, t, a in never_skip[:8]:
        cover_pairs.append((a, t))
    for _, _, _, t, a in false_starts[:8]:
        cover_pairs.append((a, t))
    for obs in obsessions[:12]:
        gw = obs.get("gateway")
        if gw and gw.get("track"):
            cover_pairs.append((obs["artist"], gw["track"]))
    fetched_pg_covers = _backfill_missing_covers(db, meta_map, cover_pairs, max_lookups=16)
    for obs in obsessions:
        gw = obs.get("gateway")
        if gw and gw.get("track"):
            key = make_track_meta_key(obs["artist"], gw["track"])
            meta = meta_map.get(key)
            art = fetched_pg_covers.get(key) or (meta.artwork_url if meta else None)
            if art and not _is_video_thumbnail_url(art):
                gw["artwork_url"] = art

    # --- D. Genre-Colored Sonics Calendar ---
    year_rows = db.execute(
        text(
            "SELECT DISTINCT CAST(strftime('%Y', datetime(played_at, :tz)) AS INTEGER) as yr "
            "FROM streams WHERE is_qualified_play = 1 ORDER BY yr DESC"
        ),
        {"tz": tz_mod},
    ).fetchall()
    available_years = [int(r[0]) for r in year_rows if r[0]]
    chosen_year = calendar_year if calendar_year in available_years else (available_years[0] if available_years else datetime.date.today().year)

    cal_rows = db.execute(
        text(
            "SELECT strftime('%Y-%m-%d', datetime(played_at, :tz)) as d, track_clean, artist_clean, "
            "COUNT(*) as cnt, SUM(duration_ms) as ms "
            "FROM streams WHERE is_qualified_play = 1 "
            "AND CAST(strftime('%Y', datetime(played_at, :tz)) AS INTEGER) = :yr "
            "GROUP BY d, track_clean, artist_clean"
        ),
        {"tz": tz_mod, "yr": chosen_year},
    ).fetchall()
    day_genre_counts: Dict[str, Counter[str]] = defaultdict(Counter)
    day_totals: Dict[str, Dict[str, Any]] = defaultdict(lambda: {"plays": 0, "ms": 0})
    for d, trk, art, cnt, ms in cal_rows:
        if not d:
            continue
        day_totals[d]["plays"] += cnt
        day_totals[d]["ms"] += (ms or 0)
        for g in resolve_genres_for_track(genre_map, track_genre_map, trk, art)[:1]:
            day_genre_counts[d][g] += cnt

    cal_days = []
    for d in sorted(day_totals.keys()):
        pg = day_genre_counts[d].most_common(1)[0][0] if day_genre_counts[d] else None
        cal_days.append({
            "date": d,
            "plays": day_totals[d]["plays"],
            "hours": round(day_totals[d]["ms"] / 3600000.0, 2),
            "primary_genre": pg,
            "hue": _genre_to_hue(pg),
        })

    # --- E. Forgotten Gems ("Unfinished Business") ---
    latest_stream_dt = db.query(func.max(Stream.played_at)).scalar() or datetime.datetime.utcnow()
    earliest_stream_dt = db.query(func.min(Stream.played_at)).scalar() or latest_stream_dt
    archive_span_days = max(1, (latest_stream_dt - earliest_stream_dt).days)
    gap_days = 120 if archive_span_days > 180 else max(3, archive_span_days // 3)
    min_gem_cnt = 8 if grand_total >= 5000 else 2
    cutoff_str = (latest_stream_dt - datetime.timedelta(days=gap_days)).strftime("%Y-%m-%d %H:%M:%S")
    gem_rows = db.execute(
        text(
            "SELECT track_clean, artist_clean, COUNT(*) as cnt, MAX(played_at) as last_at, MAX(video_id) as vid "
            "FROM streams WHERE is_qualified_play = 1 AND track_clean != '' AND artist_clean != '' "
            "GROUP BY lower(track_clean), lower(artist_clean) "
            "HAVING cnt >= :min_cnt AND last_at < :cutoff "
            "ORDER BY cnt DESC LIMIT 16"
        ),
        {"min_cnt": min_gem_cnt, "cutoff": cutoff_str},
    ).fetchall()
    gem_cover_pairs = [(a, t) for t, a, *_ in gem_rows[:12]]
    fetched_gem_covers = _backfill_missing_covers(db, meta_map, gem_cover_pairs, max_lookups=10)
    forgotten_gems = []
    for t, a, cnt, last_at, vid in gem_rows:
        key = make_track_meta_key(a, t)
        meta = meta_map.get(key)
        art = fetched_gem_covers.get(key) or (meta.artwork_url if meta else None)
        if _is_video_thumbnail_url(art):
            art = None
        forgotten_gems.append({
            "track": t,
            "artist": a,
            "plays": cnt,
            "last_played_at": str(last_at)[:10],
            "video_id": vid or (meta.ytm_video_id if meta else None),
            "artwork_url": art,
        })

    # --- F. Taste Blind-Spot Map ---
    heard_genres_low = {g.lower() for gs in genre_map.values() for g in gs}
    heard_decades = {
        (m.release_year // 10) * 10
        for m in meta_map.values()
        if m.release_year and 1950 <= m.release_year <= 2030
    }
    blind_spots = []
    for spot in BLIND_SPOT_SEEDS:
        g_low = (spot["genre"] or "").lower()
        has_genre = any(g_low in hg or hg in g_low for hg in heard_genres_low)
        has_decade = spot["decade"] is None or spot["decade"] in heard_decades
        if not has_genre or not has_decade:
            blind_spots.append({
                **spot,
                "reason": (
                    f"Nothing from the {spot['decade']}s yet"
                    if spot["decade"] and not has_decade
                    else f"Barely played {spot['genre']}"
                ),
            })
    if not blind_spots:
        blind_spots = [{**s, "reason": "Something outside your usual rotation"} for s in BLIND_SPOT_SEEDS[:4]]

    payload = {
        "empty": False,
        "split_brain": split_brain,
        "obsessions": obsessions,
        "loyalty": {
            "never_skip": _pack_loyalty(never_skip, False),
            "false_starts": _pack_loyalty(false_starts, True),
        },
        "calendar": {
            "year": chosen_year,
            "available_years": available_years,
            "days": cal_days,
        },
        "forgotten_gems": forgotten_gems,
        "blind_spots": blind_spots[:6],
    }
    _PLAYGROUND_CACHE[cache_key] = payload
    return payload


# ---------------------------------------------------------------------------
# 5. Re-live That Day (Time Machine Queue)
# ---------------------------------------------------------------------------

def get_relive_day(
    db: Session,
    date_str: Optional[str] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    tz_mod = _tz_modifier(tz_name)
    meta_map = _get_track_meta_map(db)

    # Quick-jump notable days
    biggest_row = db.execute(
        text(
            "SELECT strftime('%Y-%m-%d', datetime(played_at, :tz)) as d, COUNT(*) as cnt, SUM(duration_ms) as ms "
            "FROM streams WHERE is_qualified_play = 1 GROUP BY d ORDER BY ms DESC LIMIT 1"
        ),
        {"tz": tz_mod},
    ).fetchone()
    late_row = db.execute(
        text(
            "SELECT strftime('%Y-%m-%d', datetime(played_at, :tz)) as d, COUNT(*) as cnt "
            "FROM streams WHERE is_qualified_play = 1 "
            "AND (CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) >= 23 "
            "OR CAST(strftime('%H', datetime(played_at, :tz)) AS INTEGER) <= 4) "
            "GROUP BY d ORDER BY cnt DESC LIMIT 1"
        ),
        {"tz": tz_mod},
    ).fetchone()
    all_days = db.execute(
        text(
            "SELECT strftime('%Y-%m-%d', datetime(played_at, :tz)) as d, COUNT(*) as cnt "
            "FROM streams WHERE is_qualified_play = 1 GROUP BY d HAVING cnt >= 6 ORDER BY d DESC LIMIT 400"
        ),
        {"tz": tz_mod},
    ).fetchall()

    quick_jumps = []
    if biggest_row and biggest_row[0]:
        quick_jumps.append({"label": "Biggest Marathon Day", "date": biggest_row[0], "plays": biggest_row[1]})
    if late_row and late_row[0]:
        quick_jumps.append({"label": "Midnight Session Peak", "date": late_row[0], "plays": late_row[1]})
    if all_days:
        quick_jumps.append({"label": "Latest Full Day", "date": all_days[0][0], "plays": all_days[0][1]})
        if len(all_days) > 5:
            rand_day = random.choice(all_days)
            quick_jumps.append({"label": "Random Day", "date": rand_day[0], "plays": rand_day[1]})

    chosen_date = date_str or (biggest_row[0] if biggest_row else None) or (all_days[0][0] if all_days else None)
    if not chosen_date:
        return {"date": None, "quick_jumps": [], "streams": [], "summary": None}

    rows = db.execute(
        text(
            "SELECT track_clean, artist_clean, album_clean, platform, duration_ms, is_qualified_play, "
            "datetime(played_at, :tz) as local_dt, video_id "
            "FROM streams WHERE strftime('%Y-%m-%d', datetime(played_at, :tz)) = :d "
            "ORDER BY played_at ASC LIMIT 250"
        ),
        {"tz": tz_mod, "d": chosen_date},
    ).fetchall()

    day_pairs = [(a, t) for t, a, *_ in rows[:30]]
    fetched_day_covers = _backfill_missing_covers(db, meta_map, day_pairs, max_lookups=14)

    streams = []
    total_ms = 0
    sp = 0
    yt = 0
    for t, a, alb, plat, dur_ms, qual, local_dt, vid in rows:
        key = make_track_meta_key(a, t)
        meta = meta_map.get(key)
        art = fetched_day_covers.get(key) or (meta.artwork_url if meta else None)
        if _is_video_thumbnail_url(art):
            art = None
        total_ms += dur_ms or 0
        if plat == "spotify":
            sp += 1
        else:
            yt += 1
        streams.append({
            "track": t,
            "artist": a,
            "album": alb or (meta.album_name if meta else None),
            "platform": plat,
            "duration_seconds": int((dur_ms or 0) / 1000),
            "is_qualified_play": bool(qual),
            "local_time": str(local_dt)[11:16] if local_dt else "",
            "local_dt": str(local_dt),
            "video_id": vid or (meta.ytm_video_id if meta else None),
            "artwork_url": art,
        })

    return {
        "date": chosen_date,
        "quick_jumps": quick_jumps,
        "streams": streams,
        "summary": {
            "total_streams": len(streams),
            "qualified_plays": sum(1 for s in streams if s["is_qualified_play"]),
            "hours": round(total_ms / 3600000.0, 2),
            "spotify_count": sp,
            "youtube_count": yt,
        },
    }


# ---------------------------------------------------------------------------
# 6. Era Clash (Interleave two slices of history into a playable queue)
# ---------------------------------------------------------------------------

def _query_slice_tracks(db: Session, slice_spec: Dict[str, Any], limit: int = 12) -> List[Dict[str, Any]]:
    kind = slice_spec.get("kind", "year")
    value = str(slice_spec.get("value", "")).strip()
    q = db.query(
        Stream.track_clean,
        Stream.artist_clean,
        func.count(Stream.id).label("cnt"),
        func.max(Stream.video_id).label("vid"),
        func.avg(Stream.duration_ms).label("avg_ms"),
    ).filter(Stream.is_qualified_play == True, Stream.track_clean != "", Stream.artist_clean != "")

    if kind == "year" and value.isdigit():
        q = q.filter(func.strftime("%Y", Stream.played_at) == value)
    elif kind == "platform" and value in ("spotify", "youtube"):
        q = q.filter(Stream.platform == value)
    elif kind == "time_of_day":
        if value == "night":
            q = q.filter(
                (func.cast(func.strftime("%H", Stream.played_at), Integer) >= 22)
                | (func.cast(func.strftime("%H", Stream.played_at), Integer) < 5)
            )
        else:
            q = q.filter(
                func.cast(func.strftime("%H", Stream.played_at), Integer).between(9, 18)
            )

    rows = (
        q.group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
        .order_by(desc("cnt"))
        .limit(limit * 2)
        .all()
    )
    meta_map = _get_track_meta_map(db)
    out = []
    for t, a, cnt, vid, avg_ms in rows[:limit]:
        meta = meta_map.get(make_track_meta_key(a, t))
        out.append({
            "title": t,
            "artist": a,
            "plays": cnt,
            "video_id": vid or (meta.ytm_video_id if meta else None),
            "duration_seconds": int((avg_ms or 180000) / 1000),
            "artwork_url": meta.artwork_url if meta else None,
        })
    return out


def build_era_clash(
    db: Session,
    slice_a: Dict[str, Any],
    slice_b: Dict[str, Any],
    limit_per_side: int = 6,
) -> Dict[str, Any]:
    raw_a = _query_slice_tracks(db, slice_a, limit=limit_per_side + 4)
    raw_b = _query_slice_tracks(db, slice_b, limit=limit_per_side + 4)

    # Prefer tracks distinctive to each side if both slices overlap heavily
    keys_b = {(_clean_for_match(x["title"]), _clean_for_match(x["artist"])) for x in raw_b}
    keys_a = {(_clean_for_match(x["title"]), _clean_for_match(x["artist"])) for x in raw_a}
    distinct_a = [x for x in raw_a if (_clean_for_match(x["title"]), _clean_for_match(x["artist"])) not in keys_b] or raw_a
    distinct_b = [x for x in raw_b if (_clean_for_match(x["title"]), _clean_for_match(x["artist"])) not in keys_a] or raw_b

    # Best-effort cover backfill for compare-mix candidates.
    meta_map = _get_track_meta_map(db)
    cover_pairs = [(x.get("artist", ""), x.get("title", "")) for x in (distinct_a[:limit_per_side] + distinct_b[:limit_per_side])]
    fetched = _backfill_missing_covers(db, meta_map, cover_pairs, max_lookups=10)
    for x in (distinct_a + distinct_b):
        key = make_track_meta_key(x.get("artist", ""), x.get("title", ""))
        art = fetched.get(key) or (meta_map.get(key).artwork_url if meta_map.get(key) else None)
        if art and not _is_video_thumbnail_url(art):
            x["artwork_url"] = art

    resolved_a = _resolve_items_parallel(distinct_a, max_items=limit_per_side)
    resolved_b = _resolve_items_parallel(distinct_b, max_items=limit_per_side)

    interleaved: List[Dict[str, Any]] = []
    label_a = f"{slice_a.get('kind', '')}:{slice_a.get('value', '')}"
    label_b = f"{slice_b.get('kind', '')}:{slice_b.get('value', '')}"
    for i in range(max(len(resolved_a), len(resolved_b))):
        if i < len(resolved_a):
            interleaved.append({"side": "A", "label": label_a, "track": resolved_a[i].model_dump()})
        if i < len(resolved_b):
            interleaved.append({"side": "B", "label": label_b, "track": resolved_b[i].model_dump()})

    return {
        "slice_a": label_a,
        "slice_b": label_b,
        "items": interleaved,
        "tracks": [item["track"] for item in interleaved],
    }


# ---------------------------------------------------------------------------
# 7. Personal Vault Trivia
# ---------------------------------------------------------------------------

def get_vault_trivia(db: Session, count: int = 6) -> Dict[str, Any]:
    rounds: List[Dict[str, Any]] = []
    top_tracks = (
        db.query(
            Stream.track_clean,
            Stream.artist_clean,
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("ms"),
        )
        .filter(Stream.is_qualified_play == True, Stream.track_clean != "", Stream.artist_clean != "")
        .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
        .order_by(desc("ms"))
        .limit(40)
        .all()
    )
    if len(top_tracks) < 4:
        return {"rounds": []}

    meta_map = _get_track_meta_map(db)

    # Round type 1: Audio snippet guess from TrackMetadata.preview_url
    preview_metas = [
        m for m in meta_map.values()
        if m.preview_url and m.track_clean and m.artist_clean
    ]
    random.shuffle(preview_metas)
    for m in preview_metas[:2]:
        distractors = [
            f"{t} - {a}"
            for t, a, _, _ in random.sample(top_tracks, min(8, len(top_tracks)))
            if _clean_for_match(t) != _clean_for_match(m.track_clean)
        ][:3]
        if len(distractors) == 3:
            answer = f"{m.track_clean} - {m.artist_clean}"
            opts = distractors + [answer]
            random.shuffle(opts)
            rounds.append({
                "id": f"clip-{m.id}",
                "kind": "intro_clip",
                "prompt": "Name this song from a short clip.",
                "preview_url": m.preview_url,
                "artwork_url": m.artwork_url,
                "options": opts,
                "answer": answer,
                "fact": f"Release year: {m.release_year or 'Unknown'} · {m.album_name or 'Single'}",
            })

    # Round type 2: Hours Duel
    pool = list(top_tracks[:24])
    random.shuffle(pool)
    for i in range(0, min(len(pool) - 1, 4), 2):
        t1, a1, p1, ms1 = pool[i]
        t2, a2, p2, ms2 = pool[i + 1]
        if abs((ms1 or 0) - (ms2 or 0)) < 60000:
            continue
        winner = f"{t1} - {a1}" if (ms1 or 0) >= (ms2 or 0) else f"{t2} - {a2}"
        h1 = round((ms1 or 0) / 3600000.0, 1)
        h2 = round((ms2 or 0) / 3600000.0, 1)
        rounds.append({
            "id": f"duel-{i}",
            "kind": "hours_duel",
            "prompt": "Which of these two songs have you listened to more?",
            "options": [f"{t1} - {a1}", f"{t2} - {a2}"],
            "answer": winner,
            "fact": f"{t1}: {h1}h ({p1} plays) vs. {t2}: {h2}h ({p2} plays)",
        })

    # Round type 3: First discovery year for a top artist
    artist_years = (
        db.query(
            Stream.artist_clean,
            func.min(Stream.played_at).label("first_at"),
            func.count(Stream.id).label("cnt"),
        )
        .filter(Stream.is_qualified_play == True, Stream.artist_clean != "", Stream.artist_clean != "Unknown Artist")
        .group_by(Stream.artist_clean)
        .order_by(desc("cnt"))
        .limit(18)
        .all()
    )
    if artist_years:
        chosen_a, first_dt, cnt = random.choice(artist_years[:12])
        actual_yr = first_dt.year
        opts_yr = sorted({actual_yr, actual_yr - 1, actual_yr + 1, actual_yr - 2})
        rounds.append({
            "id": f"year-{chosen_a}",
            "kind": "first_year",
            "prompt": f"What year did you first play {chosen_a}?",
            "options": [str(y) for y in opts_yr],
            "answer": str(actual_yr),
            "fact": f"First played on {first_dt.strftime('%b %d, %Y')} ({cnt} plays since).",
        })

    # Round type 4: Redacted lyric guess from SyncedLyricsCache
    cached_lyrics = db.query(SyncedLyricsCache).limit(20).all()
    random.shuffle(cached_lyrics)
    for cl in cached_lyrics:
        stream_match = (
            db.query(Stream.track_clean, Stream.artist_clean)
            .filter(Stream.video_id == cl.video_id)
            .first()
        )
        if not stream_match:
            continue
        try:
            lines = json.loads(cl.synced_lines_json or "[]")
            texts = [
                (ln.get("text") or "").strip()
                for ln in lines
                if isinstance(ln, dict) and len((ln.get("text") or "").strip()) > 14
            ]
            if len(texts) < 3:
                continue
            snippet = " / ".join(texts[1:3])
            ans = f"{stream_match[0]} - {stream_match[1]}"
            distractors = [
                f"{t} - {a}"
                for t, a, _, _ in random.sample(top_tracks, min(8, len(top_tracks)))
                if _clean_for_match(t) != _clean_for_match(stream_match[0])
            ][:3]
            if len(distractors) == 3:
                opts = distractors + [ans]
                random.shuffle(opts)
                rounds.append({
                    "id": f"lyric-{cl.video_id}",
                    "kind": "lyric_guess",
                    "prompt": f'Which song has these lyrics: "{snippet}"',
                    "options": opts,
                    "answer": ans,
                    "fact": f"From {stream_match[0]} by {stream_match[1]}.",
                })
                break
        except Exception:
            continue

    return {"rounds": rounds[:count]}


# ---------------------------------------------------------------------------
# 8. Musical Rabbit Hole & Closer/Weirder Step Engine
# ---------------------------------------------------------------------------

def step_rabbit_hole(
    db: Session,
    seed_track: Optional[str] = None,
    seed_artist: Optional[str] = None,
    seed_video_id: Optional[str] = None,
    direction: str = "side_street",
    closer_weirder: Optional[int] = None,
    exclude_keys: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Generate the next interactive step in a branching musical rabbit hole,
    anchored in the user's history + YTM watch/related graph + optional AI.
    """
    exclude = {k.strip().lower() for k in (exclude_keys or []) if k}
    if seed_track and seed_artist:
        exclude.add(f"{seed_artist.strip().lower()}::{seed_track.strip().lower()}")

    genre_map, track_genre_map = get_all_genre_maps(db)
    meta_map = _get_track_meta_map(db)

    # Gather listener context around seed artist
    seed_artist_clean = (seed_artist or "").strip()
    seed_track_clean = (seed_track or "").strip()
    seed_plays = 0
    if seed_artist_clean:
        seed_plays = (
            db.query(func.count(Stream.id))
            .filter(
                Stream.is_qualified_play == True,
                func.lower(Stream.artist_clean) == seed_artist_clean.lower(),
            )
            .scalar()
            or 0
        )
    else:
        # Pick a strong recent or top artist from history if no seed supplied
        top_r = (
            db.query(Stream.artist_clean, Stream.track_clean, func.count(Stream.id).label("cnt"))
            .filter(Stream.is_qualified_play == True, Stream.artist_clean != "", Stream.track_clean != "")
            .group_by(Stream.artist_clean, Stream.track_clean)
            .order_by(desc("cnt"))
            .limit(10)
            .all()
        )
        if top_r:
            pick = random.choice(top_r)
            seed_artist_clean, seed_track_clean, seed_plays = pick[0], pick[1], pick[2]

    seed_genres = resolve_genres_for_track(genre_map, track_genre_map, seed_track_clean, seed_artist_clean)

    # Normalize direction vs closer_weirder slider (0..100)
    if closer_weirder is not None:
        if closer_weirder <= 33:
            direction = "stay_close"
        elif closer_weirder <= 68:
            direction = "side_street"
        else:
            direction = "go_new"

    candidates: List[Dict[str, Any]] = []

    # Branch A: "forgotten" -> dig right out of local SQLite history!
    if direction == "forgotten":
        latest_dt = db.query(func.max(Stream.played_at)).scalar() or datetime.datetime.utcnow()
        earliest_dt = db.query(func.min(Stream.played_at)).scalar() or latest_dt
        span_days = max(1, (latest_dt - earliest_dt).days)
        gap_days = 120 if span_days > 180 else max(3, span_days // 3)
        cutoff = (latest_dt - datetime.timedelta(days=gap_days)).strftime("%Y-%m-%d %H:%M:%S")
        gems = db.execute(
            text(
                "SELECT track_clean, artist_clean, COUNT(*) as cnt, MAX(played_at) as last_at, MAX(video_id) as vid "
                "FROM streams WHERE is_qualified_play = 1 AND track_clean != '' AND artist_clean != '' "
                "GROUP BY lower(track_clean), lower(artist_clean) "
                "HAVING cnt >= 2 AND last_at < :cutoff ORDER BY cnt DESC LIMIT 25"
            ),
            {"cutoff": cutoff},
        ).fetchall()
        random.shuffle(gems)
        for t, a, cnt, last_at, vid in gems[:6]:
            key = f"{a.lower()}::{t.lower()}"
            if key in exclude:
                continue
            meta = meta_map.get(make_track_meta_key(a, t))
            candidates.append({
                "title": t,
                "artist": a,
                "video_id": vid or (meta.ytm_video_id if meta else None),
                "artwork_url": meta.artwork_url if meta else None,
                "why": f"You played this {cnt} times before {str(last_at)[:7]}, then left it behind.",
                "tag": "Forgotten Gem",
            })

    # Branch B: YTM watch playlist / related artists + optional AI step
    ytm = _get_ytm(require_auth=False)
    vid = seed_video_id
    if not vid and seed_track_clean:
        resolved_seed = _resolve_ytm_track_cached(seed_track_clean, seed_artist_clean)
        if resolved_seed:
            vid = resolved_seed.video_id

    if direction in ("stay_close", "side_street") and vid:
        try:
            watch = ytm.get_watch_playlist(videoId=vid, limit=18)
            watch_tracks = []
            for raw in (watch or {}).get("tracks") or []:
                norm = _normalize_track(raw)
                if not norm or norm.video_id == vid:
                    continue
                key = f"{norm.artist.lower()}::{norm.title.lower()}"
                if key in exclude:
                    continue
                is_same_artist = norm.artist.lower() == seed_artist_clean.lower()
                if direction == "stay_close" and is_same_artist:
                    watch_tracks.insert(0, norm)
                elif direction == "side_street" and not is_same_artist:
                    watch_tracks.append(norm)
                else:
                    watch_tracks.append(norm)
            for norm in watch_tracks[:6]:
                if direction == "stay_close":
                    why = (
                        f"Lives right inside {seed_artist_clean}'s orbit"
                        + (f" ({seed_plays} plays in your history)." if seed_plays else ".")
                    )
                    tag = "Stay Close"
                else:
                    why = (
                        f"Shares a sonic lane with {seed_track_clean or seed_artist_clean}"
                        + (f" via {seed_genres[0]}." if seed_genres else ".")
                    )
                    tag = "Side Street"
                candidates.append({
                    "title": norm.title,
                    "artist": norm.artist,
                    "video_id": norm.video_id,
                    "duration_seconds": norm.duration_seconds,
                    "artwork_url": norm.artwork_url,
                    "why": why,
                    "tag": tag,
                })
        except Exception as e:
            logger.debug(f"Rabbit hole watch lookup skipped: {e}")

    # Branch C: "go_new" or "surprise" -> YTM related-artist graph (1-2 hops out) + watch tail (no AI)
    if direction in ("go_new", "surprise") or len(candidates) < 3:
        if seed_artist_clean:
            try:
                res = ytm.search(seed_artist_clean, filter="artists", limit=1)
                bid = (res or [{}])[0].get("browseId")
                if bid:
                    art_data = ytm.get_artist(bid)
                    rel_artists = ((art_data or {}).get("related") or {}).get("results") or []
                    random.shuffle(rel_artists)
                    # For go_new / surprise, try a 2nd-hop related artist first for a fresher jump
                    for rel in rel_artists[:4]:
                        r_name = rel.get("title") or rel.get("artist")
                        r_bid = rel.get("browseId")
                        if not r_name:
                            continue
                        target_name = r_name
                        why_msg = f"In {seed_artist_clean}'s neighboring circle" + (
                            f" ({seed_genres[0]})." if seed_genres else "."
                        )
                        if direction in ("go_new", "surprise") and r_bid and len(candidates) < 2:
                            try:
                                hop2_data = ytm.get_artist(r_bid)
                                hop2_rels = ((hop2_data or {}).get("related") or {}).get("results") or []
                                hop2_rels = [
                                    h for h in hop2_rels
                                    if (h.get("title") or h.get("artist") or "").lower() != seed_artist_clean.lower()
                                ]
                                if hop2_rels:
                                    picked_h2 = random.choice(hop2_rels[:5])
                                    h2_name = picked_h2.get("title") or picked_h2.get("artist")
                                    if h2_name:
                                        target_name = h2_name
                                        why_msg = f"Two steps out from {seed_artist_clean} through {r_name}."
                            except Exception:
                                pass
                        songs = ytm.search(target_name, filter="songs", limit=3) or []
                        for raw in songs:
                            norm = _normalize_track(raw)
                            if not norm:
                                continue
                            key = f"{norm.artist.lower()}::{norm.title.lower()}"
                            if key in exclude:
                                continue
                            candidates.append({
                                "title": norm.title,
                                "artist": norm.artist,
                                "video_id": norm.video_id,
                                "duration_seconds": norm.duration_seconds,
                                "artwork_url": norm.artwork_url,
                                "why": why_msg,
                                "tag": "Surprise Jump" if direction == "surprise" else "Go Somewhere New",
                            })
                            break
            except Exception as e:
                logger.debug(f"Rabbit hole related artist fallback failed: {e}")

        if len(candidates) < 2 and vid:
            try:
                watch = ytm.get_watch_playlist(videoId=vid, limit=25)
                tail = list(reversed((watch or {}).get("tracks") or []))
                for raw in tail:
                    norm = _normalize_track(raw)
                    if not norm or norm.video_id == vid:
                        continue
                    key = f"{norm.artist.lower()}::{norm.title.lower()}"
                    if key in exclude or norm.artist.lower() == seed_artist_clean.lower():
                        continue
                    candidates.append({
                        "title": norm.title,
                        "artist": norm.artist,
                        "video_id": norm.video_id,
                        "duration_seconds": norm.duration_seconds,
                        "artwork_url": norm.artwork_url,
                        "why": f"Further down the radio tail from {seed_track_clean or seed_artist_clean}.",
                        "tag": "Go Somewhere New",
                    })
                    if len(candidates) >= 3:
                        break
            except Exception:
                pass

    # Final local-history fallback so the step always resolves to something meaningful
    # even when YouTube Music's watch/related graph is unavailable for the seed.
    if not candidates:
        try:
            history_rows = (
                db.query(
                    Stream.track_clean,
                    Stream.artist_clean,
                    func.count(Stream.id).label("cnt"),
                    func.max(Stream.played_at).label("last_at"),
                    func.max(Stream.video_id).label("vid"),
                )
                .filter(
                    Stream.is_qualified_play == True,
                    Stream.track_clean != "",
                    Stream.artist_clean != "",
                )
                .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
                .order_by(desc("cnt"), desc("last_at"))
                .limit(80)
                .all()
            )
            random.shuffle(history_rows)
            seed_genres_lc = {str(g).lower() for g in seed_genres}
            for hist_title, hist_artist, hist_count, hist_last, hist_vid in history_rows:
                hist_artist_lc = (hist_artist or "").lower()
                key = f"{hist_artist_lc}::{str(hist_title or '').lower()}"
                if key in exclude or not hist_title:
                    continue
                is_same_artist = bool(seed_artist_clean) and hist_artist_lc == seed_artist_clean.lower()
                if direction == "stay_close" and not is_same_artist:
                    continue
                if direction != "stay_close" and is_same_artist:
                    continue
                hist_genres = {
                    str(g).lower()
                    for g in resolve_genres_for_track(genre_map, track_genre_map, hist_title, hist_artist)
                }
                genre_overlap = bool(seed_genres_lc & hist_genres)
                if direction in ("go_new", "surprise") and genre_overlap:
                    continue
                if direction == "side_street":
                    why_hist = (
                        f"Shares a sonic lane with {seed_track_clean or seed_artist_clean}"
                        + (f" through {sorted(seed_genres_lc & hist_genres)[0]}." if genre_overlap else ".")
                    )
                    tag_hist = "Side Street"
                elif direction == "stay_close":
                    why_hist = f"Lives right inside {seed_artist_clean}'s orbit ({hist_count} plays in your history)."
                    tag_hist = "Stay Close"
                else:
                    why_hist = f"A different corner of your library, picked away from {seed_artist_clean or seed_track_clean}."
                    tag_hist = "Go Somewhere New"
                candidates.append({
                    "title": hist_title,
                    "artist": hist_artist,
                    "video_id": hist_vid or (meta_map.get(make_track_meta_key(hist_artist, hist_title)).ytm_video_id if meta_map.get(make_track_meta_key(hist_artist, hist_title)) else None),
                    "duration_seconds": None,
                    "artwork_url": (meta_map.get(make_track_meta_key(hist_artist, hist_title)).artwork_url if meta_map.get(make_track_meta_key(hist_artist, hist_title)) else None),
                    "why": why_hist,
                    "tag": tag_hist,
                })
                if len(candidates) >= 6:
                    break
        except Exception as e:
            logger.debug(f"Rabbit hole local history fallback failed: {e}")

    # Resolve any items lacking video_id
    resolved_tracks = _resolve_items_parallel(candidates, max_items=4)
    # Pair reasons/tags back by index/title match
    meta_lookup = {
        (_clean_for_match(c["title"]), _clean_for_match(c["artist"])): c
        for c in candidates
    }
    steps = []
    for t in resolved_tracks:
        c = meta_lookup.get((_clean_for_match(t.title), _clean_for_match(t.artist)))
        if not c:
            # Fuzzy fallback to any candidate matching artist
            c = next((x for x in candidates if _clean_for_match(x["artist"]) in _clean_for_match(t.artist)), {})
        steps.append({
            "track": t.model_dump(),
            "why": c.get("why") or f"Branched from {seed_track_clean or seed_artist_clean}.",
            "tag": c.get("tag") or direction.replace("_", " ").title(),
        })

    return {
        "seed": {"track": seed_track_clean, "artist": seed_artist_clean, "plays": seed_plays, "genres": seed_genres[:3]},
        "direction": direction,
        "steps": steps,
    }


# ---------------------------------------------------------------------------
# 9. "Make a mixtape from this moment" + "Sonic Bridge"
# ---------------------------------------------------------------------------

def build_moment_mixtape(
    db: Session,
    seed_track: str,
    seed_artist: str,
    seed_video_id: Optional[str] = None,
    nudge: str = "balanced",
    bridge_target: Optional[Dict[str, str]] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    tz_mod = _tz_modifier(tz_name)
    local_hr_row = db.execute(text("SELECT CAST(strftime('%H', datetime('now', :tz)) AS INTEGER)"), {"tz": tz_mod}).fetchone()
    local_hr = int(local_hr_row[0]) if local_hr_row and local_hr_row[0] is not None else datetime.datetime.now().hour
    moment_word = _time_window_label(local_hr).title()

    candidates: List[Dict[str, Any]] = []
    if bridge_target and bridge_target.get("title"):
        target_t = bridge_target["title"].strip()
        target_a = (bridge_target.get("artist") or "").strip()
        mix_title = f"Bridge: {seed_artist} to {target_a or target_t}"
        mix_subtitle = f"8 stepping stones from {seed_track} into {target_t}"
        ytm = _get_ytm(require_auth=False)
        candidates = [{"title": seed_track, "artist": seed_artist, "video_id": seed_video_id}]
        for query in [seed_artist, f"{seed_artist} {target_a}".strip(), target_a or target_t]:
            try:
                res = ytm.search(query, filter="songs", limit=4) or []
                for raw in res[:2]:
                    norm = _normalize_track(raw)
                    if norm:
                        candidates.append({
                            "title": norm.title,
                            "artist": norm.artist,
                            "video_id": norm.video_id,
                            "duration_seconds": norm.duration_seconds,
                            "artwork_url": norm.artwork_url,
                        })
            except Exception:
                pass
        candidates.append({"title": target_t, "artist": target_a})
    else:
        nudge_labels = {
            "balanced": f"{seed_track} Mix",
            "softer": f"Softer around {seed_track}",
            "familiar": f"Familiar around {seed_track}",
            "new": f"Further from {seed_track}",
        }
        nudge_subtitles = {
            "balanced": f"{moment_word} mix from {seed_artist}",
            "softer": f"Lower-key picks around {seed_artist}",
            "familiar": f"From your history with {seed_artist}",
            "new": f"New artists near {seed_artist}",
        }
        mix_title = nudge_labels.get(nudge, f"{seed_track} Mix")
        mix_subtitle = nudge_subtitles.get(nudge, f"{moment_word} mix from {seed_artist}")

        candidates.append({"title": seed_track, "artist": seed_artist, "video_id": seed_video_id})

        if nudge == "familiar":
            seed_clean = _clean_for_match(seed_track)
            artist_clean = _clean_for_match(seed_artist)
            # 1. Familiar tracks by the same artist in local listening history
            same_artist_rows = (
                db.query(Stream.track_clean, Stream.artist_clean, func.count(Stream.id).label("cnt"), func.max(Stream.video_id))
                .filter(
                    Stream.is_qualified_play == True,
                    Stream.track_clean != "",
                    func.lower(Stream.artist_clean).contains(artist_clean) if artist_clean else Stream.artist_clean != "",
                )
                .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
                .order_by(desc("cnt"))
                .limit(12)
                .all()
            )
            for t, a, _, vid in same_artist_rows:
                if _clean_for_match(t) != seed_clean and len(candidates) < 5:
                    candidates.append({"title": t, "artist": a, "video_id": vid})

            # 2. Session neighbors: tracks played around the same time as the seed artist
            seed_times = (
                db.query(Stream.played_at)
                .filter(
                    Stream.is_qualified_play == True,
                    func.lower(Stream.artist_clean).contains(artist_clean) if artist_clean else func.lower(Stream.track_clean) == seed_clean,
                )
                .order_by(Stream.played_at.desc())
                .limit(8)
                .all()
            )
            for (played_dt,) in seed_times:
                if len(candidates) >= 8:
                    break
                lo = played_dt - datetime.timedelta(minutes=25)
                hi = played_dt + datetime.timedelta(minutes=25)
                neighbors = (
                    db.query(Stream.track_clean, Stream.artist_clean, func.max(Stream.video_id))
                    .filter(
                        Stream.is_qualified_play == True,
                        Stream.played_at >= lo,
                        Stream.played_at <= hi,
                        Stream.track_clean != "",
                    )
                    .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
                    .limit(6)
                    .all()
                )
                for t, a, vid in neighbors:
                    if _clean_for_match(t) != seed_clean and len(candidates) < 9:
                        candidates.append({"title": t, "artist": a, "video_id": vid})

            # 3. Backfill from all-time favorites only if still under 8 tracks
            if len(candidates) < 8:
                favs = (
                    db.query(Stream.track_clean, Stream.artist_clean, func.count(Stream.id).label("cnt"), func.max(Stream.video_id))
                    .filter(Stream.is_qualified_play == True, Stream.track_clean != "", Stream.artist_clean != "")
                    .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
                    .order_by(desc("cnt"))
                    .limit(20)
                    .all()
                )
                random.shuffle(favs)
                for t, a, _, vid in favs:
                    if _clean_for_match(t) != seed_clean and len(candidates) < 10:
                        candidates.append({"title": t, "artist": a, "video_id": vid})
        else:
            # Pure YTM graph + local listening history (no AI)
            vid = seed_video_id
            if not vid:
                res_seed = _resolve_ytm_track_cached(seed_track, seed_artist)
                vid = res_seed.video_id if res_seed else None
            ytm = _get_ytm(require_auth=False)

            watch_tracks: List[Dict[str, Any]] = []
            if vid:
                try:
                    watch = ytm.get_watch_playlist(videoId=vid, limit=25)
                    for raw in (watch or {}).get("tracks") or []:
                        norm = _normalize_track(raw)
                        if norm and norm.video_id != vid:
                            watch_tracks.append({
                                "title": norm.title,
                                "artist": norm.artist,
                                "video_id": norm.video_id,
                                "duration_seconds": norm.duration_seconds,
                                "artwork_url": norm.artwork_url,
                            })
                except Exception:
                    pass

            if nudge == "balanced":
                candidates.extend(watch_tracks[:12])
                if len(candidates) < 8:
                    try:
                        for raw in (ytm.search(f"{seed_artist} {seed_track}", filter="songs", limit=8) or []):
                            norm = _normalize_track(raw)
                            if norm:
                                candidates.append({
                                    "title": norm.title,
                                    "artist": norm.artist,
                                    "video_id": norm.video_id,
                                    "duration_seconds": norm.duration_seconds,
                                    "artwork_url": norm.artwork_url,
                                })
                    except Exception:
                        pass
            elif nudge == "softer":
                for q in (f"{seed_artist} acoustic mellow", f"{seed_artist} ambient chill"):
                    try:
                        for raw in (ytm.search(q, filter="songs", limit=6) or []):
                            norm = _normalize_track(raw)
                            if norm:
                                candidates.append({
                                    "title": norm.title,
                                    "artist": norm.artist,
                                    "video_id": norm.video_id,
                                    "duration_seconds": norm.duration_seconds,
                                    "artwork_url": norm.artwork_url,
                                })
                    except Exception:
                        pass
                for wt in watch_tracks:
                    tl = (wt.get("title") or "").lower()
                    if not any(word in tl for word in ("remix", "club", "hard", "sped up")):
                        candidates.append(wt)
            else:
                # "new": pick watch-playlist tracks from artists not yet in the user's local history
                known_artists = {
                    (r[0] or "").strip().lower()
                    for r in db.query(Stream.artist_clean).filter(Stream.artist_clean != "").distinct().all()
                }
                seed_artist_low = (seed_artist or "").strip().lower()
                for wt in watch_tracks:
                    wa = (wt.get("artist") or "").strip().lower()
                    if wa and wa != seed_artist_low and wa not in known_artists:
                        candidates.append(wt)
                if len(candidates) < 8:
                    try:
                        for raw in (ytm.search(f"{seed_artist} deep cuts", filter="songs", limit=8) or []):
                            norm = _normalize_track(raw)
                            if norm and (norm.artist or "").strip().lower() not in known_artists:
                                candidates.append({
                                    "title": norm.title,
                                    "artist": norm.artist,
                                    "video_id": norm.video_id,
                                    "duration_seconds": norm.duration_seconds,
                                    "artwork_url": norm.artwork_url,
                                })
                    except Exception:
                        pass
                if len(candidates) < 8:
                    candidates.extend(watch_tracks)

        # Final local-history fallback: even if the YTM graph yielded nothing,
        # a mixtape must always contain real, playable tracks.
        if len(candidates) < 3:
            try:
                meta_map = _get_track_meta_map(db)
                fav_rows = (
                    db.query(
                        Stream.track_clean,
                        Stream.artist_clean,
                        func.count(Stream.id).label("cnt"),
                        func.max(Stream.video_id).label("vid"),
                    )
                    .filter(
                        Stream.is_qualified_play == True,
                        Stream.track_clean != "",
                        Stream.artist_clean != "",
                    )
                    .group_by(func.lower(Stream.track_clean), func.lower(Stream.artist_clean))
                    .order_by(desc("cnt"))
                    .limit(24)
                    .all()
                )
                random.shuffle(fav_rows)
                seed_key = (_clean_for_match(seed_track), _clean_for_match(seed_artist))
                for t, a, _, vid in fav_rows:
                    if (_clean_for_match(t), _clean_for_match(a)) == seed_key:
                        continue
                    meta = meta_map.get(make_track_meta_key(a, t))
                    candidates.append({
                        "title": t,
                        "artist": a,
                        "video_id": vid or (meta.ytm_video_id if meta else None),
                        "duration_seconds": None,
                        "artwork_url": meta.artwork_url if meta else None,
                    })
                    if len(candidates) >= 9:
                        break
            except Exception as e:
                logger.debug(f"Mixtape local-history fallback failed: {e}")

    # Deduplicate and resolve
    seen = set()
    deduped = []
    for c in candidates:
        k = (_clean_for_match(c.get("title")), _clean_for_match(c.get("artist")))
        if not k[0] or k in seen:
            continue
        seen.add(k)
        deduped.append(c)

    resolved = _resolve_items_parallel(deduped, max_items=8)
    total_sec = sum((t.duration_seconds or 200) for t in resolved)
    half = max(1, len(resolved) // 2)
    side_a = [t.model_dump() for t in resolved[:half]]
    side_b = [t.model_dump() for t in resolved[half:]]

    return {
        "title": mix_title[:64],
        "subtitle": mix_subtitle,
        "nudge": nudge,
        "total_duration_text": _format_duration_text(total_sec) or "28:00",
        "side_a_duration_text": _format_duration_text(sum((t.get("duration_seconds") or 200) for t in side_a)) or "14:00",
        "side_b_duration_text": _format_duration_text(sum((t.get("duration_seconds") or 200) for t in side_b)) or "14:00",
        "side_a": side_a,
        "side_b": side_b,
        "tracks": [t.model_dump() for t in resolved],
    }


# ---------------------------------------------------------------------------
# 10. Deep Cut Finder (Playlist / Library)
# ---------------------------------------------------------------------------

def find_deep_cut(db: Session, tracks: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not tracks:
        return {"found": False, "reason": "No tracks provided", "queue": []}

    now = datetime.datetime.utcnow()
    scored = []
    for idx, item in enumerate(tracks[:120]):
        t = (item.get("title") or "").strip()
        a = (item.get("artist") or "").strip()
        if not t:
            continue
        rows = (
            db.query(Stream.played_at, Stream.is_qualified_play)
            .filter(func.lower(Stream.track_clean) == t.lower())
            .order_by(Stream.played_at.desc())
            .limit(40)
            .all()
        )
        if not rows:
            score = 100.0 + random.random() * 5.0
            reason = "Never logged in your listening archive, waiting to be discovered."
        else:
            last_dt = rows[0][0]
            days_ago = max(0, (now - last_dt).days)
            qual = sum(1 for _, q in rows if q)
            comp = qual / len(rows)
            score = min(90.0, days_ago * 0.25) + (1.0 - comp) * 40.0 + random.random() * 3.0
            if days_ago >= 90:
                reason = f"Last played {days_ago} days ago. Time to bring it back."
            elif comp < 0.7:
                reason = f"Started {len(rows)} times but finished only {round(comp * 100)}% of the time."
            else:
                reason = f"Only {qual} full play{'s' if qual != 1 else ''} in your vault."
        scored.append((score, idx, item, reason))

    if not scored:
        return {"found": False, "reason": "Could not score tracks", "queue": []}

    scored.sort(key=lambda x: -x[0])
    _, best_idx, best_item, reason = scored[0]
    others = [item for _, _, item, _ in scored[1:10]]
    return {
        "found": True,
        "deep_cut": best_item,
        "reason": reason,
        "queue": [best_item] + others,
    }


# ---------------------------------------------------------------------------
# 11. Blind Taste Flight (White-label vinyl sleeves)
# ---------------------------------------------------------------------------

def get_blind_flight(db: Session, count: int = 6) -> Dict[str, Any]:
    genre_map = _get_artist_genre_map(db)
    heard_keys = {
        (_clean_for_match(r[0]), _clean_for_match(r[1]))
        for r in db.query(Stream.track_clean, Stream.artist_clean).distinct().limit(5000).all()
        if r[0] and r[1]
    }
    top_artists = [
        r[0]
        for r in db.query(Stream.artist_clean, func.count(Stream.id).label("cnt"))
        .filter(Stream.is_qualified_play == True, Stream.artist_clean != "")
        .group_by(Stream.artist_clean)
        .order_by(desc("cnt"))
        .limit(12)
        .all()
    ]

    ytm = _get_ytm(require_auth=False)
    flight: List[Dict[str, Any]] = []
    seen_vid = set()

    seeds = random.sample(top_artists, min(3, len(top_artists))) if top_artists else ["indie electronic", "alt r&b", "dream pop"]
    for seed in seeds:
        try:
            res = ytm.search(seed, filter="songs", limit=2) or []
            vid = (res[0] or {}).get("videoId") if res else None
            if not vid:
                continue
            watch = ytm.get_watch_playlist(videoId=vid, limit=14)
            for raw in (watch or {}).get("tracks") or []:
                norm = _normalize_track(raw)
                if not norm or norm.video_id in seen_vid:
                    continue
                if (_clean_for_match(norm.title), _clean_for_match(norm.artist)) in heard_keys:
                    continue
                seen_vid.add(norm.video_id)
                g_hint = (genre_map.get(seed.lower(), []) or ["Crate Find"])[0]
                flight.append({
                    "sleeve_label": f"WHITE LABEL #{len(flight) + 1:02d}",
                    "clue": f"Seeded from {g_hint} · {norm.duration_text or '3:30'}",
                    "track": norm.model_dump(),
                })
                if len(flight) >= count:
                    break
        except Exception:
            continue
        if len(flight) >= count:
            break

    return {"items": flight}


# ---------------------------------------------------------------------------
# 12. MusicBrainz Collaborator & Producer Rabbit Hole
# ---------------------------------------------------------------------------

async def get_artist_credits_hole(db: Session, artist_name: str) -> Dict[str, Any]:
    target = (artist_name or "").strip()
    target_low = target.lower()
    if not target:
        return {"artist": artist_name, "mbid": None, "country": None, "type": None, "disambiguation": None, "tags": [], "relations": []}

    genre_map, _ = get_all_genre_maps(db)
    tags: List[str] = list(genre_map.get(target_low, []))[:6]
    rels: List[Dict[str, Any]] = []
    seen_names: set = {target_low}

    # 1. Local library collaborations (instant, real shared tracks)
    collab_rows = (
        db.query(Stream.artist_clean, Stream.track_clean, func.count(Stream.id).label("cnt"))
        .filter(Stream.is_qualified_play == True, Stream.artist_clean.ilike(f"%{target}%"))
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc("cnt"))
        .limit(40)
        .all()
    )
    for raw_artist, track_title, _cnt in collab_rows:
        parts = _split_individual_artists(raw_artist)
        if not any(p.lower() == target_low for p in parts):
            continue
        for p in parts:
            p_low = p.lower()
            if p_low in seen_names:
                continue
            seen_names.add(p_low)
            rels.append({
                "name": p,
                "relation": f"Collaborated on {track_title}" if track_title else "Collaborator",
                "attributes": [],
                "_seed_track": track_title,
            })

    # 2. YouTube Music related artists (fast & reliable when MusicBrainz is unavailable)
    try:
        ytm = _get_ytm(require_auth=False)
        search_res = ytm.search(target, filter="artists", limit=1) or []
        browse_id = search_res[0].get("browseId") if search_res else None
        if browse_id:
            detail = ytm.get_artist(browse_id) or {}
            rel_items = (detail.get("related") or {}).get("results") or []
            for item in rel_items[:10]:
                r_name = (item.get("title") or "").strip()
                if not r_name or r_name.lower() in seen_names:
                    continue
                seen_names.add(r_name.lower())
                rels.append({
                    "name": r_name,
                    "relation": "Related artist",
                    "attributes": [],
                })
    except Exception as e:
        logger.debug(f"YTM related artists lookup failed for {target}: {e}")

    # 3. Try MusicBrainz only if we still need more relations
    mb_data: Dict[str, Any] = {}
    if len(rels) < 4:
        try:
            mb_data = await fetch_artist_relationships_from_mb(target)
            for r in mb_data.get("relations", []):
                r_name = (r.get("name") or "").strip()
                if not r_name or r_name.lower() in seen_names:
                    continue
                seen_names.add(r_name.lower())
                rels.append(r)
            if not tags:
                tags = mb_data.get("tags", [])
        except Exception:
            pass

    rels = rels[:14]
    sample_candidates = [
        {"title": r.get("_seed_track") or r["name"], "artist": r["name"]}
        for r in rels[:6]
    ]
    resolved = _resolve_items_parallel(sample_candidates, max_items=6) if sample_candidates else []
    track_by_idx = {i: resolved[i].model_dump() for i in range(len(resolved))}
    enriched_rels = []
    for idx, r in enumerate(rels):
        clean_r = {k: v for k, v in r.items() if k != "_seed_track"}
        enriched_rels.append({
            **clean_r,
            "sample_track": track_by_idx.get(idx),
        })
    return {
        "artist": target,
        "mbid": mb_data.get("mbid"),
        "country": mb_data.get("country"),
        "type": mb_data.get("type"),
        "disambiguation": mb_data.get("disambiguation"),
        "tags": tags,
        "relations": enriched_rels,
    }
