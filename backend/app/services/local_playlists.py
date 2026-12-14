import datetime
import uuid
from typing import List, Optional

from sqlalchemy.orm import Session

from ..models import LocalPlaylist, LocalPlaylistTrack, PlayerPlaylistSummary


def list_local_playlists(db: Session) -> List[PlayerPlaylistSummary]:
    rows = (
        db.query(LocalPlaylist)
        .order_by(LocalPlaylist.updated_at.desc())
        .all()
    )
    return [
        PlayerPlaylistSummary(
            id=row.id,
            title=row.title,
            thumbnail_url=row.thumbnail_url,
            track_count=row.track_count or 0,
        )
        for row in rows
    ]


def sync_ytm_playlists_to_local(db: Session, ytm_playlists: List[PlayerPlaylistSummary]) -> None:
    """Additive merge of YTM playlists into local_playlists without deleting local-only playlists."""
    now = datetime.datetime.utcnow()
    for pl in ytm_playlists:
        if not pl.id:
            continue
        existing = db.query(LocalPlaylist).filter(LocalPlaylist.id == pl.id).first()
        if existing:
            existing.title = pl.title
            if pl.thumbnail_url:
                existing.thumbnail_url = pl.thumbnail_url
            if pl.track_count is not None:
                existing.track_count = pl.track_count
            existing.ytm_playlist_id = pl.id
            existing.updated_at = now
        else:
            db.add(
                LocalPlaylist(
                    id=pl.id,
                    ytm_playlist_id=pl.id,
                    title=pl.title,
                    thumbnail_url=pl.thumbnail_url,
                    track_count=pl.track_count or 0,
                    updated_at=now,
                )
            )
    db.commit()


def create_local_playlist(
    db: Session,
    title: str,
    description: str = "",
    privacy: str = "PRIVATE",
    ytm_playlist_id: Optional[str] = None,
) -> LocalPlaylist:
    pl_id = ytm_playlist_id or f"local:{uuid.uuid4().hex[:12]}"
    pl = LocalPlaylist(
        id=pl_id,
        ytm_playlist_id=ytm_playlist_id,
        title=title,
        description=description,
        privacy=privacy,
        track_count=0,
        updated_at=datetime.datetime.utcnow(),
    )
    db.add(pl)
    db.commit()
    db.refresh(pl)
    return pl


def update_local_playlist(
    db: Session,
    playlist_id: str,
    title: Optional[str] = None,
    description: Optional[str] = None,
    privacy: Optional[str] = None,
) -> Optional[LocalPlaylist]:
    pl = db.query(LocalPlaylist).filter(LocalPlaylist.id == playlist_id).first()
    if not pl:
        return None
    if title is not None:
        pl.title = title
    if description is not None:
        pl.description = description
    if privacy is not None:
        pl.privacy = privacy
    pl.updated_at = datetime.datetime.utcnow()
    db.commit()
    db.refresh(pl)
    return pl


def delete_local_playlist(db: Session, playlist_id: str) -> Optional[str]:
    """Delete local playlist and its tracks. Returns linked ytm_playlist_id if any."""
    pl = db.query(LocalPlaylist).filter(LocalPlaylist.id == playlist_id).first()
    if not pl:
        return None
    ytm_id = pl.ytm_playlist_id
    db.query(LocalPlaylistTrack).filter(LocalPlaylistTrack.playlist_id == playlist_id).delete()
    db.delete(pl)
    db.commit()
    return ytm_id
