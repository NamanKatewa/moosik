import json
from typing import Any, Dict, List, Optional
from ..config import DEFAULT_YT_DURATION_MS, QUALIFIED_PLAY_THRESHOLD_MS
from ..models import Stream
from ..normalizer.cleaner import (
    clean_artist_name,
    clean_track_title,
    extract_youtube_video_id,
    generate_stream_id,
    parse_timestamp,
)
from ..normalizer.matcher import TrackMatcher


def is_youtube_music_record(item: Dict[str, Any]) -> bool:
    """Strictly filter for YouTube Music records only."""
    header = item.get("header", "")
    if header == "YouTube Music":
        return True
    title_url = item.get("titleUrl", "")
    if "music.youtube.com" in title_url:
        return True
    return False


def parse_youtube_record(
    item: Dict[str, Any],
    duration_cache: Optional[Dict[str, int]] = None,
    track_matcher: Optional[TrackMatcher] = None,
) -> Optional[Stream]:
    """Parse a single watch-history.json entry if it passes the YouTube Music filter."""
    if not isinstance(item, dict):
        return None

    if not is_youtube_music_record(item):
        return None

    raw_title = item.get("title", "")
    if not raw_title or raw_title == "Watched a video that has been removed":
        return None

    # Subtitles contain artist / creator name
    subtitles = item.get("subtitles", [])
    raw_artist = ""
    if isinstance(subtitles, list) and len(subtitles) > 0 and isinstance(subtitles[0], dict):
        raw_artist = subtitles[0].get("name", "")

    if not raw_artist:
        raw_artist = "Unknown Artist"

    played_at_str = item.get("time", "")
    played_at = parse_timestamp(played_at_str)

    title_url = item.get("titleUrl", "")
    video_id = extract_youtube_video_id(title_url)

    track_clean = clean_track_title(raw_title)
    artist_clean = clean_artist_name(raw_artist)

    # Duration resolution:
    # Tier 1: Check cached video duration from YouTube Data API
    duration_ms = None
    is_estimated = True

    if duration_cache and video_id and video_id in duration_cache:
        duration_ms = duration_cache[video_id]
        is_estimated = False

    # Tier 2: Check Spotify cross-reference match
    if duration_ms is None and track_matcher:
        match_result = track_matcher.find_match(artist_clean, track_clean)
        if match_result:
            canonical_name, spotify_duration = match_result
            if spotify_duration > 0:
                duration_ms = spotify_duration
                is_estimated = False
                track_clean = canonical_name  # Unify title

    # Tier 3: Default fallback (3.5 minutes)
    if duration_ms is None or duration_ms <= 0:
        duration_ms = DEFAULT_YT_DURATION_MS
        is_estimated = True

    stream_id = generate_stream_id("youtube_music", played_at, raw_title, raw_artist)
    is_qualified = duration_ms >= QUALIFIED_PLAY_THRESHOLD_MS

    return Stream(
        id=stream_id,
        platform="youtube_music",
        played_at=played_at,
        track_clean=track_clean,
        artist_clean=artist_clean,
        album_clean=None,
        duration_ms=duration_ms,
        is_estimated_duration=is_estimated,
        is_qualified_play=is_qualified,
        raw_track=raw_title,
        raw_artist=raw_artist,
        video_id=video_id,
    )


def parse_youtube_json(
    json_content: str,
    duration_cache: Optional[Dict[str, int]] = None,
    track_matcher: Optional[TrackMatcher] = None,
) -> List[Stream]:
    """Parse Google Takeout watch-history.json string into a list of Stream models."""
    data = json.loads(json_content)
    if not isinstance(data, list):
        return []

    streams: List[Stream] = []
    for item in data:
        record = parse_youtube_record(item, duration_cache=duration_cache, track_matcher=track_matcher)
        if record:
            streams.append(record)
    return streams
