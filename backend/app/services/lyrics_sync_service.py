import json
import logging
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from ..config import COMMUNITY_LYRICS_URL
from ..database import SessionLocal
from ..models import SyncedLyricsCache
from .lyrics_runtime_service import (
    external_runtime_ready,
    get_runtime_env,
    get_venv_python,
    in_process_ml_available,
)
from .lyrics_sync_worker import (
    BREAK_GAP_MS,
    _build_align_segments,
    _insert_break_indicators,
    _map_words_to_lines,
    _normalize_token,
    _repair_collapsed_lines_from_baseline,
    _trim_leading_gaps,
    find_ffmpeg_bin,
    run_ffmpeg,
    run_ml_alignment,
)

logger = logging.getLogger("moosik.lyrics_sync")

_SYNC_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="moosik-lyrics-sync")
_SYNC_LOCK = threading.Lock()
_SYNC_IN_FLIGHT: Dict[str, bool] = {}
_SYNC_FAILED_UNTIL: Dict[str, float] = {}
_SYNC_FAILED_COOLDOWN_SEC = 600.0
_CACHED_RUNTIME_FFMPEG: Optional[str] = None


def is_auto_sync_available() -> bool:
    """Return True when in-process ML deps or the optional downloaded runtime are available."""
    return in_process_ml_available() or external_runtime_ready()


def is_syncing(video_id: str) -> bool:
    with _SYNC_LOCK:
        return bool(_SYNC_IN_FLIGHT.get(video_id))


def get_cached_synced_lines(db: Session, video_id: str) -> Optional[Tuple[List[Dict[str, Any]], Optional[str]]]:
    try:
        row = db.query(SyncedLyricsCache).filter(SyncedLyricsCache.video_id == video_id).first()
    except Exception:
        return None
    if not row or not row.synced_lines_json:
        return None
    try:
        lines = json.loads(row.synced_lines_json)
        if isinstance(lines, list) and lines:
            return lines, row.language
    except Exception as exc:
        logger.debug(f"Failed to decode cached synced lyrics for {video_id}: {exc}")
    return None


def save_cached_synced_lines(
    db: Session,
    video_id: str,
    synced: List[Dict[str, Any]],
    language: Optional[str],
) -> None:
    existing = db.query(SyncedLyricsCache).filter(SyncedLyricsCache.video_id == video_id).first()
    payload_json = json.dumps(synced)
    if existing:
        existing.synced_lines_json = payload_json
        existing.language = language
        existing.is_video = False
    else:
        db.add(
            SyncedLyricsCache(
                video_id=video_id,
                synced_lines_json=payload_json,
                language=language,
                is_video=False,
                sync_type="richsync",
            )
        )
    db.commit()


def fetch_community_synced_lines(video_id: str) -> Optional[Tuple[List[Dict[str, Any]], Optional[str]]]:
    if not COMMUNITY_LYRICS_URL:
        return None
    try:
        import httpx

        resp = httpx.get(f"{COMMUNITY_LYRICS_URL}/lyrics/{video_id}", timeout=2.5)
        if resp.status_code != 200:
            return None
        data = resp.json()
        lines = data.get("synced_lines")
        if isinstance(lines, list) and lines:
            return lines, data.get("language")
    except Exception as exc:
        logger.debug(f"Community lyrics lookup failed for {video_id}: {exc}")
    return None


def upload_community_synced_lines(
    video_id: str,
    synced: List[Dict[str, Any]],
    language: Optional[str],
) -> None:
    if not COMMUNITY_LYRICS_URL or not synced:
        return
    try:
        import httpx

        httpx.post(
            f"{COMMUNITY_LYRICS_URL}/lyrics/{video_id}",
            json={"synced_lines": synced, "language": language},
            timeout=5.0,
        )
    except Exception as exc:
        logger.debug(f"Community lyrics upload failed for {video_id}: {exc}")


def _resolve_ffmpeg_bin() -> str:
    global _CACHED_RUNTIME_FFMPEG
    direct = find_ffmpeg_bin(_CACHED_RUNTIME_FFMPEG)
    if direct != "ffmpeg" or shutil.which("ffmpeg"):
        return direct
    if external_runtime_ready():
        try:
            kwargs: Dict[str, Any] = {"capture_output": True, "text": True, "timeout": 10}
            if sys.platform == "win32":
                kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            proc = subprocess.run(
                [str(get_venv_python()), "-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"],
                **kwargs,
            )
            candidate = (proc.stdout or "").strip()
            if proc.returncode == 0 and candidate and Path(candidate).exists():
                _CACHED_RUNTIME_FFMPEG = candidate
                return candidate
        except Exception:
            pass
    return direct


