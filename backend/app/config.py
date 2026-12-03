import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.getenv("MOOSIK_DB_PATH", str(BASE_DIR / "moosik.db")))
DATABASE_URL = f"sqlite:///{DB_PATH.as_posix()}"

DEFAULT_TIMEZONE = os.getenv("MOOSIK_TIMEZONE", "Asia/Kolkata")
DEFAULT_YT_DURATION_MS = 210_000  # 3.5 minutes
QUALIFIED_PLAY_THRESHOLD_MS = 30_000  # 30 seconds
FUZZY_MATCH_THRESHOLD = 90.0
MUSICBRAINZ_RATE_LIMIT_SECONDS = 1.0

# Playlist & Companion Settings
YTM_AUTH_FILE = BASE_DIR / "oauth.json"
YTM_HEADERS_FILE = BASE_DIR / "browser.json"
SPOTIFY_CACHE_FILE = BASE_DIR / ".spotify_cache"
ARTWORK_CACHE_DIR = Path(os.getenv("MOOSIK_ARTWORK_CACHE_DIR", str(BASE_DIR / ".artwork_cache")))
AGY_CLI_PATH = Path(os.getenv("AGY_CLI_PATH", r"C:\Users\naman\AppData\Local\agy\bin\agy.exe"))
