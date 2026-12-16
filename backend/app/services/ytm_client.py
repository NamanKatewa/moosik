import configparser
import json
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple, TypeVar
from yt_dlp.cookies import extract_cookies_from_browser
from ytmusicapi import YTMusic
from ytmusicapi.auth.oauth import OAuthCredentials
from ytmusicapi.helpers import get_authorization, initialize_headers, sapisid_from_cookie
from ytmusicapi.setup import setup_browser
from ..config import YTDLP_COOKIE_FILE, YTM_AUTH_FILE, YTM_HEADERS_FILE
from ..database import SessionLocal
from ..models import Setting, YTMAuthStatus, YTMPlaylistDetail, YTMPlaylistSummary, YTMTrackItem

logger = logging.getLogger("moosik.ytm")

CACHE_TTL_SECONDS = 300  # 5 minutes
T = TypeVar("T")

_SETTING_GOOGLE_CLIENT_ID = "google_client_id"
_SETTING_GOOGLE_CLIENT_SECRET = "google_client_secret"
_SETTING_SYNC_BROWSER = "ytm_sync_browser"
_YTM_ORIGIN = "https://music.youtube.com"
_YTM_COOKIE_DOMAINS = (
    ".youtube.com",
    "youtube.com",
    "www.youtube.com",
    ".music.youtube.com",
    "music.youtube.com",
)


