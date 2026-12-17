import datetime
import re
from collections import Counter
from typing import Any, Dict, Optional, Tuple

from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..config import DEFAULT_TIMEZONE
from ..models import Stream
from ..normalizer.cleaner import clean_artist_name, clean_track_title
from .stats import get_timezone_modifier


def _tz_modifier(tz_name: str) -> str:
    """Return a single SQLite-safe bound modifier string like '+330 minutes'."""
    raw = get_timezone_modifier(tz_name)
    total_mins = 0
    for sign_s, val_s, unit in re.findall(r"([+-])(\d+)\s+(hour|minute)", raw):
        sign = -1 if sign_s == "-" else 1
        val = int(val_s)
        total_mins += sign * (val * 60 if unit == "hour" else val)
    return f"{'+' if total_mins >= 0 else '-'}{abs(total_mins)} minutes"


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


def get_track_story(
    db: Session,
    title: str,
    artist: str,
    video_id: Optional[str] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    """Build personal listening history summary for a single track from local streams."""
    tz_mod = _tz_modifier(tz_name)
    cleaned_title = clean_track_title(title)
    cleaned_artist = clean_artist_name(artist) if artist else ""
    t_low = _clean_for_match(cleaned_title or title)
    a_low = _clean_for_match(cleaned_artist or artist)
    raw_t_low = _clean_for_match(title)
    raw_a_low = _clean_for_match(artist)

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
