import datetime
import hashlib
import re
from typing import Optional
from urllib.parse import parse_qs, urlparse

# Regex patterns for stripping video/audio metadata tags
PAREN_NOISE_RE = re.compile(
    r"\s*[\(\[](?:official\s*(?:audio|video|music\s*video|lyric\s*video|visualizer)?|"
    r"audio|video|lyrics?|remastered(?:\s*\d{4})?|live(?:\s*at\s*[^)\]]+)?|"
    r"hd|4k|hq|visualizer)[\)\]]",
    re.IGNORECASE,
)
DASH_REMASTER_RE = re.compile(
    r"\s*-\s*(?:remastered(?:\s*\d{4})?|live(?:\s*at\s*[^$]+)?)$",
    re.IGNORECASE,
)
WATCHED_PREFIX_RE = re.compile(r"^watched\s+", re.IGNORECASE)
TOPIC_SUFFIX_RE = re.compile(r"\s*-\s*topic$", re.IGNORECASE)
PLAY_COUNT_SUFFIX_RE = re.compile(r"\s*[•·]\s*\d+\s+plays?(?:\s+this\s+week)?\s*$", re.IGNORECASE)
FEAT_RE = re.compile(r"\s*[\(\[]?(?:feat|ft)\.?\s+[^)\]]+[\)\]]?", re.IGNORECASE)


def clean_track_title(raw_title: str) -> str:
    """Clean song titles by stripping video, topic, and remaster clutter."""
    if not raw_title:
        return ""
    text = WATCHED_PREFIX_RE.sub("", raw_title.strip())
    text = PAREN_NOISE_RE.sub("", text)
    text = DASH_REMASTER_RE.sub("", text)
    text = FEAT_RE.sub("", text)
    # Collapse multiple whitespaces
    text = " ".join(text.split()).strip()
    return text if text else raw_title.strip()


def clean_artist_name(raw_artist: str) -> str:
    """Clean artist names by stripping YouTube Topic markers, shelf play-count suffixes, and trimming."""
    if not raw_artist:
        return "Unknown Artist"
    text = TOPIC_SUFFIX_RE.sub("", raw_artist.strip())
    text = PLAY_COUNT_SUFFIX_RE.sub("", text)
    text = " ".join(text.split()).strip()
    return text if text else "Unknown Artist"


def extract_youtube_video_id(url: Optional[str]) -> Optional[str]:
    """Extract the 11-character video ID from a YouTube or YouTube Music URL."""
    if not url:
        return None
    try:
        parsed = urlparse(url)
        if parsed.hostname in ("music.youtube.com", "www.youtube.com", "youtube.com"):
            qs = parse_qs(parsed.query)
            if "v" in qs and qs["v"]:
                return qs["v"][0][:11]
            if parsed.path.startswith("/watch/"):
                parts = parsed.path.split("/")
                if len(parts) > 2:
                    return parts[2][:11]
        elif parsed.hostname == "youtu.be":
            return parsed.path.lstrip("/")[:11]
    except Exception:
        pass
    return None


def parse_timestamp(ts_str: str) -> datetime.datetime:
    """Parse timestamps from ISO 8601 or Spotify legacy format into UTC datetime."""
    if not ts_str:
        return datetime.datetime.utcnow()
    # Normalize ending Z
    clean_ts = ts_str.strip()
    if clean_ts.endswith("Z"):
        clean_ts = clean_ts[:-1]
    # Try ISO formats
    try:
        return datetime.datetime.fromisoformat(clean_ts)
    except ValueError:
        pass
    # Try Spotify legacy "YYYY-MM-DD HH:MM"
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.datetime.strptime(clean_ts, fmt)
        except ValueError:
            pass
    return datetime.datetime.utcnow()


def generate_stream_id(platform: str, played_at: datetime.datetime, raw_track: str, raw_artist: str) -> str:
    """Generate deterministic SHA-256 hash for deduplication."""
    payload = f"{platform}|{played_at.isoformat()}|{raw_track.strip().lower()}|{raw_artist.strip().lower()}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()
