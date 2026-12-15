import asyncio
import logging
import re
import time
import unicodedata
import xml.etree.ElementTree as ET
from collections import OrderedDict
from typing import Any, Dict, List, Optional, Tuple

import httpx

from ..database import SessionLocal
from ..models import PlayerLyricsResponse, PlayerLyricsSourceOption
from ..normalizer.cleaner import clean_artist_name, clean_track_title
from .lyrics_sync_service import (
    fetch_community_synced_lines,
    get_cached_synced_lines,
    is_auto_sync_available,
    is_syncing,
    save_cached_synced_lines,
    schedule_auto_sync,
)
from .ytm_player import _get_ytm

logger = logging.getLogger("moosik.lyrics_service")

LYRICS_CACHE_TTL_SECONDS = 900  # 15 minutes
NEGATIVE_LYRICS_CACHE_TTL_SECONDS = 120  # 2 minutes for misses
MAX_LYRICS_CACHE_ITEMS = 256
MAX_TRANSLATE_CACHE_ITEMS = 256

_LYRICS_CACHE: "OrderedDict[str, Tuple[float, Dict[str, PlayerLyricsResponse]]]" = OrderedDict()
_TRANSLATE_CACHE: "OrderedDict[Tuple[str, ...], Tuple[float, Dict[str, Any]]]" = OrderedDict()
_LYRICS_IN_FLIGHT: Dict[str, asyncio.Task[Dict[str, PlayerLyricsResponse]]] = {}
_VIDEO_TYPE_CACHE: Dict[str, bool] = {}
_LYRICS_HTTP_CLIENT: Optional[httpx.AsyncClient] = None

# Synced against upstream github.com/better-lyrics/better-lyrics
# (src/core/constants.ts & src/modules/lyrics/providers/*.ts)
BLYRICS_UPSTREAM_TAG = "v3.1.0.1"

UNISON_ENDPOINT = "https://unison.betterlyrics.org/lyrics"
BLYRICS_ENDPOINT = "https://lyrics-api.boidu.dev/getLyrics"
LRCLIB_GET_ENDPOINT = "https://lrclib.net/api/get"
LRCLIB_SEARCH_ENDPOINT = "https://lrclib.net/api/search"
GOOGLE_TRANSLATE_ENDPOINT = "https://translate.googleapis.com/translate_a/single"

_LRC_LINE_TAG_RE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")
_LRC_META_TAG_RE = re.compile(r"^\[(ar|ti|al|by|offset|length|re|ve):(.*)\]$", re.IGNORECASE)
_ELRC_WORD_RE = re.compile(r"<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)")
_FEAT_RE = re.compile(r"\s*[\(\[](?:feat\.?|ft\.?|with)\s+[^\)\]]+[\)\]]", re.IGNORECASE)


def _local_tag(tag: Optional[str]) -> str:
    if not tag:
        return ""
    if "}" in tag:
        return tag.split("}", 1)[1]
    if ":" in tag:
        return tag.split(":", 1)[1]
    return tag


def _get_attr(elem: ET.Element, name: str) -> Optional[str]:
    for k, v in elem.attrib.items():
        if _local_tag(k) == name:
            return v
    return None


def parse_ttml_time_ms(raw: Optional[str]) -> Optional[int]:
    if not raw:
        return None
    s = raw.strip()
    if not s:
        return None
    try:
        if s.endswith("ms"):
            return max(0, int(round(float(s[:-2]))))
        if s.endswith("s"):
            return max(0, int(round(float(s[:-1]) * 1000)))
        if ":" in s:
            parts = s.split(":")
            if len(parts) == 2:
                m, sec = float(parts[0]), float(parts[1])
                return max(0, int(round((m * 60.0 + sec) * 1000)))
            if len(parts) == 3:
                h, m, sec = float(parts[0]), float(parts[1]), float(parts[2])
                return max(0, int(round((h * 3600.0 + m * 60.0 + sec) * 1000)))
        return max(0, int(round(float(s) * 1000)))
    except ValueError:
        return None


def _parse_lrc_frac_ms(mm: str, ss: str, frac: Optional[str]) -> int:
    minutes = int(mm)
    seconds = int(ss)
    ms = 0
    if frac:
        if len(frac) == 1:
            ms = int(frac) * 100
        elif len(frac) == 2:
            ms = int(frac) * 10
        else:
            ms = int(frac[:3])
    return (minutes * 60 + seconds) * 1000 + ms


