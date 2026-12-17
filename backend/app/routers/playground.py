from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import DEFAULT_TIMEZONE
from ..database import get_db
from ..services.playground import (
    build_era_clash,
    build_moment_mixtape,
    find_deep_cut,
    get_artist_credits_hole,
    get_blind_flight,
    get_constellation,
    get_history_playground,
    get_listening_weather,
    get_relive_day,
    get_track_story,
    get_vault_trivia,
    step_rabbit_hole,
)

router = APIRouter(prefix="/api/playground", tags=["playground"])


class EraSliceSpec(BaseModel):
    kind: str = "year"
    value: str = ""


class EraClashRequest(BaseModel):
    slice_a: EraSliceSpec
    slice_b: EraSliceSpec
    limit_per_side: int = 6


class RabbitHoleStepRequest(BaseModel):
    seed_track: Optional[str] = None
    seed_artist: Optional[str] = None
    seed_video_id: Optional[str] = None
    direction: str = "side_street"
    closer_weirder: Optional[int] = None
    exclude_keys: List[str] = Field(default_factory=list)


class MomentMixtapeRequest(BaseModel):
    seed_track: str
    seed_artist: str
    seed_video_id: Optional[str] = None
    nudge: str = "balanced"
    bridge_target: Optional[Dict[str, str]] = None
    tz: str = DEFAULT_TIMEZONE


class DeepCutRequest(BaseModel):
    tracks: List[Dict[str, Any]] = Field(default_factory=list)


@router.get("/track-story")
def read_track_story(
    title: str = Query(..., min_length=1),
    artist: str = Query(""),
    video_id: Optional[str] = Query(None),
    tz: str = Query(DEFAULT_TIMEZONE),
    db: Session = Depends(get_db),
):
    return get_track_story(db, title=title, artist=artist, video_id=video_id, tz_name=tz)


@router.get("/weather")
def read_listening_weather(
    scope: str = Query("month"),
    target: Optional[str] = Query(None),
    tz: str = Query(DEFAULT_TIMEZONE),
    db: Session = Depends(get_db),
):
    return get_listening_weather(db, scope=scope, target=target, tz_name=tz)


@router.get("/constellation")
def read_constellation(
    limit: int = Query(34, ge=10, le=60),
    db: Session = Depends(get_db),
):
    return get_constellation(db, limit=limit)


@router.get("/history")
def read_history_playground(
    year: Optional[int] = Query(None),
    tz: str = Query(DEFAULT_TIMEZONE),
    db: Session = Depends(get_db),
):
    return get_history_playground(db, tz_name=tz, calendar_year=year)


@router.get("/relive")
def read_relive_day(
    date: Optional[str] = Query(None),
    tz: str = Query(DEFAULT_TIMEZONE),
    db: Session = Depends(get_db),
):
    return get_relive_day(db, date_str=date, tz_name=tz)


@router.post("/era-clash")
def create_era_clash(req: EraClashRequest, db: Session = Depends(get_db)):
    return build_era_clash(
        db,
        slice_a=req.slice_a.model_dump(),
        slice_b=req.slice_b.model_dump(),
        limit_per_side=req.limit_per_side,
    )


@router.get("/trivia")
def read_vault_trivia(count: int = Query(6, ge=1, le=12), db: Session = Depends(get_db)):
    return get_vault_trivia(db, count=count)


@router.post("/rabbit-hole/step")
def post_rabbit_hole_step(req: RabbitHoleStepRequest, db: Session = Depends(get_db)):
    return step_rabbit_hole(
        db,
        seed_track=req.seed_track,
        seed_artist=req.seed_artist,
        seed_video_id=req.seed_video_id,
        direction=req.direction,
        closer_weirder=req.closer_weirder,
        exclude_keys=req.exclude_keys,
    )


@router.post("/mixtape")
def post_moment_mixtape(req: MomentMixtapeRequest, db: Session = Depends(get_db)):
    return build_moment_mixtape(
        db,
        seed_track=req.seed_track,
        seed_artist=req.seed_artist,
        seed_video_id=req.seed_video_id,
        nudge=req.nudge,
        bridge_target=req.bridge_target,
        tz_name=req.tz,
    )


@router.post("/deep-cut")
def post_deep_cut(req: DeepCutRequest, db: Session = Depends(get_db)):
    return find_deep_cut(db, tracks=req.tracks)


@router.get("/blind-flight")
def read_blind_flight(count: int = Query(6, ge=2, le=12), db: Session = Depends(get_db)):
    return get_blind_flight(db, count=count)


@router.get("/credits")
async def read_artist_credits(artist: str = Query(..., min_length=1), db: Session = Depends(get_db)):
    return await get_artist_credits_hole(db, artist_name=artist)
