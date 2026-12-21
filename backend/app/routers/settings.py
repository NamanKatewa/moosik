import os
import shutil
import sqlite3
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Dict, List
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..config import ARTWORK_CACHE_DIR, BACKEND_PORT, DATA_DIR, DB_PATH, DEFAULT_TIMEZONE
from ..database import dispose_db_engine, get_db, init_db
from ..models import GenreSyncStatus, Setting, SettingItem, SettingsResponse, Stream
from ..services.ai_provider import get_ai_status_info, test_ai_connection
from ..services.lyrics_runtime_service import (
    get_runtime_status as get_lyrics_runtime_status,
    start_install_or_update as start_lyrics_runtime_install,
    uninstall_runtime as uninstall_lyrics_runtime,
)
from ..services.genre_service import get_genre_sync_status, sync_genres_worker
from ..services.spotify_api import SpotifyService
from ..services.stats import invalidate_stats_cache
from ..services.wrapped import invalidate_wrapped_cache

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("", response_model=SettingsResponse)
def read_settings(db: Session = Depends(get_db)):
    rows = db.query(Setting).all()
    return SettingsResponse(settings=[SettingItem(key=r.key, value=r.value) for r in rows])


@router.post("", response_model=SettingItem)
def update_setting(item: SettingItem, db: Session = Depends(get_db)):
    existing = db.query(Setting).filter(Setting.key == item.key).first()
    if existing:
        existing.value = item.value
    else:
        db.add(Setting(key=item.key, value=item.value))
    db.commit()
    return item


@router.get("/genre-status", response_model=GenreSyncStatus)
def read_genre_status(db: Session = Depends(get_db)):
    status = get_genre_sync_status(db)
    return GenreSyncStatus(**status)


@router.post("/sync-genres")
def trigger_genre_sync(background_tasks: BackgroundTasks):
    background_tasks.add_task(sync_genres_worker, None, True, True)
    return {"message": "Genre synchronization started in background"}


@router.get("/runtime")
def read_runtime_info(db: Session = Depends(get_db)):
    _, _, spotify_redirect_uri = SpotifyService.get_credentials(db)
    onboarding_row = db.query(Setting).filter(Setting.key == "onboarding_completed").first()
    db_size = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    stream_count = db.query(Stream).count()
    return {
        "data_dir": str(DATA_DIR),
        "db_path": str(DB_PATH),
        "artwork_cache_dir": str(ARTWORK_CACHE_DIR),
        "db_size_bytes": db_size,
        "stream_count": stream_count,
        "backend_port": BACKEND_PORT,
        "default_timezone": DEFAULT_TIMEZONE,
        "spotify_redirect_uri": spotify_redirect_uri,
        "onboarding_completed": (onboarding_row.value == "true") if onboarding_row else False,
        "ai": get_ai_status_info(db),
    }


@router.get("/ai-status")
def read_ai_status(db: Session = Depends(get_db)):
    return get_ai_status_info(db)


@router.post("/ai-test")
def run_ai_test(db: Session = Depends(get_db)):
    try:
        return test_ai_connection(db)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


class LyricsSyncInstallRequest(BaseModel):
    mode: str = "auto"


@router.get("/lyrics-sync-runtime")
def read_lyrics_sync_runtime():
    return get_lyrics_runtime_status()


@router.post("/lyrics-sync-runtime/install")
def install_lyrics_sync_runtime(payload: LyricsSyncInstallRequest = LyricsSyncInstallRequest()):
    mode = payload.mode if payload.mode in ("auto", "cpu", "cuda") else "auto"
    return start_lyrics_runtime_install(mode=mode)


@router.delete("/lyrics-sync-runtime")
def delete_lyrics_sync_runtime():
    try:
        return uninstall_lyrics_runtime()
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/backup/export")
def export_database_backup(background_tasks: BackgroundTasks):
    if not DB_PATH.exists():
        raise HTTPException(status_code=404, detail="Database file not found.")
    fd, tmp_path = tempfile.mkstemp(prefix="moosik-backup-", suffix=".db")
    os.close(fd)
    try:
        src = sqlite3.connect(str(DB_PATH))
        dst = sqlite3.connect(tmp_path)
        src.backup(dst)
        dst.close()
        src.close()
    except Exception as e:
        Path(tmp_path).unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Failed to snapshot database: {e}")

    background_tasks.add_task(lambda p: Path(p).unlink(missing_ok=True), tmp_path)
    return FileResponse(
        path=tmp_path,
        filename="moosik-backup.db",
        media_type="application/octet-stream",
    )


@router.post("/backup/import")
async def import_database_backup(file: UploadFile = File(...)):
    fd, tmp_path = tempfile.mkstemp(prefix="moosik-import-", suffix=".db")
    os.close(fd)
    tmp_file = Path(tmp_path)
    try:
        with open(tmp_file, "wb") as out:
            while chunk := await file.read(1024 * 1024):
                out.write(chunk)

        if tmp_file.stat().st_size < 100:
            raise HTTPException(status_code=400, detail="Uploaded file is not a valid SQLite database.")

        with tmp_file.open("rb") as uploaded:
            header = uploaded.read(16)
        if header != b"SQLite format 3\x00":
            raise HTTPException(status_code=400, detail="Uploaded file is not a valid SQLite 3 database.")

        check_conn = sqlite3.connect(str(tmp_file))
        try:
            integrity = check_conn.execute("PRAGMA integrity_check").fetchone()
            if not integrity or integrity[0] != "ok":
                raise HTTPException(status_code=400, detail="Database backup failed SQLite integrity validation.")
            tables = {
                row[0]
                for row in check_conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            if "streams" not in tables:
                raise HTTPException(
                    status_code=400,
                    detail="Database does not contain a 'streams' table from moosik.",
                )
            imported_streams = check_conn.execute("SELECT COUNT(*) FROM streams").fetchone()[0]
        finally:
            check_conn.close()

        safety_backup = None
        if DB_PATH.exists():
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            safety_backup = DB_PATH.with_name(f"moosik-before-import-{stamp}.db")
            old_db = sqlite3.connect(str(DB_PATH))
            snapshot = sqlite3.connect(str(safety_backup))
            try:
                old_db.backup(snapshot)
            finally:
                snapshot.close()
                old_db.close()

        staged_db = DB_PATH.with_name(f"{DB_PATH.name}.importing")
        shutil.copyfile(str(tmp_file), str(staged_db))
        dispose_db_engine()
        for suffix in ("-wal", "-shm"):
            wal_file = Path(str(DB_PATH) + suffix)
            if wal_file.exists():
                wal_file.unlink(missing_ok=True)

        try:
            os.replace(staged_db, DB_PATH)
            init_db()
        except Exception:
            if safety_backup and safety_backup.exists():
                shutil.copyfile(safety_backup, DB_PATH)
                init_db()
            raise
        invalidate_stats_cache()
        invalidate_wrapped_cache()

        return {
            "success": True,
            "stream_count": imported_streams,
            "safety_backup": str(safety_backup) if safety_backup else None,
            "message": f"Imported database backup with {imported_streams:,} streams.",
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to import database backup: {e}")
    finally:
        tmp_file.unlink(missing_ok=True)
