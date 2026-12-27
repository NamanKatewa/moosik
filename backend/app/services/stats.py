import datetime
import json
import logging
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy import case, distinct, func, text
from sqlalchemy.orm import Session
from ..config import DEFAULT_TIMEZONE
from ..models import (
    ArtistGenre,
    DayOfWeekActivity,
    HourlyActivity,
    PlatformSplit,
    Stream,
    SummaryStats,
    TopArtistItem,
    TopGenreItem,
    TopTrackItem,
    TrackMetadata,
    TrendItem,
)
from .genre_service import get_all_genre_maps, resolve_genres_for_track

logger = logging.getLogger("moosik.stats")
DAYS_OF_WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

# Fast in-memory query cache for instant dashboard loads
_STATS_CACHE: Dict[str, Any] = {}

def invalidate_stats_cache():
    """Clear in-memory cache when new data is ingested."""
    _STATS_CACHE.clear()
    try:
        from .playground import invalidate_playground_cache
        invalidate_playground_cache()
    except Exception:
        pass
    logger.info("Cleared moosik stats in-memory cache.")


def get_timezone_modifier(tz_name: str) -> str:
    """Return SQLite datetime modifier string for a given IANA timezone or local system offset."""
    raw = (tz_name or "").strip()
    upper = raw.upper()
    offset_td: Optional[datetime.timedelta] = None

    if upper in ("UTC", "ETC/UTC", "GMT", "Z"):
        offset_td = datetime.timedelta(0)
    elif raw and raw.lower() != "local":
        try:
            from zoneinfo import ZoneInfo

            tz_obj = ZoneInfo(raw)
            offset_td = datetime.datetime.now(tz_obj).utcoffset()
        except Exception:
            if "kolkata" in raw.lower() or "calcutta" in raw.lower() or "ist" in raw.lower():
                offset_td = datetime.timedelta(hours=5, minutes=30)

    if offset_td is None:
        try:
            offset_td = datetime.datetime.now().astimezone().utcoffset()
        except Exception:
            offset_td = datetime.timedelta(0)

    total_minutes = int(round((offset_td or datetime.timedelta(0)).total_seconds() / 60.0))
    sign = "+" if total_minutes >= 0 else "-"
    abs_mins = abs(total_minutes)
    hours, minutes = divmod(abs_mins, 60)
    if minutes:
        return f"{sign}{hours} hours', '{sign}{minutes} minutes"
    return f"{sign}{hours} hours"


def build_date_filter(timeframe: Optional[str], start_date: Optional[str], end_date: Optional[str]):
    """Compute (start_dt, end_dt) filter based on presets or custom bounds."""
    now = datetime.datetime.utcnow()
    if timeframe == "4w":
        return now - datetime.timedelta(weeks=4), now
    elif timeframe == "6m":
        return now - datetime.timedelta(days=182), now
    elif timeframe == "1y":
        return now - datetime.timedelta(days=365), now
    elif timeframe == "all" or not timeframe:
        if start_date or end_date:
            s_dt = datetime.datetime.fromisoformat(start_date) if start_date else None
            e_dt = datetime.datetime.fromisoformat(end_date) if end_date else None
            return s_dt, e_dt
        return None, None
    return None, None


