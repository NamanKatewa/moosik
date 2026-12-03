import json
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
import requests
from ytmusicapi import YTMusic
from ytmusicapi.auth.oauth import OAuthCredentials
from ytmusicapi.setup import setup_browser
from ..config import YTM_AUTH_FILE, YTM_HEADERS_FILE
from ..models import YTMAuthStatus, YTMPlaylistDetail, YTMPlaylistSummary, YTMTrackItem

logger = logging.getLogger("moosik.ytm")

CACHE_TTL_SECONDS = 300  # 5 minutes


def optimize_thumb_url(url: Optional[str], size: int = 240) -> Optional[str]:
    """Rewrite artwork URLs to compact, cache-consistent sizes matching their UI slot."""
    if not url or not isinstance(url, str):
        return url

    if (
        "lh3.googleusercontent.com" in url
        or "yt3.googleusercontent.com" in url
        or "yt3.ggpht.com" in url
    ):
        updated = re.sub(
            r"=(?:w\d+-h\d+|s\d+)[^&\s]*",
            f"=w{size}-h{size}-l85-rj-rw",
            url,
        )
        return updated

    if "is1-ssl.mzstatic.com" in url:
        return re.sub(r"\d+x\d+bb\.(jpg|png)", f"{size}x{size}bb.jpg", url)

    if "i.ytimg.com" in url and "?" not in url and size <= 240:
        for variant in ("/hqdefault.jpg", "/sddefault.jpg", "/maxresdefault.jpg"):
            if variant in url:
                return url.replace(variant, "/mqdefault.jpg")

    return url


