import re
from typing import Dict, List, Set, Tuple
from rapidfuzz import fuzz
from ..models import DedupAnalysisResponse, DedupCandidate, DedupGroup, YTMTrackItem
from ..normalizer.cleaner import clean_artist_name, clean_track_title

def analyze_playlist_duplicates(
    playlist_id: str,
    playlist_title: str,
    tracks: List[YTMTrackItem],
    fuzzy_threshold: float = 88.0,
) -> DedupAnalysisResponse:
    """
    Analyzes playlist tracks for both exact video_id duplicates and fuzzy metadata duplicates.
    Generates structured groups with clear recommendations on which track to keep.
    """
    if not tracks:
        return DedupAnalysisResponse(
            playlist_id=playlist_id,
            playlist_title=playlist_title,
            total_tracks=0,
            duplicate_groups_count=0,
            removable_tracks_count=0,
            groups=[],
        )

    # Step 1: Pre-clean metadata for accurate comparisons
    cleaned_items = []
    for idx, t in enumerate(tracks):
        c_title = clean_track_title(t.title)
        c_artist = clean_artist_name(t.artist)
        cleaned_items.append({
            "index": idx,
            "track": t,
            "c_title": c_title.lower(),
            "c_artist": c_artist.lower(),
            "norm_key": f"{c_artist.lower()} - {c_title.lower()}",
        })

    # Step 2: Clustering
    groups: List[DedupGroup] = []
    assigned_indices: Set[int] = set()

    for i in range(len(cleaned_items)):
        if i in assigned_indices:
            continue

        item_a = cleaned_items[i]
        matched_candidates = [item_a]

        for j in range(i + 1, len(cleaned_items)):
            if j in assigned_indices:
                continue

            item_b = cleaned_items[j]

            # Condition 1: Same videoId (exact physical duplicate)
            if item_a["track"].video_id == item_b["track"].video_id:
                matched_candidates.append(item_b)
                assigned_indices.add(j)
                continue

            # Condition 2: High fuzzy match on cleaned title AND artist
            artist_ratio = fuzz.ratio(item_a["c_artist"], item_b["c_artist"])
            title_ratio = fuzz.ratio(item_a["c_title"], item_b["c_title"])

            if artist_ratio >= 85 and title_ratio >= fuzzy_threshold:
                matched_candidates.append(item_b)
                assigned_indices.add(j)

        if len(matched_candidates) > 1:
            assigned_indices.add(i)
            
            # Format candidates
            candidates_list: List[DedupCandidate] = []
            
            # Rank candidates:
            # 1. Has album info
            # 2. Reasonable duration (not a 10s teaser or 1h mix)
            # 3. First added (lower index)
            best_idx = 0
            best_score = -1
            
            for c_idx, c in enumerate(matched_candidates):
                t = c["track"]
                score = 0
                if t.album:
                    score += 20
                if t.duration_seconds and 60 <= t.duration_seconds <= 600:
                    score += 15
                if c_idx == 0:
                    score += 10  # Prefer keeping original position
                
                if score > best_score:
                    best_score = score
                    best_idx = c_idx

            for c_idx, c in enumerate(matched_candidates):
                t = c["track"]
                is_keep = (c_idx == best_idx)
                candidates_list.append(
                    DedupCandidate(
                        video_id=t.video_id,
                        set_video_id=t.set_video_id,
                        title=t.title,
                        artist=t.artist,
                        duration_seconds=t.duration_seconds,
                        is_official_audio=bool(t.album),
                        match_score=100.0 if is_keep else 92.0,
                        is_recommended_to_keep=is_keep,
                    )
                )

            canonical = matched_candidates[best_idx]["track"]
            groups.append(
                DedupGroup(
                    group_id=f"grp_{len(groups) + 1}",
                    canonical_title=canonical.title,
                    canonical_artist=canonical.artist,
                    candidates=candidates_list,
                )
            )

    removable_count = sum(len(g.candidates) - 1 for g in groups)

    return DedupAnalysisResponse(
        playlist_id=playlist_id,
        playlist_title=playlist_title,
        total_tracks=len(tracks),
        duplicate_groups_count=len(groups),
        removable_tracks_count=removable_count,
        groups=groups,
    )
