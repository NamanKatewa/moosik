# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Listeners who want every song to be an experience, not background noise. They use moosik on their desktop to sit with album art, synced lyrics, visuals, and music videos, and to explore their own listening history without algorithm clutter.

## Product Purpose

moosik is a local-first desktop music app built to bring taste back into listening. It turns playback into a focused, full-sensory experience with audio-reactive visuals, word-by-word karaoke and poster lyrics, music videos, beat-matched transitions, and personal listening recaps, while keeping every byte of user data on the machine.

## Positioning

Unlike cloud-locked streaming clients that bury songs under feeds and own your listening history, moosik combines experience-first playback (real-time audio-reactive backdrops, poster lyrics, on-device Demucs + Whisper lyric alignment, dual-deck beat-match mixing, DSP textures) with complete local ownership (SQLite history, local Wrapped, playlist snapshots, optional accounts).

## Operating Context

- Desktop Electron app (Windows, macOS, Linux) bundling a local Next.js frontend and Python/FastAPI backend with SQLite.
- Works out of the box for browsing, searching, history import, and public Spotify playlists with no required account.
- Optional YouTube Music sign-in unlocks personal library playlists, likes, and playlist editing.
- Optional Spotify Developer OAuth credentials import private Liked Songs and saved playlists.
- Optional on-device lyrics auto-sync runtime (~450 MB CPU / ~2.8 GB NVIDIA GPU) stored in user app data so it persists across app updates.
- Supports a close-to-tray floating mini player (PiP) and silent background updates.

## Capabilities and Constraints

- Everything stays local: SQLite database, artwork cache, listening history, Wrapped recaps, playlist cleanup snapshots, and sign-in sessions stay on the user's device.
- Free, unsigned desktop releases on Windows (`.exe`), macOS (`.dmg` for Apple Silicon and Intel), and Linux (`.AppImage` / `.deb`).
- Core features: Now Playing & audio-reactive visualizer, Karaoke & Poster lyrics (with optional local auto-sync), Auto Beat-Match Mix & Web Audio DSP presets (Clean, Slowed, Wall, Vinyl), Mini Widget (PiP), Atlas (Beta: Rabbit Hole trails, Listening Weather, Constellations, Play History, Crate Dig), Wrapped & history import (Spotify JSON, Google Takeout), Moment Mixtape card export, Explore/Library/Playlists, Spotify to YouTube Music sync, Playlist Cleanup with snapshots.
- No hardcoded developer paths or assumptions about user machine usernames.
- Product is open-source/free; never fabricate pricing, testimonials, customer logos, or cloud sync claims.

## Brand Commitments

- Name: **moosik** (lowercase).
- Tagline: "Bring taste back into your life."
- Voice: calm, direct, opinionated without fluff. Plain words over technical jargon.
- Core icon/assets: `frontend/public/logo.svg`, `frontend/public/logo.png`, `moosik.ico`, `moosik.icns`, `moosik.png`.

## Evidence on Hand

- `README.md` documents the product pitch, feature list, install notes, and first-launch behavior.
- `package.json` confirms desktop packaging (`electron-builder`), version `1.5.6`, GitHub Releases publishing (`NamanKatewa/moosik`), and unsigned builds.
- `frontend/src/` contains the live Next.js UI; `backend/app/` contains the FastAPI + SQLite local server.
- No testimonials, press quotes, or external benchmarks are stored in the repo; future work must not invent them.

## Product Principles

1. **Every song is an experience.** Playback, artwork, lyrics, motion, and audio character take priority over utility chrome.
2. **Everything stays local.** User history, sessions, backups, and optional ML models belong on the user's device.
3. **Calm by default.** Keep screens uncluttered and intentional so the music leads.
4. **No forced accounts.** Browsing, playback, history import, and public playlist transfers work without signing in.
5. **Free, honest desktop software.** Ship unsigned cross-platform builds with transparent local update and runtime choices.