def _collect_ttml_spans(
    parent: ET.Element,
    line_start_ms: Optional[int],
    line_end_ms: Optional[int],
    is_bg: bool = False,
) -> Tuple[List[Dict[str, Any]], str]:
    parts: List[Dict[str, Any]] = []
    chunks: List[str] = []

    if parent.text:
        chunks.append(parent.text)
        if line_start_ms is not None and parent.text.strip():
            parts.append(
                {
                    "text": parent.text,
                    "start_ms": line_start_ms,
                    "end_ms": line_end_ms or line_start_ms,
                    "is_background": is_bg,
                }
            )

    for child in parent:
        tag = _local_tag(child.tag)
        role = _get_attr(child, "role")
        child_is_bg = is_bg or (role == "x-bg")

        if tag == "span":
            b_ms = parse_ttml_time_ms(_get_attr(child, "begin"))
            e_ms = parse_ttml_time_ms(_get_attr(child, "end"))

            if list(child):
                nested_parts, nested_text = _collect_ttml_spans(
                    child,
                    b_ms if b_ms is not None else line_start_ms,
                    e_ms if e_ms is not None else line_end_ms,
                    is_bg=child_is_bg,
                )
                parts.extend(nested_parts)
                chunks.append(nested_text)
                if child.tail:
                    norm_tail = re.sub(r"\s+", " ", child.tail)
                    chunks.append(norm_tail)
                    if parts and parts[-1]["is_background"] == child_is_bg:
                        parts[-1]["text"] += norm_tail
            else:
                raw_txt = child.text or ""
                tail_txt = re.sub(r"\s+", " ", child.tail) if child.tail else ""
                txt = raw_txt + tail_txt
                chunks.append(txt)
                if txt:
                    s_ms = b_ms if b_ms is not None else line_start_ms
                    end_ms = e_ms if e_ms is not None else line_end_ms
                    if s_ms is not None:
                        parts.append(
                            {
                                "text": txt,
                                "start_ms": s_ms,
                                "end_ms": end_ms if end_ms is not None else s_ms,
                                "is_background": child_is_bg,
                            }
                        )
        else:
            nested = "".join(child.itertext()) + (child.tail or "")
            if nested:
                chunks.append(nested)

    return parts, "".join(chunks)


def parse_ttml_lyrics(
    ttml_xml: str,
    video_id: str,
    source_key: str,
    source_label: str,
    source_url: Optional[str] = None,
) -> Optional[PlayerLyricsResponse]:
    if not ttml_xml or "<tt" not in ttml_xml:
        return None
    try:
        root = ET.fromstring(ttml_xml)
    except ET.ParseError as e:
        logger.debug(f"TTML parse failed for {video_id} ({source_key}): {e}")
        return None

    language = _get_attr(root, "lang")
    timing_attr = (_get_attr(root, "timing") or "").lower()

    songwriters: List[str] = []
    for elem in root.iter():
        if _local_tag(elem.tag) == "songwriter":
            name = "".join(elem.itertext()).strip()
            if name and name not in songwriters:
                songwriters.append(name)

    lines: List[Dict[str, Any]] = []
    any_word_parts = False

    for elem in root.iter():
        if _local_tag(elem.tag) != "p":
            continue
        start_ms = parse_ttml_time_ms(_get_attr(elem, "begin"))
        end_ms = parse_ttml_time_ms(_get_attr(elem, "end"))
        agent = _get_attr(elem, "agent")

        parts, full_text = _collect_ttml_spans(elem, start_ms, end_ms)
        cleaned_text = re.sub(r"\s+", " ", full_text).strip()
        if not cleaned_text:
            continue

        timed_parts = [p for p in parts if p.get("start_ms") is not None and p.get("text")]
        if timed_parts:
            timed_parts[0]["text"] = timed_parts[0]["text"].lstrip()
            timed_parts[-1]["text"] = timed_parts[-1]["text"].rstrip()
            timed_parts = [p for p in timed_parts if p["text"]]

        if len(timed_parts) > 1 or (timing_attr == "word" and len(timed_parts) >= 1):
            any_word_parts = True

        lines.append(
            {
                "text": cleaned_text,
                "start_ms": start_ms,
                "end_ms": end_ms,
                "parts": timed_parts if timed_parts else None,
                "agent": agent,
                "is_instrumental": False,
            }
        )

    if not lines:
        return None

    # Fill missing end_ms from subsequent lines
    for i, line in enumerate(lines):
        if line["start_ms"] is not None and line["end_ms"] is None:
            next_start = lines[i + 1]["start_ms"] if i + 1 < len(lines) else None
            line["end_ms"] = next_start if next_start is not None else (line["start_ms"] + 5000)

    has_ts = any(line.get("start_ms") is not None for line in lines)
    sync_type = "richsync" if (has_ts and any_word_parts) else ("linesync" if has_ts else "plain")
    plain_text = "\n".join(line["text"] for line in lines)

    return PlayerLyricsResponse(
        video_id=video_id,
        lyrics=plain_text,
        synced_lines=lines if has_ts else None,
        has_timestamps=has_ts,
        has_word_sync=any_word_parts,
        sync_type=sync_type,
        source=source_label,
        source_key=source_key,
        source_url=source_url,
        language=language,
        songwriters=songwriters,
    )


