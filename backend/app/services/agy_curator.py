import logging
from typing import Any, Dict, List, Optional
from ..models import StudioGenerateResponse, StudioTrackRecommendation
from .ai_provider import generate_ai_json
from .ytm_client import YTMService

logger = logging.getLogger("moosik.curator")

PROMPT_SYSTEM_TEMPLATE = """You are a music curator for a personalized music platform.
Given the user prompt: "{user_prompt}"
And target track count: {track_count}

Generate a diverse, high-quality, tasteful tracklist that perfectly captures this exact vibe and aesthetic.
Include well-known anchor tracks as well as hidden gems.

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


def generate_curated_playlist(
    prompt: str,
    track_count: int = 25,
    include_ytm_search: bool = True,
) -> StudioGenerateResponse:
    """
    Uses the configured BYO AI provider (or optional local agy CLI) to generate
    curated track recommendations, and optionally resolves them on YouTube Music.
    """
    formatted_prompt = PROMPT_SYSTEM_TEMPLATE.format(
        user_prompt=prompt,
        track_count=track_count,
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
