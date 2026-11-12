from typing import Dict, List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from ..config import DEFAULT_TIMEZONE
from ..database import get_db
from ..models import (
    BehaviorResponse,
    DayOfWeekActivity,
    HourlyActivity,
    SummaryStats,
    TopArtistItem,
    TopGenreItem,
    TopTrackItem,
    TrendItem,
)
from ..services.stats import (
    get_behavior_stats,
    get_platform_trends,
    get_summary_stats,
    get_top_artists,
    get_top_genres,
    get_top_tracks,
)

router = APIRouter(prefix="/api/stats", tags=["stats"])


@router.get("/summary", response_model=SummaryStats)
def read_summary(
    timeframe: Optional[str] = Query("all", description="4w, 6m, 1y, or all"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    return get_summary_stats(db, timeframe=timeframe, start_date=start_date, end_date=end_date)


@router.get("/top-artists", response_model=List[TopArtistItem])
def read_top_artists(
    limit: int = Query(50, ge=1, le=100),
    timeframe: Optional[str] = Query("all"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    return get_top_artists(
        db, limit=limit, timeframe=timeframe, start_date=start_date, end_date=end_date
    )


@router.get("/top-tracks", response_model=List[TopTrackItem])
def read_top_tracks(
    limit: int = Query(50, ge=1, le=100),
    timeframe: Optional[str] = Query("all"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    return get_top_tracks(
        db, limit=limit, timeframe=timeframe, start_date=start_date, end_date=end_date
    )


@router.get("/top-genres", response_model=List[TopGenreItem])
def read_top_genres(
    limit: int = Query(20, ge=1, le=50),
    timeframe: Optional[str] = Query("all"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    return get_top_genres(
        db, limit=limit, timeframe=timeframe, start_date=start_date, end_date=end_date
    )


@router.get("/behavior", response_model=BehaviorResponse)
def read_behavior(
    timeframe: Optional[str] = Query("all"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    tz: str = Query(DEFAULT_TIMEZONE),
    db: Session = Depends(get_db),
):
    hourly, day_of_week = get_behavior_stats(
        db, timeframe=timeframe, start_date=start_date, end_date=end_date, tz_name=tz
    )
    return {
        "hourly": hourly,
        "day_of_week": day_of_week,
        "timezone": tz,
    }


@router.get("/trends", response_model=List[TrendItem])
def read_trends(
    timeframe: Optional[str] = Query("all"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    return get_platform_trends(
        db, timeframe=timeframe, start_date=start_date, end_date=end_date
    )
