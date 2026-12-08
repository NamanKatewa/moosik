import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Setting
from app.services import ytm_client
from app.services.ytm_client import YTMService


class TestYTMAuth(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        self.auth_file = self.tmp_path / "oauth.json"
        self.headers_file = self.tmp_path / "browser.json"

        engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(bind=engine)
        self.TestingSession = sessionmaker(bind=engine)

        self.patches = [
            patch.object(ytm_client, "YTM_AUTH_FILE", self.auth_file),
            patch.object(ytm_client, "YTM_HEADERS_FILE", self.headers_file),
            patch.object(ytm_client, "SessionLocal", self.TestingSession),
        ]
        for p in self.patches:
            p.start()
        YTMService.reset()

    def tearDown(self):
        YTMService.reset()
        for p in self.patches:
            p.stop()
        self.tmpdir.cleanup()

    def test_expired_browser_session_reports_false_not_false_positive(self):
        self.headers_file.write_text(json.dumps({"cookie": "SAPISID=old"}), encoding="utf-8")

        fake_client = MagicMock()
        fake_client.get_library_playlists.return_value = []
        fake_client.get_account_info.side_effect = KeyError("Unable to find 'header'")

        with patch.object(ytm_client, "YTMusic", return_value=fake_client):
            status = YTMService.get_auth_status(force_refresh=True)

        self.assertFalse(status.is_authenticated)
        self.assertEqual(status.auth_type, "browser")
        self.assertIn("expired", (status.error or "").lower())

    def test_expired_browser_session_auto_resyncs_when_configured(self):
        self.headers_file.write_text(json.dumps({"cookie": "SAPISID=old"}), encoding="utf-8")
        db = self.TestingSession()
        db.add(Setting(key="ytm_sync_browser", value="zen:default"))
        db.commit()
        db.close()

        stale_client = MagicMock()
        stale_client.get_account_info.side_effect = KeyError("Unable to find 'header'")

        def fake_sync(browser="auto", save_preference=True):
            YTMService._auth_status_cache = (
                9999999999.0,
                ytm_client.YTMAuthStatus(
                    is_authenticated=True,
                    auth_type="browser",
                    account_name="Butcher",
                ),
            )
            return {"success": True, "account_name": "Butcher"}

        with (
            patch.object(ytm_client, "YTMusic", return_value=stale_client),
            patch.object(YTMService, "sync_from_browser", side_effect=fake_sync) as mock_sync,
        ):
            status = YTMService.get_auth_status(force_refresh=True)

        mock_sync.assert_called_once_with("zen:default", save_preference=False)
        self.assertTrue(status.is_authenticated)
        self.assertEqual(status.account_name, "Butcher")

    def test_oauth_loads_credentials_from_db_after_store_token_strips_them(self):
        # Simulate ytmusicapi RefreshingToken.store_token() rewriting oauth.json
        # with only Token fields (no client_id/client_secret)
        self.auth_file.write_text(
            json.dumps(
                {
                    "scope": "https://www.googleapis.com/auth/youtube",
                    "token_type": "Bearer",
                    "access_token": "tok123",
                    "refresh_token": "ref456",
                    "expires_at": 9999999999,
                    "expires_in": 3600,
                }
            ),
            encoding="utf-8",
        )
        db = self.TestingSession()
        db.add(Setting(key="google_client_id", value="cid-abc"))
        db.add(Setting(key="google_client_secret", value="csec-xyz"))
        db.commit()
        db.close()

        fake_client = MagicMock()
        fake_client.get_account_info.return_value = {"accountName": "OAuth User", "channelHandle": "@oauth"}

        with patch.object(ytm_client, "YTMusic", return_value=fake_client) as mock_ytm:
            status = YTMService.get_auth_status(force_refresh=True)

        self.assertTrue(status.is_authenticated)
        self.assertEqual(status.auth_type, "oauth")
        self.assertEqual(status.account_name, "OAuth User")
        args, kwargs = mock_ytm.call_args
        self.assertEqual(args[0], str(self.auth_file))
        creds = kwargs.get("oauth_credentials")
        self.assertIsNotNone(creds)
        self.assertEqual(creds.client_id, "cid-abc")
        self.assertEqual(creds.client_secret, "csec-xyz")


if __name__ == "__main__":
    unittest.main()