def parse_lrc_lyrics(
    lrc_text: str,
    video_id: str,
    source_key: str,
    source_label: str,
    source_url: Optional[str] = None,
) -> Optional[PlayerLyricsResponse]:
    if not lrc_text or not lrc_text.strip():
        return None

    offset_ms = 0
    raw_entries: List[Dict[str, Any]] = []
    plain_fallback: List[str] = []

    for raw_line in lrc_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        meta_m = _LRC_META_TAG_RE.match(line)
        if meta_m:
            if meta_m.group(1).lower() == "offset":
                try:
                    offset_ms = int(meta_m.group(2).strip())
                except ValueError:
                    pass
            continue

        tags = list(_LRC_LINE_TAG_RE.finditer(line))
        if not tags:
            plain_fallback.append(line)
            continue

        body = _LRC_LINE_TAG_RE.sub("", line).strip()
        if not body:
            continue

        # Check for enhanced LRC inline word timings <mm:ss.xx>word
        word_matches = list(_ELRC_WORD_RE.finditer(body))
        parts: Optional[List[Dict[str, Any]]] = None
        clean_body = body
        if word_matches:
            parts = []
            clean_chunks: List[str] = []
            for wm in word_matches:
                w_start = max(0, _parse_lrc_frac_ms(wm.group(1), wm.group(2), wm.group(3)) - offset_ms)
                w_txt = wm.group(4)
                clean_chunks.append(w_txt)
                if w_txt:
                    parts.append({"text": w_txt, "start_ms": w_start, "end_ms": w_start + 350, "is_background": False})
            for idx in range(len(parts) - 1):
                parts[idx]["end_ms"] = max(parts[idx]["start_ms"], parts[idx + 1]["start_ms"])
            clean_body = re.sub(r"\s+", " ", "".join(clean_chunks)).strip()

        for tm in tags:
            start_ms = max(0, _parse_lrc_frac_ms(tm.group(1), tm.group(2), tm.group(3)) - offset_ms)
            raw_entries.append(
                {
                    "text": clean_body,
                    "start_ms": start_ms,
                    "end_ms": None,
                    "parts": parts,
                    "agent": None,
                    "is_instrumental": False,
                }
            )

    if not raw_entries:
        plain = "\n".join(plain_fallback).strip()
        if not plain:
            return None
        return PlayerLyricsResponse(
            video_id=video_id,
            lyrics=plain,
            synced_lines=None,
            has_timestamps=False,
            has_word_sync=False,
            sync_type="plain",
            source=source_label,
            source_key=source_key,
            source_url=source_url,
        )

    raw_entries.sort(key=lambda x: x["start_ms"])
    for i, entry in enumerate(raw_entries):
        if i + 1 < len(raw_entries):
            entry["end_ms"] = max(entry["start_ms"], raw_entries[i + 1]["start_ms"])
            if entry["parts"]:
                entry["parts"][-1]["end_ms"] = max(entry["parts"][-1]["start_ms"], entry["end_ms"])
        else:
            entry["end_ms"] = entry["start_ms"] + 5000
            if entry["parts"]:
                entry["parts"][-1]["end_ms"] = max(entry["parts"][-1]["start_ms"], entry["end_ms"])

    has_word_sync = any(bool(e.get("parts") and len(e["parts"]) > 1) for e in raw_entries)
    sync_type = "richsync" if has_word_sync else "linesync"
    plain_text = "\n".join(e["text"] for e in raw_entries)

    return PlayerLyricsResponse(
        video_id=video_id,
        lyrics=plain_text,
        synced_lines=raw_entries,
        has_timestamps=True,
        has_word_sync=has_word_sync,
        sync_type=sync_type,
        source=source_label,
        source_key=source_key,
        source_url=source_url,
    )


async def _fetch_unison(client: httpx.AsyncClient, video_id: str) -> Optional[PlayerLyricsResponse]:
    try:
        resp = await client.get(
            UNISON_ENDPOINT,
            params={"v": video_id},
            headers={"Accept": "application/json", "x-key-id": "moosik"},
        )
        if resp.status_code != 200:
            return None
        ctype = (resp.headers.get("content-type") or "").lower()
        if "xml" in ctype or resp.text.lstrip().startswith("<tt"):
            return parse_ttml_lyrics(resp.text, video_id, "unison", "Unison", UNISON_ENDPOINT)

        data = resp.json()
        if not isinstance(data, dict):
            return None
        if data.get("ttml"):
            return parse_ttml_lyrics(data["ttml"], video_id, "unison", "Unison", UNISON_ENDPOINT)
        if data.get("lrc"):
            return parse_lrc_lyrics(data["lrc"], video_id, "unison", "Unison", UNISON_ENDPOINT)
        plain = data.get("plain") or data.get("lyrics")
        if isinstance(plain, str) and plain.strip():
            return PlayerLyricsResponse(
                video_id=video_id,
                lyrics=plain.strip(),
                has_timestamps=False,
                has_word_sync=False,
                sync_type="plain",
                source="Unison",
                source_key="unison",
                source_url=UNISON_ENDPOINT,
            )
    except Exception as e:
        logger.debug(f"Unison lyrics fetch failed for {video_id}: {e}")
    return None


