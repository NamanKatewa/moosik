import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.models import PlayerLyricsResponse
from app.services.lyrics_service import (
    _LYRICS_CACHE,
    parse_lrc_lyrics,
    parse_ttml_lyrics,
    parse_ttml_time_ms,
)


SAMPLE_TTML = """<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml"
    xmlns:ttm="http://www.w3.org/ns/ttml#metadata"
    xmlns:itunes="http://music.apple.com/lyric-ttml-internal"
    xml:lang="en"
    itunes:timing="Word">
  <head>
    <metadata>
      <itunes:iTunesMetadata>
        <itunes:songwriters>
          <itunes:songwriter>Abel Tesfaye</itunes:songwriter>
          <itunes:songwriter>Ahmad Balshe</itunes:songwriter>
        </itunes:songwriters>
      </itunes:iTunesMetadata>
    </metadata>
  </head>
  <body>
    <div>
      <p begin="10.500" end="14.200" ttm:agent="v1">
        <span begin="10.500" end="10.800">I</span> <span begin="10.850" end="11.400">been</span> <span begin="11.500" end="11.900">long</span> <span begin="12.000" end="12.300">e</span><span begin="12.300" end="12.900">nough</span>
      </p>
      <p begin="1:02.500" end="1:05.000" ttm:agent="v2">
        <span begin="1:02.500" end="1:03.200">Yeah</span> <span ttm:role="x-bg"><span begin="1:03.300" end="1:04.500">(oh yeah)</span></span>
      </p>
    </div>
  </body>
</tt>
"""


SAMPLE_ENHANCED_LRC = """[ar:Test Artist]
[ti:Test Song]
[offset:0]
[00:12.00][01:05.00]Chorus line here
[00:16.50]<00:16.50>Word <00:17.20>by <00:18.00>word
"""


