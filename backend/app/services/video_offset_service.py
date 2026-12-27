import asyncio
import logging
import math
import os
import subprocess
import sys
import tempfile
import time
from array import array
from collections import OrderedDict
from typing import Dict, List, Optional, Tuple

import httpx

from .lyrics_sync_service import _resolve_ffmpeg_bin
from .ytm_player import resolve_stream_info

logger = logging.getLogger("moosik.video_offset")

_RANGE_CHUNK_BYTES = 2 * 1024 * 1024  # 2 MB bounded chunks bypass googlevideo open-ended pacing
_MAX_AUDIO_BYTES = 24 * 1024 * 1024  # 24 MB safety cap per stream

SAMPLE_RATE = 4000
HOP_SAMPLES = 40  # 10 ms per frame at 4 kHz
FRAME_HZ = SAMPLE_RATE // HOP_SAMPLES  # 100 Hz
COARSE_FACTOR = 10  # 100 ms per coarse frame
COARSE_HZ = FRAME_HZ // COARSE_FACTOR  # 10 Hz

# Full-track decode cap (10 minutes covers virtually all music videos).
MAX_DECODE_SEC = 600.0
DURATION_SLACK_SEC = 4.0

# Piecewise DP chunking parameters (in coarse 100 ms frames).
CHUNK_SEC = 8.0
CHUNK_STRIDE_SEC = 4.0
DP_STEP_FRAMES = 5  # 0.5 s offset grid for Viterbi states
JUMP_FORWARD_PENALTY = 0.75  # skit / pause inserted inside MV
JUMP_BACKWARD_PENALTY = 0.95  # verse cut inside MV
DRIFT_SMALL_PENALTY = 0.25  # resist creeping drift across quiet bridges / skits

CACHE_HIT_TTL_SEC = 6 * 3600
CACHE_MISS_TTL_SEC = 300
MAX_CACHE_ITEMS = 256

_OFFSET_CACHE: "OrderedDict[Tuple[str, str], Tuple[float, Dict[str, object]]]" = OrderedDict()
_OFFSET_LOCKS: Dict[Tuple[str, str], asyncio.Lock] = {}


def _format_ffmpeg_headers(headers: Optional[Dict[str, str]]) -> Optional[str]:
    if not headers:
        return None
    lines = []
    for k, v in headers.items():
        if not k or v is None:
            continue
        lines.append(f"{k}: {v}")
    if not lines:
        return None
    return "\r\n".join(lines) + "\r\n"


def _parse_total_size(content_range: Optional[str]) -> Optional[int]:
    if not content_range or "/" not in content_range:
        return None
    total_s = content_range.rsplit("/", 1)[-1].strip()
    if total_s == "*":
        return None
    try:
        return int(total_s)
    except ValueError:
        return None


def _download_chunked_audio_sync(
    url: str,
    headers: Optional[Dict[str, str]],
    timeout_sec: float = 15.0,
) -> str:
    """Download an audio stream via bounded 2 MB Range requests into a temp file.
    Bypasses YouTube/googlevideo open-ended HTTP pacing that makes `ffmpeg -i <url>` time out.
    """
    base_headers: Dict[str, str] = {"Accept-Encoding": "identity"}
    if headers:
        for k, v in headers.items():
            kl = k.lower()
            if kl in ("accept-encoding", "range", "sec-fetch-mode", "accept", "accept-language"):
                continue
            if k and v is not None:
                base_headers[k] = v

    fd, tmp_path = tempfile.mkstemp(prefix="moosik_off_", suffix=".media")
    try:
        total_size: Optional[int] = None
        pos = 0
        with os.fdopen(fd, "wb") as out, httpx.Client(
            timeout=httpx.Timeout(timeout_sec, connect=6.0),
            follow_redirects=True,
        ) as client:
            while pos < _MAX_AUDIO_BYTES:
                end = pos + _RANGE_CHUNK_BYTES - 1
                if total_size is not None:
                    end = min(end, total_size - 1)
                req_headers = {"Accept-Encoding": "identity", "Range": f"bytes={pos}-{end}"}
                resp = client.get(url, headers=req_headers)
                if resp.status_code in (403, 410):
                    fallback_headers = dict(base_headers)
                    fallback_headers["Range"] = f"bytes={pos}-{end}"
                    resp = client.get(url, headers=fallback_headers)
                if resp.status_code not in (200, 206):
                    raise RuntimeError(f"audio download failed: HTTP {resp.status_code}")

                chunk = resp.content
                if not chunk:
                    break
                out.write(chunk)
                pos += len(chunk)

                if resp.status_code == 200:
                    break
                if total_size is None:
                    total_size = _parse_total_size(resp.headers.get("content-range"))
                if total_size is not None and pos >= total_size:
                    break
                if len(chunk) < (end - (pos - len(chunk)) + 1):
                    break
        return tmp_path
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _decode_pcm_segment(
    source_path_or_url: str,
    headers: Optional[Dict[str, str]],
    start_sec: float,
    duration_sec: float,
    timeout_sec: float = 20.0,
) -> bytes:
    ffmpeg_bin = _resolve_ffmpeg_bin()
    is_remote = source_path_or_url.startswith(("http://", "https://"))
    cmd: List[str] = [
        ffmpeg_bin,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
    ]
    if is_remote:
        cmd.extend(["-analyzeduration", "0", "-probesize", "65536"])
        header_str = _format_ffmpeg_headers(headers)
        if header_str:
            cmd.extend(["-headers", header_str])
    if start_sec > 0:
        cmd.extend(["-ss", f"{start_sec:.3f}"])
    cmd.extend([
        "-t",
        f"{duration_sec:.3f}",
        "-i",
        source_path_or_url,
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(SAMPLE_RATE),
        "-f",
        "s16le",
        "pipe:1",
    ])

    kwargs: Dict[str, object] = {
        "capture_output": True,
        "timeout": timeout_sec,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)

    proc = subprocess.run(cmd, **kwargs)
    if proc.returncode != 0 and not proc.stdout:
        stderr = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()
        raise RuntimeError(f"ffmpeg decode failed: {stderr[:240]}")
    return proc.stdout