class YTMService:
    _instance: Optional[YTMusic] = None
    _auth_type: Optional[str] = None
    _generation: int = 0
    _cache_lock = threading.RLock()
    _auth_status_cache: Optional[Tuple[float, YTMAuthStatus]] = None
    _library_playlists_cache: Dict[int, Tuple[float, List[YTMPlaylistSummary]]] = {}

    @classmethod
    def get_client(cls) -> Optional[YTMusic]:
        if cls._instance is not None:
            return cls._instance

        # Try OAuth first
        if YTM_AUTH_FILE.exists():
            try:
                cls._instance = YTMusic(str(YTM_AUTH_FILE))
                cls._auth_type = "oauth"
                return cls._instance
            except Exception as e:
                logger.warning(f"Failed to load YTM OAuth token: {e}")

        # Try Browser headers fallback
        if YTM_HEADERS_FILE.exists():
            try:
                cls._instance = YTMusic(str(YTM_HEADERS_FILE))
                cls._auth_type = "browser"
                return cls._instance
            except Exception as e:
                logger.warning(f"Failed to load YTM Browser headers: {e}")

        return None

    @classmethod
    def invalidate_caches(cls):
        with cls._cache_lock:
            cls._auth_status_cache = None
            cls._library_playlists_cache.clear()
            cls._generation += 1

    @classmethod
    def reset(cls):
        cls._instance = None
        cls._auth_type = None
        cls.invalidate_caches()

    @classmethod
    def get_auth_status(cls, force_refresh: bool = False) -> YTMAuthStatus:
        with cls._cache_lock:
            if not force_refresh and cls._auth_status_cache:
                ts, cached = cls._auth_status_cache
                if (time.time() - ts) < CACHE_TTL_SECONDS:
                    return cached

        client = cls.get_client()
        if not client:
            status = YTMAuthStatus(is_authenticated=False)
            with cls._cache_lock:
                cls._auth_status_cache = (time.time(), status)
            return status

        try:
            # Check user library to verify token validity
            client.get_library_playlists(limit=1)
            account_name = "Connected Account"
            channel_id = None
            try:
                # Some versions of ytmusicapi provide get_account_info
                info = getattr(client, "get_account_info", lambda: {})()
                if info and isinstance(info, dict):
                    account_name = info.get("accountName", account_name)
                    channel_id = info.get("channelId", None)
            except Exception:
                pass

            status = YTMAuthStatus(
                is_authenticated=True,
                auth_type=cls._auth_type,
                account_name=account_name,
                channel_id=channel_id,
            )
            with cls._cache_lock:
                cls._auth_status_cache = (time.time(), status)
            return status
        except Exception as e:
            logger.error(f"Error checking YTM auth validity: {e}")
            return YTMAuthStatus(
                is_authenticated=False,
                error=str(e),
            )

    @classmethod
    def start_oauth(cls, client_id: str, client_secret: str) -> Dict[str, Any]:
        creds = OAuthCredentials(client_id, client_secret)
        code_data = creds.get_code()
        return code_data

    @classmethod
    def finish_oauth(cls, client_id: str, client_secret: str, device_code: str) -> bool:
        creds = OAuthCredentials(client_id, client_secret)
        raw_token = creds.token_from_code(device_code)
        
        # Save token with credentials metadata for automatic refresh
        token_data = dict(raw_token)
        token_data["client_id"] = client_id
        token_data["client_secret"] = client_secret

        with open(YTM_AUTH_FILE, "w", encoding="utf-8") as f:
            json.dump(token_data, f, indent=2)

        cls.reset()
        client = cls.get_client()
        return client is not None

    @classmethod
    def setup_browser(cls, headers_raw: str) -> bool:
        setup_browser(filepath=str(YTM_HEADERS_FILE), headers_raw=headers_raw)
        cls.reset()
        client = cls.get_client()
        return client is not None

    @classmethod
    def logout(cls):
        if YTM_AUTH_FILE.exists():
            YTM_AUTH_FILE.unlink(missing_ok=True)
        if YTM_HEADERS_FILE.exists():
            YTM_HEADERS_FILE.unlink(missing_ok=True)
        cls.reset()

    @classmethod
    def get_library_playlists(cls, limit: int = 100, force_refresh: bool = False) -> List[YTMPlaylistSummary]:
        with cls._cache_lock:
            if not force_refresh and limit in cls._library_playlists_cache:
                ts, cached = cls._library_playlists_cache[limit]
                if (time.time() - ts) < CACHE_TTL_SECONDS:
                    return cached

        client = cls.get_client()
        if not client:
            raise RuntimeError("YouTube Music is not authenticated.")

        raw_playlists = client.get_library_playlists(limit=limit)
        results = []
        for p in raw_playlists:
            # Normalize thumbnail to compact card size
            thumbs = p.get("thumbnails", [])
            raw_thumb = thumbs[-1].get("url") if thumbs else None
            thumb_url = optimize_thumb_url(raw_thumb, size=240)
            
            # Count string to int
            count_str = str(p.get("count", 0))
            count = 0
            try:
                count = int("".join(filter(str.isdigit, count_str))) if count_str else 0
            except ValueError:
                count = 0

            results.append(
                YTMPlaylistSummary(
                    id=p.get("playlistId") or "",
                    title=p.get("title") or "Untitled Playlist",
                    description=p.get("description"),
                    track_count=count,
                    privacy=p.get("privacy", "PRIVATE"),
                    thumbnail_url=thumb_url,
                )
            )
        with cls._cache_lock:
            cls._library_playlists_cache[limit] = (time.time(), results)
        return results

    @classmethod
    def get_playlist_detail(cls, playlist_id: str, limit: int = 2000) -> YTMPlaylistDetail:
        client = cls.get_client()
        if not client:
            raise RuntimeError("YouTube Music is not authenticated.")

        raw = client.get_playlist(playlist_id, limit=limit)
        thumbs = raw.get("thumbnails", [])
        thumb_url = optimize_thumb_url(thumbs[-1].get("url") if thumbs else None, size=544)

        tracks = []
        for t in raw.get("tracks", []):
            vid = t.get("videoId")
            if not vid:
                continue

            artists = t.get("artists", [])
            artist_name = ", ".join([a.get("name", "") for a in artists]) if artists else (t.get("artist") or "Unknown Artist")
            album_name = t.get("album", {}).get("name") if isinstance(t.get("album"), dict) else None
            
            track_thumbs = t.get("thumbnails", [])
            track_thumb = optimize_thumb_url(
                track_thumbs[-1].get("url") if track_thumbs else None,
                size=160,
            )

            tracks.append(
                YTMTrackItem(
                    video_id=vid,
                    title=t.get("title") or "Unknown Track",
                    artist=artist_name,
                    album=album_name,
                    duration_seconds=t.get("duration_seconds"),
                    set_video_id=t.get("setVideoId"),
                    thumbnail_url=track_thumb,
                    is_explicit=bool(t.get("isExplicit", False)),
                    is_available=bool(t.get("isAvailable", True)),
                )
            )

        return YTMPlaylistDetail(
            id=playlist_id,
            title=raw.get("title") or "Untitled Playlist",
            description=raw.get("description"),
            privacy=raw.get("privacy", "PRIVATE"),
            track_count=len(tracks),
            thumbnail_url=thumb_url,
            tracks=tracks,
        )

    @classmethod
    def create_playlist(
        cls,
        title: str,
        description: str = "",
        privacy_status: str = "PRIVATE",
        video_ids: Optional[List[str]] = None,
    ) -> str:
        client = cls.get_client()
        if not client:
            raise RuntimeError("YouTube Music is not authenticated.")

        playlist_id = client.create_playlist(
            title=title,
            description=description,
            privacy_status=privacy_status,
            video_ids=video_ids,
        )
        cls.invalidate_caches()
        return str(playlist_id)

    @classmethod
    def add_tracks(cls, playlist_id: str, video_ids: List[str], duplicates_ok: bool = False):
        client = cls.get_client()
        if not client:
            raise RuntimeError("YouTube Music is not authenticated.")
        if not video_ids:
            return

        client.add_playlist_items(playlist_id, video_ids, duplicates=duplicates_ok)
        cls.invalidate_caches()

    @classmethod
    def remove_tracks(cls, playlist_id: str, items: List[Dict[str, str]]):
        """
        items: list of dicts with {"videoId": ..., "setVideoId": ...}
        """
        client = cls.get_client()
        if not client:
            raise RuntimeError("YouTube Music is not authenticated.")
        if not items:
            return

        client.remove_playlist_items(playlist_id, items)
        cls.invalidate_caches()

    @classmethod
    def search_track(cls, query: str) -> Optional[Dict[str, Any]]:
        client = cls.get_client()
        if not client:
            # Can still search in unauthenticated mode for basic resolution
            client = YTMusic()

        try:
            results = client.search(query, filter="songs", limit=5)
            if not results:
                results = client.search(query, filter="videos", limit=5)
            if not results:
                return None

            best = results[0]
            artists = best.get("artists", [])
            artist_name = ", ".join([a.get("name", "") for a in artists]) if artists else (best.get("artist") or "")
            thumbs = best.get("thumbnails", [])
            thumb_url = optimize_thumb_url(
                thumbs[-1].get("url") if thumbs else None,
                size=160,
            )

            return {
                "video_id": best.get("videoId"),
                "title": best.get("title"),
                "artist": artist_name,
                "duration_seconds": best.get("duration_seconds"),
                "thumbnail_url": thumb_url,
                "is_official_audio": best.get("resultType") == "song",
            }
        except Exception as e:
            logger.error(f"Search error for query '{query}': {e}")
            return None
