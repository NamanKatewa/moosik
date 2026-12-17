from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker
from .config import DATABASE_URL, DB_PATH

DB_PATH.parent.mkdir(parents=True, exist_ok=True)

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
)


# Enable WAL mode, 256MB memory mapping, in-memory temp store, and 64MB cache for SQLite
@event.listens_for(engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA mmap_size=268435456")
    cursor.execute("PRAGMA temp_store=MEMORY")
    cursor.execute("PRAGMA cache_size=-64000")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _ensure_column(conn, table: str, column: str, ddl: str) -> None:
    rows = conn.exec_driver_sql(f"PRAGMA table_info({table})").fetchall()
    names = {row[1] for row in rows}
    if column not in names:
        conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")


def _cleanup_polluted_artists(conn) -> None:
    import json
    import re
    from .normalizer.cleaner import clean_artist_name

    rows = conn.exec_driver_sql(
        "SELECT id, artist_clean FROM streams WHERE artist_clean LIKE '%•%plays%' OR artist_clean LIKE '%·%plays%'"
    ).fetchall()
    for row_id, raw_artist in rows:
        cleaned = clean_artist_name(raw_artist or "")
        if cleaned and cleaned != raw_artist:
            conn.exec_driver_sql(
                "UPDATE streams SET artist_clean = ? WHERE id = ?",
                (cleaned, row_id),
            )

    conn.exec_driver_sql(
        "DELETE FROM track_metadata WHERE id LIKE '%•%plays%' OR id LIKE '%·%plays%'"
    )

    meta_rows = conn.exec_driver_sql(
        "SELECT id, artist_clean, artists_json FROM track_metadata WHERE artists_json IS NOT NULL AND artists_json != ''"
    ).fetchall()
    for meta_id, expected_artist, raw_json in meta_rows:
        try:
            refs = json.loads(raw_json)
            if not isinstance(refs, list) or not refs:
                continue
            names = [str(r.get("name") or "").strip() for r in refs if isinstance(r, dict) and r.get("name")]
            expected_tokens = [
                p.strip().lower()
                for p in re.split(r"[,&]|\bfeat\.?\b|\bft\.?\b", expected_artist or "", flags=re.IGNORECASE)
                if p and p.strip()
            ]
            matches = any(
                et == rn.lower() or (len(et) >= 3 and (et in rn.lower() or rn.lower() in et))
                for et in expected_tokens
                for rn in names
            )
            merged_single = len(names) == 1 and bool(re.search(r"[,&]|\bfeat\.?\b|\bft\.?\b", names[0], re.IGNORECASE))
            if not matches or merged_single:
                conn.exec_driver_sql(
                    "UPDATE track_metadata SET artists_json = NULL WHERE id = ?",
                    (meta_id,),
                )
        except Exception:
            pass


def init_db():
    from . import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    with engine.begin() as conn:
        _ensure_column(conn, "track_metadata", "artists_json", "TEXT")
        _cleanup_polluted_artists(conn)


def dispose_db_engine():
    engine.dispose()
