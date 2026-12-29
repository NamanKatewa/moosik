#!/usr/bin/env python3
"""Realistic end-to-end benchmark for moosik's playback loading flow.

Mirrors PlayerContext.tsx + CustomVideoPlayer.tsx concurrency against a running
moosik backend:
  1. Single song start (audio stream TTFB / 64 KB / 256 KB / 512 KB / 2 MB)
     alongside lyrics, music-video lookup, watch queue, artwork, and prefetch.
  2. Current song official music video lookup, prefetch, offset (video mode),
     and video stream TTFB / 256 KB / 512 KB / 1 MB / 2 MB.
  3. Next song preloading (artwork, audio prefetch, lyrics, animated artwork,
     music-video lookup) and simulated track switch to Track B (audio + video).

Usage examples:
  backend\\.venv\\Scripts\\python.exe backend\\scripts\\bench_playback_flow.py
  backend\\.venv\\Scripts\\python.exe backend\\scripts\\bench_playback_flow.py --mode video
  backend\\.venv\\Scripts\\python.exe backend\\scripts\\bench_playback_flow.py --tracks idA,idB,idC --out bench_baseline.json
  backend\\.venv\\Scripts\\python.exe backend\\scripts\\bench_playback_flow.py --tracks idA,idB,idC --compare-json bench_baseline.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx


@dataclass
class TrackRef:
    video_id: str
    title: str = "Unknown"
    artist: str = "Unknown"
    album: Optional[str] = None
    duration_seconds: Optional[int] = None
    artwork_url: Optional[str] = None


@dataclass
class StreamTiming:
    label: str
    url: str
    status: int = 0
    error: Optional[str] = None
    content_type: Optional[str] = None
    content_length: Optional[int] = None
    video_quality_header: Optional[str] = None
    bytes_read: int = 0
    ttfb_ms: Optional[float] = None
    milestones_ms: Dict[str, float] = field(default_factory=dict)
    total_ms: Optional[float] = None


@dataclass
class CallTiming:
    label: str
    status: int = 0
    error: Optional[str] = None
    elapsed_ms: Optional[float] = None
    extra: Dict[str, Any] = field(default_factory=dict)


def _ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000.0, 1)


def _fmt_ms(val: Optional[float]) -> str:
    if val is None:
        return "-"
    if val >= 1000:
        return f"{val / 1000:.2f}s ({val:.0f}ms)"
    return f"{val:.0f}ms"


async def _measure_stream(
    client: httpx.AsyncClient,
    label: str,
    url: str,
    milestones_kb: List[int],
    max_bytes: int,
    range_header: str = "bytes=0-",
    timeout_s: float = 45.0,
) -> StreamTiming:
    result = StreamTiming(label=label, url=url)
    targets = [(kb * 1024, f"{kb}KB") for kb in sorted(milestones_kb)]
    t0 = time.perf_counter()
    try:
        async with client.stream(
            "GET",
            url,
            headers={"Range": range_header},
            timeout=httpx.Timeout(timeout_s, connect=10.0, read=timeout_s),
        ) as resp:
            result.status = resp.status_code
            result.content_type = resp.headers.get("content-type")
            cl = resp.headers.get("content-length")
            if cl and cl.isdigit():
                result.content_length = int(cl)
            result.video_quality_header = resp.headers.get("x-video-quality")
            result.ttfb_ms = _ms(t0)

            if resp.status_code >= 400:
                body = await resp.aread()
                result.error = body.decode("utf-8", errors="replace")[:200]
                result.total_ms = _ms(t0)
                return result

            next_idx = 0
            async for chunk in resp.aiter_bytes(chunk_size=65536):
                if not chunk:
                    continue
                if result.bytes_read == 0:
                    # First actual payload byte (separate from header TTFB if StreamingResponse flushes headers early)
                    result.milestones_ms["first_byte"] = _ms(t0)
                result.bytes_read += len(chunk)
                while next_idx < len(targets) and result.bytes_read >= targets[next_idx][0]:
                    result.milestones_ms[targets[next_idx][1]] = _ms(t0)
                    next_idx += 1
                if result.bytes_read >= max_bytes:
                    break
            result.total_ms = _ms(t0)
    except Exception as exc:
        result.error = f"{type(exc).__name__}: {exc}"
        result.total_ms = _ms(t0)
    return result


async def _measure_json(
    client: httpx.AsyncClient,
    label: str,
    method: str,
    url: str,
    *,
    params: Optional[Dict[str, Any]] = None,
    json_body: Optional[Dict[str, Any]] = None,
    timeout_s: float = 30.0,
) -> tuple[CallTiming, Any]:
    timing = CallTiming(label=label)
    t0 = time.perf_counter()
    data: Any = None
    try:
        resp = await client.request(
            method,
            url,
            params=params,
            json=json_body,
            timeout=httpx.Timeout(timeout_s, connect=10.0, read=timeout_s),
        )
        timing.status = resp.status_code
        timing.elapsed_ms = _ms(t0)
        if resp.status_code >= 400:
            timing.error = resp.text[:200]
        else:
            try:
                data = resp.json()
            except Exception:
                data = None
    except Exception as exc:
        timing.elapsed_ms = _ms(t0)
        timing.error = f"{type(exc).__name__}: {exc}"
    return timing, data


async def _measure_bytes(
    client: httpx.AsyncClient,
    label: str,
    url: str,
    params: Optional[Dict[str, Any]] = None,
    timeout_s: float = 15.0,
) -> CallTiming:
    timing = CallTiming(label=label)
    t0 = time.perf_counter()
    try:
        resp = await client.get(url, params=params, timeout=timeout_s)
        timing.status = resp.status_code
        timing.elapsed_ms = _ms(t0)
        timing.extra["bytes"] = len(resp.content)
        if resp.status_code >= 400:
            timing.error = resp.text[:160]
    except Exception as exc:
        timing.elapsed_ms = _ms(t0)
        timing.error = f"{type(exc).__name__}: {exc}"
    return timing


async def _resolve_track_ref(
    client: httpx.AsyncClient,
    base_url: str,
    vid: str,
    home_map: Dict[str, Dict[str, Any]],
) -> TrackRef:
    item = home_map.get(vid)
    if not item:
        try:
            resp = await client.get(f"{base_url}/api/player/watch/{vid}", params={"limit": 2}, timeout=15.0)
            if resp.status_code == 200:
                tracks = resp.json().get("tracks") or []
                item = next((t for t in tracks if t.get("video_id") == vid), None) or (tracks[0] if tracks else None)
        except Exception:
            item = None
    if item:
        return TrackRef(
            video_id=vid,
            title=item.get("title") or vid,
            artist=item.get("artist") or "",
            album=item.get("album"),
            duration_seconds=item.get("duration_seconds"),
            artwork_url=item.get("artwork_url"),
        )
    return TrackRef(video_id=vid, title=vid, artist="")


async def _load_tracks(
    client: httpx.AsyncClient,
    base_url: str,
    explicit_ids: Optional[List[str]],
    offset: int,
) -> List[TrackRef]:
    home_picks: List[Dict[str, Any]] = []
    try:
        resp = await client.get(f"{base_url}/api/player/home", params={"fast": "true"}, timeout=20.0)
        resp.raise_for_status()
        home_picks = resp.json().get("quick_picks") or []
    except Exception:
        if not explicit_ids:
            raise

    if explicit_ids:
        home_map = {item["video_id"]: item for item in home_picks if item.get("video_id")}
        return await asyncio.gather(
            *[_resolve_track_ref(client, base_url, vid.strip(), home_map) for vid in explicit_ids if vid.strip()]
        )

    tracks: List[TrackRef] = []
    seen = set()
    for item in home_picks[offset:]:
        vid = item.get("video_id")
        if not vid or vid in seen:
            continue
        seen.add(vid)
        tracks.append(
            TrackRef(
                video_id=vid,
                title=item.get("title") or vid,
                artist=item.get("artist") or "",
                album=item.get("album"),
                duration_seconds=item.get("duration_seconds"),
                artwork_url=item.get("artwork_url"),
            )
        )
        if len(tracks) >= 3:
            break
    if len(tracks) < 2:
        raise RuntimeError(f"Need at least 2 tracks from /api/player/home (got {len(tracks)})")
    return tracks


async def run_benchmark(args: argparse.Namespace) -> Dict[str, Any]:
    base_url = args.base_url.rstrip("/")
    explicit_ids = [s for s in (args.tracks or "").split(",") if s.strip()] or None

    async with httpx.AsyncClient(
        limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        follow_redirects=True,
    ) as client:
        tracks = await _load_tracks(client, base_url, explicit_ids, args.offset)
        track_a = tracks[0]
        track_b = tracks[1]
        track_c = tracks[2] if len(tracks) > 2 else None

        print(f"Target: {base_url} | mode={args.mode} | quality={args.quality}p | preload_wait={args.preload_wait}s")
        print(f"  Track A (current): {track_a.video_id} — {track_a.title} ({track_a.artist})")
        print(f"  Track B (next):    {track_b.video_id} — {track_b.title} ({track_b.artist})")
        if track_c:
            print(f"  Track C (queue+2): {track_c.video_id} — {track_c.title} ({track_c.artist})")
        print()

        calls: Dict[str, CallTiming] = {}
        streams: Dict[str, StreamTiming] = {}

        # Optional: warm-free note — we record wall-clock start of the simulated user click on Track A.
        flow_t0 = time.perf_counter()

        # --- Phase 1: User clicks Track A (mirrors PlayerContext.tsx mount effects) ---
        # In song mode with --priority=deferred (current PlayerContext.tsx),
        # lyrics_A and music_video_A wait until audio_A finishes initial buffering.
        defer_meta = args.mode == "song" and args.priority == "deferred"
        p1_tasks: List[asyncio.Task[Any]] = []
        audio_a_task: Optional[asyncio.Task[Any]] = None
        mv_a_task: Optional[asyncio.Task[Any]] = None
        lyrics_a_task: Optional[asyncio.Task[Any]] = None

        async def _do_prefetch_a() -> None:
            t, _ = await _measure_json(
                client,
                "prefetch_A",
                "POST",
                f"{base_url}/api/player/prefetch",
                json_body={"video_ids": [track_a.video_id], "video_video_ids": [], "video_quality": args.quality},
            )
            calls[t.label] = t

        async def _do_stream_a() -> None:
            s = await _measure_stream(
                client,
                "audio_A",
                f"{base_url}/api/player/stream/{track_a.video_id}",
                milestones_kb=[64, 256, 512, 1024, 2048],
                max_bytes=2 * 1024 * 1024,
            )
            streams[s.label] = s

        async def _do_lyrics_a() -> None:
            params: Dict[str, Any] = {"title": track_a.title, "artist": track_a.artist}
            if track_a.duration_seconds:
                params["duration"] = track_a.duration_seconds
            t, data = await _measure_json(
                client, "lyrics_A", "GET", f"{base_url}/api/player/lyrics/{track_a.video_id}", params=params
            )
            if isinstance(data, dict):
                t.extra["sync_type"] = data.get("sync_type")
                t.extra["source"] = data.get("source")
                t.extra["auto_sync_status"] = data.get("auto_sync_status")
            calls[t.label] = t

        mv_a_data: Dict[str, Any] = {}

        async def _do_mv_a() -> None:
            nonlocal mv_a_data
            params: Dict[str, Any] = {"title": track_a.title, "artist": track_a.artist}
            if track_a.duration_seconds:
                params["duration"] = track_a.duration_seconds
            t, data = await _measure_json(
                client, "music_video_A", "GET", f"{base_url}/api/player/music-video/{track_a.video_id}", params=params
            )
            if isinstance(data, dict):
                mv_a_data = data
                t.extra["available"] = data.get("available")
                t.extra["music_video_id"] = data.get("music_video_id")
            calls[t.label] = t

        async def _do_watch_a() -> None:
            t, data = await _measure_json(
                client, "watch_A", "GET", f"{base_url}/api/player/watch/{track_a.video_id}", params={"limit": 24}
            )
            if isinstance(data, dict):
                t.extra["tracks"] = len(data.get("tracks") or [])
            calls[t.label] = t

        async def _do_artwork_a() -> None:
            if not track_a.artwork_url:
                return
            t = await _measure_bytes(
                client, "artwork_A", f"{base_url}/api/player/artwork", params={"url": track_a.artwork_url}
            )
            calls[t.label] = t

        audio_a_task = asyncio.create_task(_do_stream_a())
        p1_tasks.extend([
            asyncio.create_task(_do_prefetch_a()),
            audio_a_task,
            asyncio.create_task(_do_watch_a()),
            asyncio.create_task(_do_artwork_a()),
        ])

        if defer_meta:
            # Mirror PlayerContext.tsx: yield to audio_A, capped at 1.5s so slow/403 streams don't stall metadata.
            await asyncio.wait({audio_a_task}, timeout=1.5)
            lyrics_a_task = asyncio.create_task(_do_lyrics_a())
            mv_a_task = asyncio.create_task(_do_mv_a())
            p1_tasks.extend([lyrics_a_task, mv_a_task])
        else:
            lyrics_a_task = asyncio.create_task(_do_lyrics_a())
            mv_a_task = asyncio.create_task(_do_mv_a())
            p1_tasks.extend([lyrics_a_task, mv_a_task])

        # Wait for Track A's music-video lookup so we can kick off video prefetch like PlayerContext.tsx:1303
        await mv_a_task
        mv_a_id = mv_a_data.get("music_video_id") if mv_a_data.get("available") else None

        video_a_task: Optional[asyncio.Task[Any]] = None
        offset_a_task: Optional[asyncio.Task[Any]] = None

        async def _do_video_prefetch_a() -> None:
            if not mv_a_id:
                return
            t, _ = await _measure_json(
                client,
                "prefetch_video_A",
                "POST",
                f"{base_url}/api/player/prefetch",
                json_body={"video_ids": [], "video_video_ids": [mv_a_id], "video_quality": args.quality},
            )
            calls[t.label] = t

        async def _do_video_stream_a() -> None:
            if not mv_a_id:
                return
            s = await _measure_stream(
                client,
                "video_A",
                f"{base_url}/api/player/video/{mv_a_id}?quality={args.quality}",
                milestones_kb=[256, 512, 1024, 2048],
                max_bytes=2 * 1024 * 1024,
            )
            streams[s.label] = s

        async def _do_offset_a() -> None:
            if not mv_a_id or mv_a_id == track_a.video_id:
                return
            params: Dict[str, Any] = {"music_video_id": mv_a_id}
            if track_a.duration_seconds:
                params["duration"] = track_a.duration_seconds
            if mv_a_data.get("duration_seconds"):
                params["mv_duration"] = mv_a_data["duration_seconds"]
            t, data = await _measure_json(
                client,
                "mv_offset_A",
                "GET",
                f"{base_url}/api/player/music-video/{track_a.video_id}/offset",
                params=params,
                timeout_s=45.0,
            )
            if isinstance(data, dict):
                t.extra["detected"] = data.get("detected")
                t.extra["offset_ms"] = data.get("offset_ms")
            calls[t.label] = t

        # Mirror PlayerContext.tsx: eager video prefetch as soon as MV id is known
        eager_tasks: List[asyncio.Task[Any]] = []
        if mv_a_id:
            eager_tasks.append(asyncio.create_task(_do_video_prefetch_a()))
            if args.mode == "video":
                video_a_task = asyncio.create_task(_do_video_stream_a())
                offset_a_task = asyncio.create_task(_do_offset_a())

        # Wait for Phase 1 core (audio, lyrics, mv, watch, artwork) just like PlayerContext.tsx's currentTrackReady gate
        await asyncio.gather(*p1_tasks, return_exceptions=True)
        phase1_settled_ms = _ms(flow_t0)

        # Also measure animated_artwork_A and related_A (fired once isBuffering is false)
        anim_a_task = asyncio.create_task(
            _measure_json(
                client,
                "animated_artwork_A",
                "GET",
                f"{base_url}/api/player/animated-artwork/{track_a.video_id}",
                params={
                    "title": track_a.title,
                    "artist": track_a.artist,
                    **({"album": track_a.album} if track_a.album else {}),
                    **({"duration": track_a.duration_seconds} if track_a.duration_seconds else {}),
                },
            )
        )
        related_a_task = asyncio.create_task(
            _measure_json(
                client, "related_A", "GET", f"{base_url}/api/player/related/{track_a.video_id}"
            )
        )

        # --- Phase 2: Next song preloading (after 120ms settle timer in PlayerContext.tsx) ---
        await asyncio.sleep(0.12)
        next_ids = [track_b.video_id] + ([track_c.video_id] if track_c else [])
        mv_b_data: Dict[str, Any] = {}

        async def _do_prefetch_next() -> None:
            t, _ = await _measure_json(
                client,
                "prefetch_next_BC",
                "POST",
                f"{base_url}/api/player/prefetch",
                json_body={"video_ids": next_ids, "video_video_ids": [], "video_quality": args.quality},
            )
            calls[t.label] = t

        async def _do_artwork_b() -> None:
            if not track_b.artwork_url:
                return
            t = await _measure_bytes(
                client, "artwork_B", f"{base_url}/api/player/artwork", params={"url": track_b.artwork_url}
            )
            calls[t.label] = t

        async def _do_lyrics_b() -> None:
            params: Dict[str, Any] = {"title": track_b.title, "artist": track_b.artist}
            if track_b.duration_seconds:
                params["duration"] = track_b.duration_seconds
            t, _ = await _measure_json(
                client, "lyrics_B", "GET", f"{base_url}/api/player/lyrics/{track_b.video_id}", params=params
            )
            calls[t.label] = t

        async def _do_anim_b() -> None:
            params: Dict[str, Any] = {"title": track_b.title, "artist": track_b.artist}
            if track_b.album:
                params["album"] = track_b.album
            if track_b.duration_seconds:
                params["duration"] = track_b.duration_seconds
            t, _ = await _measure_json(
                client, "animated_artwork_B", "GET", f"{base_url}/api/player/animated-artwork/{track_b.video_id}", params=params
            )
            calls[t.label] = t

        async def _do_mv_b() -> None:
            nonlocal mv_b_data
            params: Dict[str, Any] = {"title": track_b.title, "artist": track_b.artist}
            if track_b.duration_seconds:
                params["duration"] = track_b.duration_seconds
            t, data = await _measure_json(
                client, "music_video_B", "GET", f"{base_url}/api/player/music-video/{track_b.video_id}", params=params
            )
            if isinstance(data, dict):
                mv_b_data = data
                t.extra["available"] = data.get("available")
                t.extra["music_video_id"] = data.get("music_video_id")
            calls[t.label] = t

        p2_tasks = [
            asyncio.create_task(_do_prefetch_next()),
            asyncio.create_task(_do_artwork_b()),
            asyncio.create_task(_do_lyrics_b()),
            asyncio.create_task(_do_anim_b()),
            asyncio.create_task(_do_mv_b()),
        ]

        # --- Phase 3: In song mode, mount current song video stream after brief art wait ---
        if args.mode == "song" and mv_a_id and video_a_task is None:
            video_a_task = asyncio.create_task(_do_video_stream_a())

        # Wait for Track A post-buffer metadata + Phase 2 metadata + video A stream
        anim_a_res, related_a_res = await asyncio.gather(anim_a_task, related_a_task)
        calls["animated_artwork_A"] = anim_a_res[0]
        calls["related_A"] = related_a_res[0]

        await asyncio.gather(*eager_tasks, *p2_tasks, return_exceptions=True)
        if video_a_task is not None:
            await video_a_task
        if offset_a_task is not None:
            await offset_a_task

        mv_b_id = mv_b_data.get("music_video_id") if mv_b_data.get("available") else None
        if args.mode == "video" and mv_b_id:
            t_vp_b, _ = await _measure_json(
                client,
                "prefetch_video_B",
                "POST",
                f"{base_url}/api/player/prefetch",
                json_body={
                    "video_ids": list(dict.fromkeys([track_b.video_id, mv_b_id])),
                    "video_video_ids": [mv_b_id],
                    "video_quality": args.quality,
                },
            )
            calls[t_vp_b.label] = t_vp_b

        # Let background prefetch worker make progress for the configured wait window
        if args.preload_wait > 0:
            await asyncio.sleep(args.preload_wait)

        # --- Phase 4: Simulated track switch to Track B (user hits Next) ---
        switch_tasks = [
            _measure_stream(
                client,
                "audio_B_switch",
                f"{base_url}/api/player/stream/{track_b.video_id}",
                milestones_kb=[64, 256, 512, 1024],
                max_bytes=1 * 1024 * 1024,
            )
        ]
        if mv_b_id:
            switch_tasks.append(
                _measure_stream(
                    client,
                    "video_B_switch",
                    f"{base_url}/api/player/video/{mv_b_id}?quality={args.quality}",
                    milestones_kb=[256, 512, 1024],
                    max_bytes=1 * 1024 * 1024,
                )
            )
        switch_results = await asyncio.gather(*switch_tasks, return_exceptions=False)
        for s in switch_results:
            streams[s.label] = s

        total_flow_ms = _ms(flow_t0)

        # Key headline metrics for quick comparison
        summary = {
            "audio_A_first_byte_ms": streams.get("audio_A", StreamTiming("", "")).milestones_ms.get("first_byte"),
            "audio_A_256KB_ms": streams.get("audio_A", StreamTiming("", "")).milestones_ms.get("256KB"),
            "audio_A_512KB_ms": streams.get("audio_A", StreamTiming("", "")).milestones_ms.get("512KB"),
            "audio_A_2MB_ms": streams.get("audio_A", StreamTiming("", "")).milestones_ms.get("2048KB"),
            "lyrics_A_ms": calls.get("lyrics_A", CallTiming("")).elapsed_ms,
            "music_video_A_ms": calls.get("music_video_A", CallTiming("")).elapsed_ms,
            "watch_A_ms": calls.get("watch_A", CallTiming("")).elapsed_ms,
            "artwork_A_ms": calls.get("artwork_A", CallTiming("")).elapsed_ms,
            "mv_offset_A_ms": calls.get("mv_offset_A", CallTiming("")).elapsed_ms,
            "video_A_first_byte_ms": streams.get("video_A", StreamTiming("", "")).milestones_ms.get("first_byte"),
            "video_A_512KB_ms": streams.get("video_A", StreamTiming("", "")).milestones_ms.get("512KB"),
            "video_A_2MB_ms": streams.get("video_A", StreamTiming("", "")).milestones_ms.get("2048KB"),
            "phase1_settled_ms": phase1_settled_ms,
            "audio_B_switch_256KB_ms": streams.get("audio_B_switch", StreamTiming("", "")).milestones_ms.get("256KB"),
            "video_B_switch_512KB_ms": streams.get("video_B_switch", StreamTiming("", "")).milestones_ms.get("512KB"),
            "total_flow_ms": total_flow_ms,
        }

        return {
            "meta": {
                "base_url": base_url,
                "mode": args.mode,
                "quality": args.quality,
                "preload_wait_s": args.preload_wait,
                "tracks": [asdict(t) for t in tracks],
                "mv_a_id": mv_a_id,
                "mv_b_id": mv_b_id,
            },
            "summary": summary,
            "streams": {k: asdict(v) for k, v in streams.items()},
            "calls": {k: asdict(v) for k, v in calls.items()},
        }


def print_report(report: Dict[str, Any], compare: Optional[Dict[str, Any]] = None) -> None:
    print("=== Streams ===")
    for name, s in report["streams"].items():
        status = s["status"]
        err = f" ERROR: {s['error']}" if s.get("error") else ""
        q = f" q={s['video_quality_header']}" if s.get("video_quality_header") else ""
        ct = s.get("content_type") or ""
        milestones = "  ".join(f"{k}={_fmt_ms(v)}" for k, v in s.get("milestones_ms", {}).items())
        print(f"  {name:16s} [{status}]{q} {ct:18s} ttfb={_fmt_ms(s['ttfb_ms'])}  {milestones}{err}")

    print("\n=== API Calls ===")
    for name, c in sorted(report["calls"].items()):
        extra = ""
        if c.get("extra"):
            extra = "  " + " ".join(f"{k}={v}" for k, v in c["extra"].items())
        err = f" ERROR: {c['error']}" if c.get("error") else ""
        print(f"  {name:20s} [{c['status']}] {_fmt_ms(c['elapsed_ms'])}{extra}{err}")

    print("\n=== Summary ===")
    summary = report["summary"]
    prev_summary = compare.get("summary", {}) if compare else {}
    for k, v in summary.items():
        if v is None and k not in prev_summary:
            continue
        line = f"  {k:26s} {_fmt_ms(v)}"
        if compare and k in prev_summary and prev_summary[k] is not None and v is not None:
            pv = prev_summary[k]
            delta = v - pv
            pct = (delta / pv * 100.0) if pv > 0 else 0.0
            sign = "+" if delta >= 0 else ""
            line += f"   (was {_fmt_ms(pv)}, {sign}{delta:.0f}ms / {sign}{pct:.1f}%)"
        print(line)


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark moosik song/video/next-track loading flow")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="Backend base URL")
    parser.add_argument("--mode", choices=["song", "video"], default="song", help="Playback mode to simulate")
    parser.add_argument("--priority", choices=["deferred", "eager"], default="deferred", help="Match deferred (new) or eager (old) PlayerContext metadata loading")
    parser.add_argument("--quality", type=int, default=1080, help="Video quality to request (360/480/720/1080)")
    parser.add_argument("--tracks", help="Comma-separated video IDs (trackA,trackB[,trackC])")
    parser.add_argument("--offset", type=int, default=0, help="Offset into /api/player/home quick_picks")
    parser.add_argument("--preload-wait", type=float, default=1.5, help="Seconds to wait after Phase 2 before switching to Track B")
    parser.add_argument("--out", help="Write JSON report to this path")
    parser.add_argument("--compare-json", help="Compare results against a previous JSON report")
    args = parser.parse_args()

    report = asyncio.run(run_benchmark(args))

    compare = None
    if args.compare_json:
        compare = json.loads(Path(args.compare_json).read_text(encoding="utf-8"))

    print_report(report, compare)

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"\nSaved report to {out_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
