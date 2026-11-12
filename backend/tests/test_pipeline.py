import datetime
import json
from app.normalizer.cleaner import clean_artist_name, clean_track_title, parse_timestamp
from app.normalizer.matcher import TrackMatcher
from app.parsers.spotify import parse_spotify_json, parse_spotify_record
from app.parsers.youtube import parse_youtube_json, parse_youtube_record
from app.services.stats import get_summary_stats, get_top_artists
from app.database import Base
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker


def test_cleaner():
    # YouTube titles
    assert clean_track_title("Watched Starboy (Official Audio)") == "Starboy"
    assert clean_track_title("Watched Blinding Lights (Official Music Video)") == "Blinding Lights"
    assert clean_track_title("Bohemian Rhapsody - Remastered 2011") == "Bohemian Rhapsody"
    assert clean_track_title("Hotel California (Live at The Forum)") == "Hotel California"
    
    # Artist names
    assert clean_artist_name("The Weeknd - Topic") == "The Weeknd"
    assert clean_artist_name("Queen - Topic") == "Queen"
    assert clean_artist_name("Dua Lipa") == "Dua Lipa"


def test_spotify_endsong_parsing():
    sample = [
        {
            "ts": "2023-05-01T14:30:00Z",
            "master_metadata_track_name": "Starboy",
            "master_metadata_album_artist_name": "The Weeknd",
            "master_metadata_album_album_name": "Starboy",
            "ms_played": 230000,
        },
        {
            "ts": "2023-05-01T15:00:00Z",
            "master_metadata_track_name": None,  # Podcast episode
            "master_metadata_album_artist_name": None,
            "ms_played": 500000,
        },
        {
            "ts": "2023-05-01T16:00:00Z",
            "master_metadata_track_name": "Short Skip",
            "master_metadata_album_artist_name": "Artist B",
            "ms_played": 10000,  # 10s skip
        }
    ]
    streams = parse_spotify_json(json.dumps(sample))
    assert len(streams) == 2
    assert streams[0].track_clean == "Starboy"
    assert streams[0].artist_clean == "The Weeknd"
    assert streams[0].is_qualified_play is True
    assert streams[1].track_clean == "Short Skip"
    assert streams[1].is_qualified_play is False  # 10s < 30s threshold


def test_youtube_parsing_strict_filter():
    sample = [
        {
            "header": "YouTube Music",
            "title": "Watched Starboy (Official Audio)",
            "titleUrl": "https://music.youtube.com/watch?v=34Na4j8AVgA",
            "subtitles": [{"name": "The Weeknd - Topic", "url": "https://youtube.com/channel/xyz"}],
            "time": "2023-05-01T18:00:00Z",
        },
        {
            "header": "YouTube",  # Non-music video
            "title": "Watched Python FastAPI Full Tutorial 2024",
            "titleUrl": "https://www.youtube.com/watch?v=abcdefghijk",
            "subtitles": [{"name": "Tech Channel", "url": "https://youtube.com/channel/abc"}],
            "time": "2023-05-01T19:00:00Z",
        }
    ]
    matcher = TrackMatcher({"the weeknd": {"Starboy": 230000}})
    streams = parse_youtube_json(json.dumps(sample), track_matcher=matcher)
    
    assert len(streams) == 1
    assert streams[0].track_clean == "Starboy"
    assert streams[0].artist_clean == "The Weeknd"
    assert streams[0].duration_ms == 230000  # Borrowed from Spotify match!
    assert streams[0].is_estimated_duration is False


def test_sqlite_pipeline_and_stats():
    engine = create_engine("sqlite:///:memory:")
    TestingSession = sessionmaker(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = TestingSession()

    spotify_data = [
        {
            "ts": "2024-01-01T10:00:00Z",
            "master_metadata_track_name": "Starboy",
            "master_metadata_album_artist_name": "The Weeknd",
            "ms_played": 230000,
        }
    ]
    yt_data = [
        {
            "header": "YouTube Music",
            "title": "Watched Blinding Lights",
            "titleUrl": "https://music.youtube.com/watch?v=fHI8X480mxU",
            "subtitles": [{"name": "The Weeknd - Topic"}],
            "time": "2024-01-02T12:00:00Z",
        }
    ]

    sp_streams = parse_spotify_json(json.dumps(spotify_data))
    yt_streams = parse_youtube_json(json.dumps(yt_data))

    db.bulk_save_objects(sp_streams + yt_streams)
    db.commit()

    summary = get_summary_stats(db)
    assert summary.total_streams == 2
    assert summary.unique_artists == 1
    assert summary.unique_tracks == 2
    assert summary.spotify_plays == 1
    assert summary.youtube_plays == 1

    top_artists = get_top_artists(db)
    assert len(top_artists) == 1
    assert top_artists[0].artist == "The Weeknd"
    assert top_artists[0].play_count == 2
    db.close()


if __name__ == "__main__":
    test_cleaner()
    test_spotify_endsong_parsing()
    test_youtube_parsing_strict_filter()
    test_sqlite_pipeline_and_stats()
    print("All backend tests passed successfully!")
