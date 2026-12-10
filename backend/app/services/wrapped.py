import datetime
import json
import logging
import random
import re
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy import case, desc, distinct, func, select, text
from sqlalchemy.orm import Session
from ..config import DEFAULT_TIMEZONE
from ..models import (
    ArtistGenre,
    Stream,
    TrackMetadata,
    WrappedAIPersona,
    WrappedAlbumItem,
    WrappedArtistCard,
    WrappedArtistSprint,
    WrappedEraBucket,
    WrappedFreshness,
    WrappedGenreCard,
    WrappedIntroTrack,
    WrappedListeningAge,
    WrappedQuizOption,
    WrappedReceiptArtist,
    WrappedReceiptData,
    WrappedReceiptMonth,
    WrappedReceiptTrack,
    WrappedResponse,
    WrappedSongJourneyItem,
    WrappedSprintMonthPoint,
    WrappedStandoutDay,
    WrappedTimeMachineYear,
    WrappedTopSongQuiz,
)
from .stats import get_timezone_modifier
from .wrapped_enrichment import generate_wrapped_ai_persona, make_track_meta_key

logger = logging.getLogger("moosik.wrapped")

_WRAPPED_CACHE: Dict[str, WrappedResponse] = {}

MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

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


def invalidate_wrapped_cache():
    _WRAPPED_CACHE.clear()


def normalize_genre(tag: str) -> Optional[str]:
    if not tag:
        return None
    low = tag.strip().lower()
    if not low or low in NOISE_GENRE_TAGS:
        return None
    if low in GENRE_CANONICAL_MAP:
        return GENRE_CANONICAL_MAP[low]
    return low.title()


def _format_month_label(ym: str) -> str:
    # "2026-03" -> "Mar 2026"
    try:
        y, m = ym.split("-")
        return f"{MONTH_NAMES[int(m) - 1]} {y}"
    except Exception:
        return ym


def _load_meta_lookup(db: Session) -> Dict[str, TrackMetadata]:
    rows = db.query(TrackMetadata).all()
    return {r.id: r for r in rows}


def _load_genre_lookup(db: Session) -> Dict[str, List[str]]:
    rows = db.query(ArtistGenre).all()
    out: Dict[str, List[str]] = {}
    for r in rows:
        try:
            raw = json.loads(r.genres)
            normed: List[str] = []
            seen = set()
            for g in raw:
                cg = normalize_genre(g)
                if cg and cg not in seen:
                    seen.add(cg)
                    normed.append(cg)
            out[r.artist_name] = normed
        except Exception:
            out[r.artist_name] = []
    return out


def _get_available_years(db: Session) -> List[int]:
    rows = (
        db.query(text("CAST(strftime('%Y', played_at) AS INTEGER) as yr"))
        .select_from(Stream)
        .group_by(text("yr"))
        .order_by(text("yr DESC"))
        .all()
    )
    return [int(r[0]) for r in rows if r[0] is not None]


