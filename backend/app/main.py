from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .database import init_db
from .routers import auth, ingest, player, playlists, settings, stats, studio, transfer, wrapped
from .services.artwork_cache import close_artwork_client

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize SQLite schema, tables and indexes on startup
    init_db()
    yield
    await close_artwork_client()

app = FastAPI(
    title="moosik API",
    description="Local music analytics & companion platform for Spotify and YouTube Music",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Content-Length", "Accept-Ranges"],
)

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

@app.get("/")
def root():
    return {
        "app": "moosik",
        "version": "2.0.0",
        "status": "online",
        "docs": "/docs",
        "openapi": "/openapi.json",
    }