def get_summary_stats(
    db: Session,
    timeframe: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> SummaryStats:
    cache_key = f"summary:{timeframe}:{start_date}:{end_date}"
    if cache_key in _STATS_CACHE:
        return _STATS_CACHE[cache_key]

    start_dt, end_dt = build_date_filter(timeframe, start_date, end_date)
    query = db.query(Stream)
    if start_dt:
        query = query.filter(Stream.played_at >= start_dt)
    if end_dt:
        query = query.filter(Stream.played_at <= end_dt)

    # Single-pass unified aggregation query (avoids redundant count query)
    stats = (
        query.with_entities(
            func.count(Stream.id).label("total_streams"),
            func.sum(Stream.duration_ms).label("total_ms"),
            func.count(distinct(Stream.artist_clean)).label("unique_artists"),
            func.count(distinct(Stream.track_clean)).label("unique_tracks"),
            func.min(Stream.played_at).label("earliest"),
            func.max(Stream.played_at).label("latest"),
            func.sum(case((Stream.is_qualified_play == True, 1), else_=0)).label("qualified_plays"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("spotify_plays"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_plays"),
            func.sum(case((Stream.platform == "spotify", Stream.duration_ms), else_=0)).label("spotify_ms"),
            func.sum(case((Stream.platform == "youtube_music", Stream.duration_ms), else_=0)).label("yt_ms"),
        )
        .first()
    )

    total_streams = stats.total_streams or 0
    if total_streams == 0:
        res = SummaryStats(
            total_playtime_ms=0,
            total_playtime_minutes=0.0,
            total_playtime_hours=0.0,
            total_plays=0,
            total_streams=0,
            unique_artists=0,
            unique_tracks=0,
            spotify_plays=0,
            youtube_plays=0,
            spotify_hours=0.0,
            youtube_hours=0.0,
            spotify_percent=0.0,
            youtube_percent=0.0,
            earliest_stream=None,
            latest_stream=None,
        )
        _STATS_CACHE[cache_key] = res
        return res

    total_ms = stats.total_ms or 0
    total_minutes = round(total_ms / 60000.0, 1)
    total_hours = round(total_ms / 3600000.0, 1)
    spotify_hours = round((stats.spotify_ms or 0) / 3600000.0, 1)
    yt_hours = round((stats.yt_ms or 0) / 3600000.0, 1)

    spotify_pct = round((spotify_hours / total_hours * 100.0), 1) if total_hours > 0 else 0.0
    yt_pct = round((yt_hours / total_hours * 100.0), 1) if total_hours > 0 else 0.0

    res = SummaryStats(
        total_playtime_ms=total_ms,
        total_playtime_minutes=total_minutes,
        total_playtime_hours=total_hours,
        total_plays=stats.qualified_plays or 0,
        total_streams=total_streams,
        unique_artists=stats.unique_artists or 0,
        unique_tracks=stats.unique_tracks or 0,
        spotify_plays=stats.spotify_plays or 0,
        youtube_plays=stats.yt_plays or 0,
        spotify_hours=spotify_hours,
        youtube_hours=yt_hours,
        spotify_percent=spotify_pct,
        youtube_percent=yt_pct,
        earliest_stream=stats.earliest,
        latest_stream=stats.latest,
    )
    _STATS_CACHE[cache_key] = res
    return res


def get_top_artists(
    db: Session,
    limit: int = 50,
    timeframe: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[TopArtistItem]:
    cache_key = f"artists:{timeframe}:{limit}:{start_date}:{end_date}"
    if cache_key in _STATS_CACHE:
        return _STATS_CACHE[cache_key]

    start_dt, end_dt = build_date_filter(timeframe, start_date, end_date)
    query = db.query(Stream)
    if start_dt:
        query = query.filter(Stream.played_at >= start_dt)
    if end_dt:
        query = query.filter(Stream.played_at <= end_dt)

    rows = (
        query.with_entities(
            Stream.artist_clean,
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("total_ms"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp_plays"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_plays"),
        )
        .group_by(Stream.artist_clean)
        .order_by(func.sum(Stream.duration_ms).desc())
        .limit(limit)
        .all()
    )

    artist_names = [r[0] for r in rows]
    artist_map, _ = get_all_genre_maps(db)
    missing_lower = {a.strip().lower() for a in artist_names if a and a.strip().lower() not in artist_map}
    if missing_lower:
        for a_clean, t_genre in (
            db.query(Stream.artist_clean, TrackMetadata.genre)
            .join(
                TrackMetadata,
                func.lower(TrackMetadata.artist_clean) == func.lower(Stream.artist_clean),
            )
            .filter(
                func.lower(Stream.artist_clean).in_(list(missing_lower)),
                TrackMetadata.genre.isnot(None),
                TrackMetadata.genre != "",
            )
            .limit(200)
            .all()
        ):
            k = (a_clean or "").strip().lower()
            if k and t_genre and k not in artist_map:
                artist_map[k] = [t_genre]

    items = []
    for r in rows:
        ms = r.total_ms or 0
        items.append(
            TopArtistItem(
                artist=r[0],
                play_count=r.plays,
                total_ms=ms,
                total_minutes=round(ms / 60000.0, 1),
                total_hours=round(ms / 3600000.0, 1),
                spotify_plays=r.sp_plays or 0,
                youtube_plays=r.yt_plays or 0,
                genres=artist_map.get((r[0] or "").strip().lower(), []),
            )
        )
    _STATS_CACHE[cache_key] = items
    return items


def get_top_tracks(
    db: Session,
    limit: int = 50,
    timeframe: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[TopTrackItem]:
    cache_key = f"tracks:{timeframe}:{limit}:{start_date}:{end_date}"
    if cache_key in _STATS_CACHE:
        return _STATS_CACHE[cache_key]

    start_dt, end_dt = build_date_filter(timeframe, start_date, end_date)
    query = db.query(Stream)
    if start_dt:
        query = query.filter(Stream.played_at >= start_dt)
    if end_dt:
        query = query.filter(Stream.played_at <= end_dt)

    rows = (
        query.with_entities(
            Stream.track_clean,
            Stream.artist_clean,
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("total_ms"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp_plays"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_plays"),
            func.max(Stream.video_id).label("video_id"),
        )
        .group_by(Stream.track_clean, Stream.artist_clean)
        .order_by(func.sum(Stream.duration_ms).desc())
        .limit(limit)
        .all()
    )

    from .metadata_helpers import make_track_meta_key

    meta_keys = [make_track_meta_key(r[1], r[0]) for r in rows]
    meta_by_key: Dict[str, TrackMetadata] = {}
    if meta_keys:
        meta_rows = (
            db.query(TrackMetadata)
            .filter(TrackMetadata.id.in_(meta_keys))
            .all()
        )
        meta_by_key = {m.id: m for m in meta_rows}

    items = []
    for r in rows:
        ms = r.total_ms or 0
        meta = meta_by_key.get(make_track_meta_key(r[1], r[0]))
        resolved_video_id = r.video_id or (meta.ytm_video_id if meta else None)
        resolved_artwork = meta.artwork_url if meta and meta.artwork_url else None
        items.append(
            TopTrackItem(
                track=r[0],
                artist=r[1],
                play_count=r.plays,
                total_ms=ms,
                total_minutes=round(ms / 60000.0, 1),
                total_hours=round(ms / 3600000.0, 1),
                spotify_plays=r.sp_plays or 0,
                youtube_plays=r.yt_plays or 0,
                video_id=resolved_video_id,
                artwork_url=resolved_artwork,
            )
        )
    _STATS_CACHE[cache_key] = items
    return items


def get_top_genres(
    db: Session,
    limit: int = 20,
    timeframe: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[TopGenreItem]:
    cache_key = f"genres:{timeframe}:{limit}:{start_date}:{end_date}"
    if cache_key in _STATS_CACHE:
        return _STATS_CACHE[cache_key]

    start_dt, end_dt = build_date_filter(timeframe, start_date, end_date)
    query = db.query(Stream)
    if start_dt:
        query = query.filter(Stream.played_at >= start_dt)
    if end_dt:
        query = query.filter(Stream.played_at <= end_dt)

    # Group by (track, artist) so track-level genres take precedence over artist-level genres
    track_counts = (
        query.with_entities(Stream.track_clean, Stream.artist_clean, func.count(Stream.id).label("cnt"))
        .group_by(func.lower(Stream.artist_clean), func.lower(Stream.track_clean))
        .all()
    )

    artist_map, track_map = get_all_genre_maps(db)
    genre_plays: Dict[str, int] = {}
    genre_artists: Dict[str, set] = {}

    for track_c, artist_c, plays in track_counts:
        resolved = resolve_genres_for_track(artist_map, track_map, track_c, artist_c)
        if not resolved:
            continue
        artist_key = (artist_c or "").strip().lower()
        for g in resolved:
            clean_g = g.strip().title()
            genre_plays[clean_g] = genre_plays.get(clean_g, 0) + plays
            if clean_g not in genre_artists:
                genre_artists[clean_g] = set()
            if artist_key:
                genre_artists[clean_g].add(artist_key)

    sorted_genres = sorted(genre_plays.items(), key=lambda x: x[1], reverse=True)[:limit]
    res = [
        TopGenreItem(
            genre=g,
            play_count=count,
            artist_count=len(genre_artists.get(g, set())),
        )
        for g, count in sorted_genres
    ]
    _STATS_CACHE[cache_key] = res
    return res


def get_behavior_stats(
    db: Session,
    timeframe: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Tuple[List[HourlyActivity], List[DayOfWeekActivity]]:
    cache_key = f"behavior:{timeframe}:{tz_name}:{start_date}:{end_date}"
    if cache_key in _STATS_CACHE:
        return _STATS_CACHE[cache_key]

    start_dt, end_dt = build_date_filter(timeframe, start_date, end_date)
    mod = get_timezone_modifier(tz_name)

    # Hourly: strftime('%H', datetime(played_at, '+5 hours', '+30 minutes'))
    hour_sql = f"strftime('%H', datetime(played_at, '{mod}'))"
    hour_query = db.query(
        text(f"{hour_sql} as h"),
        func.count(Stream.id),
        func.sum(Stream.duration_ms),
    ).select_from(Stream)

    if start_dt:
        hour_query = hour_query.filter(Stream.played_at >= start_dt)
    if end_dt:
        hour_query = hour_query.filter(Stream.played_at <= end_dt)

    hour_rows = hour_query.group_by(text("h")).all()
    hour_map = {int(r[0]): (r[1], round((r[2] or 0) / 60000.0, 1)) for r in hour_rows if r[0] is not None}

    hourly = [
        HourlyActivity(
            hour=h,
            plays=hour_map.get(h, (0, 0.0))[0],
            playtime_minutes=hour_map.get(h, (0, 0.0))[1],
        )
        for h in range(24)
    ]

    # Day of week
    day_sql = f"strftime('%w', datetime(played_at, '{mod}'))"
    day_query = db.query(
        text(f"{day_sql} as d"),
        func.count(Stream.id),
        func.sum(Stream.duration_ms),
    ).select_from(Stream)

    if start_dt:
        day_query = day_query.filter(Stream.played_at >= start_dt)
    if end_dt:
        day_query = day_query.filter(Stream.played_at <= end_dt)

    day_rows = day_query.group_by(text("d")).all()
    day_map = {int(r[0]): (r[1], round((r[2] or 0) / 60000.0, 1)) for r in day_rows if r[0] is not None}

    ordered_days = [
        (1, "Monday"),
        (2, "Tuesday"),
        (3, "Wednesday"),
        (4, "Thursday"),
        (5, "Friday"),
        (6, "Saturday"),
        (0, "Sunday"),
    ]

    day_of_week = [
        DayOfWeekActivity(
            day_index=idx,
            day_name=name,
            plays=day_map.get(sqlite_idx, (0, 0.0))[0],
            playtime_minutes=day_map.get(sqlite_idx, (0, 0.0))[1],
        )
        for idx, (sqlite_idx, name) in enumerate(ordered_days)
    ]

    res = (hourly, day_of_week)
    _STATS_CACHE[cache_key] = res
    return res


def get_platform_trends(
    db: Session,
    timeframe: Optional[str] = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[TrendItem]:
    cache_key = f"trends:{timeframe}:{start_date}:{end_date}"
    if cache_key in _STATS_CACHE:
        return _STATS_CACHE[cache_key]

    start_dt, end_dt = build_date_filter(timeframe, start_date, end_date)
    period_sql = "strftime('%Y-%m', played_at)"

    query = db.query(
        text(f"{period_sql} as ym"),
        func.sum(case((Stream.platform == "spotify", Stream.duration_ms), else_=0)),
        func.sum(case((Stream.platform == "youtube_music", Stream.duration_ms), else_=0)),
        func.sum(case((Stream.platform == "spotify", 1), else_=0)),
        func.sum(case((Stream.platform == "youtube_music", 1), else_=0)),
    ).select_from(Stream)

    if start_dt:
        query = query.filter(Stream.played_at >= start_dt)
    if end_dt:
        query = query.filter(Stream.played_at <= end_dt)

    rows = query.group_by(text("ym")).order_by(text("ym ASC")).all()

    trends = []
    for r in rows:
        sp_ms = r[1] or 0
        yt_ms = r[2] or 0
        sp_h = round(sp_ms / 3600000.0, 1)
        yt_h = round(yt_ms / 3600000.0, 1)
        trends.append(
            TrendItem(
                period=r[0] or "",
                spotify_hours=sp_h,
                youtube_hours=yt_h,
                total_hours=round(sp_h + yt_h, 1),
                spotify_plays=r[3] or 0,
                youtube_plays=r[4] or 0,
            )
        )
    _STATS_CACHE[cache_key] = trends
    return trends
