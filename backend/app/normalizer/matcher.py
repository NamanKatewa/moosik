from typing import Dict, List, Optional, Tuple
from rapidfuzz import fuzz, process
from ..config import FUZZY_MATCH_THRESHOLD


class TrackMatcher:
    """Fuzzy matches track titles across platforms for the same artist."""

    def __init__(self, canonical_tracks_by_artist: Optional[Dict[str, Dict[str, int]]] = None):
        # artist_lower -> {track_clean: duration_ms}
        self.artist_index: Dict[str, Dict[str, int]] = canonical_tracks_by_artist or {}

    def register_track(self, artist: str, track: str, duration_ms: int):
        artist_key = artist.strip().lower()
        if artist_key not in self.artist_index:
            self.artist_index[artist_key] = {}
        if track not in self.artist_index[artist_key]:
            self.artist_index[artist_key][track] = duration_ms

    def find_match(self, artist: str, track: str) -> Optional[Tuple[str, int]]:
        """Look for an exact or fuzzy match under the given artist.

        Returns (canonical_track_name, duration_ms) if match score >= threshold.
        """
        artist_key = artist.strip().lower()
        if artist_key not in self.artist_index:
            return None

        candidates = self.artist_index[artist_key]
        if not candidates:
            return None

        # 1. Exact match
        if track in candidates:
            return (track, candidates[track])

        # 2. Case-insensitive exact match
        track_lower = track.lower()
        for cand, dur in candidates.items():
            if cand.lower() == track_lower:
                return (cand, dur)

        # 3. RapidFuzz token_set_ratio match
        candidate_list = list(candidates.keys())
        result = process.extractOne(
            track,
            candidate_list,
            scorer=fuzz.token_set_ratio,
            score_cutoff=FUZZY_MATCH_THRESHOLD,
        )
        if result:
            matched_title, score, _ = result
            return (matched_title, candidates[matched_title])

        return None