def _download_audio_file(video_id: str, tmp_dir: Path, name: str) -> Path:
    import yt_dlp
    from .ytm_player import _classify_stream_error, _refresh_cookie_file, _ytdlp_base_opts

    out_tpl = str(tmp_dir / f"{name}.%(ext)s")
    url = f"https://www.youtube.com/watch?v={video_id}"

    for attempt in range(2):
        opts = _ytdlp_base_opts()
        opts["format"] = "bestaudio[ext=m4a]/bestaudio/best"
        opts["outtmpl"] = out_tpl
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([url])
            break
        except Exception as exc:
            classified = _classify_stream_error(exc)
            if attempt == 0 and classified.code in ("youtube_verification", "youtube_format"):
                _refresh_cookie_file(force=True)
                continue
            raise

    files = [
        p for p in tmp_dir.glob(f"{name}.*")
        if not p.name.endswith("_16k.wav") and not p.name.endswith(".part")
    ]
    if not files:
        raise RuntimeError(f"No audio downloaded for {video_id}")
    return files[0]


def _run_external_worker(payload: Dict[str, Any], tmp_dir: Path) -> Dict[str, Any]:
    worker_script = Path(__file__).resolve().parent / "lyrics_sync_worker.py"
    in_file = tmp_dir / "worker_in.json"
    out_file = tmp_dir / "worker_out.json"
    in_file.write_text(json.dumps(payload), encoding="utf-8")

    kwargs: Dict[str, Any] = {
        "capture_output": True,
        "text": True,
        "env": get_runtime_env(),
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)

    proc = subprocess.run([str(get_venv_python()), str(worker_script), str(in_file), str(out_file)], **kwargs)
    if proc.returncode != 0 or not out_file.exists():
        err = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"Lyrics sync worker failed: {err or f'exit code {proc.returncode}'}")
    return json.loads(out_file.read_text(encoding="utf-8"))


def _run_sync_job(
    video_id: str,
    lines: List[str],
    baseline_lines: Optional[List[Dict[str, Any]]],
    language: Optional[str],
) -> None:
    try:
        ffmpeg_bin = _resolve_ffmpeg_bin()
        with tempfile.TemporaryDirectory(prefix=f"moosik_sync_{video_id}_") as td:
            tmp_dir = Path(td)
            lang = (language or "").split("-")[0].lower().strip() or None
            playable_path = _download_audio_file(video_id, tmp_dir, video_id)

            payload = {
                "playable_path": str(playable_path),
                "tmp_dir": str(tmp_dir),
                "lines": lines,
                "baseline_lines": baseline_lines,
                "language": lang,
                "ffmpeg_bin": ffmpeg_bin,
            }
            if in_process_ml_available():
                out = run_ml_alignment(payload)
            elif external_runtime_ready():
                out = _run_external_worker(payload, tmp_dir)
            else:
                raise RuntimeError("Lyrics auto-sync runtime is not installed.")
            synced = out.get("synced") or []
            lang = out.get("language") or lang
            device_used = out.get("device") or "cpu"

            if synced:
                db = SessionLocal()
                try:
                    save_cached_synced_lines(db, video_id, synced, lang)
                    logger.info(
                        f"Auto-synced richsync lyrics cached for {video_id} ({len(synced)} lines, device={device_used})"
                    )
                finally:
                    db.close()
                upload_community_synced_lines(video_id, synced, lang)
    except Exception as exc:
        with _SYNC_LOCK:
            _SYNC_FAILED_UNTIL[video_id] = time.monotonic() + _SYNC_FAILED_COOLDOWN_SEC
        logger.warning(f"Auto-sync failed for {video_id}: {exc}")
    finally:
        with _SYNC_LOCK:
            _SYNC_IN_FLIGHT.pop(video_id, None)


def schedule_auto_sync(
    video_id: str,
    lines: List[str],
    baseline_lines: Optional[List[Dict[str, Any]]],
    language: Optional[str],
) -> bool:
    """Schedule background Demucs + stable-ts alignment for audio tracks if ML deps are available."""
    if not is_auto_sync_available() or not lines:
        return False
    now = time.monotonic()
    with _SYNC_LOCK:
        if _SYNC_IN_FLIGHT.get(video_id):
            return True
        failed_until = _SYNC_FAILED_UNTIL.get(video_id)
        if failed_until is not None:
            if now < failed_until:
                return False
            _SYNC_FAILED_UNTIL.pop(video_id, None)
        _SYNC_IN_FLIGHT[video_id] = True
    _SYNC_EXECUTOR.submit(
        _run_sync_job,
        video_id,
        lines,
        baseline_lines,
        language,
    )
    return True
