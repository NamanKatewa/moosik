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


class LocalPlaylist(Base):
    __tablename__ = "local_playlists"

    id = Column(String(128), primary_key=True)
    ytm_playlist_id = Column(String(128), nullable=True, index=True)
    title = Column(String(512), nullable=False)
    description = Column(Text, default="")
    privacy = Column(String(32), default="PRIVATE")
    thumbnail_url = Column(Text, nullable=True)
    track_count = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow)


class LocalPlaylistTrack(Base):
    __tablename__ = "local_playlist_tracks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    playlist_id = Column(String(128), nullable=False, index=True)
    position = Column(Integer, nullable=False, default=0)
    video_id = Column(String(64), nullable=False)
    set_video_id = Column(String(128), nullable=True)
    title = Column(String(512), nullable=False)
    artist = Column(String(512), default="")
    album = Column(String(512), nullable=True)
    duration_seconds = Column(Integer, nullable=True)
    thumbnail_url = Column(Text, nullable=True)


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


class TrackMetadata(Base):
    __tablename__ = "track_metadata"

    id = Column(String(512), primary_key=True)  # lower(artist)::lower(track)
    track_clean = Column(String(512), nullable=False, index=True)
    artist_clean = Column(String(512), nullable=False, index=True)
    album_name = Column(String(512), nullable=True)
    release_year = Column(Integer, nullable=True)
    release_date = Column(String(32), nullable=True)
    artwork_url = Column(Text, nullable=True)
    preview_url = Column(Text, nullable=True)
    ytm_video_id = Column(String(32), nullable=True)
    genre = Column(String(128), nullable=True)
    artists_json = Column(Text, nullable=True)  # JSON list of {"name","id"}
    source = Column(String(32), nullable=False, default="itunes")
    fetched_at = Column(DateTime, default=datetime.datetime.utcnow)


class SyncedLyricsCache(Base):
    __tablename__ = "synced_lyrics_cache"

    video_id = Column(String(64), primary_key=True)
    synced_lines_json = Column(Text, nullable=False)
    language = Column(String(16), nullable=True)
    is_video = Column(Boolean, nullable=False, default=False)
    sync_type = Column(String(32), nullable=False, default="richsync")
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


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
    total_tracks: int = 0
    cached_tracks: int = 0
    pending_tracks: int = 0
    is_syncing: bool


# --- Pydantic DTOs for Playlist, Studio & Transfer Companion ---

class YTMAuthStatus(BaseModel):
    is_authenticated: bool
    auth_type: Optional[str] = None  # "oauth" or "browser"
    account_name: Optional[str] = None
    channel_id: Optional[str] = None
    account_photo_url: Optional[str] = None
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
    artist_id: Optional[str] = None
    artists: List[Dict[str, Optional[str]]] = Field(default_factory=list)
    album: Optional[str] = None
    album_id: Optional[str] = None
    duration_seconds: Optional[int] = None
    set_video_id: Optional[str] = None  # Needed for deletion in ytmusicapi
    thumbnail_url: Optional[str] = None
    is_explicit: bool = False
    is_available: bool = True
    like_status: Optional[str] = None


class YTMPlaylistDetail(BaseModel):
    id: str
    title: str
    description: Optional[str] = None
    privacy: str
    track_count: int
    total_track_count: Optional[int] = None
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
    use_history: bool = True
    adventurousness: int = 50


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


