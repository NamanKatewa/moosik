export interface Env {
  DB: D1Database;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;
const MAX_PAYLOAD_BYTES = 256 * 1024;

function jsonResponse(body: unknown, status = 200, cacheSeconds = 0): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
  if (cacheSeconds > 0) {
    headers["Cache-Control"] = `public, max-age=${cacheSeconds}`;
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function isValidSyncedLines(lines: unknown): lines is Array<Record<string, unknown>> {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 500) {
    return false;
  }
  let hasParts = false;
  for (const item of lines) {
    if (!item || typeof item !== "object") return false;
    const rec = item as Record<string, unknown>;
    if (typeof rec.text !== "string" || typeof rec.start_ms !== "number" || typeof rec.end_ms !== "number") {
      return false;
    }
    if (Array.isArray(rec.parts) && rec.parts.length > 0) {
      hasParts = true;
    }
  }
  return hasParts;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return jsonResponse({ ok: true }, 204);
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/lyrics\/([^/]+)$/);
    if (!match) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    const videoId = decodeURIComponent(match[1]);
    if (!VIDEO_ID_RE.test(videoId)) {
      return jsonResponse({ error: "Invalid video_id" }, 400);
    }

    if (request.method === "GET") {
      const row = await env.DB.prepare(
        "SELECT video_id, language, sync_type, synced_lines_json FROM synced_lyrics WHERE video_id = ?"
      )
        .bind(videoId)
        .first<{ video_id: string; language: string | null; sync_type: string; synced_lines_json: string }>();

      if (!row) {
        return jsonResponse({ error: "Not cached" }, 404);
      }

      return jsonResponse(
        {
          video_id: row.video_id,
          language: row.language,
          sync_type: row.sync_type,
          synced_lines: JSON.parse(row.synced_lines_json),
        },
        200,
        3600
      );
    }

    if (request.method === "POST") {
      const raw = await request.text();
      if (raw.length > MAX_PAYLOAD_BYTES) {
        return jsonResponse({ error: "Payload too large" }, 413);
      }
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(raw);
      } catch {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }

      const syncedLines = payload.synced_lines;
      if (!isValidSyncedLines(syncedLines)) {
        return jsonResponse({ error: "Invalid synced_lines payload" }, 400);
      }

      const language = typeof payload.language === "string" ? payload.language.slice(0, 16) : null;
      const serialized = JSON.stringify(syncedLines);

      await env.DB.prepare(
        "INSERT OR IGNORE INTO synced_lyrics (video_id, language, sync_type, synced_lines_json) VALUES (?, ?, 'richsync', ?)"
      )
        .bind(videoId, language, serialized)
        .run();

      return jsonResponse({ ok: true, video_id: videoId }, 201);
    }

    return jsonResponse({ error: "Method not allowed" }, 405);
  },
};
