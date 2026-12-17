import datetime
import re
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import DEFAULT_TIMEZONE
from ..models import Stream
from ..normalizer.cleaner import clean_artist_name, clean_track_title
from .stats import get_timezone_modifier


def _tz_offset_minutes(tz_name: str) -> int:
    raw = get_timezone_modifier(tz_name)
    total_mins = 0
    for sign_s, val_s, unit in re.findall(r"([+-])(\d+)\s+(hour|minute)", raw):
        sign = -1 if sign_s == "-" else 1
        val = int(val_s)
        total_mins += sign * (val * 60 if unit == "hour" else val)
    return total_mins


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


def _split_artist_tokens(artist_str: str) -> List[str]:
    parts = [p.strip().lower() for p in re.split(r"[,&]|\bfeat\.?\b|\bft\.?\b", artist_str or "", flags=re.IGNORECASE)]
    return [p for p in parts if p and p != "unknown artist"]


def get_track_story(
    db: Session,
    title: str,
    artist: str,
    video_id: Optional[str] = None,
    tz_name: str = DEFAULT_TIMEZONE,
) -> Dict[str, Any]:
    """Build personal listening history summary for a track across all matching artist/video variants."""
    tz_mins = _tz_offset_minutes(tz_name)
    cleaned_title = clean_track_title(title)
    cleaned_artist = clean_artist_name(artist) if artist else ""
    t_candidates = {x for x in (_clean_for_match(cleaned_title), _clean_for_match(title)) if x}
    artist_tokens = _split_artist_tokens(cleaned_artist or artist)
    a_low = _clean_for_match(cleaned_artist or artist)

    by_id: Dict[str, Any] = {}

    def _collect(q_rows: List[Any]) -> None:
        for r in q_rows:
            if r.id not in by_id:
                by_id[r.id] = r

    # 1. All plays sharing the exact video_id (covers featured-artist credit swaps on the same upload)
    if video_id:
        _collect(
            db.query(
                Stream.id,
                Stream.played_at,
                Stream.duration_ms,
                Stream.is_qualified_play,
                Stream.album_clean,
                Stream.artist_clean,
                Stream.track_clean,
            )
            .filter(Stream.video_id == video_id)
            .all()
        )

    # 2. All plays matching cleaned/raw track title + any of the track's artist tokens
    for cand_t in t_candidates:
        if artist_tokens:
            for tok in artist_tokens[:3]:
                _collect(
                    db.query(
                        Stream.id,
                        Stream.played_at,
                        Stream.duration_ms,
                        Stream.is_qualified_play,
                        Stream.album_clean,
                        Stream.artist_clean,
                        Stream.track_clean,
                    )
                    .filter(
                        func.lower(Stream.track_clean) == cand_t,
                        func.lower(Stream.artist_clean).contains(tok),
                    )
                    .all()
                )
        elif a_low:
            _collect(
                db.query(
                    Stream.id,
                    Stream.played_at,
                    Stream.duration_ms,
                    Stream.is_qualified_play,
                    Stream.album_clean,
                    Stream.artist_clean,
                    Stream.track_clean,
                )
                .filter(
                    func.lower(Stream.track_clean) == cand_t,
                    func.lower(Stream.artist_clean) == a_low,
                )
                .all()
            )

    rows = sorted(by_id.values(), key=lambda r: r.played_at)

    artist_total_plays = 0
    if artist_tokens:
        artist_total_plays = (
            db.query(func.count(Stream.id))
            .filter(
                Stream.is_qualified_play == True,
                func.lower(Stream.artist_clean).contains(artist_tokens[0]),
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

    total_streams = len(rows)
    qualified = sum(1 for r in rows if r.is_qualified_play)
    total_ms = sum(r.duration_ms or 0 for r in rows)
    first_dt = rows[0].played_at
    last_dt = rows[-1].played_at

    hour_counts: Counter[int] = Counter()
    delta = datetime.timedelta(minutes=tz_mins)
    for r in rows:
        local_dt = r.played_at + delta
        hour_counts[local_dt.hour] += 1
    peak_hour = hour_counts.most_common(1)[0][0] if hour_counts else (first_dt + delta).hour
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
                if _clean_for_match(nt) not in t_candidates:
                    sibling_counts[(nt, na)] += 1
        if sibling_counts:
            (sib_t, sib_a), sib_c = sibling_counts.most_common(1)[0]
            if sib_c >= 2:
                companion = {"track": sib_t, "artist": sib_a, "co_plays": sib_c}
    except Exception:
        pass

    display_count = qualified if qualified > 0 else total_streams
    first_str = (first_dt + delta).strftime("%b %Y")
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