def _get_lyrics_http_client() -> httpx.AsyncClient:
    global _LYRICS_HTTP_CLIENT
    if _LYRICS_HTTP_CLIENT is None or _LYRICS_HTTP_CLIENT.is_closed:
        _LYRICS_HTTP_CLIENT = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=24),
            timeout=httpx.Timeout(5.0, connect=3.0),
            follow_redirects=True,
        )
    return _LYRICS_HTTP_CLIENT


async def close_lyrics_client() -> None:
    global _LYRICS_HTTP_CLIENT
    if _LYRICS_HTTP_CLIENT is not None and not _LYRICS_HTTP_CLIENT.is_closed:
        await _LYRICS_HTTP_CLIENT.aclose()
    _LYRICS_HTTP_CLIENT = None


def _put_lyrics_cache(video_id: str, candidates: Dict[str, PlayerLyricsResponse]) -> None:
    _LYRICS_CACHE[video_id] = (time.time(), dict(candidates))
    _LYRICS_CACHE.move_to_end(video_id)
    while len(_LYRICS_CACHE) > MAX_LYRICS_CACHE_ITEMS:
        _LYRICS_CACHE.popitem(last=False)


def _put_translate_cache(cache_key: Tuple[str, ...], payload: Dict[str, Any]) -> None:
    _TRANSLATE_CACHE[cache_key] = (time.time(), payload)
    _TRANSLATE_CACHE.move_to_end(cache_key)
    while len(_TRANSLATE_CACHE) > MAX_TRANSLATE_CACHE_ITEMS:
        _TRANSLATE_CACHE.popitem(last=False)


async def _fetch_boidu_single(
    client: httpx.AsyncClient,
    video_id: str,
    title_q: str,
    artist_q: str,
    duration_seconds: Optional[int],
) -> Optional[PlayerLyricsResponse]:
    params: Dict[str, str] = {"s": title_q, "a": artist_q}
    if duration_seconds and duration_seconds > 0:
        params["d"] = str(int(duration_seconds))
    try:
        resp = await client.get(BLYRICS_ENDPOINT, params=params)
        if resp.status_code != 200:
            return None
        data = resp.json()
        if isinstance(data, dict) and data.get("ttml"):
            return parse_ttml_lyrics(
                data["ttml"],
                video_id=video_id,
                source_key="blyrics",
                source_label="Better Lyrics",
                source_url=BLYRICS_ENDPOINT,
            )
    except Exception as e:
        logger.debug(f"Boidu Better Lyrics fetch failed for '{title_q}' - '{artist_q}': {e}")
    return None


async def _fetch_boidu_blyrics(
    client: httpx.AsyncClient,
    video_id: str,
    title: Optional[str],
    artist: Optional[str],
    duration_seconds: Optional[int],
) -> Optional[PlayerLyricsResponse]:
    if not title or not artist:
        return None

    clean_t = clean_track_title(title)
    clean_a = clean_artist_name(artist)
    base_t = _FEAT_RE.sub("", clean_t).strip()
    primary_a = re.split(r"\s*(?:,|&|feat\.?|ft\.?)\s*", clean_a, maxsplit=1, flags=re.IGNORECASE)[0].strip()

    attempts: List[Tuple[str, str]] = [(clean_t, clean_a)]
    if (base_t, primary_a) not in attempts and base_t and primary_a:
        attempts.append((base_t, primary_a))

    if len(attempts) == 1:
        return await _fetch_boidu_single(client, video_id, attempts[0][0], attempts[0][1], duration_seconds)

    results = await asyncio.gather(
        *(_fetch_boidu_single(client, video_id, t_q, a_q, duration_seconds) for t_q, a_q in attempts),
        return_exceptions=True,
    )
    for res in results:
        if isinstance(res, PlayerLyricsResponse):
            return res
    return None


