import datetime
import json
from typing import Any, Dict, Generator, List, Optional
from ..config import QUALIFIED_PLAY_THRESHOLD_MS
from ..models import Stream
from ..normalizer.cleaner import (
    clean_artist_name,
    clean_track_title,
    generate_stream_id,
    parse_timestamp,
)


def parse_spotify_record(item: Dict[str, Any]) -> Optional[Stream]:
    """Auto-detect schema and parse a single Spotify JSON record."""
    if not isinstance(item, dict):
        return None

    raw_track = ""
    raw_artist = ""
    raw_album = None
    ms_played = 0
    played_at_str = ""

    # Schema 1: Extended Streaming History (endsong_*.json)
    if "master_metadata_track_name" in item:
        raw_track = item.get("master_metadata_track_name") or ""
        raw_artist = item.get("master_metadata_album_artist_name") or ""
        raw_album = item.get("master_metadata_album_album_name")
        ms_played = item.get("ms_played") or 0
        played_at_str = item.get("ts") or ""

    # Schema 2: Standard Account Data (Streaming_History_Audio_*.json)
    elif "track_name" in item:
        raw_track = item.get("track_name") or ""
        raw_artist = item.get("artist_name") or ""
        raw_album = item.get("album_name")
        ms_played = item.get("ms_played") or 0
        played_at_str = item.get("ts") or ""

    # Schema 3: Legacy Streaming History (StreamingHistory*.json)
    elif "trackName" in item:
        raw_track = item.get("trackName") or ""
        raw_artist = item.get("artistName") or ""
        raw_album = None
        ms_played = item.get("msPlayed") or 0
        played_at_str = item.get("endTime") or ""

    if not raw_track or not raw_artist:
        return None  # Ignore podcasts, episodes, or empty audio rows

    try:
        duration_ms = int(ms_played)
    except (ValueError, TypeError):
        duration_ms = 0

    played_at = parse_timestamp(played_at_str)
    track_clean = clean_track_title(raw_track)
    artist_clean = clean_artist_name(raw_artist)
    album_clean = clean_track_title(raw_album) if raw_album else None

    stream_id = generate_stream_id("spotify", played_at, raw_track, raw_artist)
    is_qualified = duration_ms >= QUALIFIED_PLAY_THRESHOLD_MS

    return Stream(
        id=stream_id,
        platform="spotify",
        played_at=played_at,
        track_clean=track_clean,
        artist_clean=artist_clean,
        album_clean=album_clean,
        duration_ms=duration_ms,
        is_estimated_duration=False,
        is_qualified_play=is_qualified,
        raw_track=raw_track,
        raw_artist=raw_artist,
        video_id=None,
    )


def parse_spotify_json(json_content: str) -> List[Stream]:
    """Parse Spotify JSON export string into a list of Stream models."""
    data = json.loads(json_content)
    if isinstance(data, dict):
        # Handle cases where JSON is wrapped under a key
        data = data.get("streaming_history", [data])
    if not isinstance(data, list):
        return []

    streams: List[Stream] = []
    for item in data:
        record = parse_spotify_record(item)
        if record:
            streams.append(record)
    return streams