def _atomic_write_json(path: Path, data: Any) -> None:
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=True, indent=2, sort_keys=True)
    os.replace(tmp_path, path)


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
    _read_lock = threading.RLock()
    _auth_status_cache: Optional[Tuple[float, YTMAuthStatus]] = None
    _library_playlists_cache: Dict[int, Tuple[float, List[YTMPlaylistSummary]]] = {}

    @classmethod
    def _get_setting(cls, key: str) -> Optional[str]:
        db = SessionLocal()
        try:
            row = db.query(Setting).filter(Setting.key == key).first()
            return row.value.strip() if row and row.value else None
        except Exception as e:
            logger.debug(f"Could not read setting '{key}': {e}")
            return None
        finally:
            db.close()

    @classmethod
    def _set_setting(cls, key: str, value: Optional[str]) -> None:
        db = SessionLocal()
        try:
            row = db.query(Setting).filter(Setting.key == key).first()
            if value is None or value == "":
                if row:
                    db.delete(row)
            elif row:
                row.value = value
            else:
                db.add(Setting(key=key, value=value))
            db.commit()
        except Exception as e:
            db.rollback()
            logger.warning(f"Could not persist setting '{key}': {e}")
        finally:
            db.close()

    @classmethod
    def _load_oauth_credentials(cls, raw_token: Dict[str, Any]) -> Optional[OAuthCredentials]:
        json_cid = (raw_token.get("client_id") or "").strip()
        json_csec = (raw_token.get("client_secret") or "").strip()
        db_cid = cls._get_setting(_SETTING_GOOGLE_CLIENT_ID) or ""
        db_csec = cls._get_setting(_SETTING_GOOGLE_CLIENT_SECRET) or ""
        client_id = json_cid or db_cid
        client_secret = json_csec or db_csec
        if client_id and client_secret:
            if not db_cid and json_cid:
                cls._set_setting(_SETTING_GOOGLE_CLIENT_ID, client_id)
            if not db_csec and json_csec:
                cls._set_setting(_SETTING_GOOGLE_CLIENT_SECRET, client_secret)
            return OAuthCredentials(client_id, client_secret)
        return None

    @classmethod
    def get_client(cls) -> Optional[YTMusic]:
        with cls._cache_lock:
            if cls._instance is not None:
                return cls._instance

            # Try OAuth first (auto-refreshes access_token via RefreshingToken)
            if YTM_AUTH_FILE.exists():
                try:
                    with open(YTM_AUTH_FILE, "r", encoding="utf-8") as f:
                        raw_token = json.load(f)

                    if isinstance(raw_token, dict):
                        # Ensure expires_at exists so OAuthToken.is_oauth() passes even on legacy files
                        if "expires_at" not in raw_token and "refresh_token" in raw_token:
                            raw_token["expires_at"] = 0
                            _atomic_write_json(YTM_AUTH_FILE, raw_token)

                        creds = cls._load_oauth_credentials(raw_token)
                        if creds is None:
                            raise RuntimeError(
                                "Google Client ID / Secret missing for oauth.json. Reconnect Google OAuth in Settings."
                            )
                        cls._instance = YTMusic(str(YTM_AUTH_FILE), oauth_credentials=creds)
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
            with cls._read_lock:
                cls._auth_status_cache = None
                cls._library_playlists_cache.clear()
                cls._generation += 1

    @classmethod
    def reset(cls):
        with cls._cache_lock:
            cls._instance = None
            cls._auth_type = None
            cls.invalidate_caches()

    @classmethod
    def _verify_client_account(cls, client: YTMusic) -> Tuple[str, Optional[str], Optional[str]]:
        """Verify live signed-in session via account_menu. Raises if signed out or expired."""
        info = client.get_account_info()
        if not isinstance(info, dict) or not info.get("accountName"):
            raise RuntimeError("YouTube Music returned an empty account profile.")
        account_name = str(info["accountName"])
        channel_id = info.get("channelHandle") or info.get("channelId")
        account_photo_url = info.get("accountPhotoUrl") or None
        return account_name, channel_id, account_photo_url

    @classmethod
    def _discover_zen_profiles(cls) -> List[Path]:
        appdata = os.environ.get("APPDATA")
        if not appdata:
            return []
        zen_root = Path(appdata) / "zen"
        profiles: List[Path] = []
        profiles_ini = zen_root / "profiles.ini"
        if profiles_ini.exists():
            cp = configparser.ConfigParser()
            try:
                cp.read(profiles_ini, encoding="utf-8")
                ordered: List[Tuple[int, Path]] = []
                for section in cp.sections():
                    if not cp.has_option(section, "Path"):
                        continue
                    rel = cp.get(section, "Path")
                    is_rel = cp.getboolean(section, "IsRelative", fallback=True)
                    p = (zen_root / rel) if is_rel else Path(rel)
                    if (p / "cookies.sqlite").exists():
                        is_default = 0 if cp.getboolean(section, "Default", fallback=False) else 1
                        ordered.append((is_default, p))
                ordered.sort(key=lambda x: x[0])
                profiles.extend(p for _, p in ordered)
            except Exception as e:
                logger.debug(f"Could not parse Zen profiles.ini: {e}")

        profiles_dir = zen_root / "Profiles"
        if profiles_dir.exists():
            for p in profiles_dir.iterdir():
                if p.is_dir() and (p / "cookies.sqlite").exists() and p not in profiles:
                    profiles.append(p)
        return profiles

    @classmethod
    def get_cookie_sources(cls) -> List[Tuple[str, Optional[str]]]:
        """Return (yt-dlp browser name, profile) pairs to try for stream extraction.

        The browser used for the last successful sync wins, then the usual auto-detect
        order (Zen/Firefox first) so stream extraction can reuse a live signed-in session.
        """
        spec = cls._get_setting(_SETTING_SYNC_BROWSER)
        targets: List[Tuple[str, str, Optional[str], str]] = []
        if spec:
            try:
                targets = cls._iter_browser_targets(spec)
            except Exception:
                targets = []
        try:
            for target in cls._iter_browser_targets("auto"):
                if all((target[1], target[2]) != (t[1], t[2]) for t in targets):
                    targets.append(target)
        except Exception:
            pass
        return [(browser, profile) for _label, browser, profile, _spec in targets]

    @classmethod
    def get_stored_browser_headers(cls) -> Dict[str, str]:
        """Headers saved by browser sync / in-app sign-in, lower-cased."""
        try:
            with open(YTM_HEADERS_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            return {}
        return {str(key).lower(): str(value) for key, value in data.items() if value}

    @classmethod
    def _extract_ytm_cookie_string(cls, jar: Any) -> str:
        # Process broader domain first so subdomain cookies override cleanly
        domain_rank = {d: i for i, d in enumerate(_YTM_COOKIE_DOMAINS)}
        matched: List[Tuple[int, str, str]] = []
        for c in jar:
            dom = (getattr(c, "domain", "") or "").lower()
            if dom in domain_rank and getattr(c, "name", None) and getattr(c, "value", None):
                matched.append((domain_rank[dom], c.name, c.value))
        matched.sort(key=lambda item: item[0])
        cookie_map: Dict[str, str] = {}
        for _, name, value in matched:
            cookie_map[name] = value
        return "; ".join(f"{k}={v}" for k, v in cookie_map.items())

    @classmethod
    def _build_and_verify_headers_from_jar(cls, jar: Any) -> Tuple[Dict[str, Any], str, Optional[str], Optional[str]]:
        cookie_str = cls._extract_ytm_cookie_string(jar)
        if not cookie_str:
            raise ValueError("No YouTube Music cookies found in browser.")

        try:
            sap = sapisid_from_cookie(cookie_str)
        except Exception as e:
            raise ValueError(
                "Missing YouTube Music sign-in cookie (__Secure-3PAPISID / SAPISID). Make sure you are signed into music.youtube.com in that browser."
            ) from e

        last_err: Optional[Exception] = None
        for authuser in ("0", "1"):
            headers = dict(initialize_headers())
            headers.update(
                {
                    "cookie": cookie_str,
                    "x-goog-authuser": authuser,
                    "x-origin": _YTM_ORIGIN,
                    "origin": _YTM_ORIGIN,
                    "authorization": get_authorization(f"{sap} {_YTM_ORIGIN}"),
                }
            )
            try:
                client = YTMusic(headers)
                account_name, channel_id, account_photo_url = cls._verify_client_account(client)
                return headers, account_name, channel_id, account_photo_url
            except Exception as e:
                last_err = e

        raise ValueError(
            f"Found YouTube cookies, but the account appears signed out ({last_err})."
        )

    @classmethod
    def _iter_browser_targets(cls, browser: str) -> List[Tuple[str, str, Optional[str], str]]:
        """Yield (display_label, yt_dlp_browser, profile, setting_spec) targets."""
        raw = (browser or "auto").strip()
        target_name = raw.lower()
        explicit_profile: Optional[str] = None
        if ":" in raw:
            bpart, ppart = raw.split(":", 1)
            target_name = bpart.strip().lower()
            explicit_profile = ppart.strip() or None

        targets: List[Tuple[str, str, Optional[str], str]] = []
        if target_name in ("auto", "zen"):
            for p in cls._discover_zen_profiles():
                if explicit_profile and p.name != explicit_profile and str(p) != explicit_profile:
                    continue
                targets.append((f"Zen ({p.name})", "firefox", str(p), f"zen:{p.name}"))

        standard_browsers = ("firefox", "brave", "vivaldi", "edge", "chrome", "opera")
        if target_name == "auto":
            for b in standard_browsers:
                targets.append((b.capitalize(), b, explicit_profile, b))
        elif target_name in standard_browsers:
            spec = f"{target_name}:{explicit_profile}" if explicit_profile else target_name
            targets.append((target_name.capitalize(), target_name, explicit_profile, spec))
        elif target_name != "zen":
            raise ValueError(f"Unsupported browser '{browser}'.")

        return targets

    @classmethod
    def sync_from_browser(
        cls,
        browser: str = "auto",
        save_preference: bool = True,
    ) -> Dict[str, Any]:
        targets = cls._iter_browser_targets(browser)
        if not targets:
            raise ValueError(
                "No supported browser profiles were found on this machine. Open Zen or Firefox signed into music.youtube.com, or paste Request Headers."
            )

        errors: List[str] = []
        for label, ytdlp_browser, profile, spec in targets:
            try:
                jar = extract_cookies_from_browser(ytdlp_browser, profile=profile)
                headers, account_name, channel_id, account_photo_url = cls._build_and_verify_headers_from_jar(jar)
                with cls._cache_lock:
                    _atomic_write_json(YTM_HEADERS_FILE, headers)
                    if YTM_AUTH_FILE.exists():
                        YTM_AUTH_FILE.unlink(missing_ok=True)
                    if YTDLP_COOKIE_FILE.exists():
                        YTDLP_COOKIE_FILE.unlink(missing_ok=True)
                    if save_preference:
                        cls._set_setting(_SETTING_SYNC_BROWSER, spec)
                    cls.reset()
                    cls._instance = YTMusic(str(YTM_HEADERS_FILE))
                    cls._auth_type = "browser"
                    cls._auth_status_cache = (
                        time.time(),
                        YTMAuthStatus(
                            is_authenticated=True,
                            auth_type="browser",
                            account_name=account_name,
                            channel_id=channel_id,
                            account_photo_url=account_photo_url,
                        ),
                    )
                return {
                    "success": True,
                    "browser": spec,
                    "label": label,
                    "account_name": account_name,
                    "channel_id": channel_id,
                    "account_photo_url": account_photo_url,
                    "message": f"Synced {account_name} from {label} (auto-refresh enabled).",
                }
            except Exception as e:
                err_txt = str(e)
                if "DPAPI" in err_txt or "cookie database" in err_txt:
                    errors.append(
                        f"{label}: Windows blocked cookie decryption while browser is locked/encrypted"
                    )
                else:
                    errors.append(f"{label}: {err_txt}")

        summary = "; ".join(errors[:3])
        raise ValueError(
            f"Could not sync signed-in YouTube Music cookies ({summary}). "
            "Sign into music.youtube.com in Zen or Firefox, or use Browser Headers / Google OAuth."
        )

    @classmethod
    def _try_auto_resync(cls) -> bool:
        sync_spec = cls._get_setting(_SETTING_SYNC_BROWSER)
        if not sync_spec:
            return False
        try:
            res = cls.sync_from_browser(sync_spec, save_preference=False)
            logger.info(
                f"Auto-refreshed expired YTM browser cookies from '{sync_spec}' for {res.get('account_name')}."
            )
            return True
        except Exception as e:
            logger.warning(f"Auto-resync from '{sync_spec}' failed: {e}")
            return False

    @classmethod
    def call_authed(cls, fn: Callable[[YTMusic], T]) -> T:
        client = cls.get_client()
        if not client:
            raise RuntimeError("YouTube Music is not authenticated.")
        try:
            return fn(client)
        except Exception as e:
            # Verify whether session actually expired vs normal API error
            try:
                cls._verify_client_account(client)
                valid = True
            except Exception:
                valid = False
            if valid:
                raise

            if cls._auth_type == "browser" and cls._try_auto_resync():
                refreshed = cls.get_client()
                if refreshed:
                    return fn(refreshed)

            cls.reset()
            raise RuntimeError(
                "YouTube Music session expired. Reconnect in Settings -> Connections."
            ) from e

    @classmethod
    def get_cached_auth_status(cls) -> Optional[YTMAuthStatus]:
        with cls._read_lock:
            if cls._auth_status_cache:
                ts, cached = cls._auth_status_cache
                if (time.time() - ts) < CACHE_TTL_SECONDS:
                    return cached
        return None

    @classmethod
    def get_auth_status(cls, force_refresh: bool = False) -> YTMAuthStatus:
        with cls._read_lock:
            if not force_refresh and cls._auth_status_cache:
                ts, cached = cls._auth_status_cache
                if (time.time() - ts) < CACHE_TTL_SECONDS:
                    return cached

        client = cls.get_client()
        if not client:
            error_msg = None
            if YTM_AUTH_FILE.exists():
                error_msg = "Google OAuth token could not be loaded. Reconnect Google OAuth in Settings."
            status = YTMAuthStatus(is_authenticated=False, error=error_msg)
            with cls._read_lock:
                cls._auth_status_cache = (time.time(), status)
            return status

        auth_type = cls._auth_type
        try:
            account_name, channel_id, account_photo_url = cls._verify_client_account(client)
            status = YTMAuthStatus(
                is_authenticated=True,
                auth_type=auth_type,
                account_name=account_name,
                channel_id=channel_id,
                account_photo_url=account_photo_url,
            )
            with cls._read_lock:
                cls._auth_status_cache = (time.time(), status)
            return status
        except Exception as e:
            logger.warning(f"YTM session check failed ({auth_type}): {e}")
            if auth_type == "browser" and cls._try_auto_resync():
                with cls._read_lock:
                    if cls._auth_status_cache:
                        return cls._auth_status_cache[1]

            cls.reset()
            hint = (
                "Browser session expired or signed out. Sync from your browser or paste fresh headers."
                if auth_type == "browser"
                else "Google OAuth session expired or was revoked. Reconnect Google OAuth."
            )
            status = YTMAuthStatus(
                is_authenticated=False,
                auth_type=auth_type,
                error=hint,
            )
            with cls._read_lock:
                cls._auth_status_cache = (time.time(), status)
            return status

    @classmethod
    def start_oauth(cls, client_id: str, client_secret: str) -> Dict[str, Any]:
        creds = OAuthCredentials(client_id, client_secret)
        code_data = creds.get_code()
        return code_data

    @classmethod
    def finish_oauth(cls, client_id: str, client_secret: str, device_code: str) -> bool:
        creds = OAuthCredentials(client_id, client_secret)
        raw_token = creds.token_from_code(device_code)

        # Persist credentials in SQLite because ytmusicapi's RefreshingToken.store_token()
        # overwrites oauth.json with only Token fields on subsequent refreshes.
        cls._set_setting(_SETTING_GOOGLE_CLIENT_ID, client_id.strip())
        cls._set_setting(_SETTING_GOOGLE_CLIENT_SECRET, client_secret.strip())

        expires_in = int(raw_token.get("expires_in", 3600))
        token_data = dict(raw_token)
        token_data["expires_at"] = raw_token.get("expires_at") or (int(time.time()) + expires_in)
        token_data["client_id"] = client_id.strip()
        token_data["client_secret"] = client_secret.strip()

        _atomic_write_json(YTM_AUTH_FILE, token_data)
        if YTM_HEADERS_FILE.exists():
            YTM_HEADERS_FILE.unlink(missing_ok=True)
        if YTDLP_COOKIE_FILE.exists():
            YTDLP_COOKIE_FILE.unlink(missing_ok=True)
        cls._set_setting(_SETTING_SYNC_BROWSER, None)

        cls.reset()
        client = cls.get_client()
        if client is None:
            return False
        cls._verify_client_account(client)
        return True

    @staticmethod
    def _normalize_browser_headers_raw(headers_raw: str) -> str:
        text = (headers_raw or "").strip()
        if not text:
            return text

        # Handle Chrome/Edge "Copy as fetch"
        if text.startswith("fetch(") or '"headers":' in text:
            import re
            match = re.search(r'"headers"\s*:\s*(\{[\s\S]*?\})', text)
            if match:
                try:
                    hdrs = json.loads(match.group(1))
                    if isinstance(hdrs, dict):
                        return "\n".join(
                            f"{k}: {v}"
                            for k, v in hdrs.items()
                            if not str(k).startswith(":") and v is not None
                        )
                except Exception:
                    pass

        # Handle "Copy as cURL"
        if text.lstrip().startswith("curl "):
            import re
            pairs = re.findall(r"(?:-H|--header)\s+['\"]([^'\"]+)['\"]", text)
            if pairs:
                lines = [p.strip() for p in pairs if not p.strip().startswith(":")]
                if lines:
                    return "\n".join(lines)

        # Standard raw headers: strip HTTP/2 pseudo-headers (:authority, :method, :path, :scheme)
        cleaned = []
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith(":"):
                continue
            if ":" not in stripped:
                continue
            cleaned.append(stripped)
        return "\n".join(cleaned) if cleaned else text

    @classmethod
    def setup_browser(cls, headers_raw: str) -> bool:
        normalized = cls._normalize_browser_headers_raw(headers_raw)
        headers_json = setup_browser(filepath=None, headers_raw=normalized)
        parsed = json.loads(headers_json)
        try:
            test_client = YTMusic(parsed)
            cls._verify_client_account(test_client)
        except Exception as e:
            raise ValueError(
                "Those request headers are signed out or expired. Sign into music.youtube.com and copy a fresh browse request."
            ) from e

        with cls._cache_lock:
            _atomic_write_json(YTM_HEADERS_FILE, parsed)
            if YTM_AUTH_FILE.exists():
                YTM_AUTH_FILE.unlink(missing_ok=True)
            cls._set_setting(_SETTING_SYNC_BROWSER, None)
            cls.reset()
            return cls.get_client() is not None

    @classmethod
    def setup_electron_session(cls, cookies: List[Dict[str, Any]]) -> Dict[str, Any]:
        from types import SimpleNamespace

        jar = [
            SimpleNamespace(
                domain=str(c.get("domain") or ""),
                name=str(c.get("name") or ""),
                value=str(c.get("value") or ""),
            )
            for c in cookies
            if isinstance(c, dict) and c.get("name") and c.get("value")
        ]
        headers, account_name, channel_id, account_photo_url = cls._build_and_verify_headers_from_jar(jar)

        with cls._cache_lock:
            _atomic_write_json(YTM_HEADERS_FILE, headers)
            if YTM_AUTH_FILE.exists():
                YTM_AUTH_FILE.unlink(missing_ok=True)
            if YTDLP_COOKIE_FILE.exists():
                YTDLP_COOKIE_FILE.unlink(missing_ok=True)
            cls._set_setting(_SETTING_SYNC_BROWSER, None)
            cls.reset()
            client = cls.get_client()
            if client is None:
                raise RuntimeError("Failed to initialize YouTube Music client from desktop session.")
            status = YTMAuthStatus(
                is_authenticated=True,
                auth_type="browser",
                account_name=account_name,
                channel_id=channel_id,
                account_photo_url=account_photo_url,
            )
            with cls._read_lock:
                cls._auth_status_cache = (time.time(), status)

        return {
            "success": True,
            "account_name": account_name,
            "channel_id": channel_id,
            "account_photo_url": account_photo_url,
            "message": f"Connected YouTube Music as {account_name}.",
        }

    @classmethod
    def logout(cls):
        if YTM_AUTH_FILE.exists():
            YTM_AUTH_FILE.unlink(missing_ok=True)
        if YTM_HEADERS_FILE.exists():
            YTM_HEADERS_FILE.unlink(missing_ok=True)
        if YTDLP_COOKIE_FILE.exists():
            YTDLP_COOKIE_FILE.unlink(missing_ok=True)
        cls._set_setting(_SETTING_SYNC_BROWSER, None)
        cls.reset()

    @classmethod
    def get_cached_library_playlists(cls, limit: int = 100) -> Optional[List[YTMPlaylistSummary]]:
        with cls._read_lock:
            entry = cls._library_playlists_cache.get(limit)
            if entry and (time.time() - entry[0]) < CACHE_TTL_SECONDS:
                return entry[1]
        return None

    @classmethod
    def get_library_playlists(cls, limit: int = 100, force_refresh: bool = False) -> List[YTMPlaylistSummary]:
        with cls._read_lock:
            if not force_refresh and limit in cls._library_playlists_cache:
                ts, cached = cls._library_playlists_cache[limit]
                if (time.time() - ts) < CACHE_TTL_SECONDS:
                    return cached

        raw_playlists = cls.call_authed(lambda c: c.get_library_playlists(limit=limit))
        # ytmusicapi returns [] silently if browser cookies expired
        if not raw_playlists and cls._auth_type == "browser":
            status = cls.get_auth_status(force_refresh=True)
            if not status.is_authenticated:
                raise RuntimeError(status.error or "YouTube Music session expired.")
            raw_playlists = cls.call_authed(lambda c: c.get_library_playlists(limit=limit))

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
        with cls._read_lock:
            cls._library_playlists_cache[limit] = (time.time(), results)
        return results

    @classmethod
    def get_playlist_detail(cls, playlist_id: str, limit: int = 2000) -> YTMPlaylistDetail:
        raw = cls.call_authed(lambda c: c.get_playlist(playlist_id, limit=limit))
        thumbs = raw.get("thumbnails", [])
        thumb_url = optimize_thumb_url(thumbs[-1].get("url") if thumbs else None, size=544)

        tracks = []
        for t in raw.get("tracks") or []:
            vid = t.get("videoId")
            if not vid:
                continue

            artists = t.get("artists", [])
            artist_name = ", ".join([a.get("name", "") for a in artists]) if artists else (t.get("artist") or "Unknown Artist")
            artist_refs = [
                {"name": a.get("name", ""), "id": a.get("id")}
                for a in (artists or [])
                if a.get("name")
            ]
            first_artist_id = artist_refs[0]["id"] if artist_refs else None
            album_obj = t.get("album")
            album_name = album_obj.get("name") if isinstance(album_obj, dict) else None
            album_id = album_obj.get("id") if isinstance(album_obj, dict) else None
            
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
                    artist_id=first_artist_id,
                    artists=artist_refs,
                    album=album_name,
                    album_id=album_id,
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
            total_track_count=raw.get("trackCount"),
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
        clean_ids = [v for v in (video_ids or []) if v]
        res = cls.call_authed(
            lambda c: c.create_playlist(
                title=title,
                description=description,
                privacy_status=privacy_status,
                video_ids=clean_ids or None,
            )
        )
        cls.invalidate_caches()
        if isinstance(res, dict):
            pid = res.get("id") or res.get("playlistId") or ""
            if not pid:
                raise RuntimeError(f"YouTube Music rejected playlist creation: {res}")
            return str(pid)
        return str(res)

    @classmethod
    def edit_playlist(
        cls,
        playlist_id: str,
        title: Optional[str] = None,
        description: Optional[str] = None,
        privacy_status: Optional[str] = None,
    ):
        cls.call_authed(
            lambda c: c.edit_playlist(
                playlistId=playlist_id,
                title=title,
                description=description,
                privacyStatus=privacy_status,
            )
        )
        cls.invalidate_caches()

    @classmethod
    def delete_playlist(cls, playlist_id: str):
        cls.call_authed(lambda c: c.delete_playlist(playlist_id))
        cls.invalidate_caches()

    @classmethod
    def add_tracks(cls, playlist_id: str, video_ids: List[str], duplicates_ok: bool = False):
        if not video_ids:
            return

        cls.call_authed(lambda c: c.add_playlist_items(playlist_id, video_ids, duplicates=duplicates_ok))
        cls.invalidate_caches()

    @classmethod
    def remove_tracks(cls, playlist_id: str, items: List[Dict[str, str]]):
        """
        items: list of dicts with {"videoId": ..., "setVideoId": ...}
        """
        if not items:
            return

        cls.call_authed(lambda c: c.remove_playlist_items(playlist_id, items))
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
