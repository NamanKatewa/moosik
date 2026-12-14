<div align="center">
  <img src="moosik.png" alt="moosik" width="96" />
  <h1>moosik</h1>
  <p><strong>A music player built to be worth looking at.</strong></p>
  <p>Visualizer, karaoke, music videos, and calm playback. Everything stays local.</p>

  <p>
    <a href="https://github.com/NamanKatewa/moosik/releases">Download</a> ·
    <a href="#experience">Experience</a> ·
    <a href="#features">Features</a> ·
    <a href="#install">Install</a> ·
    <a href="#first-launch">First launch</a> ·
    <a href="#development">Development</a>
  </p>
</div>

<div align="center">
  <video src="docs/media/hero.mp4" autoplay loop muted playsinline controls width="100%"></video>
</div>

<div align="center">
  <video src="docs/media/home.mp4" autoplay loop muted playsinline controls width="100%"></video>
</div>

---

## Experience

- **Visualizer.** Real-time audio-reactive visuals that move with what you are playing.
- **Karaoke.** Synced lyrics designed to be read from across the room or right at your desk.
- **Music videos.** Switch seamlessly between artwork, animated canvas, visualizer, and 1080p official music videos.
- **Calm by default.** A distraction-free layout where every screen feels intentional.

---

## Features

- **Home & Quick Picks.** Jump back into your most-played tracks, recent repeats, and personalized mixes.
- **Explore & Search.** Browse trending charts, moods, genres, albums, and artists without leaving the app.
- **Library & Playlists.** Manage your liked songs, custom playlists, and listening queue with instant radio mixes.
- **Spotify to YouTube Music.** Import public or private Spotify playlists and transfer them straight into your library.
- **Playlist Cleanup.** Take snapshots of playlists, spot duplicates, and clean them up safely.
- **AI Playlists.** Describe a mood, era, or activity in plain English to generate a playlist (supports Gemini, OpenAI, Anthropic, Ollama, and custom endpoints).
- **Everything stays local.** Your library, listening history, and sessions stay on your machine.
- **Silent updates.** New releases download in the background and install when you quit.

---

## Install

Grab the latest build from [GitHub Releases](https://github.com/NamanKatewa/moosik/releases):

| Platform | Package | Notes |
| :--- | :--- | :--- |
| **Windows** | `.exe` (x64 NSIS) | Unsigned. If SmartScreen appears, click **More info** -> **Run anyway**. |
| **macOS** | `.dmg` (Apple Silicon & Intel) | Unsigned. Control-click in Finder -> **Open**, then confirm. |
| **Linux** | `.AppImage` / `.deb` | `chmod +x` the AppImage before running. |

---

## First launch

No account is required to browse, search, import history, or play public Spotify playlists.

<details>
<summary><strong>Account &amp; AI setup (optional)</strong></summary>

- **YouTube Music:** Sign in via the private in-app window for your personal library, likes, and playlist editing.
- **Spotify Sync:** Public playlists work out of the box. Private playlists and Liked Songs use your own Spotify Developer App credentials (**Settings -> Spotify Sync**).
- **AI:** Optional playlist generation via Gemini, OpenAI, Anthropic, Ollama (local), or any OpenAI-compatible endpoint (**Settings -> Desktop & AI**).

</details>

---

## Development

Requires **Node.js 22** and **Python 3.12+**.

```powershell
npm ci
npm ci --prefix frontend
python -m pip install -r backend/requirements.txt
python -m pip install -r backend/build-requirements.txt
.\start.bat
```

- `.\start.bat` launches Electron with hot reload (`.\start.bat stop` stops dev services).
- `npm run desktop:build` packages a local installer.
- Pushing a `v*.*.*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to build and publish Windows, macOS, and Linux installers to GitHub Releases.

---

<div align="center">
  <sub>MIT · <a href="LICENSE">LICENSE</a></sub>
</div>