def extract_envelopes(pcm_bytes: bytes) -> Tuple[List[float], List[float]]:
    """
    Compute 100 Hz (log_rms, onset) envelopes from mono 4 kHz s16le PCM.
    log_rms captures macro energy (silence/skit/intro/outro drops), while onset
    captures sharp note/drum transients invariant to loudness and EQ differences.
    """
    usable = len(pcm_bytes) - (len(pcm_bytes) % 2)
    if usable < HOP_SAMPLES * 2 * 2:
        return [], []

    samples = array("h")
    samples.frombytes(pcm_bytes[:usable])
    if sys.byteorder != "little":
        samples.byteswap()

    num_frames = len(samples) // HOP_SAMPLES
    log_rms: List[float] = []
    inv_scale = 1.0 / 32768.0
    for f in range(num_frames):
        base = f * HOP_SAMPLES
        acc = 0.0
        for j in range(HOP_SAMPLES):
            s = samples[base + j] * inv_scale
            acc += s * s
        rms = math.sqrt(acc / HOP_SAMPLES)
        log_rms.append(math.log1p(rms * 100.0))

    if len(log_rms) < 3:
        return [], []

    onset: List[float] = [0.0] * len(log_rms)
    for i in range(1, len(log_rms)):
        diff = log_rms[i] - log_rms[i - 1]
        onset[i] = diff if diff > 0.0 else 0.0
    return log_rms, onset


def _downsample_max(env: List[float], factor: int) -> List[float]:
    n = len(env) // factor
    out = [0.0] * n
    for i in range(n):
        base = i * factor
        m = 0.0
        for j in range(factor):
            v = env[base + j]
            if v > m:
                m = v
        out[i] = m
    return out


def _downsample_mean(env: List[float], factor: int) -> List[float]:
    n = len(env) // factor
    out = [0.0] * n
    inv = 1.0 / factor
    for i in range(n):
        base = i * factor
        s = 0.0
        for j in range(factor):
            s += env[base + j]
        out[i] = s * inv
    return out


def _pearson_slice(
    song: List[float],
    s_start: int,
    mv: List[float],
    m_start: int,
    n: int,
) -> float:
    if n < 15 or s_start < 0 or m_start < 0 or s_start + n > len(song) or m_start + n > len(mv):
        return 0.0

    s_sum = 0.0
    m_sum = 0.0
    for i in range(n):
        s_sum += song[s_start + i]
        m_sum += mv[m_start + i]
    s_mean = s_sum / n
    m_mean = m_sum / n

    num = 0.0
    s_var = 0.0
    m_var = 0.0
    for i in range(n):
        sv = song[s_start + i] - s_mean
        mv_v = mv[m_start + i] - m_mean
        num += sv * mv_v
        s_var += sv * sv
        m_var += mv_v * mv_v

    if s_var <= 1e-9 or m_var <= 1e-9:
        return 0.0
    return num / math.sqrt(s_var * m_var)


def _refine_segment_offset_ms(
    song_rms: List[float],
    song_onset: List[float],
    mv_rms: List[float],
    mv_onset: List[float],
    song_start_f: int,
    song_end_f: int,
    approx_lag_f: int,
    min_lag_f: int,
    max_lag_f: int,
) -> Tuple[int, float]:
    """Fine 100 Hz (10 ms) alignment within ±1.0 s around approx_lag_f for one segment."""
    seg_len = song_end_f - song_start_f
    if seg_len < 4 * FRAME_HZ:
        return int(round((approx_lag_f / FRAME_HZ) * 1000.0)), 0.0

    # Use up to 45 s from the middle of the segment for crisp, fast 10 ms alignment
    win_len = min(seg_len, 45 * FRAME_HZ)
    win_s_start = song_start_f + (seg_len - win_len) // 2

    lo = max(min_lag_f, approx_lag_f - 2 * FRAME_HZ)
    hi = min(max_lag_f, approx_lag_f + 2 * FRAME_HZ)

    best_score = -1.0
    best_lag = approx_lag_f
    scores: Dict[int, float] = {}

    for lag in range(lo, hi + 1):
        m_start = win_s_start + lag
        if m_start < 0 or m_start + win_len > len(mv_onset):
            continue
        on_s = _pearson_slice(song_onset, win_s_start, mv_onset, m_start, win_len)
        rms_s = _pearson_slice(song_rms, win_s_start, mv_rms, m_start, win_len)
        comb = 0.65 * on_s + 0.35 * rms_s
        scores[lag] = comb
        if comb > best_score:
            best_score = comb
            best_lag = lag

    if best_score < 0.0:
        return int(round((approx_lag_f / FRAME_HZ) * 1000.0)), 0.0

    # Parabolic interpolation around best_lag for sub-10ms precision
    s_l = scores.get(best_lag - 1)
    s_c = scores.get(best_lag)
    s_r = scores.get(best_lag + 1)
    refined_lag = float(best_lag)
    if s_l is not None and s_c is not None and s_r is not None:
        denom = s_l - 2.0 * s_c + s_r
        if abs(denom) > 1e-9:
            delta = 0.5 * (s_l - s_r) / denom
            if -1.0 < delta < 1.0:
                refined_lag += delta

    offset_ms = int(round((refined_lag / FRAME_HZ) * 1000.0))
    if abs(offset_ms) < 80:
        offset_ms = 0
    return offset_ms, round(max(0.0, best_score), 3)