async def _fetch_lrclib(
    client: httpx.AsyncClient,
    video_id: str,
    title: Optional[str],
    artist: Optional[str],
    duration_seconds: Optional[int],
) -> Optional[PlayerLyricsResponse]:
    if not title or not artist:
        return None

    clean_t = clean_track_title(title)
    clean_a = clean_artist_name(artist)
    base_t = _FEAT_RE.sub("", clean_t).strip()

    async def _exact() -> Optional[Dict[str, Any]]:
        try:
            params: Dict[str, Any] = {"track_name": clean_t, "artist_name": clean_a}
            if duration_seconds and duration_seconds > 0:
                params["duration"] = int(duration_seconds)
            resp = await client.get(LRCLIB_GET_ENDPOINT, params=params)
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, dict) and (data.get("syncedLyrics") or data.get("plainLyrics")):
                    return data
        except Exception as e:
            logger.debug(f"LRCLIB exact get failed for '{clean_t}': {e}")
        return None

    async def _search() -> Optional[Dict[str, Any]]:
        try:
            resp = await client.get(
                LRCLIB_SEARCH_ENDPOINT,
                params={"track_name": base_t or clean_t, "artist_name": clean_a},
            )
            if resp.status_code == 200:
                items = resp.json()
                if isinstance(items, list) and items:
                    def _score(item: Dict[str, Any]) -> Tuple[int, float]:
                        has_sync = 1 if item.get("syncedLyrics") else 0
                        has_plain = 1 if item.get("plainLyrics") else 0
                        dur = item.get("duration")
                        diff = abs(float(dur) - float(duration_seconds)) if (dur and duration_seconds) else 0.0
                        return (has_sync * 2 + has_plain, -diff)

                    best = max(items, key=_score)
                    if best.get("syncedLyrics") or best.get("plainLyrics"):
                        return best
        except Exception as e:
            logger.debug(f"LRCLIB search failed for '{clean_t}': {e}")
        return None

    exact_res, search_res = await asyncio.gather(_exact(), _search(), return_exceptions=True)
    record: Optional[Dict[str, Any]] = None
    if isinstance(exact_res, dict):
        record = exact_res
    elif isinstance(search_res, dict):
        record = search_res

    if not record:
        return None

    synced = record.get("syncedLyrics")
    if isinstance(synced, str) and synced.strip():
        parsed = parse_lrc_lyrics(
            synced,
            video_id=video_id,
            source_key="lrclib",
            source_label="LRCLIB",
            source_url="https://lrclib.net",
        )
        if parsed:
            return parsed

    plain = record.get("plainLyrics")
    if isinstance(plain, str) and plain.strip():
        return PlayerLyricsResponse(
            video_id=video_id,
            lyrics=plain.strip(),
            has_timestamps=False,
            has_word_sync=False,
            sync_type="plain",
            source="LRCLIB",
            source_key="lrclib",
            source_url="https://lrclib.net",
        )
    return None


def _fetch_ytm_lyrics_sync(video_id: str, browse_id: Optional[str]) -> Optional[PlayerLyricsResponse]:
    if not browse_id:
        return None
    try:
        ytm = _get_ytm(require_auth=False)
        data = ytm.get_lyrics(browse_id)
        if not data:
            return None
        raw_lyrics = data.get("lyrics")
        has_ts = bool(data.get("hasTimestamps", False))
        source_credit = data.get("source") or "YouTube Music"
        label = f"YouTube Music ({source_credit})" if source_credit != "YouTube Music" else "YouTube Music"

        if isinstance(raw_lyrics, list):
            lines: List[Dict[str, Any]] = []
            texts: List[str] = []
            for line in raw_lyrics:
                if isinstance(line, dict):
                    txt = (line.get("text") or "").strip()
                    if not txt:
                        continue
                    lines.append(
                        {
                            "text": txt,
                            "start_ms": line.get("start_time"),
                            "end_ms": line.get("end_time"),
                            "parts": None,
                            "agent": None,
                            "is_instrumental": False,
                        }
                    )
                    texts.append(txt)
                else:
                    txt = str(line).strip()
                    if txt:
                        texts.append(txt)
            if not texts:
                return None
            return PlayerLyricsResponse(
                video_id=video_id,
                lyrics="\n".join(texts),
                synced_lines=lines if has_ts and lines else None,
                has_timestamps=has_ts and bool(lines),
                has_word_sync=False,
                sync_type="linesync" if (has_ts and lines) else "plain",
                source=label,
                source_key="ytm",
            )
        if isinstance(raw_lyrics, str) and raw_lyrics.strip():
            return PlayerLyricsResponse(
                video_id=video_id,
                lyrics=raw_lyrics.strip(),
                has_timestamps=False,
                has_word_sync=False,
                sync_type="plain",
                source=label,
                source_key="ytm",
            )
    except Exception as e:
        logger.debug(f"YTM lyrics fetch failed for {video_id}: {e}")
    return None


