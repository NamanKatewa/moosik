import datetime
from typing import Any, Dict, List, Optional
from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, Text
from pydantic import BaseModel, Field
from .database import Base


# --- SQLAlchemy Database Models ---

class Stream(Base):
    __tablename__ = "streams"

    id = Column(String(64), primary_key=True)
    platform = Column(String(32), nullable=False, index=True)
    played_at = Column(DateTime, nullable=False, index=True)
    track_clean = Column(String(512), nullable=False, index=True)
    artist_clean = Column(String(512), nullable=False, index=True)
    album_clean = Column(String(512), nullable=True)
    duration_ms = Column(Integer, nullable=False)
    is_estimated_duration = Column(Boolean, nullable=False, default=False)
    is_qualified_play = Column(Boolean, nullable=False, default=True)
    raw_track = Column(Text, nullable=False)
    raw_artist = Column(Text, nullable=False)
    video_id = Column(String(32), nullable=True, index=True)

    __table_args__ = (
        Index("idx_played_platform_artist", "played_at", "platform", "artist_clean"),
        Index("idx_artist_track", "artist_clean", "track_clean"),
    )


class VideoDuration(Base):
    __tablename__ = "video_durations"

    video_id = Column(String(32), primary_key=True)
    duration_ms = Column(Integer, nullable=False)
    fetched_at = Column(DateTime, default=datetime.datetime.utcnow)


class ArtistGenre(Base):
    __tablename__ = "artist_genres"

    artist_name = Column(String(512), primary_key=True)
    genres = Column(Text, nullable=False)  # JSON-encoded list of genres
    fetched_at = Column(DateTime, default=datetime.datetime.utcnow)


class Setting(Base):
    __tablename__ = "settings"

    key = Column(String(128), primary_key=True)
    value = Column(Text, nullable=False)


class PlaylistSnapshot(Base):
    __tablename__ = "playlist_snapshots"

    id = Column(String(64), primary_key=True)
    playlist_id = Column(String(128), nullable=False, index=True)
    playlist_title = Column(String(512), nullable=False)
    action_type = Column(String(64), nullable=False)  # "dedup", "reorder", "delete_tracks", "migration"
    track_count = Column(Integer, nullable=False, default=0)
    snapshot_data = Column(Text, nullable=False)  # JSON-encoded full track list and metadata
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    restored_at = Column(DateTime, nullable=True)


class TransferJob(Base):
    __tablename__ = "transfer_jobs"

    id = Column(String(64), primary_key=True)
    source = Column(String(64), nullable=False)  # "spotify_liked", "spotify_playlist", "history_smart"
    source_id = Column(String(128), nullable=True)
    source_name = Column(String(512), nullable=False)
    target_playlist_id = Column(String(128), nullable=True)
    target_playlist_title = Column(String(512), nullable=False)
    status = Column(String(32), nullable=False, default="pending")  # pending, matching, completed, failed, cancelled
    total_tracks = Column(Integer, nullable=False, default=0)
    processed_tracks = Column(Integer, nullable=False, default=0)
    matched_tracks = Column(Integer, nullable=False, default=0)
    tracks_data = Column(Text, nullable=True)  # JSON list of tracks with match info
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow)


# --- Pydantic DTOs for Existing Analytics ---

class SummaryStats(BaseModel):
    total_playtime_ms: int
    total_playtime_minutes: float
    total_playtime_hours: float
    total_plays: int
    total_streams: int
    unique_artists: int
    unique_tracks: int
    spotify_plays: int
    youtube_plays: int
    spotify_hours: float
    youtube_hours: float
    spotify_percent: float
    youtube_percent: float
    earliest_stream: Optional[datetime.datetime] = None
    latest_stream: Optional[datetime.datetime] = None


class TopArtistItem(BaseModel):
    artist: str
    play_count: int
    total_ms: int
    total_minutes: float
    total_hours: float
    spotify_plays: int
    youtube_plays: int
    genres: List[str] = Field(default_factory=list)


class TopTrackItem(BaseModel):
    track: str
    artist: str
    play_count: int
    total_ms: int
    total_minutes: float
    total_hours: float
    spotify_plays: int
    youtube_plays: int


class TopGenreItem(BaseModel):
    genre: str
    artist_count: int
    play_count: int


class PlatformSplit(BaseModel):
    platform: str
    plays: int
    playtime_hours: float
    percent: float


class HourlyActivity(BaseModel):
    hour: int
    plays: int
    playtime_minutes: float


class DayOfWeekActivity(BaseModel):
    day_index: int
    day_name: str
    plays: int
    playtime_minutes: float


class BehaviorResponse(BaseModel):
    hourly: List[HourlyActivity]
    day_of_week: List[DayOfWeekActivity]
    timezone: str


class TrendItem(BaseModel):
    period: str
    spotify_hours: float
    youtube_hours: float
    total_hours: float
    spotify_plays: int
    youtube_plays: int