class TestLyricsAndVideo(unittest.TestCase):
    def setUp(self):
        _LYRICS_CACHE.clear()

    def test_ttml_time_parsing(self):
        self.assertEqual(parse_ttml_time_ms("27.395"), 27395)
        self.assertEqual(parse_ttml_time_ms("12s"), 12000)
        self.assertEqual(parse_ttml_time_ms("350ms"), 350)
        self.assertEqual(parse_ttml_time_ms("3:21.570"), 201570)
        self.assertEqual(parse_ttml_time_ms("01:02:03.400"), 3723400)

    def test_parse_ttml_syllable_and_duet_metadata(self):
        res = parse_ttml_lyrics(
            SAMPLE_TTML,
            video_id="vid123",
            source_key="blyrics",
            source_label="Better Lyrics",
        )
        self.assertIsNotNone(res)
        self.assertEqual(res.sync_type, "richsync")
        self.assertTrue(res.has_timestamps)
        self.assertTrue(res.has_word_sync)
        self.assertEqual(res.language, "en")
        self.assertEqual(res.songwriters, ["Abel Tesfaye", "Ahmad Balshe"])

        lines = res.synced_lines
        self.assertEqual(len(lines), 2)
        self.assertEqual(lines[0]["text"], "I been long enough")
        self.assertEqual(lines[0]["agent"], "v1")

        # Verify syllable join does NOT introduce phantom whitespace between 'e' and 'nough'
        reconstructed = "".join(p["text"] for p in lines[0]["parts"]).strip()
        self.assertEqual(reconstructed, "I been long enough")
        self.assertEqual(lines[0]["parts"][3]["text"], "e")
        self.assertEqual(lines[0]["parts"][4]["text"], "nough")

        # Verify duet agent and x-bg flag
        self.assertEqual(lines[1]["agent"], "v2")
        self.assertEqual(lines[1]["start_ms"], 62500)
        self.assertTrue(lines[1]["parts"][1]["is_background"])

    def test_parse_lrc_multi_tag_and_enhanced(self):
        res = parse_lrc_lyrics(
            SAMPLE_ENHANCED_LRC,
            video_id="vidLrc",
            source_key="lrclib",
            source_label="LRCLIB",
        )
        self.assertIsNotNone(res)
        self.assertEqual(res.sync_type, "richsync")
        self.assertEqual(len(res.synced_lines), 3)
        self.assertEqual(res.synced_lines[0]["start_ms"], 12000)
        self.assertEqual(res.synced_lines[1]["start_ms"], 16500)
        self.assertEqual(len(res.synced_lines[1]["parts"]), 3)
        self.assertEqual(res.synced_lines[2]["start_ms"], 65000)

    def test_lyrics_endpoint_provider_ranking_and_switching(self):
        blyrics_res = PlayerLyricsResponse(
            video_id="abc123",
            lyrics="Hello world",
            synced_lines=[{"text": "Hello world", "start_ms": 1000, "end_ms": 3000, "parts": [{"text": "Hello ", "start_ms": 1000, "end_ms": 2000}, {"text": "world", "start_ms": 2000, "end_ms": 3000}]}],
            has_timestamps=True,
            has_word_sync=True,
            sync_type="richsync",
            source="Better Lyrics",
            source_key="blyrics",
        )
        lrclib_res = PlayerLyricsResponse(
            video_id="abc123",
            lyrics="Hello world (lrc)",
            synced_lines=[{"text": "Hello world (lrc)", "start_ms": 1000, "end_ms": 3000}],
            has_timestamps=True,
            has_word_sync=False,
            sync_type="linesync",
            source="LRCLIB",
            source_key="lrclib",
        )

        with (
            patch("app.services.lyrics_service._fetch_unison", new=AsyncMock(return_value=None)),
            patch("app.services.lyrics_service._fetch_boidu_blyrics", new=AsyncMock(return_value=blyrics_res)),
            patch("app.services.lyrics_service._fetch_lrclib", new=AsyncMock(return_value=lrclib_res)),
            patch("app.services.lyrics_service._fetch_ytm_lyrics_sync", return_value=None),
        ):
            client = TestClient(app)
            resp = client.get("/api/player/lyrics/abc123?title=Song&artist=Artist")
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertEqual(data["source_key"], "blyrics")
            self.assertEqual(data["sync_type"], "richsync")
            self.assertEqual([s["key"] for s in data["available_sources"]], ["blyrics", "lrclib"])

            # Switching source hits cache and selects lrclib cleanly
            resp2 = client.get("/api/player/lyrics/abc123?title=Song&artist=Artist&source=lrclib")
            self.assertEqual(resp2.status_code, 200)
            self.assertEqual(resp2.json()["source_key"], "lrclib")

    def test_video_stream_route_range_headers(self):
        fake_info = {
            "url": "https://example.com/fake-video.mp4",
            "headers": {"User-Agent": "moosik-test"},
            "content_type": "video/mp4",
            "height": 720,
        }

        class FakeUpstreamResp:
            status_code = 206
            headers = {
                "content-type": "video/mp4",
                "content-range": "bytes 0-9/100",
                "content-length": "10",
            }

            async def aiter_bytes(self, chunk_size=65536):
                yield b"0123456789"

            async def aclose(self):
                return None

        class FakeAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            def build_request(self, method, url, headers=None):
                return ("GET", url, headers)

            async def send(self, req, stream=True):
                return FakeUpstreamResp()

            async def aclose(self):
                return None

        with (
            patch("app.routers.player.resolve_video_info", new=AsyncMock(return_value=fake_info)),
            patch("app.routers.player.httpx.AsyncClient", side_effect=FakeAsyncClient),
        ):
            client = TestClient(app)
            resp = client.get(
                "/api/player/video/testvid1?quality=720",
                headers={"Range": "bytes=0-9"},
            )
            self.assertEqual(resp.status_code, 206)
            self.assertEqual(resp.content, b"0123456789")
            self.assertEqual(resp.headers.get("accept-ranges"), "bytes")
            self.assertEqual(resp.headers.get("x-video-quality"), "720")

    def test_video_stream_splits_open_ended_range_into_bounded_chunks(self):
        payload = bytes(range(256)) * 40  # 10,240 bytes
        fake_info = {
            "url": "https://example.com/fake-video.mp4",
            "headers": {"User-Agent": "moosik-test"},
            "content_type": "video/mp4",
            "content_length": len(payload),
            "height": 1080,
        }
        seen_ranges = []

        class FakeUpstreamResp:
            def __init__(self, start, end):
                self.status_code = 206
                self._data = payload[start : end + 1]
                self.headers = {
                    "content-type": "video/mp4",
                    "content-range": f"bytes {start}-{end}/{len(payload)}",
                    "content-length": str(len(self._data)),
                }

            async def aiter_bytes(self, chunk_size=65536):
                yield self._data

            async def aclose(self):
                return None

        class FakeAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            def build_request(self, method, url, headers=None):
                return ("GET", url, headers or {})

            async def send(self, req, stream=True):
                rng = req[2].get("Range", "")
                seen_ranges.append(rng)
                spec = rng.replace("bytes=", "")
                s, e = spec.split("-")
                start = int(s)
                end = min(int(e), len(payload) - 1) if e else len(payload) - 1
                return FakeUpstreamResp(start, end)

            async def aclose(self):
                return None

        with (
            patch("app.routers.player._UPSTREAM_RANGE_CHUNK_BYTES", 4096),
            patch("app.routers.player.resolve_video_info", new=AsyncMock(return_value=fake_info)),
            patch("app.routers.player.httpx.AsyncClient", side_effect=FakeAsyncClient),
        ):
            client = TestClient(app)
            resp = client.get(
                "/api/player/video/testvid2?quality=1080",
                headers={"Range": "bytes=0-"},
            )
            self.assertEqual(resp.status_code, 206)
            self.assertEqual(resp.content, payload)
            self.assertEqual(resp.headers.get("content-range"), f"bytes 0-{len(payload) - 1}/{len(payload)}")
            self.assertEqual(resp.headers.get("content-length"), str(len(payload)))
            self.assertEqual(
                seen_ranges,
                ["bytes=0-4095", "bytes=4096-8191", "bytes=8192-10239"],
            )

    def test_cache_formats_from_info_warms_both_audio_and_video(self):
        import time
        from app.services.ytm_player import (
            _STREAM_CACHE,
            _VIDEO_CACHE,
            _cache_formats_from_info,
        )

        vid = "vidCacheBoth1"
        _STREAM_CACHE.pop(vid, None)
        for q in (360, 480, 720, 1080):
            _VIDEO_CACHE.pop((vid, q), None)

        info = {
            "http_headers": {"User-Agent": "moosik-test"},
            "formats": [
                {
                    "url": "https://example.com/v720.mp4",
                    "ext": "mp4",
                    "vcodec": "avc1.64001f",
                    "acodec": "none",
                    "protocol": "https",
                    "height": 720,
                    "filesize": 123456,
                },
                {
                    "url": "https://example.com/a140.m4a",
                    "ext": "m4a",
                    "vcodec": "none",
                    "acodec": "mp4a.40.2",
                    "protocol": "https",
                    "abr": 128,
                    "filesize": 45678,
                },
            ],
        }
        heights = _cache_formats_from_info(vid, info, time.time() + 3600)
        self.assertEqual(heights, [720])
        self.assertEqual(_VIDEO_CACHE[(vid, 720)]["url"], "https://example.com/v720.mp4")
        self.assertEqual(_STREAM_CACHE[vid]["url"], "https://example.com/a140.m4a")
        self.assertEqual(_STREAM_CACHE[vid]["content_type"], "audio/mp4")

    def test_watch_singular_thumbnail_and_related_sections(self):
        from app.services.ytm_player import _RELATED_CACHE, _normalize_track

        _RELATED_CACHE.clear()
        track = _normalize_track(
            {
                "videoId": "vidArt1",
                "title": "Blinding Lights",
                "artists": [{"name": "The Weeknd"}],
                "thumbnail": [
                    {
                        "url": "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj",
                        "width": 544,
                        "height": 544,
                    }
                ],
            }
        )
        self.assertIsNotNone(track)
        self.assertIn("=w160-h160-l85-rj-rw", track.artwork_url)

        fake_ytm = unittest.mock.MagicMock()
        fake_ytm.get_watch_playlist.return_value = {"related": "MPTRt_TEST"}
        fake_ytm.get_song_related.return_value = [
            {
                "title": "You might also like",
                "contents": [
                    {
                        "videoId": "relSong1",
                        "title": "Save Your Tears",
                        "artists": [{"name": "The Weeknd"}],
                        "thumbnails": [
                            {"url": "https://yt3.googleusercontent.com/rel1=w120-h120-l90-rj"}
                        ],
                    }
                ],
            },
            {
                "title": "Recommended playlists",
                "contents": [
                    {
                        "title": "After Hours Essentials",
                        "playlistId": "PL_RELATED_1",
                        "description": "Playlist",
                        "thumbnails": [{"url": "https://yt3.ggpht.com/pl1=s576"}],
                    }
                ],
            },
            {
                "title": "About the artist",
                "contents": "Canadian singer-songwriter and record producer.",
            },
        ]

        with patch("app.services.ytm_player._get_ytm", return_value=fake_ytm):
            client = TestClient(app)
            resp = client.get("/api/player/related/vidArt1")
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertEqual(data["video_id"], "vidArt1")
            self.assertEqual(len(data["sections"]), 3)
            self.assertEqual(data["sections"][0]["kind"], "songs")
            self.assertEqual(data["sections"][0]["tracks"][0]["video_id"], "relSong1")
            self.assertEqual(data["sections"][1]["kind"], "playlists")
            self.assertEqual(data["sections"][2]["kind"], "about")

    def test_lyrics_single_flight_fast_path_and_negative_cache(self):
        import asyncio
        from app.services import lyrics_service

        lyrics_service._LYRICS_CACHE.clear()
        lyrics_service._LYRICS_IN_FLIGHT.clear()

        call_counts = {"boidu": 0, "watch": 0}

        async def slow_boidu(client, video_id, title, artist, duration_seconds):
            call_counts["boidu"] += 1
            await asyncio.sleep(0.03)
            return PlayerLyricsResponse(
                video_id=video_id,
                lyrics="Fast line",
                synced_lines=[{"text": "Fast line", "start_ms": 500, "end_ms": 2000}],
                has_timestamps=True,
                has_word_sync=False,
                sync_type="linesync",
                source="Better Lyrics",
                source_key="blyrics",
            )

        def fail_watch_meta(video_id):
            call_counts["watch"] += 1
            raise AssertionError("_resolve_watch_meta_sync should not run on fast path")

        async def run_concurrent():
            return await asyncio.gather(
                lyrics_service.get_rich_lyrics_for_video(
                    "vidConcurrent", title="Song", artist="Artist", duration_seconds=180
                ),
                lyrics_service.get_rich_lyrics_for_video(
                    "vidConcurrent", title="Song", artist="Artist", duration_seconds=180
                ),
            )

        with (
            patch("app.services.lyrics_service._fetch_unison", new=AsyncMock(return_value=None)),
            patch("app.services.lyrics_service._fetch_boidu_blyrics", side_effect=slow_boidu),
            patch("app.services.lyrics_service._fetch_lrclib", new=AsyncMock(return_value=None)),
            patch("app.services.lyrics_service._fetch_ytm_with_watch_sync", return_value=None),
            patch("app.services.lyrics_service._resolve_watch_meta_sync", side_effect=fail_watch_meta),
        ):
            res_a, res_b = asyncio.run(run_concurrent())

        self.assertEqual(call_counts["boidu"], 1)
        self.assertEqual(call_counts["watch"], 0)
        self.assertEqual(res_a.source_key, "blyrics")
        self.assertEqual(res_b.source_key, "blyrics")

        # Negative result should be cached under NEGATIVE_LYRICS_CACHE_TTL_SECONDS
        miss_calls = {"unison": 0}

        async def count_unison(client, video_id):
            miss_calls["unison"] += 1
            return None

        with (
            patch("app.services.lyrics_service._fetch_unison", side_effect=count_unison),
            patch("app.services.lyrics_service._fetch_boidu_blyrics", new=AsyncMock(return_value=None)),
            patch("app.services.lyrics_service._fetch_lrclib", new=AsyncMock(return_value=None)),
            patch("app.services.lyrics_service._fetch_ytm_with_watch_sync", return_value=None),
        ):
            r1 = asyncio.run(
                lyrics_service.get_rich_lyrics_for_video("vidMiss", title="None", artist="None")
            )
            r2 = asyncio.run(
                lyrics_service.get_rich_lyrics_for_video("vidMiss", title="None", artist="None")
            )

        self.assertEqual(r1.sync_type, "none")
        self.assertEqual(r2.sync_type, "none")
        self.assertEqual(miss_calls["unison"], 1)

    def test_translate_lyrics_lines_batched_and_mismatch_fallback(self):
        import asyncio
        from app.services import lyrics_service

        lyrics_service._TRANSLATE_CACHE.clear()
        get_calls = []

        class FakeResp:
            def __init__(self, payload):
                self._payload = payload

            def raise_for_status(self):
                return None

            def json(self):
                return self._payload

        class FakeClient:
            async def get(self, url, params=None):
                q = dict(params or {}).get("q", "")
                get_calls.append(q)
                if "\n" in q:
                    return FakeResp([
                        [["Hola mundo\nAdios mundo", q, None, "Hola\nAdios"]],
                        None,
                        "en",
                    ])
                return FakeResp([[[f"tr:{q}", q, None, f"rm:{q}"]], None, "en"])

        with patch("app.services.lyrics_service._get_lyrics_http_client", return_value=FakeClient()):
            res = asyncio.run(
                lyrics_service.translate_lyrics_lines(
                    ["Hello world", "Bye world"],
                    target_lang="es",
                    romanize=True,
                )
            )
        self.assertEqual(len(get_calls), 1)
        self.assertEqual(res["translations"], ["Hola mundo", "Adios mundo"])
        self.assertEqual(res["romanizations"], ["Hola", "Adios"])

        # Mismatched newline count triggers per-line fallback cleanly
        lyrics_service._TRANSLATE_CACHE.clear()
        fallback_calls = []

        class MismatchClient:
            async def get(self, url, params=None):
                q = dict(params or {}).get("q", "")
                fallback_calls.append(q)
                if "\n" in q:
                    # Returns only 1 line instead of 2 -> mismatch
                    return FakeResp([[["Broken merged output", q, None, "Broken"]], None, "ja"])
                return FakeResp([[[f"t:{q}", q, None, f"r:{q}"]], None, "ja"])

        with patch("app.services.lyrics_service._get_lyrics_http_client", return_value=MismatchClient()):
            res2 = asyncio.run(
                lyrics_service.translate_lyrics_lines(
                    ["Line one", "Line two"],
                    target_lang="en",
                    romanize=True,
                )
            )
        self.assertEqual(len(fallback_calls), 3)
        self.assertEqual(res2["translations"], ["t:Line one", "t:Line two"])
        self.assertEqual(res2["romanizations"], ["r:Line one", "r:Line two"])

    def test_quick_picks_from_db_does_not_scan_all_metadata(self):
        import datetime
        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker
        from app.database import Base
        from app.models import Stream, TrackMetadata
        from app.services.wrapped_enrichment import make_track_meta_key
        from app.services.ytm_player import get_quick_picks_from_db

        engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(bind=engine)
        SessionLocal = sessionmaker(bind=engine)

        db = SessionLocal()
        try:
            db.add(
                Stream(
                    id="h1",
                    track_clean="Blinding Lights",
                    artist_clean="The Weeknd",
                    album_clean="After Hours",
                    raw_track="Blinding Lights",
                    raw_artist="The Weeknd",
                    platform="youtube",
                    video_id="vidQP1",
                    played_at=datetime.datetime(2025, 1, 1, 0, 0, 0),
                    duration_ms=180000,
                    is_estimated_duration=False,
                    is_qualified_play=True,
                )
            )
            db.add(
                TrackMetadata(
                    id=make_track_meta_key("The Weeknd", "Blinding Lights"),
                    artist_clean="The Weeknd",
                    track_clean="Blinding Lights",
                    album_name="After Hours",
                    artwork_url="https://yt3.googleusercontent.com/qp1=w544-h544-l90-rj",
                    ytm_video_id="vidQP1",
                )
            )
            db.add(
                TrackMetadata(
                    id=make_track_meta_key("Other Artist", "Other Track"),
                    artist_clean="Other Artist",
                    track_clean="Other Track",
                    artwork_url="https://example.com/other.jpg",
                )
            )
            db.commit()

            picks = get_quick_picks_from_db(db, limit=10)
            self.assertEqual(len(picks), 1)
            self.assertEqual(picks[0].video_id, "vidQP1")
            self.assertIn("=w160-h160-l85-rj-rw", picks[0].artwork_url)
        finally:
            db.close()

    def test_quick_picks_variation_and_fast_home_feed(self):
        import datetime
        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker
        from app.database import Base
        from app.models import Stream, TrackMetadata
        from app.services import ytm_player
        from app.services.wrapped_enrichment import make_track_meta_key

        engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(bind=engine)
        SessionLocal = sessionmaker(bind=engine)

        db = SessionLocal()
        try:
            now = datetime.datetime.utcnow()
            # Seed 16 tracks across 8 artists (4+ plays each) so pool > limit=6
            for i in range(16):
                artist = f"Artist {i % 8}"
                track = f"Track {i}"
                vid = f"vidVar{i}"
                for p in range(3 + (i % 4)):
                    db.add(
                        Stream(
                            id=f"s-{i}-{p}",
                            track_clean=track,
                            artist_clean=artist,
                            raw_track=track,
                            raw_artist=artist,
                            platform="youtube_music",
                            video_id=vid,
                            played_at=now - datetime.timedelta(days=i),
                            duration_ms=200000,
                            is_estimated_duration=False,
                            is_qualified_play=True,
                        )
                    )
                db.add(
                    TrackMetadata(
                        id=make_track_meta_key(artist, track),
                        artist_clean=artist,
                        track_clean=track,
                        artwork_url=f"https://yt3.googleusercontent.com/var{i}=w544-h544-l90-rj",
                        ytm_video_id=vid,
                    )
                )
            db.commit()

            ytm_player.invalidate_quick_picks_cache()
            samples = [tuple(p.video_id for p in ytm_player.get_quick_picks_from_db(db, limit=6)) for _ in range(8)]
            self.assertTrue(all(len(s) == 6 for s in samples))
            self.assertTrue(all(len(set(s)) == 6 for s in samples))
            self.assertGreater(len(set(samples)), 1)

            # Fast home mode must return quick_picks immediately without blocking on YTM auth/home
            with (
                patch("app.services.ytm_player.YTMService.get_cached_auth_status", return_value=None),
                patch("app.services.ytm_player.YTMService.get_auth_status", side_effect=AssertionError("Should not block on auth in fast mode")),
                patch("app.services.ytm_player._YTM_EXECUTOR.submit") as mock_submit,
            ):
                fast_res = ytm_player.get_home_feed(db, fast=True)
            self.assertEqual(len(fast_res.quick_picks), 16)
            self.assertEqual(fast_res.shelves, [])
            mock_submit.assert_called_once()
        finally:
            db.close()

    def test_animated_artwork_apple_h264_and_spotify_canvas_fallback(self):
        from app.services import animated_artwork

        animated_artwork._CACHE.clear()
        animated_artwork._IN_FLIGHT.clear()

        master_m3u8 = "\n".join(
            [
                "#EXTM3U",
                '#EXT-X-STREAM-INF:BANDWIDTH=300000,CODECS="hvc1.2.20000000.L123.B0",RESOLUTION=960x960',
                "https://mvod.itunes.apple.com/hevc960.m3u8",
                '#EXT-X-STREAM-INF:BANDWIDTH=3800000,CODECS="avc1.64001f",RESOLUTION=960x960',
                "https://mvod.itunes.apple.com/sub/avc960.m3u8",
                '#EXT-X-STREAM-INF:BANDWIDTH=9000000,CODECS="avc1.640020",RESOLUTION=1080x1080',
                "https://mvod.itunes.apple.com/sub/avc1080.m3u8",
            ]
        )
        variant_m3u8 = "\n".join(
            [
                "#EXTM3U",
                '#EXT-X-MAP:URI="P123_avc_960x960-.mp4",BYTERANGE="800@0"',
                "P123_avc_960x960-.mp4",
            ]
        )

        class FakeResp:
            def __init__(self, status_code=200, json_data=None, text=""):
                self.status_code = status_code
                self._json = json_data
                self.text = text

            def json(self):
                return self._json

        call_urls = []

        class FakeClient:
            async def get(self, url, params=None):
                call_urls.append((url, params))
                if url == "https://artwork.boidu.dev/" and params and params.get("s") == "After Hours":
                    return FakeResp(
                        200,
                        json_data={
                            "static": "https://is1-ssl.mzstatic.com/after.jpg",
                            "animated": "https://mvod.itunes.apple.com/master.m3u8",
                            "videoUrl": "https://mvod.itunes.apple.com/hevc2160.mp4",
                        },
                    )
                if url == "https://mvod.itunes.apple.com/master.m3u8":
                    return FakeResp(200, text=master_m3u8)
                if url == "https://mvod.itunes.apple.com/sub/avc960.m3u8":
                    return FakeResp(200, text=variant_m3u8)
                if url == "https://artwork.boidu.dev/canvas" and params and params.get("s") == "After Hours":
                    return FakeResp(200, json_data={"trackId": "sp1", "videoUrl": "https://canvaz.scdn.co/after.cnvs.mp4"})
                if url == "https://artwork.boidu.dev/" and params and params.get("s") == "Espresso":
                    return FakeResp(200, json_data={"static": "https://is1-ssl.mzstatic.com/esp.jpg", "animated": None, "videoUrl": None})
                if url == "https://artwork.boidu.dev/canvas" and params and params.get("s") == "Espresso":
                    return FakeResp(200, json_data={"trackId": "sp2", "videoUrl": "https://canvaz.scdn.co/esp.cnvs.mp4"})
                return FakeResp(200, json_data={})

        with patch("app.services.animated_artwork._get_http_client", return_value=FakeClient()):
            client = TestClient(app)

            # 1. Apple Music square track resolves H.264 960x960 MP4 from HLS, keeping raw videoUrl fallback
            r1 = client.get(
                "/api/player/animated-artwork/vidAM1",
                params={"title": "After Hours (Official Audio)", "artist": "The Weeknd - Topic", "duration": 361},
            )
            self.assertEqual(r1.status_code, 200)
            d1 = r1.json()
            self.assertEqual(d1["source"], "apple_music")
            self.assertEqual(d1["aspect"], "square")
            self.assertEqual(d1["video_url"], "https://mvod.itunes.apple.com/sub/P123_avc_960x960-.mp4")
            self.assertEqual(d1["fallback_video_url"], "https://mvod.itunes.apple.com/hevc2160.mp4")
            self.assertEqual(d1["apple_video_url"], "https://mvod.itunes.apple.com/sub/P123_avc_960x960-.mp4")
            self.assertEqual(d1["apple_fallback_url"], "https://mvod.itunes.apple.com/hevc2160.mp4")
            self.assertEqual(d1["spotify_canvas_url"], "https://canvaz.scdn.co/after.cnvs.mp4")

            # Cached second hit with same normalized track metadata should not trigger new upstream HTTP calls
            calls_before = len(call_urls)
            r1_cached = client.get(
                "/api/player/animated-artwork/vidAM1_dup",
                params={"title": "After Hours", "artist": "The Weeknd", "duration": 361},
            )
            self.assertEqual(r1_cached.status_code, 200)
            self.assertEqual(r1_cached.json()["video_id"], "vidAM1_dup")
            self.assertEqual(len(call_urls), calls_before)

            # 2. Track without Apple animated cover falls back cleanly to Spotify Canvas
            r2 = client.get(
                "/api/player/animated-artwork/vidSP1",
                params={"title": "Espresso", "artist": "Sabrina Carpenter"},
            )
            self.assertEqual(r2.status_code, 200)
            d2 = r2.json()
            self.assertEqual(d2["source"], "spotify_canvas")
            self.assertEqual(d2["aspect"], "portrait")
            self.assertEqual(d2["video_url"], "https://canvaz.scdn.co/esp.cnvs.mp4")
            self.assertIsNone(d2["apple_video_url"])
            self.assertEqual(d2["spotify_canvas_url"], "https://canvaz.scdn.co/esp.cnvs.mp4")

    def test_clean_romanization(self):
        from app.services.lyrics_service import _clean_romanization

        self.assertEqual(
            _clean_romanization("tū kī sānū chaḍaṇā, nī asīṁ chaḍī yārī"),
            "tu ki sanu chadana, ni asin chadi yari",
        )
        self.assertEqual(_clean_romanization("maiṁ bōtala"), "main botala")
        self.assertEqual(_clean_romanization("maim\u0307 bōtala"), "main botala")
        self.assertEqual(_clean_romanization("maiṁ pāmp"), "main pamp")
        self.assertEqual(_clean_romanization("āṁp"), "amp")
        self.assertEqual(_clean_romanization("Plain ASCII 123"), "Plain ASCII 123")

    def test_official_music_video_resolution_and_rejection(self):
        from app.services import ytm_player

        ytm_player._MV_CACHE.clear()

        def fake_song_details(vid):
            mapping = {
                "atvTrack": {
                    "videoId": "atvTrack",
                    "title": "Blinding Lights",
                    "author": "The Weeknd",
                    "lengthSeconds": "200",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_ATV",
                },
                "fakeAudioOmv": {
                    "videoId": "fakeAudioOmv",
                    "title": "Blinding Lights",
                    "author": "The Weeknd",
                    "lengthSeconds": "201",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_OMV",
                    "viewCount": "500000000",
                },
                "fakeLiveOmv": {
                    "videoId": "fakeLiveOmv",
                    "title": "Blinding Lights",
                    "author": "The Weeknd",
                    "lengthSeconds": "215",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_OMV",
                    "viewCount": "80000000",
                },
                "realMvOmv": {
                    "videoId": "realMvOmv",
                    "title": "Blinding Lights",
                    "author": "The Weeknd",
                    "lengthSeconds": "263",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_OMV",
                    "viewCount": "900000000",
                },
                "audioOnlyAtv": {
                    "videoId": "audioOnlyAtv",
                    "title": "After Hours",
                    "author": "The Weeknd",
                    "lengthSeconds": "361",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_ATV",
                },
                "audioDisguisedOmv": {
                    "videoId": "audioDisguisedOmv",
                    "title": "After Hours",
                    "author": "The Weeknd",
                    "lengthSeconds": "361",
                    "musicVideoType": "MUSIC_VIDEO_TYPE_OMV",
                    "viewCount": "200000000",
                },
            }
            return mapping.get(vid, {})

        def fake_search_mv(primary_artist, clean_title):
            if "After Hours" in clean_title:
                return [
                    {
                        "videoId": "audioDisguisedOmv",
                        "title": "After Hours",
                        "artists": [{"name": "The Weeknd"}],
                        "views": "200M",
                    }
                ]
            return [
                {
                    "videoId": "fakeAudioOmv",
                    "title": "Blinding Lights",
                    "artists": [{"name": "The Weeknd"}],
                    "views": "500M",
                },
                {
                    "videoId": "fakeLiveOmv",
                    "title": "Blinding Lights",
                    "artists": [{"name": "The Weeknd"}],
                    "views": "80M",
                },
                {
                    "videoId": "realMvOmv",
                    "title": "Blinding Lights",
                    "artists": [{"name": "The Weeknd"}],
                    "views": "900M",
                },
            ]

        async def fake_oembed(client, vid):
            titles = {
                "fakeAudioOmv": {"title": "The Weeknd - Blinding Lights (Official Audio)", "author_name": "TheWeekndVEVO"},
                "fakeLiveOmv": {"title": "The Weeknd - Blinding Lights (Live On Jimmy Kimmel Live!)", "author_name": "TheWeekndVEVO"},
                "realMvOmv": {"title": "The Weeknd - Blinding Lights (Official Video)", "author_name": "TheWeekndVEVO"},
                "audioDisguisedOmv": {"title": "The Weeknd - After Hours (Audio)", "author_name": "TheWeekndVEVO"},
            }
            return titles.get(vid, {})

        with (
            patch("app.services.ytm_player._fetch_song_details_sync", side_effect=fake_song_details),
            patch("app.services.ytm_player._search_mv_candidates_sync", side_effect=fake_search_mv),
            patch("app.services.ytm_player._fetch_youtube_oembed", side_effect=fake_oembed),
        ):
            client = TestClient(app)

            # Resolves real Official Video and skips Official Audio / Live even when YTM tagged them OMV
            r_hit = client.get(
                "/api/player/music-video/atvTrack",
                params={"title": "Blinding Lights", "artist": "The Weeknd", "duration": 200},
            )
            self.assertEqual(r_hit.status_code, 200)
            d_hit = r_hit.json()
            self.assertTrue(d_hit["available"])
            self.assertEqual(d_hit["music_video_id"], "realMvOmv")
            self.assertEqual(d_hit["duration_seconds"], 263)

            # Audio upload disguised as OMV is rejected via YouTube oEmbed full title
            r_miss = client.get(
                "/api/player/music-video/audioOnlyAtv",
                params={"title": "After Hours", "artist": "The Weeknd", "duration": 361},
            )
            self.assertEqual(r_miss.status_code, 200)
            d_miss = r_miss.json()
            self.assertFalse(d_miss["available"])
            self.assertIsNone(d_miss["music_video_id"])

    def test_like_status_sync_and_rating_cache(self):
        from app.services import ytm_player

        ytm_player._RATING_CACHE.clear()
        ytm_player._PLAYLIST_CACHE.clear()

        track = ytm_player._normalize_track(
            {
                "videoId": "vidLiked1",
                "title": "Liked Song",
                "artists": [{"name": "Artist"}],
                "likeStatus": "like",
            }
        )
        self.assertIsNotNone(track)
        self.assertEqual(track.like_status, "LIKE")

        fake_client = unittest.mock.MagicMock()
        fake_client.get_watch_playlist.return_value = {
            "tracks": [
                {
                    "videoId": "vidLiked2",
                    "title": "Deep Liked",
                    "artists": [{"name": "Artist"}],
                    "likeStatus": "LIKE",
                }
            ]
        }

        with (
            patch("app.services.ytm_player.YTMService.get_client", return_value=fake_client),
            patch("app.services.ytm_player.YTMService.call_authed", side_effect=lambda fn: fn(fake_client)),
            patch("app.routers.player.YTMService.call_authed", side_effect=lambda fn: fn(fake_client)),
        ):
            client = TestClient(app)

            r_get = client.get("/api/player/rating/vidLiked2")
            self.assertEqual(r_get.status_code, 200)
            self.assertEqual(r_get.json(), {"video_id": "vidLiked2", "like_status": "LIKE"})

            # Cached second call should not hit get_watch_playlist again
            r_get2 = client.get("/api/player/rating/vidLiked2")
            self.assertEqual(r_get2.status_code, 200)
            self.assertEqual(fake_client.get_watch_playlist.call_count, 1)

            # Mutating rating updates cache and evicts LM playlist cache
            ytm_player._PLAYLIST_CACHE[("LM", 50, ytm_player.YTMService._generation)] = (9999999999.0, None)
            r_post = client.post("/api/player/like", json={"video_id": "vidLiked2", "rating": "INDIFFERENT"})
            self.assertEqual(r_post.status_code, 200)
            fake_client.rate_song.assert_called_once_with("vidLiked2", "INDIFFERENT")
            self.assertFalse(any(k[0] == "LM" for k in ytm_player._PLAYLIST_CACHE))

            r_get3 = client.get("/api/player/rating/vidLiked2")
            self.assertEqual(r_get3.json()["like_status"], "INDIFFERENT")


if __name__ == "__main__":
    unittest.main()