def _resolve_watch_meta_sync(video_id: str) -> Tuple[Optional[str], Optional[str], Optional[int], Optional[str]]:
    try:
        ytm = _get_ytm(require_auth=False)
        wp = ytm.get_watch_playlist(videoId=video_id, limit=1)
        browse_id = wp.get("lyrics")
        tracks = wp.get("tracks") or []
        if tracks and isinstance(tracks[0], dict):
            t0 = tracks[0]
            title = t0.get("title")
            artists = t0.get("artists") or []
            artist = artists[0].get("name") if artists and isinstance(artists[0], dict) else None
            dur = t0.get("duration_seconds")
            if dur is None and isinstance(t0.get("length"), str):
                parts = [p for p in t0["length"].split(":") if p.isdigit()]
                if len(parts) == 2:
                    dur = int(parts[0]) * 60 + int(parts[1])
            return title, artist, dur, browse_id
        return None, None, None, browse_id
    except Exception as e:
        logger.debug(f"Watch metadata lookup failed for {video_id}: {e}")
        return None, None, None, None


def _fetch_ytm_with_watch_sync(video_id: str, browse_id: Optional[str]) -> Optional[PlayerLyricsResponse]:
    resolved_browse = browse_id
    if not resolved_browse:
        _, _, _, resolved_browse = _resolve_watch_meta_sync(video_id)
    if not resolved_browse:
        return None
    return _fetch_ytm_lyrics_sync(video_id, resolved_browse)


def _candidate_rank(res: PlayerLyricsResponse) -> int:
    sync_score = {"richsync": 30, "linesync": 20, "plain": 10}.get(res.sync_type, 0)
    provider_score = {"unison": 4, "blyrics": 3, "lrclib": 2, "ytm": 1}.get(res.source_key or "", 0)
    return sync_score + provider_score


async def _fetch_all_candidates(
    video_id: str,
    browse_id: Optional[str],
    title: Optional[str],
    artist: Optional[str],
    duration_seconds: Optional[int],
) -> Dict[str, PlayerLyricsResponse]:
    client = _get_lyrics_http_client()
    candidates: Dict[str, PlayerLyricsResponse] = {}

    if title and artist:
        # Fast path: client already provided title/artist, so launch every provider + YTM watch lookup in parallel.
        results = await asyncio.gather(
            _fetch_unison(client, video_id),
            _fetch_boidu_blyrics(client, video_id, title, artist, duration_seconds),
            _fetch_lrclib(client, video_id, title, artist, duration_seconds),
            asyncio.to_thread(_fetch_ytm_with_watch_sync, video_id, browse_id),
            return_exceptions=True,
        )
    else:
        # Metadata missing: start Unison and YTM watch metadata lookup in parallel first.
        unison_res, watch_meta = await asyncio.gather(
            _fetch_unison(client, video_id),
            asyncio.to_thread(_resolve_watch_meta_sync, video_id),
            return_exceptions=True,
        )
        if isinstance(unison_res, PlayerLyricsResponse) and (unison_res.lyrics or unison_res.synced_lines):
            if unison_res.source_key:
                candidates[unison_res.source_key] = unison_res

        w_title, w_artist, w_dur, w_browse = (
            watch_meta if isinstance(watch_meta, tuple) else (None, None, None, None)
        )
        meta_title = title or w_title
        meta_artist = artist or w_artist
        meta_dur = duration_seconds or w_dur
        meta_browse = browse_id or w_browse

        results = await asyncio.gather(
            _fetch_boidu_blyrics(client, video_id, meta_title, meta_artist, meta_dur),
            _fetch_lrclib(client, video_id, meta_title, meta_artist, meta_dur),
            asyncio.to_thread(_fetch_ytm_lyrics_sync, video_id, meta_browse),
            return_exceptions=True,
        )

    for res in results:
        if isinstance(res, PlayerLyricsResponse) and (res.lyrics or res.synced_lines):
            if res.source_key:
                candidates[res.source_key] = res

    _put_lyrics_cache(video_id, candidates)
    return candidates


