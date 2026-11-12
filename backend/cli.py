import argparse
import io
import os
import sys
import zipfile
from pathlib import Path

# Ensure backend root is in sys.path
backend_dir = Path(__file__).resolve().parent
sys.path.insert(0, str(backend_dir))

from app.database import SessionLocal, init_db
from app.models import Stream, VideoDuration
from app.normalizer.matcher import TrackMatcher
from app.parsers.spotify import parse_spotify_json
from app.parsers.youtube import parse_youtube_json
from app.services.db_ops import bulk_insert_streams, get_existing_stream_ids
from app.services.stats import get_summary_stats


def get_matcher_and_cache(db):
    spotify_tracks = (
        db.query(Stream.artist_clean, Stream.track_clean, Stream.duration_ms)
        .filter(Stream.platform == "spotify", Stream.duration_ms > 0)
        .all()
    )
    matcher = TrackMatcher()
    for row in spotify_tracks:
        matcher.register_track(row.artist_clean, row.track_clean, row.duration_ms)

    durations = db.query(VideoDuration).all()
    duration_cache = {d.video_id: d.duration_ms for d in durations}
    return matcher, duration_cache


def import_json_content(content: str, filename: str, db, matcher, duration_cache):
    import json
    try:
        data = json.loads(content)
    except Exception as e:
        print(f"  [!] Skipped invalid JSON {filename}: {e}")
        return []

    if isinstance(data, list) and len(data) > 0 and isinstance(data[0], dict):
        sample = data[0]
        if "header" in sample or "titleUrl" in sample or "subtitles" in sample:
            return parse_youtube_json(content, duration_cache=duration_cache, track_matcher=matcher)

    if (
        "endsong" in filename.lower()
        or "streaming" in filename.lower()
        or isinstance(data, list)
    ):
        return parse_spotify_json(content)

    return []


def import_path(target_path: Path):
    init_db()
    db = SessionLocal()
    matcher, duration_cache = get_matcher_and_cache(db)

    files_to_process = []
    if target_path.is_file():
        files_to_process.append(target_path)
    elif target_path.is_dir():
        for root, _, files in os.walk(target_path):
            for f in files:
                ext = f.lower()
                if ext.endswith(".json") or ext.endswith(".zip"):
                    files_to_process.append(Path(root) / f)

    if not files_to_process:
        print(f"No .json or .zip files found in {target_path}")
        return

    print(f"Found {len(files_to_process)} file(s) to process.")
    all_streams = []

    for p in files_to_process:
        print(f"Processing: {p.name}")
        if p.name.lower().endswith(".zip"):
            try:
                with zipfile.ZipFile(p) as z:
                    for zname in z.namelist():
                        if zname.lower().endswith(".json"):
                            with z.open(zname) as f:
                                content = f.read().decode("utf-8", errors="replace")
                                streams = import_json_content(content, zname, db, matcher, duration_cache)
                                all_streams.extend(streams)
            except Exception as e:
                print(f"  [!] Failed to read zip {p.name}: {e}")
        elif p.name.lower().endswith(".json"):
            try:
                content = p.read_text(encoding="utf-8", errors="replace")
                streams = import_json_content(content, p.name, db, matcher, duration_cache)
                all_streams.extend(streams)
            except Exception as e:
                print(f"  [!] Failed to read {p.name}: {e}")

    if not all_streams:
        print("No valid Spotify or YouTube Music streams found.")
        db.close()
        return

    print(f"Extracted {len(all_streams)} total streams. Deduplicating...")
    unique_candidates = {}
    for s in all_streams:
        if s.id not in unique_candidates:
            unique_candidates[s.id] = s

    existing_ids = get_existing_stream_ids(db, list(unique_candidates.keys()))

    new_streams = []
    sp = 0
    yt = 0

    for stream_id, s in unique_candidates.items():
        if stream_id not in existing_ids:
            new_streams.append(s)
            if s.platform == "spotify":
                sp += 1
            else:
                yt += 1

    if new_streams:
        bulk_insert_streams(db, new_streams, chunk_size=1000)

    total = db.query(Stream).count()
    print("\n--- Import Summary ---")
    print(f"New streams imported: {len(new_streams)} ({sp} Spotify, {yt} YouTube Music)")
    print(f"Skipped duplicates:   {len(all_streams) - len(new_streams)}")
    print(f"Total streams in DB:  {total}")
    db.close()


def print_stats():
    init_db()
    db = SessionLocal()
    summary = get_summary_stats(db)
    print("\n=== moosik Analytics Summary ===")
    print(f"Total Streams:     {summary.total_streams:,}")
    print(f"Qualified Plays:   {summary.total_plays:,}")
    print(f"Total Playtime:    {summary.total_playtime_hours:,.1f} hours ({summary.total_playtime_minutes:,.1f} minutes)")
    print(f"Unique Artists:    {summary.unique_artists:,}")
    print(f"Unique Tracks:     {summary.unique_tracks:,}")
    print(f"Spotify Share:     {summary.spotify_hours:,.1f}h ({summary.spotify_percent}%)")
    print(f"YouTube Music:     {summary.youtube_hours:,.1f}h ({summary.youtube_percent}%)")
    db.close()


def main():
    parser = argparse.ArgumentParser(description="moosik CLI - Local music history manager")
    subparsers = parser.add_subparsers(dest="command")

    import_parser = subparsers.add_parser("import", help="Import Spotify / Takeout files or folders")
    import_parser.add_argument("path", help="Path to JSON file, ZIP archive, or directory")

    subparsers.add_parser("stats", help="Display summary stats from local database")

    args = parser.parse_args()
    if args.command == "import":
        import_path(Path(args.path))
    elif args.command == "stats":
        print_stats()
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
