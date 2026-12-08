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


if __name__ == "__main__":
    unittest.main()
