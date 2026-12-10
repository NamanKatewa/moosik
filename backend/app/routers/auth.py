import html
import logging
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..config import FRONTEND_URL
from ..database import get_db
from ..models import Setting, SpotifyAuthStatus, YTMAuthStatus, YTMDeviceCodeResponse
from ..services.spotify_api import SpotifyService
from ..services.ytm_client import YTMService

router = APIRouter(prefix="/api/auth", tags=["auth"])
logger = logging.getLogger("moosik.auth_router")

class DeviceCodeRequest(BaseModel):
    client_id: str
    client_secret: str

class DeviceTokenRequest(BaseModel):
    client_id: str
    client_secret: str
    device_code: str

class BrowserHeadersRequest(BaseModel):
    headers_raw: str

class BrowserSyncRequest(BaseModel):
    browser: str = "auto"

class ElectronCookieItem(BaseModel):
    domain: str = ""
    name: str
    value: str

class ElectronSessionRequest(BaseModel):
    cookies: List[ElectronCookieItem]

@router.get("/ytm/status", response_model=YTMAuthStatus)
def get_ytm_status(refresh: bool = False):
    return YTMService.get_auth_status(force_refresh=refresh)

@router.post("/ytm/device-code", response_model=YTMDeviceCodeResponse)
def start_ytm_device_code(req: DeviceCodeRequest):
    try:
        data = YTMService.start_oauth(req.client_id, req.client_secret)
        return YTMDeviceCodeResponse(
            device_code=data["device_code"],
            user_code=data["user_code"],
            verification_url=data["verification_url"],
            expires_in=data.get("expires_in", 1800),
            interval=data.get("interval", 5),
        )
    except Exception as e:
        logger.error(f"Failed to start YTM device code: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.post("/ytm/device-token")
def finish_ytm_device_token(req: DeviceTokenRequest):
    try:
        success = YTMService.finish_oauth(req.client_id, req.client_secret, req.device_code)
        if not success:
            raise HTTPException(status_code=400, detail="Failed to initialize client with received token.")
        return {"success": True, "message": "YouTube Music successfully authenticated via OAuth!"}
    except Exception as e:
        logger.error(f"Failed to exchange YTM device code: {e}")
        raise HTTPException(status_code=400, detail=f"Token exchange failed: {e}")

@router.post("/ytm/browser-headers")
def setup_ytm_browser_headers(req: BrowserHeadersRequest):
    try:
        success = YTMService.setup_browser(req.headers_raw)
        if not success:
            raise HTTPException(status_code=400, detail="Failed to initialize client with provided headers.")
        return {"success": True, "message": "YouTube Music successfully authenticated via Browser Headers!"}
    except Exception as e:
        logger.error(f"Failed to parse browser headers: {e}")
        raise HTTPException(status_code=400, detail=f"Failed to parse headers: {e}")

@router.post("/ytm/sync-browser")
def sync_ytm_browser(req: BrowserSyncRequest):
    try:
        return YTMService.sync_from_browser(req.browser)
    except Exception as e:
        logger.error(f"Failed to sync browser cookies ({req.browser}): {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.post("/ytm/electron-session")
def setup_ytm_electron_session(req: ElectronSessionRequest):
    try:
        return YTMService.setup_electron_session([c.model_dump() for c in req.cookies])
    except Exception as e:
        logger.error(f"Failed to initialize YTM desktop session: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@router.post("/ytm/logout")
def ytm_logout():
    YTMService.logout()
    return {"success": True, "message": "Logged out of YouTube Music"}

@router.get("/spotify/status", response_model=SpotifyAuthStatus)
def get_spotify_status(db: Session = Depends(get_db)):
    return SpotifyService.get_auth_status(db)

@router.get("/spotify/login-url")
def get_spotify_login_url(db: Session = Depends(get_db)):
    sp_oauth = SpotifyService.get_oauth(db)
    if not sp_oauth:
        raise HTTPException(
            status_code=400,
            detail="Spotify Client ID and Secret are not configured in Settings."
        )
    url = sp_oauth.get_authorize_url()
    return {"url": url}

@router.get("/spotify/callback")
def spotify_callback(code: str = Query(...), db: Session = Depends(get_db)):
    sp_oauth = SpotifyService.get_oauth(db)
    if not sp_oauth:
        raise HTTPException(status_code=400, detail="Spotify OAuth not configured.")
    try:
        sp_oauth.get_access_token(code)
        if FRONTEND_URL:
            return RedirectResponse(url=f"{FRONTEND_URL}/settings?tab=sync&spotify=connected")
        return HTMLResponse(
            """<!doctype html><html><body style="background:#030303;color:#f1f1f1;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
            <div style="text-align:center;"><h2>Spotify Connected</h2><p style="color:#aaa;">You can close this window and return to moosik.</p></div>
            <script>setTimeout(() => { try { window.close(); } catch(e) {} }, 600);</script>
            </body></html>"""
        )
    except Exception as e:
        logger.error(f"Spotify callback failed: {e}")
        safe_msg = html.escape(str(e))
        return HTMLResponse(
            f"""<!doctype html><html><body style="background:#030303;color:#f1f1f1;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
            <div style="text-align:center;max-width:440px;"><h2>Spotify Connection Failed</h2><p style="color:#f87171;">{safe_msg}</p></div>
            </body></html>""",
            status_code=400,
        )

@router.post("/spotify/logout")
def spotify_logout():
    from ..config import SPOTIFY_CACHE_FILE
    if SPOTIFY_CACHE_FILE.exists():
        SPOTIFY_CACHE_FILE.unlink(missing_ok=True)
    return {"success": True, "message": "Logged out of Spotify"}
