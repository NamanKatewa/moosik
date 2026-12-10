import asyncio
import hashlib
import logging
import os
import time
from collections import OrderedDict
from pathlib import Path
from typing import Dict, Iterable, Optional, Tuple
from urllib.parse import urlparse

import httpx

from ..config import ARTWORK_CACHE_DIR

logger = logging.getLogger("moosik.artwork_cache")

MAX_MEMORY_ITEMS = 256
MAX_MEMORY_BYTES = 48 * 1024 * 1024  # 48 MB RAM budget
MAX_DISK_FILES = 2500
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB safety cap
PRUNE_WRITE_INTERVAL = 50
PRUNE_MIN_SECONDS = 60.0

_EXT_TO_MIME = {
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
}
_MIME_TO_EXT = {
    "image/webp": ".webp",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
}

_MEMORY_CACHE: "OrderedDict[str, Tuple[bytes, str]]" = OrderedDict()
_MEMORY_BYTES = 0
_DISK_INDEX: "OrderedDict[str, Tuple[Path, str]]" = OrderedDict()
_IN_FLIGHT: Dict[str, asyncio.Task[Tuple[bytes, str]]] = {}
_FETCH_SEMAPHORE: Optional[asyncio.Semaphore] = None
_HTTP_CLIENT: Optional[httpx.AsyncClient] = None
_WRITES_SINCE_PRUNE = 0
_LAST_PRUNE_TS = 0.0
_PRUNE_IN_FLIGHT = False


def is_allowed_artwork_url(url: str) -> bool:
    if not url or len(url) > 2048:
        return False
    try:
        parsed = urlparse(url)
    except Exception:
        return False

    if parsed.scheme not in ("https", "http"):
        return False
    host = (parsed.hostname or "").lower()
    if not host:
        return False

    if (
        host == "yt3.ggpht.com"
        or host == "i.ytimg.com"
        or host == "i.scdn.co"
        or host == "mosaic.scdn.co"
        or host.endswith(".googleusercontent.com")
        or host.endswith(".mzstatic.com")
        or host.endswith(".spotifycdn.com")
    ):
        return True

    if host == "music.youtube.com" and parsed.path.startswith("/image/"):
        return True

    if host == "www.gstatic.com" and (
        parsed.path.startswith("/youtube/") or parsed.path.startswith("/music/")
    ):
        return True

    return False


def _cache_key(url: str) -> str:
    return hashlib.sha256(url.encode("utf-8")).hexdigest()


def _ensure_cache_dir() -> Path:
    ARTWORK_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return ARTWORK_CACHE_DIR


def _remember_disk_entry(key: str, path: Path, mime: str) -> None:
    _DISK_INDEX[key] = (path, mime)
    _DISK_INDEX.move_to_end(key)
    while len(_DISK_INDEX) > MAX_DISK_FILES:
        _DISK_INDEX.popitem(last=False)


def _find_disk_entry(key: str) -> Optional[Tuple[Path, str]]:
    indexed = _DISK_INDEX.get(key)
    if indexed is not None:
        if indexed[0].is_file():
            _DISK_INDEX.move_to_end(key)
            return indexed
        _DISK_INDEX.pop(key, None)

    cache_dir = ARTWORK_CACHE_DIR
    if not cache_dir.exists():
        return None
    for ext, mime in _EXT_TO_MIME.items():
        path = cache_dir / f"{key}{ext}"
        if path.is_file():
            _remember_disk_entry(key, path, mime)
            return path, mime
    return None


def has_cached_artwork(url: str) -> bool:
    if not is_allowed_artwork_url(url):
        return False
    key = _cache_key(url)
    if key in _MEMORY_CACHE:
        return True
    return _find_disk_entry(key) is not None


def _put_memory(key: str, data: bytes, mime: str) -> None:
    global _MEMORY_BYTES
    size = len(data)
    if size > 1536 * 1024:
        return

    existing = _MEMORY_CACHE.pop(key, None)
    if existing is not None:
        _MEMORY_BYTES -= len(existing[0])

    _MEMORY_CACHE[key] = (data, mime)
    _MEMORY_BYTES += size
    while len(_MEMORY_CACHE) > MAX_MEMORY_ITEMS or _MEMORY_BYTES > MAX_MEMORY_BYTES:
        _, (evicted_data, _) = _MEMORY_CACHE.popitem(last=False)
        _MEMORY_BYTES -= len(evicted_data)


def _prune_disk_if_needed(cache_dir: Path) -> None:
    global _PRUNE_IN_FLIGHT
    try:
        entries = []
        with os.scandir(cache_dir) as it:
            for entry in it:
                if entry.name.endswith(".tmp"):
                    continue
                if entry.is_file(follow_symlinks=False):
                    try:
                        entries.append((entry.stat(follow_symlinks=False).st_mtime, entry.path))
                    except OSError:
                        pass
        if len(entries) <= MAX_DISK_FILES:
            return
        entries.sort(key=lambda item: item[0])
        excess = len(entries) - MAX_DISK_FILES + 200
        for _, old_path in entries[:excess]:
            try:
                os.unlink(old_path)
            except OSError:
                pass
    except Exception as e:
        logger.debug(f"Artwork disk prune skipped: {e}")
    finally:
        _PRUNE_IN_FLIGHT = False


