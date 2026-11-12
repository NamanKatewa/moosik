# moosik system architecture and specification

## Project overview
- **Name**: moosik
- **Target location**: `D:\Tools\moosik`
- **Purpose**: Local-first music analytics engine and dashboard unifying Spotify and YouTube Music listening history exports.
- **Privacy model**: 100% offline, local-first storage. No data leaves the user's machine.

```mermaid
flowchart TD
    subgraph Ingestion ["Ingestion layer"]
        WebDrop["Web UI Drag & Drop (JSON / ZIP)"]
        CLI["CLI Importer: python -m backend.cli"]
    end

    subgraph NormalizationEngine ["Normalization & deduplication"]
        Detect["Format detector (endsong / streaming history / watch-history)"]
        YTStrict["Strict YT Music filter (header / music.youtube.com)"]
        CleanRegex["Regex cleaner (strip 'Watched', 'Topic', remaster tags)"]
        Fuzzy["RapidFuzz matcher (similarity > 90)"]
        Duration["Duration resolver (Cache -> YouTube API -> Spotify match -> 210s)"]
    end

    subgraph StorageEngine ["Local storage (SQLite: moosik.db)"]
        TStreams[("streams (indexed on played_at, platform, artist_clean)")]
        TVideos[("video_durations (YouTube API cache)")]
        TGenres[("artist_genres (MusicBrainz cache)")]
        TSettings[("settings (key-value store)")]
    end

    subgraph BackgroundWorker ["Async enrichment"]
        MBQueue["MusicBrainz genre worker (1 req/sec rate limit)"]
    end

    subgraph APIEngine ["FastAPI backend (Port 8000)"]
        StatsRouter["/api/stats (Summary, Top 50, Heatmaps, Trends)"]
        IngestRouter["/api/ingest (Upload parser)"]
        SettingsRouter["/api/settings (API Keys & Config)"]
        OpenAPI["/openapi.json"]
    end

    subgraph UI ["Next.js frontend (Port 3000)"]
        Dash["Dashboard (KPIs, Recharts top charts, trends, heatmaps)"]
        UpPage["Upload center (drag-and-drop with progress)"]
        SetPage["Settings (YouTube API key, timezone)"]
        TypeGen["openapi-typescript (generated client types)"]
    end

    WebDrop --> IngestRouter --> Detect
    CLI --> Detect
    Detect --> YTStrict --> CleanRegex --> Fuzzy --> Duration --> TStreams
    TStreams --> MBQueue --> TGenres
    TStreams --> StatsRouter
    TGenres --> StatsRouter
    TSettings --> SettingsRouter
    StatsRouter --> Dash
    OpenAPI -.->|"openapi-typescript"| TypeGen --> Dash
```

## Directory layout

```
D:\Tools\moosik\
├── backend\
│   ├── app\
│   │   ├── __init__.py
│   │   ├── main.py              # FastAPI app definition & CORS setup
│   │   ├── config.py            # SQLite path, default timezone (Asia/Kolkata)
│   │   ├── database.py          # SQLite engine & session management
│   │   ├── models.py            # SQLite schema models & Pydantic DTOs
│   │   ├── parsers\
│   │   │   ├── __init__.py
│   │   │   ├── spotify.py       # Supports endsong, audio history, legacy JSON
│   │   │   └── youtube.py       # Strict filter on watch-history.json
│   │   ├── normalizer\
│   │   │   ├── __init__.py
│   │   │   ├── cleaner.py       # Regex cleaner (titles, channels, feature tags)
│   │   │   └── matcher.py       # RapidFuzz song deduplication
│   │   ├── services\
│   │   │   ├── __init__.py
│   │   │   ├── youtube_api.py   # Optional YouTube Data API v3 batch duration fetcher
│   │   │   ├── musicbrainz.py   # Background rate-limited genre fetcher (1 req/s)
│   │   │   └── stats.py         # Indexed SQL analytics engine
│   │   └── routers\
│   │       ├── __init__.py
│   │       ├── ingest.py        # /api/ingest
│   │       ├── stats.py         # /api/stats
│   │       └── settings.py      # /api/settings
│   ├── cli.py                   # CLI importer for large dumps
│   ├── run_backend.bat          # Startup script for backend
│   └── requirements.txt
├── frontend\
│   ├── src\
│   │   ├── app\
│   │   │   ├── layout.tsx       # Root layout with navbar & theme
│   │   │   ├── page.tsx         # Analytics dashboard
│   │   │   ├── upload\page.tsx  # Ingestion center
│   │   │   └── settings\page.tsx# API key & preferences
│   │   ├── components\
│   │   │   ├── ui\              # Base styling components
│   │   │   ├── layout\Navbar.tsx
│   │   │   ├── charts\          # Recharts (Top artists/tracks, heatmap, platform pie)
│   │   │   └── dashboard\       # KPI cards, timeframe selector, platform split
│   │   ├── lib\
│   │   │   ├── api.ts           # Type-safe API client
│   │   │   └── utils.ts         # Formatting & styling helpers
│   │   └── types\
│   │       └── api.ts           # Generated via openapi-typescript
│   ├── run_frontend.bat         # Startup script for frontend
│   ├── package.json
│   ├── tailwind.config.js
│   └── tsconfig.json
├── start.bat                    # One-click Windows launch script
└── docs\
    └── ARCHITECTURE.md
```

## Core components

1. **Format detection & parsing**:
   - `spotify.py` handles lifetime `endsong_*.json`, standard `Streaming_History_Audio_*.json`, and legacy `StreamingHistory*.json`.
   - `youtube.py` processes Takeout `watch-history.json`, strictly filtering out general YouTube videos and keeping only YouTube Music logs.
2. **Title & artist cleaning**:
   - Strips `"Watched "` prefix from Takeout entries.
   - Strips `"- Topic"` channel suffixes.
   - Cleans parenthetical tags like `(Official Audio)`, `(Remastered)`, `(Live)`.
3. **Fuzzy matching & deduplication**:
   - RapidFuzz matches variant spellings with confidence > 90.
   - Idempotent stream ingestion via SHA-256 hashes of `platform + played_at + raw_track + raw_artist`.
4. **YouTube duration resolution**:
   - Google Takeout lacks playback duration.
   - moosik checks SQLite video cache first.
   - If missing, checks matching Spotify track runtime.
   - Falls back to 210 seconds (3.5 minutes).
   - Optional YouTube Data API v3 key in settings enables batch fetching of exact video runtimes.
5. **Genre enrichment**:
   - MusicBrainz API queries run in a background worker at 1 request per second to respect rate limits.
   - Genres cache permanently in `artist_genres` table.
6. **Timezone adjustment**:
   - All streams stored in UTC.
   - Hourly and daily behavior charts query SQLite with `datetime(played_at, '+5 hours', '+30 minutes')` for Indian Standard Time.