def _compute_listening_age_for_year(
    db: Session,
    year: int,
    meta_map: Dict[str, TrackMetadata],
) -> Optional[Tuple[int, int, int, str, Optional[str], Optional[str], List[WrappedEraBucket]]]:
    start_dt = datetime.datetime(year, 1, 1)
    end_dt = datetime.datetime(year, 12, 31, 23, 59, 59, 999999)

    rows = (
        db.query(
            Stream.artist_clean,
            Stream.track_clean,
            func.count(Stream.id).label("plays"),
        )
        .filter(
            Stream.played_at >= start_dt,
            Stream.played_at <= end_dt,
            Stream.is_qualified_play == True,
        )
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc("plays"))
        .limit(100)
        .all()
    )

    weighted_sum = 0
    total_plays = 0
    decade_counts: Dict[int, int] = {}
    oldest: Optional[Tuple[int, str]] = None
    newest: Optional[Tuple[int, str]] = None

    for artist, track, plays in rows:
        m = meta_map.get(make_track_meta_key(artist, track))
        if not m or not m.release_year:
            continue
        ry = m.release_year
        if ry < 1950 or ry > year + 1:
            continue
        weighted_sum += ry * plays
        total_plays += plays
        dec = (ry // 10) * 10
        decade_counts[dec] = decade_counts.get(dec, 0) + plays

        label = f"{track} · {artist} ({ry})"
        if oldest is None or ry < oldest[0]:
            oldest = (ry, label)
        if newest is None or ry > newest[0]:
            newest = (ry, label)

    if total_plays == 0:
        return None

    weighted_year = round(weighted_sum / total_plays)
    # Reminiscence bump mapping: if weighted avg is ~2019 in 2026, age ~24; 2010 -> ~33; 2024 -> ~19
    age = max(16, min(68, (year - weighted_year) + 17))

    if weighted_year >= 2022:
        era_label = "Frontline New Releases"
    elif weighted_year >= 2016:
        era_label = "Late-2010s Streaming Peak"
    elif weighted_year >= 2010:
        era_label = "Early-2010s Golden Era"
    elif weighted_year >= 2000:
        era_label = "2000s Nostalgia Core"
    else:
        era_label = "Classic Archive Listener"

    decades_list = [
        WrappedEraBucket(
            decade=f"{dec}s",
            plays=cnt,
            percent=round((cnt / total_plays) * 100.0, 1),
        )
        for dec, cnt in sorted(decade_counts.items())
    ]

    return (
        age,
        weighted_year,
        total_plays,
        era_label,
        oldest[1] if oldest else None,
        newest[1] if newest else None,
        decades_list,
    )


def build_wrapped_report(
    db: Session,
    year: Optional[int] = None,
    force_refresh_cache: bool = False,
    reference_today: Optional[datetime.datetime] = None,
) -> WrappedResponse:
    available_years = _get_available_years(db)
    if not available_years:
        raise ValueError("No stream telemetry available in moosik.db.")

    if year is None or year not in available_years:
        target_year = available_years[0]
    else:
        target_year = year

    cache_key = f"wrapped:{target_year}"
    if not force_refresh_cache and cache_key in _WRAPPED_CACHE:
        return _WRAPPED_CACHE[cache_key]

    ref_now = reference_today or datetime.datetime.now()
    meta_map = _load_meta_lookup(db)
    genre_map = _load_genre_lookup(db)
    mod = get_timezone_modifier(DEFAULT_TIMEZONE)

    start_dt = datetime.datetime(target_year, 1, 1)
    end_dt = datetime.datetime(target_year, 12, 31, 23, 59, 59, 999999)

    # 1. Summary & Freshness
    agg = (
        db.query(
            func.count(Stream.id).label("total_streams"),
            func.sum(case((Stream.is_qualified_play == True, 1), else_=0)).label("qualified_plays"),
            func.sum(Stream.duration_ms).label("total_ms"),
            func.count(distinct(Stream.track_clean)).label("unique_tracks"),
            func.count(distinct(Stream.artist_clean)).label("unique_artists"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp_plays"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_plays"),
            func.sum(case((Stream.platform == "spotify", Stream.duration_ms), else_=0)).label("sp_ms"),
            func.sum(case((Stream.platform == "youtube_music", Stream.duration_ms), else_=0)).label("yt_ms"),
            func.min(Stream.played_at).label("earliest"),
            func.max(Stream.played_at).label("latest"),
        )
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
        .first()
    )

    total_streams = agg.total_streams or 0
    qualified_plays = agg.qualified_plays or 0
    total_ms = agg.total_ms or 0
    total_minutes = round(total_ms / 60000.0, 1)
    total_hours = round(total_ms / 3600000.0, 1)
    sp_hours = round((agg.sp_ms or 0) / 3600000.0, 1)
    yt_hours = round((agg.yt_ms or 0) / 3600000.0, 1)

    latest_dt = agg.latest
    earliest_dt = agg.earliest
    if target_year == ref_now.year and latest_dt:
        ref_end = ref_now
        cutoff_dt = datetime.datetime(target_year, 11, 15)
        missing_to_ref = max(0, (ref_end.date() - latest_dt.date()).days)
        missing_to_cutoff = max(0, (cutoff_dt.date() - latest_dt.date()).days) if latest_dt < cutoff_dt else 0
        ref_label = ref_end.strftime("%b %d, %Y")
        is_partial = missing_to_ref > 2
        gap_note = (
            f"Archive ends {latest_dt.strftime('%b %d, %Y')} — {missing_to_ref} days missing up to {ref_label}."
            if missing_to_ref > 0
            else f"Complete through {ref_label}."
        )
    elif latest_dt and earliest_dt:
        year_end = datetime.datetime(target_year, 12, 31)
        missing_to_ref = max(0, (year_end.date() - latest_dt.date()).days)
        missing_to_cutoff = 0
        ref_label = f"Dec 31, {target_year}"
        is_partial = (latest_dt - earliest_dt).days < 300
        if target_year == 2025:
            gap_note = "Spotify is blank after Jan 15, 2025; YouTube Music starts Jul 4, 2025."
        elif target_year == 2024:
            gap_note = "Spotify history drops off after Nov 5, 2024."
        elif is_partial:
            gap_note = f"Partial archive covering {earliest_dt.strftime('%b %d')} to {latest_dt.strftime('%b %d, %Y')}."
        else:
            gap_note = None
    else:
        missing_to_ref = 0
        missing_to_cutoff = 0
        ref_label = ""
        is_partial = True
        gap_note = None

    # 2. Intro Track (First qualified stream of the year, fallback to any stream)
    intro_row = (
        db.query(Stream)
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt, Stream.is_qualified_play == True)
        .order_by(Stream.played_at.asc())
        .first()
    )
    if not intro_row:
        intro_row = (
            db.query(Stream)
            .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
            .order_by(Stream.played_at.asc())
            .first()
        )

    intro_track = None
    if intro_row:
        im = meta_map.get(make_track_meta_key(intro_row.artist_clean, intro_row.track_clean))
        intro_track = WrappedIntroTrack(
            track=intro_row.track_clean,
            artist=intro_row.artist_clean,
            album=intro_row.album_clean or (im.album_name if im else None),
            platform=intro_row.platform,
            played_at=intro_row.played_at,
            artwork_url=im.artwork_url if im else None,
            preview_url=im.preview_url if im else None,
            release_year=im.release_year if im else None,
        )

    # 3. Top Tracks (Top 25 for Journey, Quiz, and Receipts)
    # Use qualified plays primarily; if a year has very few qualified plays, fall back to all plays
    use_qualified = qualified_plays >= 20
    track_base = db.query(Stream).filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
    if use_qualified:
        track_base = track_base.filter(Stream.is_qualified_play == True)

    top_track_rows = (
        track_base.with_entities(
            Stream.track_clean,
            Stream.artist_clean,
            func.max(Stream.album_clean).label("sp_album"),
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("total_ms"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp_plays"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_plays"),
        )
        .group_by(Stream.track_clean, Stream.artist_clean)
        .order_by(desc("plays"), desc("total_ms"))
        .limit(25)
        .all()
    )

    enriched_hits = 0
    top_songs_journey: List[WrappedSongJourneyItem] = []
    quiz_pool: List[WrappedQuizOption] = []
    receipt_tracks: List[WrappedReceiptTrack] = []

    for idx, r in enumerate(top_track_rows):
        t_name, a_name, sp_alb, plays, ms, sp_p, yt_p = r
        m = meta_map.get(make_track_meta_key(a_name, t_name))
        if m and (m.artwork_url or m.release_year):
            enriched_hits += 1

        mins = round((ms or 0) / 60000.0, 1)
        art = m.artwork_url if m else None
        prev = m.preview_url if m else None
        alb = sp_alb or (m.album_name if m else None)
        ry = m.release_year if m else None

        if idx < 3:
            # Find global first discovery date across all years
            first_seen = (
                db.query(func.min(Stream.played_at))
                .filter(Stream.track_clean == t_name, Stream.artist_clean == a_name)
                .scalar()
            )
            # Find peak month in target_year
            pm_row = (
                db.query(
                    text("strftime('%Y-%m', played_at) as ym"),
                    func.count(Stream.id).label("c"),
                )
                .filter(
                    Stream.played_at >= start_dt,
                    Stream.played_at <= end_dt,
                    Stream.track_clean == t_name,
                    Stream.artist_clean == a_name,
                )
                .group_by(text("ym"))
                .order_by(desc("c"))
                .first()
            )
            top_songs_journey.append(
                WrappedSongJourneyItem(
                    rank=idx + 1,
                    track=t_name,
                    artist=a_name,
                    album=alb,
                    play_count=plays,
                    total_minutes=mins,
                    spotify_plays=sp_p or 0,
                    youtube_plays=yt_p or 0,
                    first_discovered_at=first_seen,
                    peak_month=_format_month_label(pm_row[0]) if pm_row else None,
                    peak_month_plays=pm_row[1] if pm_row else 0,
                    release_year=ry,
                    artwork_url=art,
                    preview_url=prev,
                )
            )

        if idx < 5:
            quiz_pool.append(
                WrappedQuizOption(
                    track=t_name,
                    artist=a_name,
                    artwork_url=art,
                    preview_url=prev,
                    play_count=plays,
                )
            )

        if idx < 20:
            if (sp_p or 0) > 0 and (yt_p or 0) > 0:
                ptag = "BOTH"
            elif (sp_p or 0) > 0:
                ptag = "SPT"
            else:
                ptag = "YTM"
            receipt_tracks.append(
                WrappedReceiptTrack(
                    rank=idx + 1,
                    track=t_name,
                    artist=a_name,
                    play_count=plays,
                    total_minutes=mins,
                    platform_tag=ptag,
                )
            )

    # Deterministic shuffle for Quiz options so #1 isn't always first
    shuffled_quiz = list(quiz_pool)
    if len(shuffled_quiz) > 1:
        rng = random.Random(target_year * 1337)
        rng.shuffle(shuffled_quiz)
    top_song_quiz = WrappedTopSongQuiz(
        options=shuffled_quiz,
        winner_track=quiz_pool[0].track if quiz_pool else "",
        winner_artist=quiz_pool[0].artist if quiz_pool else "",
    )

    # 4. Top Artists (Top 20 for Receipts, Top 5 for Trading Cards & Sprint)
    artist_base = db.query(Stream).filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
    if use_qualified:
        artist_base = artist_base.filter(Stream.is_qualified_play == True)

    top_artist_rows = (
        artist_base.with_entities(
            Stream.artist_clean,
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("total_ms"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp_plays"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_plays"),
            func.count(distinct(Stream.track_clean)).label("distinct_tracks"),
            func.count(distinct(text(f"date(datetime(played_at, '{mod}'))"))).label("active_days"),
        )
        .filter(Stream.artist_clean != "Unknown Artist")
        .group_by(Stream.artist_clean)
        .order_by(desc("total_ms"), desc("plays"))
        .limit(20)
        .all()
    )

    top_artists_cards: List[WrappedArtistCard] = []
    receipt_artists: List[WrappedReceiptArtist] = []
    top5_artist_names: List[str] = []

    top1_mins = ((top_artist_rows[0].total_ms or 1) / 60000.0) if top_artist_rows else 1.0
    top1_days = (top_artist_rows[0].active_days or 1) if top_artist_rows else 1

    for idx, r in enumerate(top_artist_rows):
        a_name, plays, ms, sp_p, yt_p, dist_t, act_days = r
        mins = round((ms or 0) / 60000.0, 1)
        hrs = round((ms or 0) / 3600000.0, 1)

        receipt_artists.append(
            WrappedReceiptArtist(
                rank=idx + 1,
                artist=a_name,
                play_count=plays,
                total_minutes=mins,
            )
        )

        if idx < 5:
            top5_artist_names.append(a_name)
            first_seen_a = (
                db.query(func.min(Stream.played_at))
                .filter(Stream.artist_clean == a_name)
                .scalar()
            )
            sig_row = (
                artist_base.with_entities(Stream.track_clean, func.count(Stream.id).label("c"))
                .filter(Stream.artist_clean == a_name)
                .group_by(Stream.track_clean)
                .order_by(desc("c"))
                .first()
            )
            sig_track = sig_row[0] if sig_row else None
            sig_plays = sig_row[1] if sig_row else 0

            # Pick artwork from signature track or any enriched track by this artist
            art_url = None
            if sig_track:
                sm = meta_map.get(make_track_meta_key(a_name, sig_track))
                if sm and sm.artwork_url:
                    art_url = sm.artwork_url
            if not art_url:
                for mk, mv in meta_map.items():
                    if mv.artist_clean == a_name and mv.artwork_url:
                        art_url = mv.artwork_url
                        break

            # Listening Power (1..999) weighted by relative mins, active days, track depth
            rel_min = min(1.0, mins / max(top1_mins, 1.0))
            rel_days = min(1.0, (act_days or 1) / max(top1_days, 1))
            rel_depth = min(1.0, (dist_t or 1) / 35.0)
            power = max(120, min(995, round((rel_min * 580) + (rel_days * 260) + (rel_depth * 145))))

            top_artists_cards.append(
                WrappedArtistCard(
                    rank=idx + 1,
                    artist=a_name,
                    play_count=plays,
                    total_minutes=mins,
                    total_hours=hrs,
                    spotify_plays=sp_p or 0,
                    youtube_plays=yt_p or 0,
                    active_days=act_days or 0,
                    distinct_tracks=dist_t or 0,
                    first_streamed_at=first_seen_a,
                    signature_track=sig_track,
                    signature_track_plays=sig_plays,
                    listening_power=power,
                    genres=genre_map.get(a_name, [])[:3],
                    artwork_url=art_url,
                )
            )

    # 5. Top Artist Sprint (Monthly cumulative minutes for Top 5 artists)
    sprint_points: List[WrappedSprintMonthPoint] = []
    if top5_artist_names:
        sprint_rows = (
            artist_base.with_entities(
                text(f"CAST(strftime('%m', datetime(played_at, '{mod}')) AS INTEGER) as m"),
                Stream.artist_clean,
                func.count(Stream.id).label("plays"),
                func.sum(Stream.duration_ms).label("ms"),
            )
            .filter(Stream.artist_clean.in_(top5_artist_names))
            .group_by(text("m"), Stream.artist_clean)
            .all()
        )
        monthly_data: Dict[int, Dict[str, Tuple[int, float]]] = {}
        for m_num, art, pls, ms_val in sprint_rows:
            monthly_data.setdefault(int(m_num), {})[art] = (pls, (ms_val or 0) / 60000.0)

        cum_mins: Dict[str, float] = {a: 0.0 for a in top5_artist_names}
        # Only emit up to the latest month that actually has stream activity in that year
        max_active_month = max(monthly_data.keys()) if monthly_data else 12
        for m_num in range(1, max_active_month + 1):
            m_plays: Dict[str, int] = {}
            for a in top5_artist_names:
                p, mn = monthly_data.get(m_num, {}).get(a, (0, 0.0))
                cum_mins[a] = round(cum_mins[a] + mn, 1)
                m_plays[a] = p
            # Determine rank 1..5 in this month
            sorted_a = sorted(top5_artist_names, key=lambda x: cum_mins[x], reverse=True)
            ranks_map = {a: r_i + 1 for r_i, a in enumerate(sorted_a)}
            sprint_points.append(
                WrappedSprintMonthPoint(
                    month=MONTH_NAMES[m_num - 1],
                    month_num=m_num,
                    ranks=ranks_map,
                    cumulative_minutes=dict(cum_mins),
                    monthly_plays=m_plays,
                )
            )
    artist_sprint = WrappedArtistSprint(artists=top5_artist_names, timeline=sprint_points)

    # 6. Top 5 Genres + Audio Samples
    all_artist_counts = (
        artist_base.with_entities(Stream.artist_clean, func.count(Stream.id).label("cnt"))
        .group_by(Stream.artist_clean)
        .all()
    )
    artist_play_map = {a: c for a, c in all_artist_counts}
    genre_totals: Dict[str, int] = {}
    genre_artists_map: Dict[str, List[Tuple[str, int]]] = {}

    for a_name, cnt in artist_play_map.items():
        g_list = genre_map.get(a_name, [])
        for g in g_list:
            genre_totals[g] = genre_totals.get(g, 0) + cnt
            genre_artists_map.setdefault(g, []).append((a_name, cnt))

    sorted_genres = sorted(genre_totals.items(), key=lambda x: x[1], reverse=True)[:5]
    top5_genre_sum = sum(v for _, v in sorted_genres) or 1
    top_genres_cards: List[WrappedGenreCard] = []
    used_genre_samples: set = set()
    used_genre_artists: set = set()

    for idx, (g_name, g_plays) in enumerate(sorted_genres):
        contribs = sorted(genre_artists_map.get(g_name, []), key=lambda x: x[1], reverse=True)
        rep_artist = contribs[0][0] if contribs else None
        sample_track = None
        sample_preview = None
        sample_art = None

        # Prefer a distinct artist & track sample per genre so soundboard buttons play varied previews
        ordered_contribs = [c for c in contribs[:8] if c[0] not in used_genre_artists] + [
            c for c in contribs[:8] if c[0] in used_genre_artists
        ]
        fallback_candidate = None
        for ca, _ in ordered_contribs:
            cand_tracks = (
                artist_base.with_entities(Stream.track_clean, func.count(Stream.id).label("c"))
                .filter(Stream.artist_clean == ca)
                .group_by(Stream.track_clean)
                .order_by(desc("c"))
                .limit(6)
                .all()
            )
            for ct, _ in cand_tracks:
                tm = meta_map.get(make_track_meta_key(ca, ct))
                if tm and tm.preview_url:
                    s_key = (ca, ct)
                    if fallback_candidate is None:
                        fallback_candidate = (ca, ct, tm.preview_url, tm.artwork_url)
                    if s_key not in used_genre_samples:
                        rep_artist = ca
                        sample_track = ct
                        sample_preview = tm.preview_url
                        sample_art = tm.artwork_url
                        used_genre_samples.add(s_key)
                        used_genre_artists.add(ca)
                        break
            if sample_preview:
                break

        if not sample_preview and fallback_candidate:
            rep_artist, sample_track, sample_preview, sample_art = fallback_candidate

        top_genres_cards.append(
            WrappedGenreCard(
                rank=idx + 1,
                genre=g_name,
                play_count=g_plays,
                artist_count=len(contribs),
                share_percent=round((g_plays / top5_genre_sum) * 100.0, 1),
                sample_artist=rep_artist,
                sample_track=sample_track,
                sample_preview_url=sample_preview,
                sample_artwork_url=sample_art,
            )
        )

    # 7. Top Album Crate (Spotify album_clean + enriched TrackMetadata.album_name)
    album_agg: Dict[Tuple[str, str], Dict[str, Any]] = {}
    album_stream_rows = (
        artist_base.with_entities(
            Stream.artist_clean,
            Stream.track_clean,
            Stream.album_clean,
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("ms"),
            func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp_p"),
            func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt_p"),
        )
        .group_by(Stream.artist_clean, Stream.track_clean, Stream.album_clean)
        .all()
    )

    for a_name, t_name, sp_alb, pls, ms_v, sp_p, yt_p in album_stream_rows:
        tm = meta_map.get(make_track_meta_key(a_name, t_name))
        alb_name = sp_alb or (tm.album_name if tm else None)
        if not alb_name:
            continue
        # Normalize minor suffix differences like " (Deluxe)" or " - Single"
        clean_alb = re.sub(r"\s*-\s*Single$", "", alb_name, flags=re.IGNORECASE).strip()
        if not clean_alb:
            clean_alb = alb_name
        key = (clean_alb, a_name)
        entry = album_agg.setdefault(
            key,
            {
                "plays": 0,
                "ms": 0,
                "sp_p": 0,
                "yt_p": 0,
                "ry": None,
                "art": None,
            },
        )
        entry["plays"] += pls
        entry["ms"] += ms_v or 0
        entry["sp_p"] += sp_p or 0
        entry["yt_p"] += yt_p or 0
        if tm:
            if not entry["ry"] and tm.release_year:
                entry["ry"] = tm.release_year
            if not entry["art"] and tm.artwork_url:
                entry["art"] = tm.artwork_url

    sorted_albums = sorted(album_agg.items(), key=lambda x: (x[1]["ms"], x[1]["plays"]), reverse=True)[:15]
    top_albums_list: List[WrappedAlbumItem] = []
    for idx, ((alb_name, a_name), info) in enumerate(sorted_albums):
        top_albums_list.append(
            WrappedAlbumItem(
                rank=idx + 1,
                album=alb_name,
                artist=a_name,
                play_count=info["plays"],
                total_minutes=round(info["ms"] / 60000.0, 1),
                spotify_plays=info["sp_p"],
                youtube_plays=info["yt_p"],
                release_year=info["ry"],
                artwork_url=info["art"],
            )
        )

    # 8. Listening Age 2.0
    age_res = _compute_listening_age_for_year(db, target_year, meta_map)
    listening_age = None
    if age_res:
        age_val, w_year, s_plays, era_lbl, oldest_s, newest_s, decades_b = age_res
        prev_age_res = _compute_listening_age_for_year(db, target_year - 1, meta_map) if (target_year - 1) in available_years else None
        prev_age_val = prev_age_res[0] if prev_age_res else None
        age_delta = (age_val - prev_age_val) if prev_age_val is not None else None
        listening_age = WrappedListeningAge(
            listening_age=age_val,
            weighted_release_year=w_year,
            previous_year=(target_year - 1) if prev_age_res else None,
            previous_year_age=prev_age_val,
            age_delta=age_delta,
            era_label=era_lbl,
            sample_size_plays=s_plays,
            oldest_standout=oldest_s,
            newest_standout=newest_s,
            decades=decades_b,
        )

    # 9. Standout Listening Days (Listening Archive)
    day_rows = (
        db.query(
            text(f"date(datetime(played_at, '{mod}')) as d_str"),
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("ms"),
            func.count(distinct(Stream.track_clean)).label("uniq_t"),
        )
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt, Stream.is_qualified_play == True)
        .group_by(text("d_str"))
        .order_by(desc("ms"))
        .limit(40)
        .all()
    )

    standout_days: List[WrappedStandoutDay] = []
    used_dates = set()

    def _build_day_item(row, label: str, detail_prefix: str) -> WrappedStandoutDay:
        d_str, pls, ms_v, uniq_t = row
        top_day_track = (
            db.query(Stream.track_clean, Stream.artist_clean, func.count(Stream.id).label("c"))
            .filter(
                Stream.played_at >= start_dt,
                Stream.played_at <= end_dt,
                text(f"date(datetime(played_at, '{mod}')) = :ds"),
            )
            .params(ds=d_str)
            .group_by(Stream.track_clean, Stream.artist_clean)
            .order_by(desc("c"))
            .first()
        )
        mins = round((ms_v or 0) / 60000.0, 1)
        return WrappedStandoutDay(
            label=label,
            date_str=d_str,
            plays=pls,
            minutes=mins,
            unique_tracks=uniq_t,
            top_track=top_day_track[0] if top_day_track else "Unknown",
            top_artist=top_day_track[1] if top_day_track else "Unknown",
            detail=f"{detail_prefix} ({mins:.0f} mins across {uniq_t} unique tracks)",
        )

    if day_rows:
        used_dates.add(day_rows[0][0])
        standout_days.append(_build_day_item(day_rows[0], "Heaviest Marathon Day", "Your single longest listening day of the year"))

        by_variety = sorted([r for r in day_rows if r[0] not in used_dates], key=lambda x: x[3], reverse=True)
        if by_variety:
            used_dates.add(by_variety[0][0])
            standout_days.append(_build_day_item(by_variety[0], "Widest Crate Day", "Most distinct tracks played in a single day"))

        # Late night session (00:00 - 04:59 local time)
        night_row = (
            db.query(
                text(f"date(datetime(played_at, '{mod}')) as d_str"),
                func.count(Stream.id).label("plays"),
                func.sum(Stream.duration_ms).label("ms"),
                func.count(distinct(Stream.track_clean)).label("uniq_t"),
            )
            .filter(
                Stream.played_at >= start_dt,
                Stream.played_at <= end_dt,
                Stream.is_qualified_play == True,
                text(f"CAST(strftime('%H', datetime(played_at, '{mod}')) AS INTEGER) BETWEEN 0 AND 4"),
            )
            .group_by(text("d_str"))
            .order_by(desc("ms"))
            .first()
        )
        if night_row and night_row[0] not in used_dates:
            standout_days.append(_build_day_item(night_row, "After-Hours Peak", "Heaviest midnight-to-5AM session"))

    # 10. Monthly Receipt Breakdown
    month_rows = (
        artist_base.with_entities(
            text(f"CAST(strftime('%m', datetime(played_at, '{mod}')) AS INTEGER) as m"),
            func.count(Stream.id).label("plays"),
            func.sum(Stream.duration_ms).label("ms"),
        )
        .group_by(text("m"))
        .order_by(text("m ASC"))
        .all()
    )
    receipt_monthly: List[WrappedReceiptMonth] = []
    for m_num, pls, ms_v in month_rows:
        m_int = int(m_num)
        top_a_m = (
            artist_base.with_entities(Stream.artist_clean, func.count(Stream.id).label("c"))
            .filter(text(f"CAST(strftime('%m', datetime(played_at, '{mod}')) AS INTEGER) = :mn"))
            .params(mn=m_int)
            .group_by(Stream.artist_clean)
            .order_by(desc("c"))
            .first()
        )
        top_t_m = (
            artist_base.with_entities(Stream.track_clean, func.count(Stream.id).label("c"))
            .filter(text(f"CAST(strftime('%m', datetime(played_at, '{mod}')) AS INTEGER) = :mn"))
            .params(mn=m_int)
            .group_by(Stream.track_clean)
            .order_by(desc("c"))
            .first()
        )
        receipt_monthly.append(
            WrappedReceiptMonth(
                month=MONTH_NAMES[m_int - 1],
                plays=pls,
                total_minutes=round((ms_v or 0) / 60000.0, 1),
                top_artist=top_a_m[0] if top_a_m else None,
                top_track=top_t_m[0] if top_t_m else None,
            )
        )

    receipts = WrappedReceiptData(
        top_tracks=receipt_tracks,
        top_artists=receipt_artists,
        top_albums=top_albums_list,
        monthly=receipt_monthly,
    )

    # 11. Time Machine (2020..2026)
    time_machine: List[WrappedTimeMachineYear] = []
    for y in sorted(available_years):
        ys = datetime.datetime(y, 1, 1)
        ye = datetime.datetime(y, 12, 31, 23, 59, 59, 999999)
        y_agg = (
            db.query(
                func.count(Stream.id).label("tot"),
                func.sum(case((Stream.is_qualified_play == True, 1), else_=0)).label("q_tot"),
                func.sum(Stream.duration_ms).label("ms"),
                func.sum(case((Stream.platform == "spotify", 1), else_=0)).label("sp"),
                func.sum(case((Stream.platform == "youtube_music", 1), else_=0)).label("yt"),
                func.min(Stream.played_at).label("min_d"),
                func.max(Stream.played_at).label("max_d"),
            )
            .filter(Stream.played_at >= ys, Stream.played_at <= ye)
            .first()
        )
        y_q = y_agg.q_tot or 0
        y_base = db.query(Stream).filter(Stream.played_at >= ys, Stream.played_at <= ye)
        if y_q >= 20:
            y_base = y_base.filter(Stream.is_qualified_play == True)

        top_a_y = (
            y_base.with_entities(Stream.artist_clean, func.sum(Stream.duration_ms).label("ms"))
            .filter(Stream.artist_clean != "Unknown Artist")
            .group_by(Stream.artist_clean)
            .order_by(desc("ms"))
            .first()
        )
        top_t_y = (
            y_base.with_entities(Stream.track_clean, func.count(Stream.id).label("c"))
            .group_by(Stream.track_clean)
            .order_by(desc("c"))
            .first()
        )
        # Top genre of year
        y_ac = y_base.with_entities(Stream.artist_clean, func.count(Stream.id).label("c")).group_by(Stream.artist_clean).all()
        yg_counts: Dict[str, int] = {}
        for an, ac in y_ac:
            for g in genre_map.get(an, []):
                yg_counts[g] = yg_counts.get(g, 0) + ac
        top_g_y = max(yg_counts.items(), key=lambda x: x[1])[0] if yg_counts else None

        y_gap = None
        is_part = False
        if y == 2020:
            is_part = True
            y_gap = "Partial year (Feb 14 to Jul 5)"
        elif y == 2024:
            is_part = True
            y_gap = "Ends Nov 5 (Nov–Dec missing)"
        elif y == 2025:
            is_part = True
            y_gap = "YTM begins Jul 4 (Jan–Jun sparse)"
        elif y == ref_now.year and missing_to_ref > 2:
            is_part = True
            y_gap = f"Through {latest_dt.strftime('%b %d')} ({missing_to_ref}d behind)"

        time_machine.append(
            WrappedTimeMachineYear(
                year=y,
                total_streams=y_agg.tot or 0,
                qualified_plays=y_q,
                total_hours=round((y_agg.ms or 0) / 3600000.0, 1),
                spotify_plays=y_agg.sp or 0,
                youtube_plays=y_agg.yt or 0,
                top_artist=top_a_y[0] if top_a_y else None,
                top_track=top_t_y[0] if top_t_y else None,
                top_genre=top_g_y,
                is_partial=is_part,
                gap_note=y_gap,
            )
        )

    # 12. AI Persona Stats Context + Lookup
    sp_total_all = agg.sp_plays or 0
    sp_skips = (
        db.query(func.count(Stream.id))
        .filter(
            Stream.played_at >= start_dt,
            Stream.played_at <= end_dt,
            Stream.platform == "spotify",
            Stream.is_qualified_play == False,
        )
        .scalar()
        or 0
    )
    skip_rate = round((sp_skips / sp_total_all) * 100.0, 1) if sp_total_all > 0 else 0.0

    # New artists first seen in target_year
    earlier_artists_subq = (
        select(Stream.artist_clean)
        .where(Stream.played_at < start_dt)
        .distinct()
    )
    new_artists_cnt = (
        db.query(func.count(distinct(Stream.artist_clean)))
        .filter(
            Stream.played_at >= start_dt,
            Stream.played_at <= end_dt,
            ~Stream.artist_clean.in_(earlier_artists_subq),
        )
        .scalar()
        or 0
    )
    uniq_a = agg.unique_artists or 1
    new_artists_pct = round((new_artists_cnt / uniq_a) * 100.0, 1)

    top10_plays_sum = sum(r[3] for r in top_track_rows[:10])
    top10_share = round((top10_plays_sum / max(qualified_plays, 1)) * 100.0, 1)

    peak_h_row = (
        db.query(
            text(f"CAST(strftime('%H', datetime(played_at, '{mod}')) AS INTEGER) as hr"),
            func.count(Stream.id).label("c"),
        )
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
        .group_by(text("hr"))
        .order_by(desc("c"))
        .first()
    )
    peak_hour = int(peak_h_row[0]) if peak_h_row and peak_h_row[0] is not None else 21

    top_genre_names = [g.genre for g in top_genres_cards]
    has_multilingual = any(
        any(k in gn for k in ("Bollywood", "Punjabi", "Indian", "Desi", "South Asian"))
        for gn in top_genre_names
    ) and any(
        any(k in gn for k in ("Hip Hop", "Rap", "Pop", "R&B", "Electronic"))
        for gn in top_genre_names
    )

    stats_context = {
        "year": target_year,
        "total_streams": total_streams,
        "qualified_plays": qualified_plays,
        "total_hours": total_hours,
        "unique_artists": agg.unique_artists or 0,
        "unique_tracks": agg.unique_tracks or 0,
        "top_artist": top5_artist_names[0] if top5_artist_names else None,
        "second_artist": top5_artist_names[1] if len(top5_artist_names) > 1 else None,
        "top_genre": top_genre_names[0] if top_genre_names else None,
        "top5_artists": top5_artist_names,
        "top5_tracks": [f"{r[0]} ({r[1]})" for r in top_track_rows[:5]],
        "top5_genres": top_genre_names,
        "peak_hour": peak_hour,
        "new_artists_share_pct": new_artists_pct,
        "top10_track_share_pct": top10_share,
        "spotify_plays_total": sp_total_all,
        "spotify_skip_rate_pct": skip_rate,
        "has_multilingual_mix": has_multilingual,
        "cultural_mix_label": (
            "Western Hip-Hop/R&B blended with Bollywood & Punjabi"
            if has_multilingual
            else ", ".join(top_genre_names[:3]) or "eclectic"
        ),
    }

    ai_persona = generate_wrapped_ai_persona(db, stats_context, force_refresh=False)

    freshness = WrappedFreshness(
        year=target_year,
        total_streams=total_streams,
        qualified_plays=qualified_plays,
        total_minutes=total_minutes,
        total_hours=total_hours,
        unique_tracks=agg.unique_tracks or 0,
        unique_artists=agg.unique_artists or 0,
        spotify_plays=agg.sp_plays or 0,
        youtube_plays=agg.yt_plays or 0,
        spotify_hours=sp_hours,
        youtube_hours=yt_hours,
        earliest_play=earliest_dt,
        latest_play=latest_dt,
        missing_days_to_reference=missing_to_ref,
        missing_days_to_wrapped_cutoff=missing_to_cutoff,
        reference_date_label=ref_label,
        is_partial_year=is_partial,
        gap_note=gap_note,
        enriched_tracks_count=enriched_hits,
        total_top_tracks_considered=len(top_track_rows),
    )

    resp = WrappedResponse(
        year=target_year,
        available_years=available_years,
        freshness=freshness,
        intro_track=intro_track,
        top_song_quiz=top_song_quiz,
        top_songs_journey=top_songs_journey,
        top_artists=top_artists_cards,
        artist_sprint=artist_sprint,
        top_genres=top_genres_cards,
        top_albums=top_albums_list,
        listening_age=listening_age,
        ai_persona=ai_persona,
        standout_days=standout_days,
        receipts=receipts,
        time_machine=time_machine,
    )
    _WRAPPED_CACHE[cache_key] = resp
    return resp


