import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.main import app
from app.models import Setting
from app.services import ai_provider, ytm_client
from app.services.stats import get_timezone_modifier
from app.services.ytm_client import YTMService


class TestDesktopFeatures(unittest.TestCase):
    def test_timezone_modifier_handles_multiple_timezones(self):
        self.assertEqual(get_timezone_modifier("UTC"), "+0 hours")
        self.assertEqual(get_timezone_modifier("Asia/Kolkata"), "+5 hours', '+30 minutes")
        self.assertIn("hours", get_timezone_modifier("America/New_York"))
        self.assertIn("hours", get_timezone_modifier("local"))

    def test_ai_provider_gemini_and_ollama_parsing(self):
        engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(bind=engine)
        Session = sessionmaker(bind=engine)
        db = Session()
        db.add(Setting(key="ai_provider", value="gemini"))
        db.add(Setting(key="ai_api_key", value="test-key"))
        db.add(Setting(key="ai_model", value="gemini-2.5-flash"))
        db.commit()

        fake_resp = MagicMock()
        fake_resp.status_code = 200
        fake_resp.json.return_value = {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": '```json\n[{"title": "Track A", "artist": "Artist A", "reason": "Vibe"}]\n```'
                            }
                        ]
                    }
                }
            ]
        }

        with patch.object(ai_provider.httpx, "post", return_value=fake_resp) as mock_post:
            data, provider = ai_provider.generate_ai_json("give me songs", db=db)

        self.assertEqual(provider, "gemini")
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]["title"], "Track A")
        self.assertIn("generativelanguage.googleapis.com", mock_post.call_args.args[0])
        db.close()

    def test_electron_session_writes_headers_and_verifies(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            auth_file = tmp / "oauth.json"
            headers_file = tmp / "browser.json"
            engine = create_engine("sqlite:///:memory:")
            Base.metadata.create_all(bind=engine)
            Session = sessionmaker(bind=engine)

            fake_client = MagicMock()
            fake_client.get_account_info.return_value = {
                "accountName": "Desktop Listener",
                "channelHandle": "@desktop",
            }

            with (
                patch.object(ytm_client, "YTM_AUTH_FILE", auth_file),
                patch.object(ytm_client, "YTM_HEADERS_FILE", headers_file),
                patch.object(ytm_client, "SessionLocal", Session),
                patch.object(ytm_client, "YTMusic", return_value=fake_client),
            ):
                YTMService.reset()
                res = YTMService.setup_electron_session(
                    [
                        {"domain": ".youtube.com", "name": "__Secure-3PAPISID", "value": "12345/abcde"},
                        {"domain": ".music.youtube.com", "name": "SID", "value": "sidval"},
                    ]
                )
                self.assertTrue(res["success"])
                self.assertEqual(res["account_name"], "Desktop Listener")
                self.assertTrue(headers_file.exists())
                saved = json.loads(headers_file.read_text(encoding="utf-8"))
                self.assertIn("__Secure-3PAPISID=12345/abcde", saved["cookie"])
                YTMService.reset()

    def test_runtime_endpoint_and_backup_validation(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_db = Path(tmpdir) / "test.db"
            engine = create_engine(f"sqlite:///{tmp_db.as_posix()}", connect_args={"check_same_thread": False})
            Base.metadata.create_all(bind=engine)
            Session = sessionmaker(bind=engine)

            def override_get_db():
                db = Session()
                try:
                    yield db
                finally:
                    db.close()

            from app.database import get_db
            from app.routers import settings as settings_router

            app.dependency_overrides[get_db] = override_get_db
            try:
                with (
                    patch.object(settings_router, "DB_PATH", tmp_db),
                    patch("app.main.init_db"),
                    patch("app.main.warm_home_feed_sync"),
                ):
                    with TestClient(app) as client:
                        res = client.get("/api/settings/runtime")
                        self.assertEqual(res.status_code, 200)
                        body = res.json()
                        self.assertIn("data_dir", body)
                        self.assertIn("spotify_redirect_uri", body)
                        self.assertIn("ai", body)

                        bad_import = client.post(
                            "/api/settings/backup/import",
                            files={"file": ("bad.db", b"not-a-sqlite-file" * 10, "application/octet-stream")},
                        )
                        self.assertEqual(bad_import.status_code, 400)
            finally:
                app.dependency_overrides.clear()
                engine.dispose()


if __name__ == "__main__":
    unittest.main()
