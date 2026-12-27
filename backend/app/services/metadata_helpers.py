from typing import Optional

NOISE_GENRE_TAGS = {
    "american", "english", "british", "indian", "canadian", "actor", "rapper",
    "singer", "songwriter", "composer", "2010s", "2020s", "2000s", "1990s",
    "karanaujal", "doorie", "atif", "atif aslam", "music", "male vocalists",
}

GENRE_CANONICAL_MAP = {
    "hip-hop": "Hip Hop",
    "hip hop": "Hip Hop",
    "hip-hop/rap": "Hip Hop",
    "rap": "Rap",
    "pop rap": "Pop Rap",
    "trap": "Trap",
    "southern hip hop": "Southern Hip Hop",
    "east coast hip hop": "East Coast Hip Hop",
    "underground hip hop": "Underground Hip Hop",
    "experimental hip hop": "Experimental Hip Hop",
    "desi rap": "Desi Hip Hop",
    "desi hip hop": "Desi Hip Hop",
    "filmi": "Bollywood & Filmi",
    "bollywood": "Bollywood & Filmi",
    "film composer": "Bollywood & Filmi",
    "indian pop": "Indian Pop",
    "pakistani pop": "South Asian Pop",
    "bhangra": "Punjabi & Bhangra",
    "punjabi": "Punjabi & Bhangra",
    "punjabi pop": "Punjabi & Bhangra",
    "alternative r&b": "Alternative R&B",
    "r&b/soul": "R&B & Soul",
    "r&b": "R&B & Soul",
    "pop": "Pop",
    "electropop": "Electropop",
    "indie pop": "Indie Pop",
    "electronic": "Electronic",
    "dance": "Dance",
    "house": "House",
    "dubstep": "Dubstep",
    "shoegaze": "Shoegaze & Dream Pop",
    "dream pop": "Shoegaze & Dream Pop",
    "ambient": "Ambient",
    "indie rock": "Indie Rock",
    "alternative rock": "Alternative Rock",
    "rock": "Rock",
    "jazz": "Jazz",
}


def normalize_genre(tag: str) -> Optional[str]:
    if not tag:
        return None
    low = tag.strip().lower()
    if not low or low in NOISE_GENRE_TAGS:
        return None
    if low in GENRE_CANONICAL_MAP:
        return GENRE_CANONICAL_MAP[low]
    return low.title()


def make_track_meta_key(artist: str, track: str) -> str:
    return f"{(artist or '').strip().lower()}::{(track or '').strip().lower()}"[:510]
