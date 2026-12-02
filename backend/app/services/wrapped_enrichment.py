import asyncio
import datetime
import json
import logging
import re
import subprocess
from typing import Any, Dict, List, Optional, Tuple
import httpx
from rapidfuzz import fuzz
from sqlalchemy import desc, func
from sqlalchemy.orm import Session
from ytmusicapi import YTMusic
from ..config import AGY_CLI_PATH, DEFAULT_TIMEZONE
from ..database import SessionLocal
from ..models import ArtistGenre, Setting, Stream, TrackMetadata, WrappedAIPersona
from .musicbrainz import fetch_artist_genres_from_mb

logger = logging.getLogger("moosik.wrapped_enrichment")


def make_track_meta_key(artist: str, track: str) -> str:
    return f"{(artist or '').strip().lower()}::{(track or '').strip().lower()}"[:510]


def _normalize_for_match(text: str) -> str:
    if not text:
        return ""
    s = re.sub(r"\(.*?\)|\[.*?\]", "", text)
    s = re.sub(r"\b(feat\.|ft\.|with)\b.*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[^\w\s]", " ", s.lower())
    return " ".join(s.split())


def _upscale_itunes_art(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    return re.sub(r"\d+x\d+bb\.(jpg|png)", "600x600bb.jpg", url)


def _upscale_ytm_art(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    return re.sub(r"=w\d+-h\d+", "=w544-h544", url)


def _pick_best_itunes_match(
    results: List[Dict[str, Any]], artist: str, track: str
) -> Optional[Dict[str, Any]]:
    norm_track = _normalize_for_match(track)
    norm_artist = _normalize_for_match(artist)
    best_item = None
    best_score = 0.0

    for item in results:
        cand_track = _normalize_for_match(item.get("trackName", ""))
        cand_artist = _normalize_for_match(item.get("artistName", ""))
        if not cand_track:
            continue

        t_score = fuzz.token_sort_ratio(norm_track, cand_track)
        # Allow substring match if track has extra remaster text
        if norm_track and cand_track and (norm_track in cand_track or cand_track in norm_track):
            t_score = max(t_score, 85.0)

        a_score = fuzz.partial_ratio(norm_artist, cand_artist) if norm_artist and cand_artist else 50.0
        if t_score < 68 or a_score < 58:
            continue

        combined = (t_score * 0.65) + (a_score * 0.35)
        # Slight bonus if previewUrl exists
        if item.get("previewUrl"):
            combined += 3.0
        if combined > best_score:
            best_score = combined
            best_item = item

    return best_item


async def _query_itunes(
    client: httpx.AsyncClient, artist: str, track: str
) -> Optional[Dict[str, Any]]:
    term = f"{artist} {track}".strip()
    for country in ("US", "IN"):
        try:
            resp = await client.get(
                "https://itunes.apple.com/search",
                params={"term": term, "entity": "song", "limit": 6, "country": country},
                timeout=6.0,
            )
            if resp.status_code == 200:
                results = resp.json().get("results", [])
                match = _pick_best_itunes_match(results, artist, track)
                if match:
                    rel_date = match.get("releaseDate") or ""
                    rel_year = None
                    if len(rel_date) >= 4 and rel_date[:4].isdigit():
                        rel_year = int(rel_date[:4])
                    return {
                        "album_name": match.get("collectionName"),
                        "release_year": rel_year,
                        "release_date": rel_date[:10] if rel_date else None,
                        "artwork_url": _upscale_itunes_art(match.get("artworkUrl100")),
                        "preview_url": match.get("previewUrl"),
                        "genre": match.get("primaryGenreName"),
                        "source": "itunes",
                    }
        except Exception as e:
            logger.debug(f"iTunes lookup error ({country}) for {term}: {e}")
    return None


def _query_ytm_sync(artist: str, track: str, ytm: YTMusic) -> Optional[Dict[str, Any]]:
    try:
        query = f"{artist} - {track}".strip()
        results = ytm.search(query, filter="songs", limit=3)
        if not results:
            results = ytm.search(query, filter="videos", limit=3)
        if not results:
            return None

        norm_track = _normalize_for_match(track)
        best = None
        for r in results:
            cand_t = _normalize_for_match(r.get("title", ""))
            if fuzz.token_sort_ratio(norm_track, cand_t) >= 65 or norm_track in cand_t:
                best = r
                break
        if not best:
            best = results[0]

        thumbs = best.get("thumbnails") or []
        art = _upscale_ytm_art(thumbs[-1].get("url")) if thumbs else None
        album_obj = best.get("album")
        album_name = album_obj.get("name") if isinstance(album_obj, dict) else None
        album_id = album_obj.get("id") if isinstance(album_obj, dict) else None
        rel_year = None
        if best.get("year") and str(best.get("year")).isdigit():
            rel_year = int(best.get("year"))

        if rel_year is None and album_id:
            try:
                alb = ytm.get_album(album_id)
                if alb and alb.get("year") and str(alb.get("year")).isdigit():
                    rel_year = int(alb.get("year"))
            except Exception:
                pass

        return {
            "album_name": album_name,
            "release_year": rel_year,
            "release_date": str(rel_year) if rel_year else None,
            "artwork_url": art,
            "preview_url": None,
            "ytm_video_id": best.get("videoId"),
            "genre": None,
            "source": "ytmusic",
        }
    except Exception as e:
        logger.debug(f"YTM lookup error for {artist} - {track}: {e}")
        return None


async def enrich_single_track(
    client: httpx.AsyncClient,
    ytm: YTMusic,
    artist: str,
    track: str,
    existing_video_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    it_data = await _query_itunes(client, artist, track)
    if it_data and it_data.get("release_year") and it_data.get("artwork_url"):
        if existing_video_id:
            it_data["ytm_video_id"] = existing_video_id
        return it_data

    # Complement or fallback via YTMusic
    ytm_data = await asyncio.to_thread(_query_ytm_sync, artist, track, ytm)
    if it_data and ytm_data:
        return {
            "album_name": it_data.get("album_name") or ytm_data.get("album_name"),
            "release_year": it_data.get("release_year") or ytm_data.get("release_year"),
            "release_date": it_data.get("release_date") or ytm_data.get("release_date"),
            "artwork_url": it_data.get("artwork_url") or ytm_data.get("artwork_url"),
            "preview_url": it_data.get("preview_url"),
            "ytm_video_id": ytm_data.get("ytm_video_id") or existing_video_id,
            "genre": it_data.get("genre"),
            "source": "itunes+ytm",
        }
    if ytm_data:
        if existing_video_id and not ytm_data.get("ytm_video_id"):
            ytm_data["ytm_video_id"] = existing_video_id
        return ytm_data
    return it_data


async def _fetch_itunes_artist_genre(client: httpx.AsyncClient, artist_name: str) -> List[str]:
    try:
        for country in ("IN", "US"):
            resp = await client.get(
                "https://itunes.apple.com/search",
                params={"term": artist_name, "entity": "musicArtist", "limit": 3, "country": country},
                timeout=5.0,
            )
            if resp.status_code == 200:
                for item in resp.json().get("results", []):
                    if fuzz.token_sort_ratio(_normalize_for_match(artist_name), _normalize_for_match(item.get("artistName", ""))) >= 75:
                        g = item.get("primaryGenreName")
                        if g:
                            return [g.lower()]
    except Exception:
        pass
    return []


async def enrich_wrapped_year_async(
    db: Session,
    year: int,
    max_tracks: int = 45,
    max_artists: int = 25,
) -> Tuple[int, int]:
    """
    Enrich top tracks (release_year, album_name, artwork, previewUrl) and top artist genres
    for `year` and top 15 tracks of `year - 1` (for Listening Age 2.0 delta).
    """
    start_dt = datetime.datetime(year, 1, 1)
    end_dt = datetime.datetime(year, 12, 31, 23, 59, 59, 999999)

    # Top tracks in target year
    top_rows = (
        db.query(
            Stream.artist_clean,
            Stream.track_clean,
            func.max(Stream.video_id).label("vid"),
            func.count(Stream.id).label("cnt"),
        )
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc("cnt"))
        .limit(max_tracks)
        .all()
    )

    # Include intro track of target year
    intro_row = (
        db.query(Stream.artist_clean, Stream.track_clean, Stream.video_id)
        .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt, Stream.is_qualified_play == True)
        .order_by(Stream.played_at.asc())
        .first()
    )

    # Also top 15 tracks of previous year so Listening Age 2.0 comparison is accurate
    prev_start = datetime.datetime(year - 1, 1, 1)
    prev_end = datetime.datetime(year - 1, 12, 31, 23, 59, 59, 999999)
    prev_rows = (
        db.query(
            Stream.artist_clean,
            Stream.track_clean,
            func.max(Stream.video_id).label("vid"),
            func.count(Stream.id).label("cnt"),
        )
        .filter(Stream.played_at >= prev_start, Stream.played_at <= prev_end)
        .group_by(Stream.artist_clean, Stream.track_clean)
        .order_by(desc("cnt"))
        .limit(15)
        .all()
    )

    candidates: Dict[str, Tuple[str, str, Optional[str]]] = {}
    if intro_row:
        k = make_track_meta_key(intro_row[0], intro_row[1])
        candidates[k] = (intro_row[0], intro_row[1], intro_row[2])
    for r in top_rows:
        k = make_track_meta_key(r[0], r[1])
        if k not in candidates:
            candidates[k] = (r[0], r[1], r[2])
    for r in prev_rows:
        k = make_track_meta_key(r[0], r[1])
        if k not in candidates:
            candidates[k] = (r[0], r[1], r[2])

    # Filter out already complete metadata rows
    existing_map = {
        m.id: m
        for m in db.query(TrackMetadata).filter(TrackMetadata.id.in_(list(candidates.keys()))).all()
    }
    to_fetch = [
        (k, val)
        for k, val in candidates.items()
        if k not in existing_map or (existing_map[k].release_year is None and existing_map[k].artwork_url is None)
    ]

    tracks_enriched = 0
    ytm = YTMusic()
    sem = asyncio.Semaphore(5)

    async with httpx.AsyncClient(timeout=8.0) as client:
        async def worker(k: str, artist: str, track: str, vid: Optional[str]):
            async with sem:
                data = await enrich_single_track(client, ytm, artist, track, vid)
                return k, artist, track, data

        tasks = [worker(k, a, t, vid) for k, (a, t, vid) in to_fetch]
        results = await asyncio.gather(*tasks, return_exceptions=True)

        now = datetime.datetime.utcnow()
        for res in results:
            if isinstance(res, Exception) or not res:
                continue
            k, artist, track, data = res
            if not data:
                continue
            existing = existing_map.get(k)
            if existing:
                existing.album_name = existing.album_name or data.get("album_name")
                existing.release_year = existing.release_year or data.get("release_year")
                existing.release_date = existing.release_date or data.get("release_date")
                existing.artwork_url = existing.artwork_url or data.get("artwork_url")
                existing.preview_url = existing.preview_url or data.get("preview_url")
                existing.ytm_video_id = existing.ytm_video_id or data.get("ytm_video_id")
                existing.genre = existing.genre or data.get("genre")
                existing.fetched_at = now
            else:
                db.add(
                    TrackMetadata(
                        id=k,
                        artist_clean=artist,
                        track_clean=track,
                        album_name=data.get("album_name"),
                        release_year=data.get("release_year"),
                        release_date=data.get("release_date"),
                        artwork_url=data.get("artwork_url"),
                        preview_url=data.get("preview_url"),
                        ytm_video_id=data.get("ytm_video_id"),
                        genre=data.get("genre"),
                        source=data.get("source", "itunes"),
                        fetched_at=now,
                    )
                )
            tracks_enriched += 1

        # Backfill missing or empty artist genres for top artists in target year
        top_artists = (
            db.query(Stream.artist_clean, func.count(Stream.id).label("cnt"))
            .filter(Stream.played_at >= start_dt, Stream.played_at <= end_dt)
            .group_by(Stream.artist_clean)
            .order_by(desc("cnt"))
            .limit(max_artists)
            .all()
        )
        artist_names = [r[0] for r in top_artists if r[0] and r[0] != "Unknown Artist"]
        cached_genres = {
            ag.artist_name: ag
            for ag in db.query(ArtistGenre).filter(ArtistGenre.artist_name.in_(artist_names)).all()
        }
        missing_artists = []
        for a in artist_names:
            ag = cached_genres.get(a)
            if not ag:
                missing_artists.append(a)
            else:
                try:
                    parsed = json.loads(ag.genres)
                    if not parsed:
                        missing_artists.append(a)
                except Exception:
                    missing_artists.append(a)

        genres_enriched = 0
        for a in missing_artists:
            genres = await _fetch_itunes_artist_genre(client, a)
            if not genres:
                genres = await fetch_artist_genres_from_mb(client, a)
                await asyncio.sleep(0.9)
            if genres:
                ag = cached_genres.get(a)
                if ag:
                    ag.genres = json.dumps(genres)
                    ag.fetched_at = now
                else:
                    db.add(ArtistGenre(artist_name=a, genres=json.dumps(genres), fetched_at=now))
                genres_enriched += 1

        db.commit()

    return tracks_enriched, genres_enriched


def _build_heuristic_persona(stats: Dict[str, Any]) -> WrappedAIPersona:
    year = stats["year"]
    top_artist = stats.get("top_artist") or "your #1 artist"
    second_artist = stats.get("second_artist") or "your #2 artist"
    top_genre = stats.get("top_genre") or "eclectic"
    skip_pct = stats.get("spotify_skip_rate_pct", 0.0)
    top10_share = stats.get("top10_track_share_pct", 0.0)
    new_artist_pct = stats.get("new_artists_share_pct", 0.0)
    peak_hour = stats.get("peak_hour", 21)
    lang_spread = stats.get("cultural_mix_label", "cross-border rotation")

    # Determine Sound Status from actual behavioral signals
    if "Bolly" in lang_spread or "Punjabi" in lang_spread or stats.get("has_multilingual_mix"):
        status_title = "Long Distance Relationship"
        status_tagline = f"Moving cleanly between global {top_genre.lower()} and South Asian anthems."
        status_desc = (
            f"Your {year} library refuses to stay in one timezone. You split heavy hours between "
            f"{top_artist} and {second_artist}, weaving regional and global sounds in the same week."
        )
    elif top10_share >= 22.0:
        status_title = "Devoted Situationship"
        status_tagline = f"When a track locks in, your replay button does the heavy lifting."
        status_desc = (
            f"Your top 10 tracks carried {top10_share:.1f}% of your qualified plays in {year}, "
            f"anchored by {top_artist} on heavy rotation."
        )
    elif new_artist_pct >= 45.0:
        status_title = "Single & Exploring"
        status_tagline = "Always chasing the next unfamiliar sound before the chorus finishes."
        status_desc = (
            f"{new_artist_pct:.0f}% of the artists you played in {year} were fresh discoveries compared "
            f"to your earlier archive."
        )
    else:
        status_title = "Love Triangle"
        status_tagline = f"{top_artist} and {second_artist} kept pulling focus all year."
        status_desc = (
            f"Two core voices dominated your headphones while a steady stream of deep cuts filled the gaps."
        )

    # Listening Place from peak hour + top genre
    if peak_hour >= 22 or peak_hour <= 3:
        place_title = "Midnight Rain Overpass"
        place_scene = "Sodium streetlights reflecting on wet asphalt at 1 AM while sub-bass hums through your headphones."
        place_why = f"Your peak listening hour hit {peak_hour:02d}:00 IST, powered by late-night {top_genre.lower()} and {top_artist}."
    elif 5 <= peak_hour <= 10:
        place_title = "First-Train Window Seat"
        place_scene = "Cool morning air, fast city blocks blurring past glass, and an energized queue setting the pace."
        place_why = f"You spun up your heaviest sessions around {peak_hour:02d}:00 IST."
    else:
        place_title = "Velvet Neon Listening Room"
        place_scene = "Warm studio monitors, low amber lamps, and a stacked crate of records spanning eras and scenes."
        place_why = f"Your afternoon and evening peak around {peak_hour:02d}:00 IST balanced focus and high-energy {top_genre.lower()}."

    # Club & Role
    if skip_pct > 45.0:
        club_name = "Full Charge Crew"
        club_role = "Scout"
        club_desc = f"Restless curatorial energy: {skip_pct:.0f}% fast skips on Spotify when a track misses in the first 30 seconds."
    elif stats.get("unique_artists", 0) > 600:
        club_name = "Cloud State Society"
        club_role = "Archivist"
        club_desc = f"You moved across {stats.get('unique_artists', 0):,} distinct artists while keeping your core pillars anchored."
    else:
        club_name = "Cosmic Stereo Club"
        club_role = "Loyalist"
        club_desc = f"Deep repeat loyalty around {top_artist} and {stats.get('unique_tracks', 0):,} curated tracks."

    proofs = [
        f"Peak listening hour: {peak_hour:02d}:00 IST",
        f"Top 10 track share: {top10_share:.1f}% of qualified plays",
        f"New-to-you artists in {year}: {new_artist_pct:.0f}%",
    ]
    if stats.get("spotify_plays_total", 0) > 0:
        proofs.append(f"Spotify sub-30s skip rate: {skip_pct:.1f}%")

    return WrappedAIPersona(
        source="heuristic",
        sound_status_title=status_title,
        sound_status_tagline=status_tagline,
        sound_status_description=status_desc,
        sound_status_proofs=proofs,
        listening_place_title=place_title,
        listening_place_scene=place_scene,
        listening_place_why=place_why,
        club_name=club_name,
        club_role=club_role,
        club_description=club_desc,
        year_headline=f"{year} belonged to {top_artist}, {top_genre}, and {stats.get('total_hours', 0):.0f} hours of playback.",
        generated_at=datetime.datetime.utcnow(),
    )


def generate_wrapped_ai_persona(
    db: Session,
    stats_payload: Dict[str, Any],
    force_refresh: bool = False,
) -> WrappedAIPersona:
    year = stats_payload["year"]
    cache_key = f"wrapped_ai_persona_{year}"
    stream_sig = stats_payload.get("total_streams", 0)

    if not force_refresh:
        row = db.query(Setting).filter(Setting.key == cache_key).first()
        if row:
            try:
                saved = json.loads(row.value)
                if saved.get("_stream_sig") == stream_sig and saved.get("persona"):
                    return WrappedAIPersona(**saved["persona"])
            except Exception:
                pass

    if not force_refresh:
        # Return instant heuristic when not explicitly generating via AI so page load stays sub-second
        return _build_heuristic_persona(stats_payload)

    # Explicit AI generation via local agy.exe
    prompt = f"""You are writing the editorial copy for a user's personal {year} Music Wrapped dossier (combining their Spotify + YouTube Music history).
Use these exact facts from their {year} database:
- Total hours: {stats_payload.get('total_hours')}h across {stats_payload.get('qualified_plays')} qualified plays ({stats_payload.get('unique_artists')} unique artists, {stats_payload.get('unique_tracks')} unique tracks)
- Top 5 Artists: {', '.join(stats_payload.get('top5_artists', []))}
- Top 5 Tracks: {', '.join(stats_payload.get('top5_tracks', []))}
- Top 5 Genres: {', '.join(stats_payload.get('top5_genres', []))}
- Peak listening hour (IST): {stats_payload.get('peak_hour')}:00
- New artists first heard in {year}: {stats_payload.get('new_artists_share_pct')}%
- Top 10 track replay concentration: {stats_payload.get('top10_track_share_pct')}%
- Cultural / language spread: {stats_payload.get('cultural_mix_label')}
- Spotify sub-30s skip rate (where available): {stats_payload.get('spotify_skip_rate_pct')}%

Return ONLY valid raw JSON matching this exact object schema (no markdown fences, no commentary, no em dashes):
{{
  "sound_status_title": "One evocative 2-4 word relationship status title inspired by Spotify Wrapped 2026 (e.g. Long Distance Relationship, Love Triangle, Devoted Loop, Polyphonic Affair, Serial Explorer)",
  "sound_status_tagline": "One sharp 10-16 word tagline referencing their real style",
  "sound_status_description": "Two crisp sentences explaining how their artists, genres, and replay/discovery balance earned this status.",
  "listening_place_title": "A vivid 2-5 word real-world atmospheric setting (e.g. Midnight Rain Overpass, Late-Night Rooftop Studio, Dawn Highway Window)",
  "listening_place_scene": "One evocative sensory sentence describing the place and lighting matching their music.",
  "listening_place_why": "One concrete sentence citing their peak hour, top artists, and genres.",
  "club_name": "One club name from: Full Charge Crew, Cosmic Stereo Club, Soft Hearts Club, Cloud State Society, Grit Collective, Club Serotonin",
  "club_role": "One role from: Scout, Archivist, Curator, Loyalist, Specialist",
  "club_description": "One concise sentence tying the club and role to their metrics.",
  "year_headline": "One crisp headline (under 18 words) summarizing their {year} sound."
}}"""

    try:
        proc = subprocess.run(
            [str(AGY_CLI_PATH), "-p", prompt, "--output-format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=45,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            raw_text = proc.stdout.strip()
            try:
                outer = json.loads(raw_text)
                if isinstance(outer, dict) and "response" in outer:
                    raw_text = outer["response"]
            except Exception:
                pass
            m = re.search(r"\{.*\}", raw_text, re.DOTALL)
            if m:
                parsed = json.loads(m.group(0))
                fallback = _build_heuristic_persona(stats_payload)
                persona = WrappedAIPersona(
                    source="agy",
                    sound_status_title=parsed.get("sound_status_title") or fallback.sound_status_title,
                    sound_status_tagline=parsed.get("sound_status_tagline") or fallback.sound_status_tagline,
                    sound_status_description=parsed.get("sound_status_description") or fallback.sound_status_description,
                    sound_status_proofs=fallback.sound_status_proofs,
                    listening_place_title=parsed.get("listening_place_title") or fallback.listening_place_title,
                    listening_place_scene=parsed.get("listening_place_scene") or fallback.listening_place_scene,
                    listening_place_why=parsed.get("listening_place_why") or fallback.listening_place_why,
                    club_name=parsed.get("club_name") or fallback.club_name,
                    club_role=parsed.get("club_role") or fallback.club_role,
                    club_description=parsed.get("club_description") or fallback.club_description,
                    year_headline=parsed.get("year_headline") or fallback.year_headline,
                    generated_at=datetime.datetime.utcnow(),
                )
                row = db.query(Setting).filter(Setting.key == cache_key).first()
                payload_str = json.dumps({
                    "_stream_sig": stream_sig,
                    "persona": persona.model_dump(mode="json"),
                })
                if row:
                    row.value = payload_str
                else:
                    db.add(Setting(key=cache_key, value=payload_str))
                db.commit()
                return persona
    except Exception as e:
        logger.warning(f"agy.exe persona generation fallback triggered: {e}")

    return _build_heuristic_persona(stats_payload)