async def get_rich_lyrics_for_video(
    video_id: str,
    browse_id: Optional[str] = None,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration_seconds: Optional[int] = None,
    preferred_source: Optional[str] = None,
) -> PlayerLyricsResponse:
    now = time.time()
    cached = _LYRICS_CACHE.get(video_id)
    candidates: Optional[Dict[str, PlayerLyricsResponse]] = None

    if cached is not None:
        ts, cached_map = cached
        ttl = LYRICS_CACHE_TTL_SECONDS if cached_map else NEGATIVE_LYRICS_CACHE_TTL_SECONDS
        if (now - ts) < ttl:
            _LYRICS_CACHE.move_to_end(video_id)
            candidates = dict(cached_map)

    if candidates is None:
        task = _LYRICS_IN_FLIGHT.get(video_id)
        if task is None:
            task = asyncio.create_task(
                _fetch_all_candidates(video_id, browse_id, title, artist, duration_seconds)
            )
            _LYRICS_IN_FLIGHT[video_id] = task
        try:
            candidates = await task
        finally:
            if _LYRICS_IN_FLIGHT.get(video_id) is task and task.done():
                _LYRICS_IN_FLIGHT.pop(video_id, None)

    if not candidates:
        return PlayerLyricsResponse(video_id=video_id, lyrics=None, has_timestamps=False, sync_type="none")

    ordered = sorted(candidates.values(), key=_candidate_rank, reverse=True)
    options = [
        PlayerLyricsSourceOption(
            key=c.source_key or "unknown",
            label=c.source or (c.source_key or "Lyrics"),
            sync_type=c.sync_type,
        )
        for c in ordered
        if c.source_key
    ]

    selected = candidates.get(preferred_source) if preferred_source else None
    if selected is None:
        selected = ordered[0]

    # Return transparently replaced auto-synced richsync if cached in SQLite
    if not preferred_source:
        def _read_db_cache() -> Optional[Tuple[List[Dict[str, Any]], Optional[str]]]:
            db = SessionLocal()
            try:
                return get_cached_synced_lines(db, video_id)
            finally:
                db.close()

        cached_auto = await asyncio.to_thread(_read_db_cache)
        if cached_auto is not None:
            synced_lines, lang = cached_auto
            return selected.model_copy(
                update={
                    "synced_lines": synced_lines,
                    "has_timestamps": True,
                    "has_word_sync": True,
                    "sync_type": "richsync",
                    "language": lang or selected.language,
                    "available_sources": options,
                    "auto_sync_status": "ready",
                }
            )

    needs_sync = (
        not preferred_source
        and selected.sync_type not in ("none", "richsync")
    )

    auto_sync_status = "idle"
    if needs_sync:
        community_hit = await asyncio.to_thread(fetch_community_synced_lines, video_id)
        if community_hit is not None:
            c_lines, c_lang = community_hit

            def _store_community_hit() -> None:
                db = SessionLocal()
                try:
                    save_cached_synced_lines(db, video_id, c_lines, c_lang or selected.language)
                finally:
                    db.close()

            await asyncio.to_thread(_store_community_hit)
            return selected.model_copy(
                update={
                    "synced_lines": c_lines,
                    "has_timestamps": True,
                    "has_word_sync": True,
                    "sync_type": "richsync",
                    "language": c_lang or selected.language,
                    "available_sources": options,
                    "auto_sync_status": "ready",
                }
            )

        plain_lines: List[str] = []
        if selected.synced_lines:
            plain_lines = [
                str(ln.get("text") or "").strip()
                for ln in selected.synced_lines
                if str(ln.get("text") or "").strip() and not ln.get("is_instrumental")
            ]
        elif selected.lyrics:
            plain_lines = [ln.strip() for ln in selected.lyrics.splitlines() if ln.strip()]

        if plain_lines:
            if is_syncing(video_id):
                auto_sync_status = "syncing"
            elif is_auto_sync_available():
                scheduled = schedule_auto_sync(
                    video_id=video_id,
                    lines=plain_lines,
                    baseline_lines=selected.synced_lines,
                    language=selected.language,
                )
                auto_sync_status = "syncing" if scheduled else "unavailable"
            else:
                auto_sync_status = "unavailable"

    return selected.model_copy(update={"available_sources": options, "auto_sync_status": auto_sync_status})


def _clean_romanization(text: str) -> str:
    if not text:
        return ""
    normalized = unicodedata.normalize("NFC", text)
    cleaned = re.sub(r"[ṁṃ](?=[pbmPBM])", "m", normalized)
    cleaned = re.sub(r"[ṁṃ]", "n", cleaned)
    nfkd = unicodedata.normalize("NFKD", cleaned)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def _extract_translate_segments(data: Any) -> Tuple[str, str, Optional[str]]:
    translated_chunks: List[str] = []
    roman_chunks: List[str] = []
    detected = data[2] if isinstance(data, list) and len(data) > 2 and isinstance(data[2], str) else None

    if isinstance(data, list) and data and isinstance(data[0], list):
        for seg in data[0]:
            if not isinstance(seg, list):
                continue
            if len(seg) > 0 and isinstance(seg[0], str):
                translated_chunks.append(seg[0])
            if len(seg) > 3 and isinstance(seg[3], str):
                roman_chunks.append(seg[3])

    return "".join(translated_chunks), _clean_romanization("".join(roman_chunks)), detected


async def _translate_single_line(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    text: str,
    target_lang: str,
    romanize: bool,
    source_lang: Optional[str],
) -> Tuple[str, str, Optional[str]]:
    clean = text.strip()
    if not clean:
        return "", "", None

    params: List[Tuple[str, str]] = [
        ("client", "gtx"),
        ("sl", source_lang or "auto"),
        ("tl", target_lang or "en"),
        ("dt", "t"),
    ]
    if romanize:
        params.append(("dt", "rm"))
    params.append(("q", clean))

    async with sem:
        resp = await client.get(GOOGLE_TRANSLATE_ENDPOINT, params=params)
        resp.raise_for_status()
        data = resp.json()

    tr, rm, detected = _extract_translate_segments(data)
    return tr.strip(), rm.strip(), detected