class IngestResponse(BaseModel):
    success: bool
    imported_streams: int
    skipped_duplicates: int
    spotify_streams: int
    youtube_streams: int
    total_in_db: int
    message: str


class SettingItem(BaseModel):
    key: str
    value: str


class SettingsResponse(BaseModel):
    settings: List[SettingItem]


class GenreSyncStatus(BaseModel):
    total_artists: int
    cached_artists: int
    pending_artists: int
    is_syncing: bool


# --- Pydantic DTOs for Playlist, Studio & Transfer Companion ---

class YTMAuthStatus(BaseModel):
    is_authenticated: bool
    auth_type: Optional[str] = None  # "oauth" or "browser"
    account_name: Optional[str] = None
    channel_id: Optional[str] = None
    error: Optional[str] = None


class YTMDeviceCodeResponse(BaseModel):
    device_code: str
    user_code: str
    verification_url: str
    expires_in: int
    interval: int


class SpotifyAuthStatus(BaseModel):
    is_authenticated: bool
    display_name: Optional[str] = None
    email: Optional[str] = None
    total_playlists: int = 0
    total_liked_tracks: int = 0


class YTMPlaylistSummary(BaseModel):
    id: str
    title: str
    description: Optional[str] = None
    track_count: int
    privacy: str
    thumbnail_url: Optional[str] = None


class YTMTrackItem(BaseModel):
    video_id: str
    title: str
    artist: str
    album: Optional[str] = None
    duration_seconds: Optional[int] = None
    set_video_id: Optional[str] = None  # Needed for deletion in ytmusicapi
    thumbnail_url: Optional[str] = None
    is_explicit: bool = False
    is_available: bool = True


class YTMPlaylistDetail(BaseModel):
    id: str
    title: str
    description: Optional[str] = None
    privacy: str
    track_count: int
    thumbnail_url: Optional[str] = None
    tracks: List[YTMTrackItem] = Field(default_factory=list)


class DedupCandidate(BaseModel):
    video_id: str
    set_video_id: Optional[str] = None
    title: str
    artist: str
    duration_seconds: Optional[int] = None
    is_official_audio: bool = True
    match_score: float = 100.0
    is_recommended_to_keep: bool = False


class DedupGroup(BaseModel):
    group_id: str
    canonical_title: str
    canonical_artist: str
    candidates: List[DedupCandidate]


class DedupAnalysisResponse(BaseModel):
    playlist_id: str
    playlist_title: str
    total_tracks: int
    duplicate_groups_count: int
    removable_tracks_count: int
    groups: List[DedupGroup]


class CleanupExecutionRequest(BaseModel):
    playlist_id: str
    set_video_ids_to_remove: List[str]


class CleanupExecutionResponse(BaseModel):
    success: bool
    playlist_id: str
    removed_count: int
    snapshot_id: str
    message: str


class SnapshotItem(BaseModel):
    id: str
    playlist_id: str
    playlist_title: str
    action_type: str
    track_count: int
    created_at: datetime.datetime
    restored_at: Optional[datetime.datetime] = None


class StudioGenerateRequest(BaseModel):
    prompt: str
    track_count: int = 25
    seed_genres: List[str] = Field(default_factory=list)
    include_ytm_search: bool = True


class StudioTrackRecommendation(BaseModel):
    title: str
    artist: str
    reason: str
    matched_video_id: Optional[str] = None
    matched_title: Optional[str] = None
    matched_artist: Optional[str] = None
    duration_seconds: Optional[int] = None
    thumbnail_url: Optional[str] = None
    confidence_score: float = 0.0


class StudioGenerateResponse(BaseModel):
    prompt: str
    generated_tracks_count: int
    recommendations: List[StudioTrackRecommendation]


class CreatePlaylistRequest(BaseModel):
    title: str
    description: str = ""
    privacy_status: str = "PRIVATE"
    video_ids: List[str] = Field(default_factory=list)


class CreatePlaylistResponse(BaseModel):
    success: bool
    playlist_id: str
    title: str
    track_count: int
    message: str


class SpotifyPlaylistItem(BaseModel):
    id: str
    name: str
    description: Optional[str] = None
    track_count: int
    image_url: Optional[str] = None
    owner: str


class TransferStartRequest(BaseModel):
    source_type: str  # "spotify_liked", "spotify_playlist", "history_smart"
    source_id: Optional[str] = None
    source_name: str
    target_playlist_title: str
    privacy_status: str = "PRIVATE"
    limit_tracks: Optional[int] = None
    filter_min_plays: Optional[int] = 1


class TransferJobResponse(BaseModel):
    id: str
    source: str
    source_name: str
    target_playlist_title: str
    status: str
    total_tracks: int
    processed_tracks: int
    matched_tracks: int
    error_message: Optional[str] = None
    created_at: datetime.datetime
    updated_at: datetime.datetime
