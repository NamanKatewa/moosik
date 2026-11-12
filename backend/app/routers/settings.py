from typing import Dict, List
from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import GenreSyncStatus, Setting, SettingItem, SettingsResponse
from ..services.musicbrainz import get_genre_sync_status, sync_genres_worker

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
    background_tasks.add_task(sync_genres_worker, 100)
    return {"message": "Genre synchronization started in background"}
