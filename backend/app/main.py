import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import GZipMiddleware
from .database import init_db
from .routers import auth, ingest, player, playground, playlists, settings, stats, studio, transfer, wrapped
from .routers.player import close_player_http_client
from .services.animated_artwork import close_animated_artwork_client
from .services.artwork_cache import close_artwork_client
from .services.genre_service import sync_genres_worker
from .services.lyrics_service import close_lyrics_client
from .services.ytm_player import warm_home_feed_sync

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize SQLite schema, tables and indexes on startup
    init_db()
    warm_task = asyncio.create_task(asyncio.to_thread(warm_home_feed_sync))
    genre_task = asyncio.create_task(sync_genres_worker(limit=250, include_tracks=True))
    try:
        yield
    finally:
        if not warm_task.done():
            warm_task.cancel()
        if not genre_task.done():
            genre_task.cancel()
        await close_animated_artwork_client()
        await close_artwork_client()
        await close_lyrics_client()
        await close_player_http_client()

app = FastAPI(
    title="moosik API",
    description="Local music analytics & companion platform for Spotify and YouTube Music",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost",
        "http://127.0.0.1",
        "app://moosik",
    ],
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Content-Length", "Accept-Ranges"],
)
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=4)

# Core Telemetry & Ingestion
app.include_router(ingest.router)
app.include_router(stats.router)
app.include_router(settings.router)

# Music Companion & Playlist Suite
app.include_router(auth.router)
app.include_router(playlists.router)
app.include_router(studio.router)
app.include_router(transfer.router)
app.include_router(wrapped.router)
app.include_router(player.router)
app.include_router(playground.router)

@app.get("/")
def root():
    return {
        "app": "moosik",
        "version": "2.0.0",
        "status": "online",
        "docs": "/docs",
        "openapi": "/openapi.json",
    }


@app.get("/health")
def health():
    return {"status": "ok"}
