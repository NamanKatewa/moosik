import json
import logging
import re
import subprocess
from typing import Any, Dict, List, Optional
from ..config import AGY_CLI_PATH
from ..models import StudioGenerateResponse, StudioTrackRecommendation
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
    Invokes the local antigravity CLI (`agy.exe`) to generate curated track recommendations,
    and optionally resolves them to YouTube Music song records.
    """
    formatted_prompt = PROMPT_SYSTEM_TEMPLATE.format(
        user_prompt=prompt,
        track_count=track_count,
    )

    cmd = [
        str(AGY_CLI_PATH),
        "-p",
        formatted_prompt,
        "--output-format",
        "json",
    ]

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=45,
            check=False,
        )
    except Exception as e:
        logger.error(f"Failed to execute agy.exe: {e}")
        raise RuntimeError(f"AI CLI execution failed: {e}")

    if proc.returncode != 0:
        logger.error(f"agy.exe returned code {proc.returncode}: {proc.stderr}")
        raise RuntimeError(f"AI CLI execution error: {proc.stderr}")

    stdout = proc.stdout.strip()
    # agy.exe output might be wrapped in JSON envelope: {"conversation_id": "...", "response": "..."}
    raw_response_text = stdout
    try:
        outer_json = json.loads(stdout)
        if isinstance(outer_json, dict) and "response" in outer_json:
            raw_response_text = outer_json["response"]
    except Exception:
        pass

    # Extract JSON array from markdown codeblocks if present
    match = re.search(r"```(?:json)?\s*(\[\s*\{.*?\}\s*\])\s*```", raw_response_text, re.DOTALL)
    if match:
        json_str = match.group(1)
    else:
        # Try raw bracket search
        bracket_match = re.search(r"(\[\s*\{.*?\}\s*\])", raw_response_text, re.DOTALL)
        json_str = bracket_match.group(1) if bracket_match else raw_response_text

    try:
        parsed_tracks = json.loads(json_str)
    except Exception as e:
        logger.error(f"Failed to parse JSON from AI response: {e}\nRaw output: {raw_response_text}")
        raise ValueError(f"AI returned invalid JSON: {e}")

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
