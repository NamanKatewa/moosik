import datetime
import json
import unittest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import ArtistGenre, Stream, TrackMetadata
from app.services import playground as pg


class TestPlaygroundFeatures(unittest.TestCase):
    def setUp(self):
        pg.invalidate_playground_cache()
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(bind=self.engine)
        Session = sessionmaker(bind=self.engine)
        self.db = Session()

        # Seed streams across different times, artists, and skip behavior
        base = datetime.datetime(2025, 6, 15, 23, 30, 0)
        for i in range(6):
            self.db.add(
                Stream(
                    id=f"s-night-{i}",
                    platform="spotify",
                    played_at=base + datetime.timedelta(minutes=i * 4),
                    track_clean="Midnight Track",
                    artist_clean="Nocturne Artist",
                    album_clean="Late Album",
                    duration_ms=210000,
                    is_estimated_duration=False,
                    is_qualified_play=True,
                    raw_track="Midnight Track",
                    raw_artist="Nocturne Artist",
                    video_id="vid-night-1",
                )
            )
        day_base = datetime.datetime(2025, 11, 20, 14, 15, 0)
        for i in range(4):
            self.db.add(
                Stream(
                    id=f"s-day-{i}",
                    platform="youtube",
                    played_at=day_base + datetime.timedelta(minutes=i * 5),
                    track_clean="Sunny Song",
                    artist_clean="Daytime Band",
                    album_clean="Day Album",
                    duration_ms=190000 if i < 3 else 12000,
                    is_estimated_duration=False,
                    is_qualified_play=(i < 3),
                    raw_track="Sunny Song",
                    raw_artist="Daytime Band",
                    video_id="vid-day-1",
                )
            )
        self.db.add(ArtistGenre(artist_name="Nocturne Artist", genres=json.dumps(["ambient", "shoegaze"])))
        self.db.add(ArtistGenre(artist_name="Daytime Band", genres=json.dumps(["indie pop"])))
        self.db.add(
            TrackMetadata(
                id="nocturne artist::midnight track",
                track_clean="Midnight Track",
                artist_clean="Nocturne Artist",
                release_year=2022,
                ytm_video_id="vid-night-1",
            )
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_track_story_and_weather_and_constellation(self):
        story = pg.get_track_story(self.db, "Midnight Track", "Nocturne Artist", "vid-night-1", tz_name="UTC")
        self.assertTrue(story["found"])
        self.assertEqual(story["play_count"], 6)
        self.assertEqual(story["completion_rate"], 100)

        weather = pg.get_listening_weather(self.db, scope="month", target="2025-06", tz_name="UTC")
        self.assertFalse(weather["empty"])
        self.assertEqual(weather["target"], "2025-06")
        self.assertGreater(weather["metrics"]["hours"], 0)

        constellation = pg.get_constellation(self.db, limit=10)
        self.assertEqual(len(constellation["nodes"]), 2)

    def test_history_playground_relive_and_deep_cut(self):
        history = pg.get_history_playground(self.db, tz_name="UTC")
        self.assertFalse(history["empty"])
        self.assertGreaterEqual(len(history["split_brain"]), 2)
        self.assertGreaterEqual(len(history["forgotten_gems"]), 1)

        relive = pg.get_relive_day(self.db, date_str="2025-06-15", tz_name="UTC")
        self.assertEqual(relive["date"], "2025-06-15")
        self.assertEqual(len(relive["streams"]), 6)

        dc = pg.find_deep_cut(
            self.db,
            [
                {"title": "Midnight Track", "artist": "Nocturne Artist", "video_id": "vid-night-1"},
                {"title": "Brand New Cut", "artist": "Daytime Band", "video_id": "vid-new-1"},
            ],
        )
        self.assertTrue(dc["found"])
        self.assertEqual(dc["deep_cut"]["title"], "Brand New Cut")


if __name__ == "__main__":
    unittest.main()