class EditPlaylistRequest(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    privacy_status: Optional[str] = None


class PlaylistTracksAddRequest(BaseModel):
    video_ids: List[str] = Field(default_factory=list)
    duplicates_ok: bool = False


class PlaylistTrackRemoveItem(BaseModel):
    video_id: str
    set_video_id: str


class PlaylistTracksRemoveRequest(BaseModel):
    items: List[PlaylistTrackRemoveItem] = Field(default_factory=list)


class PlaylistActionResponse(BaseModel):
    success: bool
    playlist_id: str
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


# --- Pydantic DTOs for Wrapped Experience ---

class WrappedFreshness(BaseModel):
    year: int
    total_streams: int
    qualified_plays: int
    total_minutes: float
    total_hours: float
    unique_tracks: int
    unique_artists: int
    spotify_plays: int
    youtube_plays: int
    spotify_hours: float
    youtube_hours: float
    earliest_play: Optional[datetime.datetime] = None
    latest_play: Optional[datetime.datetime] = None
    missing_days_to_reference: int = 0
    missing_days_to_wrapped_cutoff: int = 0
    reference_date_label: str = ""
    is_partial_year: bool = False
    gap_note: Optional[str] = None
    enriched_tracks_count: int = 0
    total_top_tracks_considered: int = 0


class WrappedIntroTrack(BaseModel):
    track: str
    artist: str
    album: Optional[str] = None
    platform: str
    played_at: datetime.datetime
    artwork_url: Optional[str] = None
    preview_url: Optional[str] = None
    release_year: Optional[int] = None


class WrappedSongJourneyItem(BaseModel):
    rank: int
    track: str
    artist: str
    album: Optional[str] = None
    play_count: int
    total_minutes: float
    spotify_plays: int
    youtube_plays: int
    first_discovered_at: Optional[datetime.datetime] = None
    peak_month: Optional[str] = None
    peak_month_plays: int = 0
    release_year: Optional[int] = None
    artwork_url: Optional[str] = None
    preview_url: Optional[str] = None


class WrappedQuizOption(BaseModel):
    track: str
    artist: str
    artwork_url: Optional[str] = None
    preview_url: Optional[str] = None
    play_count: int


class WrappedTopSongQuiz(BaseModel):
    options: List[WrappedQuizOption] = Field(default_factory=list)
    winner_track: str = ""
    winner_artist: str = ""


class WrappedArtistCard(BaseModel):
    rank: int
    artist: str
    play_count: int
    total_minutes: float
    total_hours: float
    spotify_plays: int
    youtube_plays: int
    active_days: int
    distinct_tracks: int
    first_streamed_at: Optional[datetime.datetime] = None
    signature_track: Optional[str] = None
    signature_track_plays: int = 0
    listening_power: int = 0  # 1 to 1000 personal affinity score
    genres: List[str] = Field(default_factory=list)
    artwork_url: Optional[str] = None


class WrappedSprintMonthPoint(BaseModel):
    month: str  # "Jan", "Feb", ...
    month_num: int
    ranks: Dict[str, int] = Field(default_factory=dict)  # artist -> rank 1..5
    cumulative_minutes: Dict[str, float] = Field(default_factory=dict)
    monthly_plays: Dict[str, int] = Field(default_factory=dict)


class WrappedArtistSprint(BaseModel):
    artists: List[str] = Field(default_factory=list)
    timeline: List[WrappedSprintMonthPoint] = Field(default_factory=list)


class WrappedGenreCard(BaseModel):
    rank: int
    genre: str
    play_count: int
    artist_count: int
    share_percent: float
    sample_artist: Optional[str] = None
    sample_track: Optional[str] = None
    sample_preview_url: Optional[str] = None
    sample_artwork_url: Optional[str] = None


class WrappedAlbumItem(BaseModel):
    rank: int
    album: str
    artist: str
    play_count: int
    total_minutes: float
    spotify_plays: int
    youtube_plays: int
    release_year: Optional[int] = None
    artwork_url: Optional[str] = None


class WrappedEraBucket(BaseModel):
    decade: str
    plays: int
    percent: float


class WrappedListeningAge(BaseModel):
    listening_age: int
    weighted_release_year: int
    previous_year: Optional[int] = None
    previous_year_age: Optional[int] = None
    age_delta: Optional[int] = None
    era_label: str
    sample_size_plays: int
    oldest_standout: Optional[str] = None
    newest_standout: Optional[str] = None
    decades: List[WrappedEraBucket] = Field(default_factory=list)


class WrappedAIPersona(BaseModel):
    source: str  # "agy" or "heuristic"
    sound_status_title: str
    sound_status_tagline: str
    sound_status_description: str
    sound_status_proofs: List[str] = Field(default_factory=list)
    listening_place_title: str
    listening_place_scene: str
    listening_place_why: str
    club_name: str
    club_role: str
    club_description: str
    year_headline: str
    generated_at: Optional[datetime.datetime] = None


class WrappedStandoutDay(BaseModel):
    label: str
    date_str: str
    plays: int
    minutes: float
    unique_tracks: int
    top_track: str
    top_artist: str
    detail: str


class WrappedReceiptTrack(BaseModel):
    rank: int
    track: str
    artist: str
    play_count: int
    total_minutes: float
    platform_tag: str


class WrappedReceiptArtist(BaseModel):
    rank: int
    artist: str
    play_count: int
    total_minutes: float


class WrappedReceiptMonth(BaseModel):
    month: str
    plays: int
    total_minutes: float
    top_artist: Optional[str] = None
    top_track: Optional[str] = None


class WrappedReceiptData(BaseModel):
    top_tracks: List[WrappedReceiptTrack] = Field(default_factory=list)
    top_artists: List[WrappedReceiptArtist] = Field(default_factory=list)
    top_albums: List[WrappedAlbumItem] = Field(default_factory=list)
    monthly: List[WrappedReceiptMonth] = Field(default_factory=list)


class WrappedTimeMachineYear(BaseModel):
    year: int
    total_streams: int
    qualified_plays: int
    total_hours: float
    spotify_plays: int
    youtube_plays: int
    top_artist: Optional[str] = None
    top_track: Optional[str] = None
    top_genre: Optional[str] = None
    is_partial: bool = False
    gap_note: Optional[str] = None


class WrappedResponse(BaseModel):
    year: int
    available_years: List[int] = Field(default_factory=list)
    freshness: WrappedFreshness
    intro_track: Optional[WrappedIntroTrack] = None
    top_song_quiz: WrappedTopSongQuiz
    top_songs_journey: List[WrappedSongJourneyItem] = Field(default_factory=list)
    top_artists: List[WrappedArtistCard] = Field(default_factory=list)
    artist_sprint: WrappedArtistSprint
    top_genres: List[WrappedGenreCard] = Field(default_factory=list)
    top_albums: List[WrappedAlbumItem] = Field(default_factory=list)
    listening_age: Optional[WrappedListeningAge] = None
    ai_persona: WrappedAIPersona
    standout_days: List[WrappedStandoutDay] = Field(default_factory=list)
    receipts: WrappedReceiptData
    time_machine: List[WrappedTimeMachineYear] = Field(default_factory=list)


class WrappedEnrichResponse(BaseModel):
    year: int
    tracks_enriched: int
    genres_enriched: int
    ai_generated: bool
    message: str


class WrappedExportRequest(BaseModel):
    year: int
    title: Optional[str] = None
    limit: int = 25
    privacy_status: str = "PRIVATE"


class WrappedExportResponse(BaseModel):
    success: bool
    playlist_id: str
    title: str
    matched_count: int
    total_requested: int
    message: str


# --- Pydantic DTOs for YouTube Music Player & Browser ---

class PlayerArtistRef(BaseModel):
    name: str
    id: Optional[str] = None


class PlayerTrackItem(BaseModel):
    video_id: str
    title: str
    artist: str
    artist_id: Optional[str] = None
    artists: List[PlayerArtistRef] = Field(default_factory=list)
    album: Optional[str] = None
    album_id: Optional[str] = None
    duration_seconds: Optional[int] = None
    duration_text: Optional[str] = None
    artwork_url: Optional[str] = None
    is_explicit: bool = False
    play_count: Optional[int] = None
    like_status: Optional[str] = None
    source: str = "ytm"


class PlayerShelfItem(BaseModel):
    item_type: str  # "song", "video", "playlist", "album", "artist"
    title: str
    subtitle: str = ""
    video_id: Optional[str] = None
    playlist_id: Optional[str] = None
    browse_id: Optional[str] = None
    artist_id: Optional[str] = None
    artists: List[PlayerArtistRef] = Field(default_factory=list)
    artwork_url: Optional[str] = None
    duration_seconds: Optional[int] = None
    duration_text: Optional[str] = None


class PlayerShelf(BaseModel):
    title: str
    items: List[PlayerShelfItem] = Field(default_factory=list)


class PlayerHomeResponse(BaseModel):
    is_authenticated: bool = False
    account_name: Optional[str] = None
    account_photo_url: Optional[str] = None
    quick_picks: List[PlayerTrackItem] = Field(default_factory=list)
    library_playlists: List[YTMPlaylistSummary] = Field(default_factory=list)
    shelves: List[PlayerShelf] = Field(default_factory=list)
    ytm_shelves_ready: bool = False


class PlayerMoodItem(BaseModel):
    title: str
    params: str


class PlayerMoodCategory(BaseModel):
    category: str
    items: List[PlayerMoodItem] = Field(default_factory=list)


class PlayerExploreResponse(BaseModel):
    top_songs: List[PlayerTrackItem] = Field(default_factory=list)
    top_videos: List[PlayerTrackItem] = Field(default_factory=list)
    top_artists: List[PlayerShelfItem] = Field(default_factory=list)
    moods: List[PlayerMoodCategory] = Field(default_factory=list)
    discover_tracks: List[PlayerTrackItem] = Field(default_factory=list)
    discover_artists: List[PlayerShelfItem] = Field(default_factory=list)


class PlayerSearchResponse(BaseModel):
    query: str
    filter: str
    songs: List[PlayerTrackItem] = Field(default_factory=list)
    videos: List[PlayerTrackItem] = Field(default_factory=list)
    albums: List[PlayerShelfItem] = Field(default_factory=list)
    playlists: List[PlayerShelfItem] = Field(default_factory=list)
    artists: List[PlayerShelfItem] = Field(default_factory=list)


class PlayerWatchResponse(BaseModel):
    video_id: str
    tracks: List[PlayerTrackItem] = Field(default_factory=list)
    lyrics_browse_id: Optional[str] = None


class PlayerRelatedSection(BaseModel):
    title: str
    kind: str = "items"  # "songs" | "playlists" | "artists" | "albums" | "about"
    tracks: List[PlayerTrackItem] = Field(default_factory=list)
    items: List[PlayerShelfItem] = Field(default_factory=list)
    text: Optional[str] = None


class PlayerRelatedResponse(BaseModel):
    video_id: str
    sections: List[PlayerRelatedSection] = Field(default_factory=list)


class PlayerLyricsSourceOption(BaseModel):
    key: str
    label: str
    sync_type: str = "plain"


class PlayerLyricsResponse(BaseModel):
    video_id: str
    lyrics: Optional[str] = None
    synced_lines: Optional[List[Dict[str, Any]]] = None
    has_timestamps: bool = False
    has_word_sync: bool = False
    sync_type: str = "none"  # "richsync" | "linesync" | "plain" | "none"
    source: Optional[str] = None
    source_key: Optional[str] = None
    source_url: Optional[str] = None
    language: Optional[str] = None
    songwriters: List[str] = Field(default_factory=list)
    available_sources: List[PlayerLyricsSourceOption] = Field(default_factory=list)
    auto_sync_status: str = "idle"  # "idle" | "syncing" | "ready" | "unavailable"


class PlayerLyricsTranslateRequest(BaseModel):
    lines: List[str] = Field(default_factory=list)
    target_lang: str = "en"
    romanize: bool = False
    source_lang: Optional[str] = None


class PlayerLyricsTranslateResponse(BaseModel):
    target_lang: str
    detected_source_lang: Optional[str] = None
    translations: List[str] = Field(default_factory=list)
    romanizations: List[str] = Field(default_factory=list)


class PlayerAnimatedArtworkResponse(BaseModel):
    video_id: str
    source: str = "none"  # "apple_music" | "spotify_canvas" | "none"
    aspect: str = "square"  # "square" | "portrait"
    video_url: Optional[str] = None
    fallback_video_url: Optional[str] = None
    hls_url: Optional[str] = None
    static_url: Optional[str] = None
    apple_video_url: Optional[str] = None
    apple_fallback_url: Optional[str] = None
    spotify_canvas_url: Optional[str] = None


class PlayerMusicVideoResponse(BaseModel):
    video_id: str
    available: bool = False
    music_video_id: Optional[str] = None
    audio_video_id: Optional[str] = None
    title: Optional[str] = None
    artist: Optional[str] = None
    duration_seconds: Optional[int] = None
    audio_duration_seconds: Optional[int] = None


class VideoAlignmentSegment(BaseModel):
    song_start_ms: int
    song_end_ms: int
    mv_start_ms: int
    mv_end_ms: int
    offset_ms: int
    confidence: float = 0.0


class PlayerMusicVideoOffsetResponse(BaseModel):
    song_id: str
    music_video_id: str
    offset_ms: int = 0
    confidence: float = 0.0
    detected: bool = False
    mode: str = "unknown"  # "intro" | "outro" | "split" | "aligned" | "cut" | "piecewise" | "unknown"
    segments: List[VideoAlignmentSegment] = Field(default_factory=list)


class PlayerAlbumDetail(BaseModel):
    browse_id: str
    title: str
    artist: str
    artist_id: Optional[str] = None
    year: Optional[str] = None
    duration: Optional[str] = None
    artwork_url: Optional[str] = None
    description: Optional[str] = None
    tracks: List[PlayerTrackItem] = Field(default_factory=list)


class PlayerArtistDetail(BaseModel):
    channel_id: str
    name: str
    description: Optional[str] = None
    subscribers: Optional[str] = None
    monthly_listeners: Optional[str] = None
    artwork_url: Optional[str] = None
    radio_id: Optional[str] = None
    shuffle_id: Optional[str] = None
    top_songs: List[PlayerTrackItem] = Field(default_factory=list)
    albums: List[PlayerShelfItem] = Field(default_factory=list)
    singles: List[PlayerShelfItem] = Field(default_factory=list)
    related: List[PlayerShelfItem] = Field(default_factory=list)


class PlayerScrobbleRequest(BaseModel):
    video_id: str
    title: str
    artist: str
    album: Optional[str] = None
    duration_ms: int = 210_000
    played_ms: int = 30_000


class PlayerScrobbleResponse(BaseModel):
    logged: bool
    reason: str


class PlayerPrefetchRequest(BaseModel):
    video_ids: List[str] = Field(default_factory=list)
    video_video_ids: List[str] = Field(default_factory=list)
    video_quality: int = Field(default=720, ge=144, le=2160)


class PlayerLikeRequest(BaseModel):
    video_id: str
    rating: str = "LIKE"  # LIKE, DISLIKE, INDIFFERENT
