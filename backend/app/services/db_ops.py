from typing import List, Set
from sqlalchemy.orm import Session
from ..models import Stream


def get_existing_stream_ids(
    db: Session, candidate_ids: List[str], chunk_size: int = 500
) -> Set[str]:
    """Query existing stream IDs in chunks to stay well below SQLite host parameter limits."""
    existing: Set[str] = set()
    for i in range(0, len(candidate_ids), chunk_size):
        chunk = candidate_ids[i : i + chunk_size]
        rows = db.query(Stream.id).filter(Stream.id.in_(chunk)).all()
        for r in rows:
            existing.add(r[0])
    return existing


def bulk_insert_streams(
    db: Session, streams: List[Stream], chunk_size: int = 1000
):
    """Insert streams in batches to maintain fast SQLite commits without memory spikes."""
    for i in range(0, len(streams), chunk_size):
        chunk = streams[i : i + chunk_size]
        db.bulk_save_objects(chunk)
        db.commit()