async def _translate_chunk(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    chunk: List[str],
    target_lang: str,
    romanize: bool,
    source_lang: Optional[str],
) -> Dict[str, Tuple[str, str, Optional[str]]]:
    if len(chunk) == 1:
        try:
            res = await _translate_single_line(client, sem, chunk[0], target_lang, romanize, source_lang)
            return {chunk[0]: res}
        except Exception:
            return {chunk[0]: (chunk[0], "", None)}

    joined = "\n".join(chunk)
    params: List[Tuple[str, str]] = [
        ("client", "gtx"),
        ("sl", source_lang or "auto"),
        ("tl", target_lang or "en"),
        ("dt", "t"),
    ]
    if romanize:
        params.append(("dt", "rm"))
    params.append(("q", joined))

    try:
        async with sem:
            resp = await client.get(GOOGLE_TRANSLATE_ENDPOINT, params=params)
            resp.raise_for_status()
            data = resp.json()

        raw_tr, raw_rm, detected = _extract_translate_segments(data)
        tr_lines = [part.strip() for part in raw_tr.split("\n")]
        rm_lines = [part.strip() for part in raw_rm.split("\n")] if raw_rm else []

        tr_ok = len(tr_lines) == len(chunk)
        rm_ok = (not romanize) or (not raw_rm) or (len(rm_lines) == len(chunk))
        if tr_ok and rm_ok:
            mapped: Dict[str, Tuple[str, str, Optional[str]]] = {}
            for idx, src in enumerate(chunk):
                rm_val = rm_lines[idx] if idx < len(rm_lines) else ""
                mapped[src] = (tr_lines[idx] or src, rm_val, detected)
            return mapped
    except Exception as e:
        logger.debug(f"Batched translation fallback triggered for {len(chunk)} lines: {e}")

    # Exact-count fallback for any chunk whose newline alignment drifted
    results = await asyncio.gather(
        *(_translate_single_line(client, sem, text, target_lang, romanize, source_lang) for text in chunk),
        return_exceptions=True,
    )
    fallback_map: Dict[str, Tuple[str, str, Optional[str]]] = {}
    for src, res in zip(chunk, results):
        fallback_map[src] = res if isinstance(res, tuple) else (src, "", None)
    return fallback_map


async def translate_lyrics_lines(
    lines: List[str],
    target_lang: str = "en",
    romanize: bool = False,
    source_lang: Optional[str] = None,
) -> Dict[str, Any]:
    trimmed = lines[:250]
    cache_key = (target_lang or "en", str(bool(romanize)), source_lang or "auto", *trimmed)
    cached = _TRANSLATE_CACHE.get(cache_key)
    if cached and (time.time() - cached[0]) < LYRICS_CACHE_TTL_SECONDS:
        _TRANSLATE_CACHE.move_to_end(cache_key)
        return cached[1]

    unique_lines = list(dict.fromkeys(line.strip() for line in trimmed if line and line.strip()))
    sem = asyncio.Semaphore(6)
    mapping: Dict[str, Tuple[str, str, Optional[str]]] = {}

    if unique_lines:
        # Pack unique lines into newline-delimited chunks under ~1500 chars / 20 lines
        chunks: List[List[str]] = []
        cur_chunk: List[str] = []
        cur_chars = 0
        for text in unique_lines:
            cost = len(text) + 1
            if cur_chunk and (len(cur_chunk) >= 20 or cur_chars + cost > 1400):
                chunks.append(cur_chunk)
                cur_chunk = []
                cur_chars = 0
            cur_chunk.append(text)
            cur_chars += cost
        if cur_chunk:
            chunks.append(cur_chunk)

        client = _get_lyrics_http_client()
        chunk_maps = await asyncio.gather(
            *(_translate_chunk(client, sem, ch, target_lang, romanize, source_lang) for ch in chunks),
            return_exceptions=True,
        )
        for ch_map in chunk_maps:
            if isinstance(ch_map, dict):
                mapping.update(ch_map)

    translations: List[str] = []
    romanizations: List[str] = []
    detected_lang: Optional[str] = None

    for line in trimmed:
        key = line.strip()
        if not key:
            translations.append("")
            romanizations.append("")
            continue
        tr, rm, det = mapping.get(key, (key, "", None))
        translations.append(tr)
        romanizations.append(rm)
        if det and not detected_lang:
            detected_lang = det

    payload = {
        "target_lang": target_lang or "en",
        "detected_source_lang": detected_lang,
        "translations": translations,
        "romanizations": romanizations,
    }
    _put_translate_cache(cache_key, payload)
    return payload
