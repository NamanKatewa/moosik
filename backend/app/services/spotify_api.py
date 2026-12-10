import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple
import requests
import spotipy
from spotipy.oauth2 import SpotifyOAuth
from sqlalchemy.orm import Session
from ..config import BACKEND_PORT, SPOTIFY_CACHE_FILE
from ..models import Setting, SpotifyAuthStatus, SpotifyPlaylistItem

logger = logging.getLogger("moosik.spotify")

class SpotifyService:
    @classmethod
    def get_credentials(cls, db: Session) -> Tuple[Optional[str], Optional[str], Optional[str]]:
        client_id_row = db.query(Setting).filter(Setting.key == "spotify_client_id").first()
        client_secret_row = db.query(Setting).filter(Setting.key == "spotify_client_secret").first()
        redirect_uri_row = db.query(Setting).filter(Setting.key == "spotify_redirect_uri").first()
        
        cid = client_id_row.value if client_id_row else None
        csec = client_secret_row.value if client_secret_row else None
        default_ruri = f"http://localhost:{BACKEND_PORT}/api/auth/spotify/callback"
        ruri = redirect_uri_row.value if (redirect_uri_row and redirect_uri_row.value.strip()) else default_ruri
        return cid, csec, ruri

    @classmethod
    def get_oauth(cls, db: Session) -> Optional[SpotifyOAuth]:
        cid, csec, ruri = cls.get_credentials(db)
        if not cid or not csec:
            return None
        return SpotifyOAuth(
            client_id=cid,
            client_secret=csec,
            redirect_uri=ruri,
            scope="user-library-read playlist-read-private playlist-read-collaborative",
            cache_path=str(SPOTIFY_CACHE_FILE),
            open_browser=False,
        )

    @classmethod
    def get_client(cls, db: Session) -> Optional[spotipy.Spotify]:
        sp_oauth = cls.get_oauth(db)
        if not sp_oauth:
            return None
        token_info = sp_oauth.get_cached_token()
        if not token_info:
            return None
        return spotipy.Spotify(auth=token_info["access_token"])

    @classmethod
    def get_auth_status(cls, db: Session) -> SpotifyAuthStatus:
        client = cls.get_client(db)
        if not client:
            return SpotifyAuthStatus(is_authenticated=False)
        try:
            user = client.current_user()
            liked = client.current_user_saved_tracks(limit=1)
            playlists = client.current_user_playlists(limit=1)
            return SpotifyAuthStatus(
                is_authenticated=True,
                display_name=user.get("display_name"),
                email=user.get("email"),
                total_liked_tracks=liked.get("total", 0) if liked else 0,
                total_playlists=playlists.get("total", 0) if playlists else 0,
            )
        except Exception as e:
            logger.error(f"Error checking Spotify status: {e}")
            return SpotifyAuthStatus(is_authenticated=False)

    @classmethod
    def fetch_playlist_from_url(cls, url: str) -> Dict[str, Any]:
        """
        Fetches tracks from any public/shared Spotify playlist URL without requiring API keys.
        """
        match = re.search(r"playlist[/:]([a-zA-Z0-9]+)", url)
        if not match:
            raise ValueError("Invalid Spotify playlist URL. Could not find playlist ID.")
        
        playlist_id = match.group(1)
        embed_url = f"https://open.spotify.com/embed/playlist/{playlist_id}"
        resp = requests.get(
            embed_url,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
            timeout=10,
        )
        if resp.status_code != 200:
            raise ValueError(f"Could not load Spotify playlist page (Status {resp.status_code})")

        script_match = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', resp.text)
        if not script_match:
            raise ValueError("Could not extract playlist data from Spotify page.")

        data = json.loads(script_match.group(1))
        entity = data.get("props", {}).get("pageProps", {}).get("state", {}).get("data", {}).get("entity", {})
        
        playlist_name = entity.get("name") or "Imported Spotify Playlist"
        raw_tracks = entity.get("trackList", [])

        tracks = []
        for t in raw_tracks:
            title = t.get("title") or ""
            artist = t.get("subtitle") or ""
            if title and artist:
                tracks.append({
                    "title": title,
                    "artist": artist,
                    "duration_ms": t.get("duration"),
                })

        return {
            "id": playlist_id,
            "name": playlist_name,
            "total_tracks": len(tracks),
            "tracks": tracks,
        }

    @classmethod
    def get_user_liked_tracks(cls, db: Session, limit: int = 500) -> List[Dict[str, Any]]:
        client = cls.get_client(db)
        if not client:
            raise RuntimeError("Spotify account is not authenticated via OAuth.")

        tracks = []
        offset = 0
        batch_size = 50
        while len(tracks) < limit:
            chunk = client.current_user_saved_tracks(limit=batch_size, offset=offset)
            items = chunk.get("items", [])
            if not items:
                break

            for item in items:
                track = item.get("track", {})
                artists = ", ".join([a.get("name", "") for a in track.get("artists", [])])
                tracks.append({
                    "title": track.get("name", ""),
                    "artist": artists,
                    "album": track.get("album", {}).get("name"),
                    "duration_ms": track.get("duration_ms"),
                })
            offset += len(items)
            if not chunk.get("next"):
                break

        return tracks

    @classmethod
    def get_user_playlists(cls, db: Session) -> List[SpotifyPlaylistItem]:
        client = cls.get_client(db)
        if not client:
            return []

        results = []
        playlists = client.current_user_playlists(limit=50)
        for p in playlists.get("items", []):
            imgs = p.get("images", [])
            results.append(
                SpotifyPlaylistItem(
                    id=p.get("id"),
                    name=p.get("name") or "Untitled Playlist",
                    description=p.get("description"),
                    track_count=p.get("tracks", {}).get("total", 0),
                    image_url=imgs[0].get("url") if imgs else None,
                    owner=p.get("owner", {}).get("display_name") or "User",
                )
            )
        return results