def get_ai_context_for_year(db: Session, year: int) -> Dict[str, Any]:
    wrapped = build_wrapped_report(db, year=year)
    top_genre_names = [g.genre for g in wrapped.top_genres]
    has_multilingual = any(
        any(k in gn for k in ("Bollywood", "Punjabi", "Indian", "Desi", "South Asian"))
        for gn in top_genre_names
    )
    mod = get_timezone_modifier(DEFAULT_TIMEZONE)
    start_dt = datetime.datetime(year, 1, 1)
    end_dt = datetime.datetime(year, 12, 31, 23, 59, 59, 999999)
    sp_total = wrapped.freshness.spotify_plays or 0
    sp_skips = (
        db.query(func.count(Stream.id))
        .filter(
            Stream.played_at >= start_dt,
            Stream.played_at <= end_dt,
            Stream.platform == "spotify",
            Stream.is_qualified_play == False,
        )
        .scalar()
        or 0
    )
    skip_rate = round((sp_skips / sp_total) * 100.0, 1) if sp_total > 0 else 0.0
    earlier_subq = select(Stream.artist_clean).where(Stream.played_at < start_dt).distinct()
    new_cnt = (
        db.query(func.count(distinct(Stream.artist_clean)))
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt, ~Stream.artist_clean.in_(earlier_subq))
        .scalar()
        or 0
    )
    peak_h_row = (
        db.query(
            text(f"CAST(strftime('%H', datetime(played_at, '{mod}')) AS INTEGER) as hr"),
            func.count(Stream.id).label("c"),
        )
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
        .group_by(text("hr"))
        .order_by(desc("c"))
        .first()
    )
    top10_sum = sum(t.play_count for t in wrapped.receipts.top_tracks[:10])
    return {
        "year": year,
        "total_streams": wrapped.freshness.total_streams,
        "qualified_plays": wrapped.freshness.qualified_plays,
        "total_hours": wrapped.freshness.total_hours,
        "unique_artists": wrapped.freshness.unique_artists,
        "unique_tracks": wrapped.freshness.unique_tracks,
        "top_artist": wrapped.top_artists[0].artist if wrapped.top_artists else None,
        "second_artist": wrapped.top_artists[1].artist if len(wrapped.top_artists) > 1 else None,
        "top_genre": top_genre_names[0] if top_genre_names else None,
        "top5_artists": [a.artist for a in wrapped.top_artists],
        "top5_tracks": [f"{t.track} ({t.artist})" for t in wrapped.receipts.top_tracks[:5]],
        "top5_genres": top_genre_names,
        "peak_hour": int(peak_h_row[0]) if peak_h_row and peak_h_row[0] is not None else 21,
        "new_artists_share_pct": round((new_cnt / max(wrapped.freshness.unique_artists, 1)) * 100.0, 1),
        "top10_track_share_pct": round((top10_sum / max(wrapped.freshness.qualified_plays, 1)) * 100.0, 1),
        "spotify_plays_total": sp_total,
        "spotify_skip_rate_pct": skip_rate,
        "has_multilingual_mix": has_multilingual,
        "cultural_mix_label": (
            "Western Hip-Hop/R&B blended with Bollywood & Punjabi"
            if has_multilingual
            else ", ".join(top_genre_names[:3]) or "eclectic"
        ),
    }
