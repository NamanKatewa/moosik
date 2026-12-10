# moosik

moosik is a local-first music desktop app for listening history, analytics, playlists, and Spotify to YouTube Music transfers. The desktop app runs the interface and its Python service on your device. Your listening database and account sessions stay in your operating system's user data folder.

## Download

Get the latest installer from [GitHub Releases](https://github.com/NamanKatewa/moosik/releases):

- **Windows:** x64 NSIS installer (`.exe`)
- **macOS:** Apple Silicon and Intel disk images (`.dmg`)
- **Linux:** AppImage and Debian package (`.deb`)

Builds are unsigned. Windows may show SmartScreen; choose **More info → Run anyway** after confirming the download came from the moosik release page. On macOS, open the downloaded app from Finder with Control-click → **Open**, then confirm. On Linux, make the AppImage executable before launching it. Debian package updates are downloaded from the in-app update notice and installed through your package manager.

## First launch

Setup is optional and can be skipped. Public Spotify playlists, Explore, search, imports, and playback are available without connecting an account.

- Connect YouTube Music in the app to use your personal library, likes, and playlist editing. Sign-in opens in a private moosik window. Browser cookie sync, pasted headers, and Google device authorization remain available in Settings as alternatives.
- Private Spotify playlists and Liked Songs require your own Spotify Developer App credentials. Public Spotify playlists do not require them. Set the app's redirect URI to the value shown in **Settings → Spotify Sync**.
- AI playlist generation and Wrapped writing support Gemini, OpenAI, Anthropic, Ollama, and custom OpenAI-compatible endpoints. Add your provider key in **Settings → Desktop & AI**. Ollama can run locally without a hosted key.
- Existing users can import their current `backend/moosik.db` from **Settings → Desktop & AI → Import database backup**. Use **Export database backup** regularly to make a portable copy.

## Local data

The database, OAuth credentials, browser session, Spotify cache, and artwork cache live in the per-user app data folder:

- Windows: `%APPDATA%\moosik`
- macOS: `~/Library/Application Support/moosik`
- Linux: `~/.config/moosik`

Open that folder from **Settings → Desktop & AI**. Removing the app does not intentionally remove this data folder.

## Development

Install Node.js 22, Python 3.12+, and the project dependencies. Run the desktop app in dev mode (Electron window, with local backend/frontend hot reload):

```powershell
npm ci
npm ci --prefix frontend
python -m pip install -r backend/requirements.txt
python -m pip install -r backend/build-requirements.txt
.\start.bat
```

(`.\start.bat` is the same as `npm run desktop`. Use `.\start.bat stop` to stop dev services.)

To make a local installer, install the same dependencies and run `npm run desktop:build`. Cross-platform releases are built on GitHub Actions when a `v*.*.*` tag is pushed. The workflow publishes Windows, macOS, and Linux installers to GitHub Releases; in-app updates use GitHub Releases and require no paid hosting service.

## Features

- Listening analytics, Wrapped stories, and Spotify / YouTube Music history imports
- YouTube Music playback, Explore, lyrics, and library playlists
- Playlist snapshots, duplicate review, and cleanup
- Natural-language playlist creation and Spotify transfers
- Local database export/import, data-folder access, and per-user storage
- Windows/Linux AppImage in-place updates; manual update notices for unsigned macOS and Linux `.deb`

## License

MIT. See [LICENSE](LICENSE).
