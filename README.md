<div align="center">
  <img src="frontend/public/logo.png" alt="moosik" width="96" />
  <h1>moosik</h1>
  <p><strong>Bring taste back into your life.</strong></p>
  <p>Experience music and art the way they were meant to be experienced.</p>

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
  <img src="site/media/hero.mp4" alt="moosik now playing" width="100%" />
</div>

---

## Experience

- **Visualizer.** Real-time audio-reactive visuals that move with what you are playing.
- **Karaoke.** Word-by-word synced lyrics designed to be read from across the room or right at your desk, with optional on-device auto-syncing for tracks that lack syllable timing.
- **Music videos.** Switch seamlessly between artwork, animated canvas, visualizer, and 1080p official music videos.
- **Calm by default.** A distraction-free layout where every screen feels intentional.

---

## Features

- **Now Playing & Visualizer.** Fullscreen Now Playing mode with four audio-reactive visualizer modes (`Room`, `Dim`, `Swarm`, `Ink`) layered over live album/video color, mode-matched live wave seekbars with real mix-start markers, animated canvas, and 1080p music videos.
- **Customizable Shortcuts.** Switch modes inside Now Playing without reaching for the mouse using `C` (Playing), `L` (Lyrics), `V` (Visualizer), and `E` (Audio), or hold `Shift` to cycle backward. Rebind any key in **Settings -> General**.
- **Karaoke & Poster Lyrics.** Word-by-word synced lyrics plus a full-screen Poster mode with dynamic fonts. Optional on-device auto-syncing (Demucs + Whisper) for tracks that lack syllable timing.
- **Auto Beat-Match Mix & Audio Effects.** On-device BPM detection and beat-aligned dual-deck crossfading with bass-swap EQ, loudness compensation, tempo matching, and live Web Audio DSP presets including vinyl texture.
- **Mini Widget (PiP).** Close-to-tray floating player with an album-colored reactive visualizer and hover controls.
- **Atlas (Beta).** Explore your listening history with Rabbit Hole trails, Listening Weather, audio-reactive Constellations, Play History, and Crate Dig.
- **Wrapped & History Import.** Import your listening history and view local Wrapped recaps anytime.
- **Moment Mixtape.** Turn what you are listening to into a shareable mixtape card with PNG export.
- **Explore, Library & Playlists.** Browse charts, moods, genres, and full artist discographies, manage your library and queue, and launch instant radio mixes.
- **Spotify to YouTube Music.** Import public or private Spotify playlists and transfer them straight into your library.
- **Playlist Cleanup.** Take snapshots of playlists, spot duplicates, and clean them up safely.
- **Auto-Synced Lyrics (Optional).** Download the local alignment runtime (Demucs + Whisper) on demand from onboarding or **Settings -> Desktop**. Uses NVIDIA GPU (`cuda`) or Apple Silicon (`mps` for vocal separation) when available with CPU fallback, caches results locally, and persists across app updates.
- **Everything stays local.** Your library, listening history, and sessions stay on your machine.
- **Silent updates.** New releases download in the background and install when you quit.

---

## Install

Download the latest release directly or browse [GitHub Releases](https://github.com/NamanKatewa/moosik/releases/latest):

| Platform | Download | Install notes |
| :--- | :--- | :--- |
| **Windows** | [`.exe`](https://github.com/NamanKatewa/moosik/releases/latest/download/moosik-Setup.exe) | Run the file. If Windows SmartScreen appears, click **More info** -> **Run anyway**. |
| **macOS** | [`.dmg` (Apple Silicon)](https://github.com/NamanKatewa/moosik/releases/latest/download/moosik-arm64.dmg) / [`.dmg` (Intel)](https://github.com/NamanKatewa/moosik/releases/latest/download/moosik-x64.dmg) | Drag `moosik` to Applications, then Control-click -> **Open** on first launch. |
| **Linux** | [`.AppImage`](https://github.com/NamanKatewa/moosik/releases/latest/download/moosik.AppImage) / [`.deb`](https://github.com/NamanKatewa/moosik/releases/latest/download/moosik-amd64.deb) | Run `chmod +x moosik.AppImage` before launching, or install with `sudo apt install ./moosik-amd64.deb`. |

---

## First launch

No account is required to browse, search, import history, or play public Spotify playlists.

<details>
<summary><strong>Account &amp; Lyrics Sync setup (optional)</strong></summary>

- **YouTube Music:** Sign in via the private in-app window for your personal library, likes, and playlist editing.
- **Spotify Sync:** Public playlists work out of the box. Private playlists and Liked Songs use your own Spotify Developer App credentials (**Settings -> Spotify Sync**).
- **Auto-Synced Lyrics:** Optional on-demand local runtime (~450 MB CPU / ~2.8 GB NVIDIA GPU) stored in your app data folder so it stays intact across updates (**Settings -> Desktop**).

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
