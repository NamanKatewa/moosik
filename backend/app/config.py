import datetime
import os
import shutil
import sqlite3
import sys
from pathlib import Path
from typing import Optional


def _default_data_dir() -> Path:
    env_dir = (os.getenv("MOOSIK_DATA_DIR") or "").strip()
    if env_dir:
        return Path(env_dir).expanduser()

    if sys.platform == "win32":
        appdata = os.getenv("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(appdata) / "moosik"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "moosik"
    xdg_data = os.getenv("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(xdg_data) / "moosik"


def _detect_local_timezone() -> str:
    env_tz = (os.getenv("MOOSIK_TIMEZONE") or "").strip()
    if env_tz:
        return env_tz
    try:
        tz = datetime.datetime.now().astimezone().tzinfo
        key = getattr(tz, "key", None)
        if key:
            return str(key)
    except Exception:
        pass
    return "local"


def _find_optional_agy() -> Optional[Path]:
    env_path = (os.getenv("AGY_CLI_PATH") or "").strip()
    if env_path:
        p = Path(env_path).expanduser()
        if p.exists():
            return p
    found = shutil.which("agy")
    return Path(found) if found else None


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = _default_data_dir()
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = Path(os.getenv("MOOSIK_DB_PATH", str(DATA_DIR / "moosik.db")))
DB_PATH.parent.mkdir(parents=True, exist_ok=True)


def _migrate_legacy_data_once() -> None:
    # Keep existing start.bat users' history when dev switches to the new data folder.
    # This copies data and leaves every legacy file untouched.
    legacy_db = BASE_DIR / "moosik.db"
    if os.getenv("MOOSIK_DB_PATH") or DB_PATH.exists() or not legacy_db.exists():
        return
    source = sqlite3.connect(f"file:{legacy_db.as_posix()}?mode=ro", uri=True)
    target = sqlite3.connect(str(DB_PATH))
    try:
        source.backup(target)
    finally:
        target.close()
        source.close()

    for name in ("oauth.json", "browser.json", ".spotify_cache"):
        old_path = BASE_DIR / name
        new_path = DATA_DIR / name
        if old_path.exists() and not new_path.exists():
            if old_path.is_dir():
                shutil.copytree(old_path, new_path)
            else:
                shutil.copy2(old_path, new_path)

    old_artwork = BASE_DIR / ".artwork_cache"
    new_artwork = DATA_DIR / ".artwork_cache"
    if old_artwork.is_dir() and not new_artwork.exists():
        shutil.copytree(old_artwork, new_artwork)


_migrate_legacy_data_once()
DATABASE_URL = f"sqlite:///{DB_PATH.as_posix()}"

DEFAULT_TIMEZONE = _detect_local_timezone()
DEFAULT_YT_DURATION_MS = 210_000  # 3.5 minutes
QUALIFIED_PLAY_THRESHOLD_MS = 30_000  # 30 seconds
FUZZY_MATCH_THRESHOLD = 90.0
MUSICBRAINZ_RATE_LIMIT_SECONDS = 1.0

# Playlist & Companion Settings
YTM_AUTH_FILE = DATA_DIR / "oauth.json"
YTM_HEADERS_FILE = DATA_DIR / "browser.json"
# Netscape-format cookie jar exported from the signed-in browser for yt-dlp streams.
YTDLP_COOKIE_FILE = DATA_DIR / ".ytdlp-cookies.txt"
SPOTIFY_CACHE_FILE = DATA_DIR / ".spotify_cache"
ARTWORK_CACHE_DIR = Path(os.getenv("MOOSIK_ARTWORK_CACHE_DIR", str(DATA_DIR / ".artwork_cache")))
ARTWORK_CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Runtime server settings (injected by Electron desktop host)
BACKEND_PORT = int(os.getenv("MOOSIK_PORT", "17890"))
FRONTEND_URL = (os.getenv("MOOSIK_FRONTEND_URL") or "").strip().rstrip("/")
COMMUNITY_LYRICS_URL = (
    os.getenv("MOOSIK_COMMUNITY_LYRICS_URL") or "https://moosik-lyrics-cache.namankatewa.workers.dev"
).strip().rstrip("/")

# Optional legacy agy CLI (never required)
AGY_CLI_PATH: Optional[Path] = _find_optional_agy()