def _maybe_schedule_prune(cache_dir: Path) -> None:
    global _WRITES_SINCE_PRUNE, _LAST_PRUNE_TS, _PRUNE_IN_FLIGHT
    _WRITES_SINCE_PRUNE += 1
    now = time.time()
    if (
        not _PRUNE_IN_FLIGHT
        and _WRITES_SINCE_PRUNE >= PRUNE_WRITE_INTERVAL
        and (now - _LAST_PRUNE_TS) >= PRUNE_MIN_SECONDS
    ):
        _WRITES_SINCE_PRUNE = 0
        _LAST_PRUNE_TS = now
        _PRUNE_IN_FLIGHT = True
        asyncio.create_task(asyncio.to_thread(_prune_disk_if_needed, cache_dir))


def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
        _HTTP_CLIENT = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=24, max_keepalive_connections=24),
            timeout=httpx.Timeout(10.0, connect=5.0),
            follow_redirects=True,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                ),
                "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            },
        )
    return _HTTP_CLIENT


def _get_semaphore() -> asyncio.Semaphore:
    global _FETCH_SEMAPHORE
    if _FETCH_SEMAPHORE is None:
        _FETCH_SEMAPHORE = asyncio.Semaphore(16)
    return _FETCH_SEMAPHORE


async def close_artwork_client() -> None:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is not None and not _HTTP_CLIENT.is_closed:
        await _HTTP_CLIENT.aclose()
    _HTTP_CLIENT = None


async def _download_and_store(url: str, key: str) -> Tuple[bytes, str]:
    sem = _get_semaphore()
    client = _get_http_client()
    last_err: Optional[Exception] = None

    async with sem:
        for attempt in range(2):
            try:
                resp = await client.get(url)
                if resp.status_code != 200:
                    raise RuntimeError(f"Upstream image status {resp.status_code}")

                raw_ct = (resp.headers.get("content-type") or "image/jpeg").split(";")[0].strip().lower()
                if not raw_ct.startswith("image/"):
                    raise RuntimeError(f"Unexpected content-type: {raw_ct}")

                data = resp.content
                if not data or len(data) > MAX_IMAGE_BYTES:
                    raise RuntimeError(f"Invalid image size: {len(data)}")

                ext = _MIME_TO_EXT.get(raw_ct, ".jpg")
                mime = _EXT_TO_MIME.get(ext, "image/jpeg")

                cache_dir = _ensure_cache_dir()
                target = cache_dir / f"{key}{ext}"
                tmp = cache_dir / f"{key}{ext}.tmp"
                await asyncio.to_thread(tmp.write_bytes, data)
                await asyncio.to_thread(os.replace, tmp, target)
                _remember_disk_entry(key, target, mime)
                _maybe_schedule_prune(cache_dir)

                _put_memory(key, data, mime)
                return data, mime
            except (httpx.TransportError, RuntimeError) as e:
                last_err = e
                if attempt == 0:
                    await asyncio.sleep(0.15)
                    continue
                raise

    raise last_err or RuntimeError("Failed to fetch artwork")


async def get_cached_artwork(url: str) -> Tuple[bytes, str]:
    if not is_allowed_artwork_url(url):
        raise ValueError("Artwork URL host is not allowlisted.")

    key = _cache_key(url)

    mem = _MEMORY_CACHE.get(key)
    if mem is not None:
        _MEMORY_CACHE.move_to_end(key)
        return mem

    disk = await asyncio.to_thread(_find_disk_entry, key)
    if disk is not None:
        path, mime = disk
        data = await asyncio.to_thread(path.read_bytes)
        _put_memory(key, data, mime)
        return data, mime

    task = _IN_FLIGHT.get(key)
    if task is None:
        task = asyncio.create_task(_download_and_store(url, key))
        _IN_FLIGHT[key] = task

    try:
        return await task
    finally:
        if _IN_FLIGHT.get(key) is task and task.done():
            _IN_FLIGHT.pop(key, None)


async def prewarm_artwork_urls(urls: Iterable[Optional[str]], max_items: int = 36) -> None:
    targets = []
    seen = set()
    for raw in urls:
        if not raw or raw in seen:
            continue
        seen.add(raw)
        if is_allowed_artwork_url(raw) and not has_cached_artwork(raw):
            targets.append(raw)
        if len(targets) >= max_items:
            break

    if not targets:
        return

    bg_sem = asyncio.Semaphore(6)

    async def warm_one(u: str) -> None:
        async with bg_sem:
            try:
                await get_cached_artwork(u)
            except Exception as e:
                logger.debug(f"Artwork prewarm skipped for {u[:60]}: {e}")

    await asyncio.gather(*(warm_one(u) for u in targets), return_exceptions=True)
