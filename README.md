# moosik (v2.0)

moosik is a local music analytics, playlist management, and AI companion platform that unifies Spotify and YouTube Music. It runs 100% locally on your machine, keeping all telemetry, authentication tokens, and playlist backups completely private and offline.

---

## What moosik does

1. **Analytics Dashboard (`/`)**: Lifetime telemetry for Spotify and YouTube Music. Hourly/daily listening habits, top tracks, top artists, genre distributions, and multi-year trends.
2. **Playlists & Deduplication Engine (`/playlists`)**:
   - Inspect all YouTube Music playlists.
   - Deep audio-signature deduplication (detects exact video IDs and fuzzy artist/title variants like "Song" vs "Song (Music Video)").
   - Side-by-side interactive candidate review with automatic official-audio recommendation.
   - **Immutable Snapshot Guarantee**: Automatically creates a full JSON snapshot in SQLite before any modification, enabling 1-click rollback or restore.
3. **AI Playlist Studio (`/studio`)**:
   - Natural language prompt-to-playlist generator powered by the local Antigravity AI engine (`agy.exe`).
   - Automatically searches and matches verified official songs on YouTube Music with duration and thumbnail previews.
   - 1-click push to YouTube Music with custom title, description, and privacy settings (`Private` by default).
4. **Spotify to YouTube Music Bridge (`/transfer`)**:
   - **Liked Songs Migration**: 1-click transfer of your saved Spotify Liked Songs catalog to YouTube Music.
   - **User Playlists**: Select and migrate any of your private or collaborative Spotify playlists.
   - **Public Playlist Ingestion**: Zero-auth instant migration from any public Spotify playlist URL or share link.
   - **191k Stream Smart Presets**: Generate top playlists directly from your local SQLite history (e.g. "Top 100 All-Time Streams", "Top Tracks of 2024").
   - **Non-Destructive Matching**: Checks library for duplicates and matches official studio audio.
5. **Import Bay (`/upload`)**: Drag-and-drop ingestion of Spotify and YouTube Takeout dumps.
6. **Settings & Keys (`/settings`)**: Configure Spotify OAuth credentials, YouTube API keys, MusicBrainz worker, and check local AI engine status.

---

## System Architecture

- **Backend**: Python 3.13 + FastAPI + SQLite (`moosik.db`)
- **Frontend**: Next.js 14 (App Router) + TypeScript + Tailwind CSS + shadcn/ui + Recharts
- **Type synchronization**: `openapi-typescript` compiling FastAPI's `/openapi.json` into TypeScript interfaces
- **YouTube Music API**: `ytmusicapi` supporting both Google Device OAuth (`google.com/device`) and browser request headers
- **AI Curator**: Antigravity CLI binary (`agy.exe`) running headless structured prompt synthesis
- **Normalization & Dedup**: Regex stripping, RapidFuzz fuzzy clustering, and duration validation
- **Timezone**: Indian Standard Time (`Asia/Kolkata` / UTC+5:30)

---

## How to Run

Run `.\start.bat` from the repository root (`D:\tools\moosik`), or double-click `start.bat`:

- `.\start.bat` (or `.\start.bat dev`): Starts FastAPI (`http://127.0.0.1:8000`, hot reload) and Next.js (`http://localhost:3000`, fast refresh) together in one terminal. Press `Ctrl+C` to stop both cleanly.
- `.\start.bat start`: Runs production mode (`next start` + `uvicorn` without reload).
- `.\start.bat test`: Runs backend unit tests and the frontend TypeScript check.
- `.\start.bat stop`: Stops any leftover processes on ports `8000` and `3000`.
