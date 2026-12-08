import logging
from typing import Dict, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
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
        # Redirect back to frontend transfer tab
        return RedirectResponse(url="http://localhost:3000/transfer?spotify=connected")
    except Exception as e:
        logger.error(f"Spotify callback failed: {e}")
        return RedirectResponse(url=f"http://localhost:3000/transfer?spotify=error&msg={e}")

@router.post("/spotify/logout")
def spotify_logout():
    from ..config import SPOTIFY_CACHE_FILE
    if SPOTIFY_CACHE_FILE.exists():
        SPOTIFY_CACHE_FILE.unlink(missing_ok=True)
    return {"success": True, "message": "Logged out of Spotify"}
