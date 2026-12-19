import datetime
import json
import unittest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import ArtistGenre, Stream, TrackMetadata
from app.services import genre_service as gs
from app.services.stats import get_top_genres


class TestGenreService(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(bind=self.engine)
        Session = sessionmaker(bind=self.engine)
        self.db = Session()

        now = datetime.datetime(2026, 1, 10, 12, 0, 0)
        self.db.add_all([
            Stream(
                id="st-1",
                platform="spotify",
                played_at=now,
                track_clean="Track A",
                artist_clean="Artist One",
                duration_ms=180000,
                is_qualified_play=True,
                raw_track="Track A",
                raw_artist="Artist One",
            ),
            Stream(
                id="st-2",
                platform="youtube_music",
                played_at=now,
                track_clean="Track B",
                artist_clean="Artist Two",
                duration_ms=200000,
                is_qualified_play=True,
                raw_track="Track B",
                raw_artist="Artist Two",
            ),
        ])
        self.db.add_all([
            ArtistGenre(artist_name="Artist One", genres=json.dumps(["synthpop"]), fetched_at=now),
            ArtistGenre(artist_name="Artist Two", genres=json.dumps([]), fetched_at=now),
        ])
        self.db.add(
            TrackMetadata(
                id=gs.make_track_meta_key("Artist One", "Track A"),
                track_clean="Track A",
                artist_clean="Artist One",
                genre="Dream Pop",
                source="itunes",
                fetched_at=now,
            )
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_track_genre_precedence_and_fallback(self):
        artist_map, track_map = gs.get_all_genre_maps(self.db)
        # Track A has its own genre ("Dream Pop") plus artist tag ("Synth-Pop" / "Synthpop")
        resolved_a = gs.resolve_genres_for_track(artist_map, track_map, "Track A", "Artist One")
        self.assertTrue(len(resolved_a) >= 1)
        self.assertEqual(resolved_a[0].lower(), "shoegaze & dream pop")

        # Unenriched track for Artist One falls back to ArtistGenre
        resolved_other = gs.resolve_genres_for_track(artist_map, track_map, "Other Song", "Artist One")
        self.assertEqual(len(resolved_other), 1)

    def test_status_counts_non_empty_only(self):
        status = gs.get_genre_sync_status(self.db)
        self.assertEqual(status["total_artists"], 2)
        self.assertEqual(status["cached_artists"], 1)  # "[]" does not count as cached
        self.assertEqual(status["pending_artists"], 1)
        self.assertEqual(status["total_tracks"], 2)
        self.assertEqual(status["cached_tracks"], 1)
        self.assertEqual(status["pending_tracks"], 1)

    def test_top_genres_includes_track_level_genres(self):
        top = get_top_genres(self.db, limit=10)
        genre_names = {g.genre.lower() for g in top}
        self.assertIn("shoegaze & dream pop", genre_names)