def _classify_mode(segments: List[Dict[str, object]], duration_diff_sec: Optional[float]) -> str:
    if not segments:
        return "unknown"
    if len(segments) > 1:
        return "piecewise"
    offset_ms = int(segments[0]["offset_ms"])  # type: ignore[arg-type]
    if abs(offset_ms) < 250:
        return "outro" if (duration_diff_sec is not None and duration_diff_sec > 2.0) else "aligned"
    if duration_diff_sec is not None and duration_diff_sec > 2.0:
        diff_ms = duration_diff_sec * 1000.0
        if abs(offset_ms - diff_ms) <= 2500:
            return "intro"
        if 250 < offset_ms < diff_ms - 2500:
            return "split"
    return "intro" if offset_ms > 0 else "cut"


def estimate_piecewise_alignment(
    song_rms: List[float],
    song_onset: List[float],
    mv_rms: List[float],
    mv_onset: List[float],
    song_duration_sec: Optional[float] = None,
    mv_duration_sec: Optional[float] = None,
) -> Tuple[Optional[List[Dict[str, object]]], float, str]:
    """
    Build a piecewise-constant time map from music video time to song time:
        mv_time_ms ≈ song_time_ms + segment.offset_ms

    Uses chunked normalized correlation + monotonic Viterbi DP so it handles
    intros, outros, mid-song skits/pauses, and cuts without locking onto
    repeated choruses.
    """
    min_frames = 10 * FRAME_HZ
    if (
        len(song_onset) < min_frames
        or len(mv_onset) < min_frames
        or len(song_rms) != len(song_onset)
        or len(mv_rms) != len(mv_onset)
    ):
        return None, 0.0, "unknown"

    duration_diff_sec: Optional[float] = None
    if song_duration_sec and mv_duration_sec and song_duration_sec > 0 and mv_duration_sec > 0:
        duration_diff_sec = float(mv_duration_sec - song_duration_sec)
        if duration_diff_sec >= 0:
            min_offset_sec = -DURATION_SLACK_SEC
            max_offset_sec = duration_diff_sec + DURATION_SLACK_SEC
        else:
            min_offset_sec = duration_diff_sec - DURATION_SLACK_SEC
            max_offset_sec = DURATION_SLACK_SEC
    else:
        min_offset_sec = -20.0
        max_offset_sec = 90.0

    # Downsample to 10 Hz (100 ms steps) for global DP
    c_s_rms = _downsample_mean(song_rms, COARSE_FACTOR)
    c_s_on = _downsample_max(song_onset, COARSE_FACTOR)
    c_m_rms = _downsample_mean(mv_rms, COARSE_FACTOR)
    c_m_on = _downsample_max(mv_onset, COARSE_FACTOR)

    c_len_song = len(c_s_on)
    c_len_mv = len(c_m_on)
    chunk_len = int(round(CHUNK_SEC * COARSE_HZ))
    stride = int(round(CHUNK_STRIDE_SEC * COARSE_HZ))

    if c_len_song < chunk_len:
        return None, 0.0, "unknown"

    # Build song chunk start indices covering the whole decoded song
    chunk_starts: List[int] = list(range(0, c_len_song - chunk_len + 1, stride))
    if chunk_starts[-1] != c_len_song - chunk_len:
        chunk_starts.append(c_len_song - chunk_len)

    # Discretize offset states (in coarse 100 ms frames)
    lo_c = int(math.floor(min_offset_sec * COARSE_HZ))
    hi_c = int(math.ceil(max_offset_sec * COARSE_HZ))
    states: List[int] = list(range(lo_c, hi_c + 1, DP_STEP_FRAMES))
    if 0 not in states and lo_c <= 0 <= hi_c:
        states.append(0)
    if duration_diff_sec is not None:
        end_h = int(round(duration_diff_sec * COARSE_HZ))
        if lo_c <= end_h <= hi_c and all(abs(end_h - s) >= DP_STEP_FRAMES // 2 for s in states):
            states.append(end_h)
    states.sort()
    num_states = len(states)
    if num_states == 0:
        return None, 0.0, "unknown"

    num_chunks = len(chunk_starts)

    # Emission score matrix: score[i][j] = correlation of chunk i at offset states[j]
    emissions: List[List[float]] = []
    for s_start in chunk_starts:
        row: List[float] = []
        for lag in states:
            m_start = s_start + lag
            if m_start < 0 or m_start + chunk_len > c_len_mv:
                row.append(-0.2)
                continue
            on_s = _pearson_slice(c_s_on, s_start, c_m_on, m_start, chunk_len)
            rms_s = _pearson_slice(c_s_rms, s_start, c_m_rms, m_start, chunk_len)
            comb = 0.60 * on_s + 0.40 * rms_s
            row.append(comb)
        emissions.append(row)

    # Viterbi DP maximizing sum(emission) - sum(transition_penalty)
    dp: List[List[float]] = [[-1e9] * num_states for _ in range(num_chunks)]
    backptr: List[List[int]] = [[0] * num_states for _ in range(num_chunks)]

    for j in range(num_states):
        dp[0][j] = emissions[0][j]

    for i in range(1, num_chunks):
        prev_row = dp[i - 1]
        best_prev_val = max(prev_row)
        best_prev_idx = prev_row.index(best_prev_val)

        for j in range(num_states):
            lag_j = states[j]
            # Start with staying at exact same state (0 penalty)
            best_score = prev_row[j]
            best_k = j

            # Check nearby states (small drift) and global forward/backward jump
            for k in range(num_states):
                if k == j:
                    continue
                delta = lag_j - states[k]
                if abs(delta) <= COARSE_HZ:  # <= 1.0 s drift
                    cand = prev_row[k] - DRIFT_SMALL_PENALTY
                elif delta > 0:
                    cand = prev_row[k] - JUMP_FORWARD_PENALTY
                else:
                    cand = prev_row[k] - JUMP_BACKWARD_PENALTY
                if cand > best_score:
                    best_score = cand
                    best_k = k

            dp[i][j] = best_score + emissions[i][j]
            backptr[i][j] = best_k

    # Backtrack optimal state sequence
    last_best_j = max(range(num_states), key=lambda j: dp[num_chunks - 1][j])
    path_states = [0] * num_chunks
    cur = last_best_j
    for i in range(num_chunks - 1, -1, -1):
        path_states[i] = states[cur]
        cur = backptr[i][cur]

    # Group consecutive chunks with close offsets (within 1.0 s of group median) into segments
    raw_groups: List[Dict[str, object]] = []
    for i, s_start in enumerate(chunk_starts):
        s_end = min(c_len_song, s_start + chunk_len)
        lag_c = path_states[i]
        em = emissions[i][states.index(lag_c)]
        if raw_groups:
            prev_lags = sorted(raw_groups[-1]["lags"])  # type: ignore[arg-type]
            prev_median = int(prev_lags[len(prev_lags) // 2])
            if abs(lag_c - prev_median) <= COARSE_HZ:
                grp = raw_groups[-1]
                grp["s_end_c"] = s_end
                lags = grp["lags"]  # type: ignore[assignment]
                ems = grp["ems"]  # type: ignore[assignment]
                lags.append(lag_c)
                ems.append(em)
                continue
        raw_groups.append(
            {
                "s_start_c": s_start,
                "s_end_c": s_end,
                "lag_c": lag_c,
                "lags": [lag_c],
                "ems": [em],
            }
        )

    # Merge any tiny 1-chunk noisy blip if it sits between two identical offsets
    cleaned_groups: List[Dict[str, object]] = []
    for grp in raw_groups:
        if (
            len(cleaned_groups) >= 1
            and len(grp["lags"]) == 1  # type: ignore[arg-type]
            and sum(grp["ems"]) < 0.30  # type: ignore[arg-type]
        ):
            # Absorb weak single chunk into the previous segment
            cleaned_groups[-1]["s_end_c"] = grp["s_end_c"]
            continue
        cleaned_groups.append(grp)

    if not cleaned_groups:
        return None, 0.0, "unknown"

    # Refine each segment at 100 Hz (10 ms) resolution
    min_lag_f = int(math.floor(min_offset_sec * FRAME_HZ))
    max_lag_f = int(math.ceil(max_offset_sec * FRAME_HZ))
    len_song_f = len(song_onset)
    len_mv_f = len(mv_onset)

    segments: List[Dict[str, object]] = []
    weighted_conf = 0.0
    total_dur_ms = 0

    for idx, grp in enumerate(cleaned_groups):
        s_start_f = int(grp["s_start_c"]) * COARSE_FACTOR  # type: ignore[arg-type]
        s_end_f = min(len_song_f, int(grp["s_end_c"]) * COARSE_FACTOR)  # type: ignore[arg-type]
        lags_sorted = sorted(grp["lags"])  # type: ignore[arg-type]
        median_lag_c = lags_sorted[len(lags_sorted) // 2]
        approx_lag_f = int(median_lag_c) * COARSE_FACTOR

        offset_ms, seg_conf = _refine_segment_offset_ms(
            song_rms=song_rms,
            song_onset=song_onset,
            mv_rms=mv_rms,
            mv_onset=mv_onset,
            song_start_f=s_start_f,
            song_end_f=s_end_f,
            approx_lag_f=approx_lag_f,
            min_lag_f=min_lag_f,
            max_lag_f=max_lag_f,
        )

        # Make segment boundaries contiguous in song time using midpoint of overlap
        song_start_ms = int(round((s_start_f / FRAME_HZ) * 1000.0))
        song_end_ms = int(round((s_end_f / FRAME_HZ) * 1000.0))
        if idx == 0:
            song_start_ms = 0
        if idx == len(cleaned_groups) - 1:
            song_end_ms = int(round((len_song_f / FRAME_HZ) * 1000.0))

        # Avoid duplicate consecutive segments whose refined offsets ended up identical
        if segments and abs(offset_ms - int(segments[-1]["offset_ms"])) <= 250:  # type: ignore[arg-type]
            prev = segments[-1]
            prev["song_end_ms"] = song_end_ms
            prev["mv_end_ms"] = song_end_ms + int(prev["offset_ms"])  # type: ignore[arg-type]
            prev["confidence"] = round(
                max(float(prev["confidence"]), seg_conf), 3  # type: ignore[arg-type]
            )
            dur_ms = max(1, song_end_ms - song_start_ms)
            weighted_conf += seg_conf * dur_ms
            total_dur_ms += dur_ms
            continue

        # Trim overlap boundary with previous segment cleanly
        if segments:
            prev = segments[-1]
            prev_end = int(prev["song_end_ms"])  # type: ignore[arg-type]
            if song_start_ms < prev_end:
                mid = (song_start_ms + prev_end) // 2
                prev["song_end_ms"] = mid
                prev["mv_end_ms"] = mid + int(prev["offset_ms"])  # type: ignore[arg-type]
                song_start_ms = mid

        mv_start_ms = max(0, song_start_ms + offset_ms)
        mv_end_ms = max(mv_start_ms, song_end_ms + offset_ms)
        seg_max_mv = int(round((len_mv_f / FRAME_HZ) * 1000.0))
        if mv_end_ms > seg_max_mv:
            mv_end_ms = seg_max_mv

        segments.append(
            {
                "song_start_ms": song_start_ms,
                "song_end_ms": song_end_ms,
                "mv_start_ms": mv_start_ms,
                "mv_end_ms": mv_end_ms,
                "offset_ms": offset_ms,
                "confidence": seg_conf,
            }
        )
        dur_ms = max(1, song_end_ms - song_start_ms)
        weighted_conf += seg_conf * dur_ms
        total_dur_ms += dur_ms

    # Drop low-confidence outlier segments (< 0.30) when a stronger segment already exists
    # so noisy outros/fades don't create bogus backward jumps.
    if len(segments) > 1 and any(float(s["confidence"]) >= 0.30 for s in segments):  # type: ignore[arg-type]
        filtered: List[Dict[str, object]] = []
        for seg in segments:
            if float(seg["confidence"]) < 0.30 and filtered:  # type: ignore[arg-type]
                prev = filtered[-1]
                prev["song_end_ms"] = seg["song_end_ms"]
                seg_max_mv = int(round((len_mv_f / FRAME_HZ) * 1000.0))
                prev["mv_end_ms"] = min(seg_max_mv, int(seg["song_end_ms"]) + int(prev["offset_ms"]))  # type: ignore[arg-type]
                continue
            filtered.append(seg)
        if filtered:
            segments = filtered
            weighted_conf = sum(
                float(s["confidence"]) * max(1, int(s["song_end_ms"]) - int(s["song_start_ms"]))  # type: ignore[arg-type]
                for s in segments
            )
            total_dur_ms = sum(
                max(1, int(s["song_end_ms"]) - int(s["song_start_ms"]))  # type: ignore[arg-type]
                for s in segments
            )

    overall_conf = round(weighted_conf / max(1, total_dur_ms), 3)
    if overall_conf < 0.30:
        return None, overall_conf, "unknown"

    mode = _classify_mode(segments, duration_diff_sec)
    return segments, overall_conf, mode


def _decode_f32_pcm(path: str, sr: int, duration_sec: float, timeout_sec: float = 20.0) -> bytes:
    ffmpeg_bin = _resolve_ffmpeg_bin()
    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-t",
        f"{duration_sec:.3f}",
        "-i",
        path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(sr),
        "-f",
        "f32le",
        "pipe:1",
    ]
    kwargs: Dict[str, object] = {
        "capture_output": True,
        "timeout": timeout_sec,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(cmd, **kwargs)
    if proc.returncode != 0 and not proc.stdout:
        stderr = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()
        raise RuntimeError(f"ffmpeg f32 decode failed: {stderr[:240]}")
    return proc.stdout


def _estimate_spectral_piecewise_alignment(
    song_tmp: str,
    mv_tmp: str,
    song_duration_sec: Optional[float],
    mv_duration_sec: Optional[float],
) -> Optional[Tuple[Optional[List[Dict[str, object]]], float, str]]:
    """
    High-precision 32-band log-STFT piecewise alignment (requires numpy).
    Immune to repeating drum loops and beat aliases because per-band mean subtraction
    isolates unique vocal/melodic/lyric spectral fingerprints.
    Returns None if numpy is unavailable so callers can fall back to the pure-Python aligner.
    """
    try:
        import numpy as np
    except ImportError:
        return None

    sr = 8000
    n_fft = 512
    hop = 400  # 50 ms per frame (20 Hz)
    fps = sr // hop  # 20 Hz
    n_bands = 32

    s_dur = float(min(MAX_DECODE_SEC, song_duration_sec)) if (song_duration_sec and song_duration_sec > 0) else MAX_DECODE_SEC
    m_dur = float(min(MAX_DECODE_SEC, mv_duration_sec)) if (mv_duration_sec and mv_duration_sec > 0) else MAX_DECODE_SEC

    sx = np.frombuffer(_decode_f32_pcm(song_tmp, sr, s_dur), dtype=np.float32)
    mx = np.frombuffer(_decode_f32_pcm(mv_tmp, sr, m_dur), dtype=np.float32)
    if len(sx) < sr * 8 or len(mx) < sr * 8:
        return None, 0.0, "unknown"

    win = np.hanning(n_fft).astype(np.float32)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    edges = np.geomspace(60, 3900, n_bands + 1)
    band_masks = [(freqs >= edges[b]) & (freqs < edges[b + 1]) for b in range(n_bands)]

    def _log_spec(x):
        n_frames = (len(x) - n_fft) // hop + 1
        frames = np.lib.stride_tricks.as_strided(
            x, shape=(n_frames, n_fft), strides=(x.strides[0] * hop, x.strides[0])
        ) * win
        mag = np.abs(np.fft.rfft(frames, axis=1))
        bands = np.zeros((n_frames, n_bands), dtype=np.float32)
        for b, mask in enumerate(band_masks):
            if np.any(mask):
                bands[:, b] = mag[:, mask].mean(axis=1)
        feat = np.log1p(bands * 50.0)
        feat -= feat.mean(axis=0, keepdims=True)
        norms = np.linalg.norm(feat, axis=1, keepdims=True)
        feat /= np.maximum(norms, 1e-6)
        return feat

    sf = _log_spec(sx)
    mf = _log_spec(mx)
    n_s = sf.shape[0]
    n_m = mf.shape[0]

    # Always allow positive intro offsets even when an MV is shorter than the studio track
    # (e.g. Kendrick Lamar - Count Me Out cuts the second half AND still has a +67s skit intro).
    duration_diff_sec: Optional[float] = (n_m - n_s) / fps
    max_possible_pos = max(DURATION_SLACK_SEC, (n_m / fps) - 15.0)
    if duration_diff_sec >= 0:
        min_lag = int(math.floor(-DURATION_SLACK_SEC * fps))
        max_lag = int(math.ceil(min(max_possible_pos, max(duration_diff_sec + DURATION_SLACK_SEC, 90.0)) * fps))
    else:
        min_lag = int(math.floor((duration_diff_sec - DURATION_SLACK_SEC) * fps))
        max_lag = int(math.ceil(min(max_possible_pos, 90.0) * fps))

    # Build diagonal similarity matrix D[lag_idx, s_frame] using vectorized dot products
    lags = np.arange(min_lag, max_lag + 1, dtype=np.int32)
    n_lags = len(lags)
    chunk_len = 8 * fps  # 8 s chunks
    stride = 4 * fps  # 4 s stride
    if n_s < chunk_len or n_lags == 0:
        return None, 0.0, "unknown"

    chunk_starts = list(range(0, n_s - chunk_len + 1, stride))
    if chunk_starts[-1] != n_s - chunk_len:
        chunk_starts.append(n_s - chunk_len)
    n_chunks = len(chunk_starts)

    # Full cosine similarity matrix in float32 (~150 MB max for 10m tracks; typical 3-4m is ~40 MB)
    # Wait: compute directly per lag diagonal via vectorized elementwise product to stay < 10 MB RAM!
    emissions = np.full((n_chunks, n_lags), -0.2, dtype=np.float32)
    for li, lag in enumerate(lags):
        l = int(lag)
        s_lo = max(0, -l)
        s_hi = min(n_s, n_m - l)
        if s_hi - s_lo < chunk_len // 2:
            continue
        diag = np.einsum("ij,ij->i", sf[s_lo:s_hi], mf[s_lo + l : s_hi + l])
        csum = np.empty(len(diag) + 1, dtype=np.float32)
        csum[0] = 0.0
        np.cumsum(diag, out=csum[1:])
        for ci, c_start in enumerate(chunk_starts):
            a = c_start - s_lo
            b = c_start + chunk_len - s_lo
            if a >= 0 and b <= len(diag):
                emissions[ci, li] = (csum[b] - csum[a]) / chunk_len

    # Monotonic Viterbi DP: staying on the exact same 50ms lag is free; switching costs a jump penalty.
    dp = np.full((n_chunks, n_lags), -1e9, dtype=np.float32)
    backptr = np.zeros((n_chunks, n_lags), dtype=np.int32)
    dp[0] = emissions[0]

    jump_fwd = 0.90  # skit / pause inserted inside MV
    jump_bwd = 1.30  # verse cut inside MV
    small_drift = 0.15  # <= 0.25s rounding

    for ci in range(1, n_chunks):
        prev = dp[ci - 1]
        best_global_idx = int(np.argmax(prev))
        best_global_val = float(prev[best_global_idx])
        best_global_lag = int(lags[best_global_idx])

        # Default best transition: jump from global best
        penalties = np.where(lags > best_global_lag, jump_fwd, jump_bwd).astype(np.float32)
        cand = np.full(n_lags, best_global_val, dtype=np.float32) - penalties
        src = np.full(n_lags, best_global_idx, dtype=np.int32)

        # Stay at exact same lag (0 penalty)
        stay = prev > cand
        cand[stay] = prev[stay]
        src[stay] = np.nonzero(stay)[0]

        # Small local drift (<= 5 frames = 250 ms)
        for d in range(-5, 6):
            if d == 0:
                continue
            if d > 0:
                shifted = prev[:-d] - small_drift
                mask = shifted > cand[d:]
                cand[d:][mask] = shifted[mask]
                src[d:][mask] = np.nonzero(mask)[0]
            else:
                ad = -d
                shifted = prev[ad:] - small_drift
                mask = shifted > cand[:-ad]
                cand[:-ad][mask] = shifted[mask]
                src[:-ad][mask] = np.nonzero(mask)[0] + ad

        dp[ci] = cand + emissions[ci]
        backptr[ci] = src

    cur = int(np.argmax(dp[n_chunks - 1]))
    path_idx = [0] * n_chunks
    for ci in range(n_chunks - 1, -1, -1):
        path_idx[ci] = cur
        cur = int(backptr[ci, cur])

    # Group consecutive chunks with close lags (within 0.5 s = 10 frames)
    raw_groups: List[Dict[str, object]] = []
    for ci, c_start in enumerate(chunk_starts):
        c_end = min(n_s, c_start + chunk_len)
        li = path_idx[ci]
        lag_v = int(lags[li])
        em = float(emissions[ci, li])
        if raw_groups:
            prev_lags = sorted(raw_groups[-1]["lags"])  # type: ignore[arg-type]
            prev_med = int(prev_lags[len(prev_lags) // 2])
            if abs(lag_v - prev_med) <= 10:
                grp = raw_groups[-1]
                grp["s_end"] = c_end
                grp["lags"].append(lag_v)  # type: ignore[attr-defined]
                grp["ems"].append(em)  # type: ignore[attr-defined]
                continue
        raw_groups.append({"s_start": c_start, "s_end": c_end, "lags": [lag_v], "ems": [em]})

    segments: List[Dict[str, object]] = []
    mv_total_ms = int(round((n_m / fps) * 1000.0))
    song_total_ms = int(round((n_s / fps) * 1000.0))

    for idx, grp in enumerate(raw_groups):
        ems: List[float] = grp["ems"]  # type: ignore[assignment]
        mean_em = sum(ems) / max(1, len(ems))
        # Ignore tiny weak groups (e.g. inside a skit where neither track aligns)
        if mean_em < 0.35 and len(raw_groups) > 1:
            continue
        lags_sorted = sorted(grp["lags"])  # type: ignore[arg-type]
        med_lag = int(lags_sorted[len(lags_sorted) // 2])
        offset_ms = int(round((med_lag / fps) * 1000.0))
        if abs(offset_ms) < 80:
            offset_ms = 0

        s_start_ms = int(round((int(grp["s_start"]) / fps) * 1000.0))  # type: ignore[arg-type]
        s_end_ms = int(round((int(grp["s_end"]) / fps) * 1000.0))  # type: ignore[arg-type]
        if segments and abs(offset_ms - int(segments[-1]["offset_ms"])) <= 250:  # type: ignore[arg-type]
            prev = segments[-1]
            prev["song_end_ms"] = s_end_ms
            prev["mv_end_ms"] = min(mv_total_ms, s_end_ms + int(prev["offset_ms"]))  # type: ignore[arg-type]
            prev["confidence"] = round(max(float(prev["confidence"]), mean_em), 3)  # type: ignore[arg-type]
            continue

        if segments:
            prev = segments[-1]
            prev_end = int(prev["song_end_ms"])  # type: ignore[arg-type]
            if s_start_ms < prev_end:
                mid = (s_start_ms + prev_end) // 2
                prev["song_end_ms"] = mid
                prev["mv_end_ms"] = min(mv_total_ms, mid + int(prev["offset_ms"]))  # type: ignore[arg-type]
                s_start_ms = mid

        mv_start_ms = max(0, s_start_ms + offset_ms)
        mv_end_ms = min(mv_total_ms, max(mv_start_ms, s_end_ms + offset_ms))
        segments.append(
            {
                "song_start_ms": s_start_ms,
                "song_end_ms": s_end_ms,
                "mv_start_ms": mv_start_ms,
                "mv_end_ms": mv_end_ms,
                "offset_ms": offset_ms,
                "confidence": round(max(0.0, mean_em), 3),
            }
        )

    if not segments:
        return None, 0.0, "unknown"

    # Ensure MV timestamps never jump backwards over already-played frames (e.g. shorter MVs that cut out early).
    monotonic_segments: List[Dict[str, object]] = []
    for seg in segments:
        if monotonic_segments and int(seg["mv_start_ms"]) < int(monotonic_segments[-1]["mv_end_ms"]) - 1000:  # type: ignore[arg-type]
            if float(seg["confidence"]) > float(monotonic_segments[-1]["confidence"]) + 0.10:  # type: ignore[arg-type]
                monotonic_segments[-1] = seg
            continue
        monotonic_segments.append(seg)
    segments = monotonic_segments

    # Clamp outer boundaries cleanly to full song length
    segments[0]["song_start_ms"] = 0
    segments[0]["mv_start_ms"] = max(0, int(segments[0]["offset_ms"]))  # type: ignore[arg-type]
    segments[-1]["song_end_ms"] = song_total_ms
    segments[-1]["mv_end_ms"] = min(mv_total_ms, song_total_ms + int(segments[-1]["offset_ms"]))  # type: ignore[arg-type]

    weighted_conf = sum(
        float(s["confidence"]) * max(1, int(s["song_end_ms"]) - int(s["song_start_ms"]))  # type: ignore[arg-type]
        for s in segments
    )
    total_dur = sum(
        max(1, int(s["song_end_ms"]) - int(s["song_start_ms"]))  # type: ignore[arg-type]
        for s in segments
    )
    overall_conf = round(weighted_conf / max(1, total_dur), 3)
    if overall_conf < 0.35:
        return None, overall_conf, "unknown"

    mode = _classify_mode(segments, duration_diff_sec)
    return segments, overall_conf, mode


def _compute_offset_sync(
    song_url: str,
    song_headers: Optional[Dict[str, str]],
    mv_url: str,
    mv_headers: Optional[Dict[str, str]],
    song_duration_sec: Optional[int] = None,
    mv_duration_sec: Optional[int] = None,
) -> Dict[str, object]:
    from concurrent.futures import ThreadPoolExecutor

    song_read_dur = float(min(MAX_DECODE_SEC, song_duration_sec)) if (song_duration_sec and song_duration_sec > 0) else MAX_DECODE_SEC
    mv_read_dur = float(min(MAX_DECODE_SEC, mv_duration_sec)) if (mv_duration_sec and mv_duration_sec > 0) else MAX_DECODE_SEC

    song_tmp: Optional[str] = None
    mv_tmp: Optional[str] = None
    try:
        # Download both audio streams in parallel using bounded 2 MB Range chunks so
        # googlevideo doesn't throttle them into a 25s timeout.
        with ThreadPoolExecutor(max_workers=2) as pool:
            song_fut = pool.submit(_download_chunked_audio_sync, song_url, song_headers)
            mv_fut = pool.submit(_download_chunked_audio_sync, mv_url, mv_headers)
            song_tmp = song_fut.result()
            mv_tmp = mv_fut.result()

        # Primary: 32-band log-STFT spectral piecewise alignment (immune to repeating drum loops)
        spec_res = _estimate_spectral_piecewise_alignment(
            song_tmp, mv_tmp, song_duration_sec, mv_duration_sec
        )
        if spec_res is not None:
            segments, confidence, mode = spec_res
        else:
            # Fallback: pure-Python 1D RMS + onset alignment
            song_pcm = _decode_pcm_segment(song_tmp, None, 0.0, song_read_dur)
            mv_pcm = _decode_pcm_segment(mv_tmp, None, 0.0, mv_read_dur)
            song_rms, song_onset = extract_envelopes(song_pcm)
            mv_rms, mv_onset = extract_envelopes(mv_pcm)
            segments, confidence, mode = estimate_piecewise_alignment(
                song_rms=song_rms,
                song_onset=song_onset,
                mv_rms=mv_rms,
                mv_onset=mv_onset,
                song_duration_sec=float(song_duration_sec) if song_duration_sec else None,
                mv_duration_sec=float(mv_duration_sec) if mv_duration_sec else None,
            )
    finally:
        for tmp in (song_tmp, mv_tmp):
            if tmp:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass

    if not segments:
        return {
            "offset_ms": 0,
            "confidence": confidence,
            "detected": False,
            "mode": "unknown",
            "segments": [],
        }

    return {
        "offset_ms": int(segments[0]["offset_ms"]),  # type: ignore[arg-type]
        "confidence": confidence,
        "detected": True,
        "mode": mode,
        "segments": segments,
    }


def _cache_put(key: Tuple[str, str], value: Dict[str, object]) -> None:
    _OFFSET_CACHE[key] = (time.time(), value)
    _OFFSET_CACHE.move_to_end(key)
    while len(_OFFSET_CACHE) > MAX_CACHE_ITEMS:
        _OFFSET_CACHE.popitem(last=False)


async def compute_video_audio_offset_ms(
    song_id: str,
    music_video_id: str,
    song_duration_sec: Optional[int] = None,
    mv_duration_sec: Optional[int] = None,
) -> Dict[str, object]:
    """Resolve and cache the piecewise time map between a song and its official music video audio."""
    if not song_id or not music_video_id or song_id == music_video_id:
        return {
            "song_id": song_id,
            "music_video_id": music_video_id,
            "offset_ms": 0,
            "confidence": 1.0,
            "detected": True,
            "mode": "aligned",
            "segments": [],
        }

    key = (song_id, music_video_id)
    now = time.time()
    cached = _OFFSET_CACHE.get(key)
    if cached is not None:
        ts, payload = cached
        ttl = CACHE_HIT_TTL_SEC if payload.get("detected") else CACHE_MISS_TTL_SEC
        if (now - ts) < ttl:
            _OFFSET_CACHE.move_to_end(key)
            return payload

    lock = _OFFSET_LOCKS.setdefault(key, asyncio.Lock())
    async with lock:
        cached = _OFFSET_CACHE.get(key)
        if cached is not None:
            ts, payload = cached
            ttl = CACHE_HIT_TTL_SEC if payload.get("detected") else CACHE_MISS_TTL_SEC
            if (time.time() - ts) < ttl:
                _OFFSET_CACHE.move_to_end(key)
                return payload

        try:
            last_exc: Optional[Exception] = None
            result: Optional[Dict[str, object]] = None
            for attempt in range(2):
                try:
                    song_info, mv_info = await asyncio.gather(
                        resolve_stream_info(
                            song_id,
                            force_refresh=attempt > 0,
                            exclude_fast=attempt > 0,
                        ),
                        resolve_stream_info(
                            music_video_id,
                            force_refresh=attempt > 0,
                            exclude_fast=attempt > 0,
                        ),
                    )
                    result = await asyncio.to_thread(
                        _compute_offset_sync,
                        str(song_info["url"]),
                        song_info.get("headers"),
                        str(mv_info["url"]),
                        mv_info.get("headers"),
                        song_duration_sec,
                        mv_duration_sec,
                    )
                    break
                except Exception as exc:
                    last_exc = exc
                    if attempt == 0 and "403" in str(exc):
                        continue
                    raise
            if result is None:
                raise last_exc or RuntimeError("Offset calculation failed")
            payload: Dict[str, object] = {
                "song_id": song_id,
                "music_video_id": music_video_id,
                **result,
            }
            logger.info(
                "Video audio map for song=%s mv=%s: mode=%s offset_ms=%s segments=%d confidence=%s detected=%s",
                song_id,
                music_video_id,
                payload["mode"],
                payload["offset_ms"],
                len(payload["segments"]),  # type: ignore[arg-type]
                payload["confidence"],
                payload["detected"],
            )
        except Exception as exc:
            logger.warning(
                "Failed to compute video audio map for song=%s mv=%s: %s",
                song_id,
                music_video_id,
                exc,
            )
            payload = {
                "song_id": song_id,
                "music_video_id": music_video_id,
                "offset_ms": 0,
                "confidence": 0.0,
                "detected": False,
                "mode": "unknown",
                "segments": [],
            }

        _cache_put(key, payload)
        return payload
