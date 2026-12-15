CREATE TABLE IF NOT EXISTS synced_lyrics (
  video_id TEXT PRIMARY KEY,
  language TEXT,
  sync_type TEXT NOT NULL DEFAULT 'richsync',
  synced_lines_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
