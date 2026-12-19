import json
import logging
from typing import Any, Dict, List, Optional
from sqlalchemy import func
from ..database import SessionLocal
from ..models import ArtistGenre, Stream, StudioGenerateResponse, StudioTrackRecommendation, TrackMetadata
from .ai_provider import generate_ai_json
from .ytm_client import YTMService

logger = logging.getLogger("moosik.curator")

PROMPT_SYSTEM_TEMPLATE = """You are a music curator for a personalized music platform.
Given the user prompt: "{user_prompt}"
And target track count: {track_count}
{taste_block}
Generate a diverse, high-quality, tasteful tracklist that captures this exact vibe and aesthetic.
{exploration_directive}

Return ONLY a valid JSON array of objects with the following schema:
[
  {{
    "title": "Track Title",
    "artist": "Artist Name",
    "reason": "1-sentence musical explanation of why this song fits the vibe"
  }}
]
Do not wrap in markdown or backticks if possible, return raw json.
"""


def _build_taste_fingerprint() -> Dict[str, Any]:
    """Summarize the listener's local SQLite history for grounded AI curation."""
    db = SessionLocal()
    try:
        top_artists = [
            r[0]
            for r in db.query(Stream.artist_clean, func.count(Stream.id).label("cnt"))
            .filter(Stream.is_qualified_play == True, Stream.artist_clean != "")
            .group_by(Stream.artist_clean)
            .order_by(func.count(Stream.id).desc())
            .limit(12)
            .all()
        ]
        overplayed_tracks = [
            f"{r[1]} - {r[0]}"
            for r in db.query(Stream.track_clean, Stream.artist_clean, func.count(Stream.id).label("cnt"))
            .filter(Stream.is_qualified_play == True, Stream.track_clean != "")
            .group_by(Stream.track_clean, Stream.artist_clean)
            .order_by(func.count(Stream.id).desc())
            .limit(20)
            .all()
        ]
        genre_counts: Dict[str, int] = {}
        for (genres_json,) in db.query(ArtistGenre.genres).limit(200).all():
            try:
                for g in json.loads(genres_json or "[]"):
                    if isinstance(g, str) and g.strip():
                        genre_counts[g.strip()] = genre_counts.get(g.strip(), 0) + 1
            except Exception:
                pass
        for (t_genre,) in (
            db.query(TrackMetadata.genre)
            .filter(TrackMetadata.genre.isnot(None), TrackMetadata.genre != "")
            .limit(300)
            .all()
        ):
            if isinstance(t_genre, str) and t_genre.strip():
                g = t_genre.strip()
                genre_counts[g] = genre_counts.get(g, 0) + 1
        top_genres = [k for k, _ in sorted(genre_counts.items(), key=lambda x: -x[1])[:8]]
        decades = [
            f"{(r[0] // 10) * 10}s"
            for r in db.query(TrackMetadata.release_year)
            .filter(TrackMetadata.release_year.isnot(None))
            .limit(120)
            .all()
        ]
        top_decade = max(set(decades), key=decades.count) if decades else None
        return {
            "top_artists": top_artists,
            "overplayed_tracks": overplayed_tracks,
            "top_genres": top_genres,
            "top_decade": top_decade,
        }
    except Exception:
        return {}
    finally:
        db.close()


def generate_curated_playlist(
    prompt: str,
    track_count: int = 25,
    include_ytm_search: bool = True,
    use_history: bool = True,
    adventurousness: int = 50,
) -> StudioGenerateResponse:
    """
    Uses the configured BYO AI provider (or optional local agy CLI) to generate
    curated track recommendations, and optionally resolves them on YouTube Music.
    """
    adv = max(0, min(100, int(adventurousness)))
    taste_block = ""
    if use_history:
        fp = _build_taste_fingerprint()
        if fp.get("top_artists") or fp.get("top_genres"):
            taste_block = (
                "\nListener taste context (from local archive):\n"
                f"- Frequent artists: {', '.join(fp.get('top_artists', [])[:10])}\n"
                f"- Core genres: {', '.join(fp.get('top_genres', []))}\n"
                + (f"- Frequent release era: {fp['top_decade']}\n" if fp.get("top_decade") else "")
                + f"- Do NOT repeat these heavily overplayed tracks: {', '.join(fp.get('overplayed_tracks', [])[:15])}\n"
            )

    if adv <= 30:
        exploration_directive = (
            "Adventurousness: LOW (Comfort Zone). Stay close to the listener's familiar sonic pocket, "
            "favorite artists' deeper album cuts, and reassuringly warm picks."
        )
    elif adv <= 70:
        exploration_directive = (
            "Adventurousness: MEDIUM (Side Street). Balance familiar anchors with collaborators, "
            "side-projects, and neighboring subgenres the listener likely has not explored yet."
        )
    else:
        exploration_directive = (
            "Adventurousness: HIGH (Deep Crate Dig). Avoid obvious mainstream hits; dig for left-field gems, "
            "adjacent scenes, and fresh artists with zero overlap with their overplayed list, explaining the thread."
        )

    formatted_prompt = PROMPT_SYSTEM_TEMPLATE.format(
        user_prompt=prompt,
        track_count=track_count,
        taste_block=taste_block,
        exploration_directive=exploration_directive,
    )

    parsed_tracks, _provider = generate_ai_json(formatted_prompt, timeout=60)
    if not isinstance(parsed_tracks, list):
        raise ValueError("AI response must be a JSON array of tracks.")

    recommendations: List[StudioTrackRecommendation] = []

    for item in parsed_tracks:
        if not isinstance(item, dict):
            continue
        title = item.get("title") or item.get("track") or "Unknown"
        artist = item.get("artist") or "Unknown"
        reason = item.get("reason") or "Vibe fit"

        matched_info = None
        if include_ytm_search:
            search_query = f"{artist} - {title}"
            matched_info = YTMService.search_track(search_query)

        if matched_info and matched_info.get("video_id"):
            recommendations.append(
                StudioTrackRecommendation(
                    title=title,
                    artist=artist,
                    reason=reason,
                    matched_video_id=matched_info.get("video_id"),
                    matched_title=matched_info.get("title"),
                    matched_artist=matched_info.get("artist"),
                    duration_seconds=matched_info.get("duration_seconds"),
                    thumbnail_url=matched_info.get("thumbnail_url"),
                    confidence_score=95.0 if matched_info.get("is_official_audio") else 80.0,
                )
            )
        else:
            recommendations.append(
                StudioTrackRecommendation(
                    title=title,
                    artist=artist,
                    reason=reason,
                    matched_video_id=None,
                    confidence_score=0.0,
                )
            )

    return StudioGenerateResponse(
        prompt=prompt,
        generated_tracks_count=len(recommendations),
        recommendations=recommendations,
    )
