import { components } from "@/types/api";

// Analytics schemas
export type SummaryStats = components["schemas"]["SummaryStats"];
export type TopArtistItem = components["schemas"]["TopArtistItem"];
export type TopTrackItem = components["schemas"]["TopTrackItem"];
export type TopGenreItem = components["schemas"]["TopGenreItem"];
export type HourlyActivity = components["schemas"]["HourlyActivity"];
export type DayOfWeekActivity = components["schemas"]["DayOfWeekActivity"];
export type BehaviorResponse = components["schemas"]["BehaviorResponse"];
export type TrendItem = components["schemas"]["TrendItem"];
export type IngestResponse = components["schemas"]["IngestResponse"];
export type SettingItem = components["schemas"]["SettingItem"];
export type GenreSyncStatus = components["schemas"]["GenreSyncStatus"] & {
  total_tracks?: number;
  cached_tracks?: number;
  pending_tracks?: number;
};

// Companion & Playlist schemas
export type YTMAuthStatus = components["schemas"]["YTMAuthStatus"];
export type YTMDeviceCodeResponse = components["schemas"]["YTMDeviceCodeResponse"];
export type SpotifyAuthStatus = components["schemas"]["SpotifyAuthStatus"];
export type YTMPlaylistSummary = components["schemas"]["YTMPlaylistSummary"];
export type YTMPlaylistDetail = components["schemas"]["YTMPlaylistDetail"];
export type YTMTrackItem = components["schemas"]["YTMTrackItem"];
export type DedupAnalysisResponse = components["schemas"]["DedupAnalysisResponse"];
export type DedupGroup = components["schemas"]["DedupGroup"];
export type DedupCandidate = components["schemas"]["DedupCandidate"];
export type CleanupExecutionResponse = components["schemas"]["CleanupExecutionResponse"];
export type SnapshotItem = components["schemas"]["SnapshotItem"];
export type StudioGenerateRequest = components["schemas"]["StudioGenerateRequest"];
export type StudioGenerateResponse = components["schemas"]["StudioGenerateResponse"];
export type StudioTrackRecommendation = components["schemas"]["StudioTrackRecommendation"];
export type CreatePlaylistResponse = components["schemas"]["CreatePlaylistResponse"];
export type SpotifyPlaylistItem = components["schemas"]["SpotifyPlaylistItem"];
export type TransferJobResponse = components["schemas"]["TransferJobResponse"];

// Desktop dev uses Next's same-origin API rewrite to avoid Electron CORS issues.
// Packaged builds call the backend's per-launch loopback port directly.
const isDesktopDev =
  typeof window !== "undefined" && window.moosik?.isDesktop && !window.moosik.isPackaged;
const API_BASE = isDesktopDev
  ? ""
  : (typeof window !== "undefined" && window.moosik?.apiBase) ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://127.0.0.1:8000";

const RETRYABLE_HTTP_STATUS = new Set([502, 503, 504]);
const GET_RETRY_DELAYS_MS = [400, 900, 1600, 2500];

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError") return false;
  return err.name === "TypeError" || /failed to fetch|networkerror|load failed/i.test(err.message);
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const fullUrl = url.startsWith("http") ? url : `${API_BASE}${url}`;
  const method = (options?.method || "GET").toUpperCase();
  const canRetry = method === "GET" && !options?.signal?.aborted;
  const maxAttempts = canRetry ? 1 + GET_RETRY_DELAYS_MS.length : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch(fullUrl, {
        ...options,
        headers: {
          Accept: "application/json",
          ...options?.headers,
        },
      });
    } catch (err) {
      if (canRetry && attempt < maxAttempts - 1 && isRetryableNetworkError(err)) {
        await sleepMs(GET_RETRY_DELAYS_MS[attempt]);
        if (options?.signal?.aborted) throw err;
        continue;
      }
      throw err;
    }

    if (!res.ok) {
      if (canRetry && attempt < maxAttempts - 1 && RETRYABLE_HTTP_STATUS.has(res.status)) {
        await sleepMs(GET_RETRY_DELAYS_MS[attempt]);
        if (options?.signal?.aborted) throw new Error(res.statusText);
        continue;
      }
      let errorDetail = res.statusText;
      try {
        const err = await res.json();
        errorDetail = err.detail || errorDetail;
      } catch {
        // Ignore
      }
      throw new Error(errorDetail);
    }

    return res.json();
  }

  throw new Error("Request failed after retries");
}

// --- Analytics Endpoints ---

export async function getSummaryStats(timeframe: string = "all"): Promise<SummaryStats> {
  return fetchJson<SummaryStats>(`/api/stats/summary?timeframe=${encodeURIComponent(timeframe)}`);
}

export async function getTopArtists(timeframe: string = "all", limit: number = 50): Promise<TopArtistItem[]> {
  return fetchJson<TopArtistItem[]>(`/api/stats/top-artists?timeframe=${encodeURIComponent(timeframe)}&limit=${limit}`);
}

export async function getTopTracks(timeframe: string = "all", limit: number = 50): Promise<TopTrackItem[]> {
  return fetchJson<TopTrackItem[]>(`/api/stats/top-tracks?timeframe=${encodeURIComponent(timeframe)}&limit=${limit}`);
}

export async function getTopGenres(timeframe: string = "all", limit: number = 20): Promise<TopGenreItem[]> {
  return fetchJson<TopGenreItem[]>(`/api/stats/top-genres?timeframe=${encodeURIComponent(timeframe)}&limit=${limit}`);
}

export function getLocalTimezone(): string {
  if (typeof Intl === "undefined") return "local";
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
}

export async function getBehaviorStats(timeframe: string = "all", tz: string = getLocalTimezone()): Promise<BehaviorResponse> {
  return fetchJson<BehaviorResponse>(
    `/api/stats/behavior?timeframe=${encodeURIComponent(timeframe)}&tz=${encodeURIComponent(tz)}`
  );
}

export async function getTrends(timeframe: string = "all"): Promise<TrendItem[]> {
  return fetchJson<TrendItem[]>(`/api/stats/trends?timeframe=${encodeURIComponent(timeframe)}`);
}

export async function uploadExports(files: File[]): Promise<IngestResponse> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file);
  }
  const fullUrl = `${API_BASE}/api/ingest/upload`;
  const res = await fetch(fullUrl, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    let errorDetail = res.statusText;
    try {
      const err = await res.json();
      errorDetail = err.detail || errorDetail;
    } catch {
      // Ignore
    }
    throw new Error(errorDetail);
  }
  return res.json();
}

export async function getSettings(): Promise<SettingItem[]> {
  const res = await fetchJson<{ settings: SettingItem[] }>("/api/settings");
  return res.settings;
}

export async function updateSetting(key: string, value: string): Promise<SettingItem> {
  return fetchJson<SettingItem>("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, value }),
  });
}

export interface RuntimeInfo {
  data_dir: string;
  db_path: string;
  db_size_bytes: number;
  stream_count: number;
  default_timezone: string;
}

export async function getRuntimeInfo(): Promise<RuntimeInfo> {
  return fetchJson<RuntimeInfo>("/api/settings/runtime");
}

export async function downloadDatabaseBackup(): Promise<void> {
  const res = await fetch(`${API_BASE}/api/settings/backup/export`);
  if (!res.ok) throw new Error("Could not export database backup.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "moosik-backup.db";
  link.click();
  URL.revokeObjectURL(url);
}

export async function uploadDatabaseBackup(file: File): Promise<{ message: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/api/settings/backup/import`, { method: "POST", body: form });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.detail || "Could not import database backup.");
  return payload;
}

export async function getGenreStatus(): Promise<GenreSyncStatus> {
  return fetchJson<GenreSyncStatus>("/api/settings/genre-status");
}

export async function triggerGenreSync(): Promise<{ message: string }> {
  return fetchJson<{ message: string }>("/api/settings/sync-genres", {
    method: "POST",
  });
}

// --- YouTube Music Auth & Management ---

export interface YTMBrowserSyncResponse {
  success: boolean;
  browser: string;
  label: string;
  account_name: string;
  channel_id?: string | null;
  message: string;
}

export async function getYtmStatus(refresh: boolean = false): Promise<YTMAuthStatus> {
  return fetchJson<YTMAuthStatus>(
    `/api/auth/ytm/status${refresh ? "?refresh=true" : ""}`
  );
}

export async function startYtmDeviceCode(client_id: string, client_secret: string): Promise<YTMDeviceCodeResponse> {
  return fetchJson<YTMDeviceCodeResponse>("/api/auth/ytm/device-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id, client_secret }),
  });
}

export async function finishYtmDeviceToken(client_id: string, client_secret: string, device_code: string): Promise<{ success: boolean; message: string }> {
  const res = await fetchJson<{ success: boolean; message: string }>("/api/auth/ytm/device-token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id, client_secret, device_code }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function setupYtmBrowserHeaders(headers_raw: string): Promise<{ success: boolean; message: string }> {
  const res = await fetchJson<{ success: boolean; message: string }>("/api/auth/ytm/browser-headers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ headers_raw }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function syncYtmFromBrowser(browser: string = "auto"): Promise<YTMBrowserSyncResponse> {
  const res = await fetchJson<YTMBrowserSyncResponse>("/api/auth/ytm/sync-browser", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ browser }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function logoutYtm(): Promise<{ success: boolean; message: string }> {
  const res = await fetchJson<{ success: boolean; message: string }>("/api/auth/ytm/logout", {
    method: "POST",
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function listYtmPlaylists(limit: number = 100): Promise<YTMPlaylistSummary[]> {
  return fetchJson<YTMPlaylistSummary[]>(`/api/playlists?limit=${limit}`);
}

export async function getYtmPlaylistDetail(playlist_id: string): Promise<YTMPlaylistDetail> {
  return fetchJson<YTMPlaylistDetail>(`/api/playlists/${encodeURIComponent(playlist_id)}`);
}

export async function analyzeDuplicates(playlist_id: string): Promise<DedupAnalysisResponse> {
  return fetchJson<DedupAnalysisResponse>(`/api/playlists/${encodeURIComponent(playlist_id)}/dedup`);
}

export async function executeCleanup(playlist_id: string, set_video_ids_to_remove: string[]): Promise<CleanupExecutionResponse> {
  const res = await fetchJson<CleanupExecutionResponse>("/api/playlists/cleanup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playlist_id, set_video_ids_to_remove }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function listSnapshots(playlist_id: string): Promise<SnapshotItem[]> {
  return fetchJson<SnapshotItem[]>(`/api/playlists/${encodeURIComponent(playlist_id)}/snapshots`);
}

export async function restoreSnapshot(snapshot_id: string): Promise<{ success: boolean; restored_title: string; tracks_restored: number; message: string }> {
  const res = await fetchJson<{ success: boolean; restored_title: string; tracks_restored: number; message: string }>(
    `/api/playlists/snapshots/${encodeURIComponent(snapshot_id)}/restore`,
    { method: "POST" }
  );
  invalidatePlayerHomeCache();
  return res;
}

export interface PlaylistActionResponse {
  success: boolean;
  playlist_id: string;
  message: string;
}

export async function createLibraryPlaylist(payload: {
  title: string;
  description?: string;
  privacy_status?: "PRIVATE" | "UNLISTED" | "PUBLIC";
  video_ids?: string[];
}): Promise<CreatePlaylistResponse> {
  const res = await fetchJson<CreatePlaylistResponse>("/api/playlists", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: payload.title,
      description: payload.description || "",
      privacy_status: payload.privacy_status || "PRIVATE",
      video_ids: payload.video_ids || [],
    }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function editLibraryPlaylist(
  playlist_id: string,
  payload: {
    title?: string;
    description?: string;
    privacy_status?: "PRIVATE" | "UNLISTED" | "PUBLIC";
  }
): Promise<PlaylistActionResponse> {
  const res = await fetchJson<PlaylistActionResponse>(`/api/playlists/${encodeURIComponent(playlist_id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function deleteLibraryPlaylist(playlist_id: string): Promise<PlaylistActionResponse> {
  const res = await fetchJson<PlaylistActionResponse>(`/api/playlists/${encodeURIComponent(playlist_id)}`, {
    method: "DELETE",
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function addTracksToPlaylist(
  playlist_id: string,
  video_ids: string[],
  duplicates_ok: boolean = false
): Promise<PlaylistActionResponse> {
  const res = await fetchJson<PlaylistActionResponse>(`/api/playlists/${encodeURIComponent(playlist_id)}/tracks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ video_ids, duplicates_ok }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function removeTracksFromPlaylist(
  playlist_id: string,
  items: Array<{ video_id: string; set_video_id: string }>
): Promise<PlaylistActionResponse> {
  const res = await fetchJson<PlaylistActionResponse>(`/api/playlists/${encodeURIComponent(playlist_id)}/tracks`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
  });
  invalidatePlayerHomeCache();
  return res;
}

export async function createYtmPlaylist(
  title: string,
  description: string,
  video_ids: string[],
  privacy_status: string = "PRIVATE"
): Promise<CreatePlaylistResponse> {
  const res = await fetchJson<CreatePlaylistResponse>("/api/studio/create-playlist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, description, video_ids, privacy_status }),
  });
  invalidatePlayerHomeCache();
  return res;
}

// --- Spotify Auth & Cross-Platform Transfer ---

export async function getSpotifyStatus(): Promise<SpotifyAuthStatus> {
  return fetchJson<SpotifyAuthStatus>("/api/auth/spotify/status");
}

export async function getSpotifyLoginUrl(): Promise<{ url: string }> {
  return fetchJson<{ url: string }>("/api/auth/spotify/login-url");
}

export async function logoutSpotify(): Promise<{ success: boolean }> {
  return fetchJson<{ success: boolean }>("/api/auth/spotify/logout", { method: "POST" });
}

export async function getSpotifyPlaylists(): Promise<SpotifyPlaylistItem[]> {
  return fetchJson<SpotifyPlaylistItem[]>("/api/transfer/spotify/playlists");
}

export async function parseSpotifyUrl(url: string): Promise<{ id: string; name: string; total_tracks: number; tracks: Array<{ title: string; artist: string }> }> {
  return fetchJson("/api/transfer/spotify/parse-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

export async function getSmartPresets(): Promise<Array<{ id: string; title: string; description: string; track_count: number; year?: string }>> {
  return fetchJson("/api/transfer/history/smart-presets");
}

export async function startTransferJob(
  source_type: string,
  source_name: string,
  target_playlist_title: string,
  source_id?: string,
  limit_tracks?: number
): Promise<TransferJobResponse> {
  return fetchJson<TransferJobResponse>("/api/transfer/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_type,
      source_name,
      target_playlist_title,
      source_id,
      limit_tracks,
    }),
  });
}

export async function getTransferJobs(): Promise<TransferJobResponse[]> {
  return fetchJson<TransferJobResponse[]>("/api/transfer/jobs");
}

export async function getTransferJob(job_id: string): Promise<TransferJobResponse> {
  return fetchJson<TransferJobResponse>(`/api/transfer/jobs/${encodeURIComponent(job_id)}`);
}

export interface WrappedFreshness {
  year: number;
  total_streams: number;
  qualified_plays: number;
  total_minutes: number;
  total_hours: number;
  unique_tracks: number;
  unique_artists: number;
  spotify_plays: number;
  youtube_plays: number;
  spotify_hours: number;
  youtube_hours: number;
  earliest_play?: string;
  latest_play?: string;
  missing_days_to_reference: number;
  missing_days_to_wrapped_cutoff: number;
  reference_date_label: string;
  is_partial_year: boolean;
  gap_note?: string;
  enriched_tracks_count: number;
  total_top_tracks_considered: number;
}

export interface WrappedIntroTrack {
  track: string;
  artist: string;
  album?: string;
  platform: string;
  played_at: string;
  artwork_url?: string;
  preview_url?: string;
  release_year?: number;
}

export interface WrappedSongJourneyItem {
  rank: number;
  track: string;
  artist: string;
  album?: string;
  play_count: number;
  total_minutes: number;
  spotify_plays: number;
  youtube_plays: number;
  first_discovered_at?: string;
  peak_month?: string;
  peak_month_plays: number;
  release_year?: number;
  artwork_url?: string;
  preview_url?: string;
}

export interface WrappedQuizOption {
  track: string;
  artist: string;
  artwork_url?: string;
  preview_url?: string;
  play_count: number;
}

export interface WrappedTopSongQuiz {
  options: WrappedQuizOption[];
  winner_track: string;
  winner_artist: string;
}

export interface WrappedArtistCard {
  rank: number;
  artist: string;
  play_count: number;
  total_minutes: number;
  total_hours: number;
  spotify_plays: number;
  youtube_plays: number;
  active_days: number;
  distinct_tracks: number;
  first_streamed_at?: string;
  signature_track?: string;
  signature_track_plays: number;
  listening_power: number;
  genres: string[];
  artwork_url?: string;
}

export interface WrappedSprintMonthPoint {
  month: string;
  month_num: number;
  ranks: Record<string, number>;
  cumulative_minutes: Record<string, number>;
  monthly_plays: Record<string, number>;
}

export interface WrappedArtistSprint {
  artists: string[];
  timeline: WrappedSprintMonthPoint[];
}

export interface WrappedGenreCard {
  rank: number;
  genre: string;
  play_count: number;
  artist_count: number;
  share_percent: number;
  sample_artist?: string;
  sample_track?: string;
  sample_preview_url?: string;
  sample_artwork_url?: string;
}

export interface WrappedAlbumItem {
  rank: number;
  album: string;
  artist: string;
  play_count: number;
  total_minutes: number;
  spotify_plays: number;
  youtube_plays: number;
  release_year?: number;
  artwork_url?: string;
}

export interface WrappedEraBucket {
  decade: string;
  plays: number;
  percent: number;
}

export interface WrappedListeningAge {
  listening_age: number;
  weighted_release_year: number;
  previous_year?: number;
  previous_year_age?: number;
  age_delta?: number;
  era_label: string;
  sample_size_plays: number;
  oldest_standout?: string;
  newest_standout?: string;
  decades: WrappedEraBucket[];
}

export interface WrappedAIPersona {
  source: string;
  sound_status_title: string;
  sound_status_tagline: string;
  sound_status_description: string;
  sound_status_proofs: string[];
  listening_place_title: string;
  listening_place_scene: string;
  listening_place_why: string;
  club_name: string;
  club_role: string;
  club_description: string;
  year_headline: string;
  generated_at?: string;
}

export interface WrappedStandoutDay {
  label: string;
  date_str: string;
  plays: number;
  minutes: number;
  unique_tracks: number;
  top_track: string;
  top_artist: string;
  detail: string;
}

export interface WrappedReceiptTrack {
  rank: number;
  track: string;
  artist: string;
  play_count: number;
  total_minutes: number;
  platform_tag: string;
}

export interface WrappedReceiptArtist {
  rank: number;
  artist: string;
  play_count: number;
  total_minutes: number;
}

export interface WrappedReceiptMonth {
  month: string;
  plays: number;
  total_minutes: number;
  top_artist?: string;
  top_track?: string;
}

export interface WrappedReceiptData {
  top_tracks: WrappedReceiptTrack[];
  top_artists: WrappedReceiptArtist[];
  top_albums: WrappedAlbumItem[];
  monthly: WrappedReceiptMonth[];
}

export interface WrappedTimeMachineYear {
  year: number;
  total_streams: number;
  qualified_plays: number;
  total_hours: number;
  spotify_plays: number;
  youtube_plays: number;
  top_artist?: string;
  top_track?: string;
  top_genre?: string;
  is_partial: boolean;
  gap_note?: string;
}

export interface WrappedResponse {
  year: number;
  available_years: number[];
  freshness: WrappedFreshness;
  intro_track?: WrappedIntroTrack;
  top_song_quiz: WrappedTopSongQuiz;
  top_songs_journey: WrappedSongJourneyItem[];
  top_artists: WrappedArtistCard[];
  artist_sprint: WrappedArtistSprint;
  top_genres: WrappedGenreCard[];
  top_albums: WrappedAlbumItem[];
  listening_age?: WrappedListeningAge;
  ai_persona: WrappedAIPersona;
  standout_days: WrappedStandoutDay[];
  receipts: WrappedReceiptData;
  time_machine: WrappedTimeMachineYear[];
}

export interface WrappedEnrichResponse {
  year: number;
  tracks_enriched: number;
  genres_enriched: number;
  ai_generated: boolean;
  message: string;
}

export interface WrappedExportResponse {
  success: boolean;
  playlist_id: string;
  title: string;
  matched_count: number;
  total_requested: number;
  message: string;
}

// --- Wrapped Endpoints ---

export async function getWrappedReport(year?: number, refresh: boolean = false): Promise<WrappedResponse> {
  const params = new URLSearchParams();
  if (year) params.set("year", String(year));
  if (refresh) params.set("refresh", "true");
  const qs = params.toString();
  return fetchJson<WrappedResponse>(`/api/wrapped${qs ? `?${qs}` : ""}`);
}

export async function enrichWrappedYear(year: number, with_ai: boolean = true): Promise<WrappedEnrichResponse> {
  return fetchJson<WrappedEnrichResponse>(`/api/wrapped/enrich?year=${year}&with_ai=${with_ai}`, {
    method: "POST",
  });
}

export async function generateWrappedAi(year: number): Promise<WrappedAIPersona> {
  return fetchJson<WrappedAIPersona>(`/api/wrapped/ai?year=${year}`, {
    method: "POST",
  });
}

export async function exportWrappedPlaylist(
  year: number,
  title?: string,
  limit: number = 25,
  privacy_status: string = "PRIVATE"
): Promise<WrappedExportResponse> {
  return fetchJson<WrappedExportResponse>("/api/wrapped/export-playlist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ year, title, limit, privacy_status }),
  });
}

// --- YouTube Music Player & Browser Endpoints ---

export interface PlayerArtistRef {
  name: string;
  id?: string | null;
}

export interface PlayerTrackItem {
  video_id: string;
  title: string;
  artist: string;
  artist_id?: string | null;
  artists?: PlayerArtistRef[];
  album?: string | null;
  album_id?: string | null;
  duration_seconds?: number | null;
  duration_text?: string | null;
  artwork_url?: string | null;
  is_explicit?: boolean;
  play_count?: number | null;
  like_status?: "LIKE" | "DISLIKE" | "INDIFFERENT" | string | null;
  source?: string;
}

export interface PlayerShelfItem {
  item_type: string;
  title: string;
  subtitle: string;
  video_id?: string | null;
  playlist_id?: string | null;
  browse_id?: string | null;
  artist_id?: string | null;
  artists?: PlayerArtistRef[];
  artwork_url?: string | null;
  duration_seconds?: number | null;
  duration_text?: string | null;
}

export interface PlayerShelf {
  title: string;
  items: PlayerShelfItem[];
}

export interface PlayerHomeResponse {
  is_authenticated: boolean;
  account_name?: string | null;
  account_photo_url?: string | null;
  quick_picks: PlayerTrackItem[];
  library_playlists: YTMPlaylistSummary[];
  shelves: PlayerShelf[];
  ytm_shelves_ready?: boolean;
}

/**
 * Liked Music is a special auto playlist (id "LM") that is surfaced from its
 * own dedicated entry (Heart icon, /playlist/LM). It must not also appear in
 * the generic library playlist lists, otherwise it is duplicated.
 */
export function isLikedMusicPlaylist(
  pl: { id?: string | null; title?: string | null } | null | undefined
): boolean {
  if (!pl) return false;
  const id = String(pl.id ?? "").trim();
  const title = String(pl.title ?? "").trim();
  return id === "LM" || title.toLowerCase() === "liked music";
}

export function withoutLikedMusicPlaylists(
  playlists: YTMPlaylistSummary[] | null | undefined
): YTMPlaylistSummary[] {
  if (!playlists) return [];
  return playlists.filter((pl) => !isLikedMusicPlaylist(pl));
}

export interface PlayerMoodItem {
  title: string;
  params: string;
}

export interface PlayerMoodCategory {
  category: string;
  items: PlayerMoodItem[];
}

export interface PlayerExploreResponse {
  top_songs: PlayerTrackItem[];
  top_videos: PlayerTrackItem[];
  top_artists: PlayerShelfItem[];
  moods: PlayerMoodCategory[];
}

export interface PlayerSearchResponse {
  query: string;
  filter: string;
  songs: PlayerTrackItem[];
  videos: PlayerTrackItem[];
  albums: PlayerShelfItem[];
  playlists: PlayerShelfItem[];
  artists: PlayerShelfItem[];
}

export interface PlayerWatchResponse {
  video_id: string;
  tracks: PlayerTrackItem[];
  lyrics_browse_id?: string | null;
}

export interface PlayerRelatedSection {
  title: string;
  kind: "songs" | "playlists" | "artists" | "albums" | "about" | string;
  tracks: PlayerTrackItem[];
  items: PlayerShelfItem[];
  text?: string | null;
}

export interface PlayerRelatedResponse {
  video_id: string;
  sections: PlayerRelatedSection[];
}

export interface LyricWordPart {
  text: string;
  start_ms: number;
  end_ms: number;
  is_background?: boolean;
}

export interface SyncedLyricLine {
  text: string;
  start_ms?: number | null;
  end_ms?: number | null;
  parts?: LyricWordPart[] | null;
  agent?: string | null;
  is_instrumental?: boolean;
}

export interface PlayerLyricsSourceOption {
  key: string;
  label: string;
  sync_type: "richsync" | "linesync" | "plain" | string;
}

export interface PlayerLyricsResponse {
  video_id: string;
  lyrics?: string | null;
  synced_lines?: SyncedLyricLine[] | null;
  has_timestamps: boolean;
  has_word_sync?: boolean;
  sync_type?: "richsync" | "linesync" | "plain" | "none" | string;
  source?: string | null;
  source_key?: string | null;
  source_url?: string | null;
  language?: string | null;
  songwriters?: string[];
  available_sources?: PlayerLyricsSourceOption[];
  auto_sync_status?: "idle" | "syncing" | "ready" | "unavailable" | string;
}

export interface PlayerLyricsTranslateResponse {
  target_lang: string;
  detected_source_lang?: string | null;
  translations: string[];
  romanizations: string[];
}

export interface PlayerAnimatedArtworkResponse {
  video_id: string;
  source: "apple_music" | "spotify_canvas" | "none" | string;
  aspect: "square" | "portrait" | string;
  video_url?: string | null;
  fallback_video_url?: string | null;
  hls_url?: string | null;
  static_url?: string | null;
  apple_video_url?: string | null;
  apple_fallback_url?: string | null;
  spotify_canvas_url?: string | null;
}

export interface PlayerMusicVideoResponse {
  video_id: string;
  available: boolean;
  music_video_id?: string | null;
  audio_video_id?: string | null;
  title?: string | null;
  artist?: string | null;
  duration_seconds?: number | null;
  audio_duration_seconds?: number | null;
}

export interface VideoAlignmentSegment {
  song_start_ms: number;
  song_end_ms: number;
  mv_start_ms: number;
  mv_end_ms: number;
  offset_ms: number;
  confidence: number;
}

export interface PlayerMusicVideoOffsetResponse {
  song_id: string;
  music_video_id: string;
  offset_ms: number;
  confidence: number;
  detected: boolean;
  mode?: string;
  segments?: VideoAlignmentSegment[];
}

export interface PlayerAlbumDetail {
  browse_id: string;
  title: string;
  artist: string;
  artist_id?: string | null;
  year?: string | null;
  duration?: string | null;
  artwork_url?: string | null;
  description?: string | null;
  tracks: PlayerTrackItem[];
}

export interface PlayerArtistDetail {
  channel_id: string;
  name: string;
  description?: string | null;
  subscribers?: string | null;
  monthly_listeners?: string | null;
  artwork_url?: string | null;
  radio_id?: string | null;
  shuffle_id?: string | null;
  top_songs: PlayerTrackItem[];
  albums: PlayerShelfItem[];
  singles: PlayerShelfItem[];
  related: PlayerShelfItem[];
}

export function getPlayerStreamUrl(videoId: string): string {
  return `${API_BASE}/api/player/stream/${encodeURIComponent(videoId)}`;
}

export interface PlayerStreamStatus {
  video_id: string;
  ok: boolean;
  code?: string | null;
  message?: string | null;
}

export async function getPlayerStreamStatus(
  videoId: string
): Promise<PlayerStreamStatus | null> {
  try {
    return await fetchJson<PlayerStreamStatus>(
      `/api/player/stream-status/${encodeURIComponent(videoId)}`
    );
  } catch {
    return null;
  }
}

export function getPlayerVideoUrl(videoId: string, quality: number = 720): string {
  return `${API_BASE}/api/player/video/${encodeURIComponent(videoId)}?quality=${quality}`;
}

export function getHighResArtworkUrl(
  url?: string | null,
  maxRes: boolean = false
): string | undefined {
  if (!url) return undefined;
  const targetSize = maxRes ? "w1200-h1200-l95-rj" : "w544-h544-l90-rj-rw";
  if (
    url.includes("googleusercontent.com") ||
    url.includes("yt3.ggpht.com")
  ) {
    if (/=(?:w\d+-h\d+|s\d+)/.test(url)) {
      return url.replace(/=(?:w\d+-h\d+|s\d+)[^&\s]*/, `=${targetSize}`);
    }
    return `${url}=${targetSize}`;
  }
  if (url.includes("is1-ssl.mzstatic.com")) {
    const mzSize = maxRes ? "1200x1200bb.jpg" : "600x600bb.jpg";
    return url.replace(/\d+x\d+bb\.(jpg|png)/, mzSize);
  }
  if (url.includes("i.ytimg.com") && !url.includes("?")) {
    return url
      .replace("/mqdefault.jpg", "/hqdefault.jpg")
      .replace("/default.jpg", "/hqdefault.jpg");
  }
  return url;
}

export function getArtworkSrc(
  url?: string | null,
  opts?: { highRes?: boolean; maxRes?: boolean; size?: number }
): string | undefined {
  if (!url) return undefined;
  let normalized = url;

  if (opts?.maxRes) {
    normalized = getHighResArtworkUrl(url, true) || url;
  } else if (opts?.highRes) {
    normalized = getHighResArtworkUrl(url, false) || url;
  } else if (opts?.size) {
    const s = opts.size;
    if (
      normalized.includes("googleusercontent.com") ||
      normalized.includes("yt3.ggpht.com")
    ) {
      normalized = normalized.replace(
        /=(?:w\d+-h\d+|s\d+)[^&\s]*/,
        `=w${s}-h${s}-l85-rj-rw`
      );
    } else if (normalized.includes("is1-ssl.mzstatic.com")) {
      normalized = normalized.replace(/\d+x\d+bb\.(jpg|png)/, `${s}x${s}bb.jpg`);
    }
  } else {
    // Shrink unoptimized big thumbnails from older caches/endpoints (e.g. Wrapped)
    if (
      normalized.includes("googleusercontent.com") ||
      normalized.includes("yt3.ggpht.com")
    ) {
      normalized = normalized.replace(/=s576[^&\s]*/, "=w240-h240-l85-rj-rw");
    } else if (normalized.includes("is1-ssl.mzstatic.com")) {
      normalized = normalized.replace(/600x600bb\.(jpg|png)/, "240x240bb.jpg");
    } else if (normalized.includes("i.ytimg.com") && !normalized.includes("?")) {
      normalized = normalized.replace("/hqdefault.jpg", "/mqdefault.jpg");
    }
  }

  try {
    const u = new URL(normalized);
    const host = u.hostname.toLowerCase();
    const isCdn =
      host === "yt3.ggpht.com" ||
      host === "i.ytimg.com" ||
      host === "i.scdn.co" ||
      host === "mosaic.scdn.co" ||
      host.endsWith(".googleusercontent.com") ||
      host.endsWith(".mzstatic.com") ||
      host.endsWith(".spotifycdn.com") ||
      (host === "music.youtube.com" && u.pathname.startsWith("/image/")) ||
      (host === "www.gstatic.com" &&
        (u.pathname.startsWith("/youtube/") || u.pathname.startsWith("/music/")));

    if (isCdn) {
      return `${API_BASE}/api/player/artwork?url=${encodeURIComponent(normalized)}`;
    }
  } catch {
    // Not an absolute URL; return as-is
  }

  return normalized;
}

interface TimedEntry<T> {
  ts: number;
  data: T;
}

const _inflightGets = new Map<string, Promise<unknown>>();
const _inflightPosts = new Map<string, Promise<unknown>>();

function lruGet<T>(map: Map<string, TimedEntry<T>>, key: string, ttlMs: number): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts >= ttlMs) {
    map.delete(key);
    return null;
  }
  // Refresh insertion order for LRU behavior
  map.delete(key);
  map.set(key, entry);
  return entry.data;
}

function lruSet<T>(map: Map<string, TimedEntry<T>>, key: string, data: T, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, { ts: Date.now(), data });
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

async function cachedGet<T>(
  cache: Map<string, TimedEntry<T>>,
  cacheKey: string,
  ttlMs: number,
  maxSize: number,
  fetcher: () => Promise<T>,
  forceRefresh: boolean = false
): Promise<T> {
  if (!forceRefresh) {
    const hit = lruGet(cache, cacheKey, ttlMs);
    if (hit !== null) return hit;
    const inflight = _inflightGets.get(cacheKey) as Promise<T> | undefined;
    if (inflight) return inflight;
  }

  const req = fetcher()
    .then((data) => {
      lruSet(cache, cacheKey, data, maxSize);
      return data;
    })
    .finally(() => {
      _inflightGets.delete(cacheKey);
    });
  _inflightGets.set(cacheKey, req);
  return req;
}

/** POST counterpart to cachedGet: caches by request key and dedupes in-flight calls. */
async function cachedPost<T>(
  cache: Map<string, TimedEntry<T>>,
  cacheKey: string,
  ttlMs: number,
  maxSize: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const hit = lruGet(cache, cacheKey, ttlMs);
  if (hit !== null) return hit;
  const inflight = _inflightPosts.get(cacheKey) as Promise<T> | undefined;
  if (inflight) return inflight;

  const req = fetcher()
    .then((data) => {
      lruSet(cache, cacheKey, data, maxSize);
      return data;
    })
    .finally(() => {
      _inflightPosts.delete(cacheKey);
    });
  _inflightPosts.set(cacheKey, req);
  return req;
}

let _homePromise: Promise<PlayerHomeResponse> | null = null;
let _homeCache: { ts: number; data: PlayerHomeResponse } | null = null;
const HOME_CLIENT_CACHE_MS = 60_000;

const _exploreCache = new Map<string, TimedEntry<PlayerExploreResponse>>();
const _moodCache = new Map<string, TimedEntry<PlayerShelfItem[]>>();
const _browsePlaylistCache = new Map<string, TimedEntry<YTMPlaylistDetail>>();
const _browseAlbumCache = new Map<string, TimedEntry<PlayerAlbumDetail>>();
const _browseArtistCache = new Map<string, TimedEntry<PlayerArtistDetail>>();
const _relatedCache = new Map<string, TimedEntry<PlayerRelatedResponse>>();
const _likedSongsCache = new Map<string, TimedEntry<PlayerTrackItem[]>>();
const _lyricsCache = new Map<string, TimedEntry<PlayerLyricsResponse>>();
const _animatedArtworkCache = new Map<string, TimedEntry<PlayerAnimatedArtworkResponse>>();
const _musicVideoCache = new Map<string, TimedEntry<PlayerMusicVideoResponse>>();
const _rabbitHoleCache = new Map<string, TimedEntry<RabbitHoleResponse>>();
const _momentMixtapeCache = new Map<string, TimedEntry<MomentMixtapeResponse>>();

export function invalidatePlayerHomeCache(): void {
  _homeCache = null;
  _homePromise = null;
  _browsePlaylistCache.clear();
}

export async function getPlayerHome(
  opts?: boolean | { forceRefresh?: boolean; fast?: boolean }
): Promise<PlayerHomeResponse> {
  const forceRefresh = typeof opts === "boolean" ? opts : Boolean(opts?.forceRefresh);
  const fast = typeof opts === "object" && opts !== null ? Boolean(opts.fast) : false;

  const now = Date.now();
  if (!forceRefresh && _homeCache && now - _homeCache.ts < HOME_CLIENT_CACHE_MS) {
    return _homeCache.data;
  }

  if (fast && !forceRefresh) {
    const fastData = await fetchJson<PlayerHomeResponse>("/api/player/home?fast=1");
    if (fastData.shelves.length > 0 && fastData.ytm_shelves_ready !== false) {
      _homeCache = { ts: Date.now(), data: fastData };
    }
    return fastData;
  }

  if (!forceRefresh && _homePromise) {
    return _homePromise;
  }
  _homePromise = fetchJson<PlayerHomeResponse>("/api/player/home")
    .then((data) => {
      // Do not cache a warming response: it only has the DB-only shelves and
      // would hide the YouTube Music shelves from every other caller.
      if (
        data.ytm_shelves_ready !== false &&
        (data.shelves.length > 0 ||
          data.quick_picks.length > 0 ||
          data.library_playlists.length > 0)
      ) {
        _homeCache = { ts: Date.now(), data };
      }
      return data;
    })
    .finally(() => {
      _homePromise = null;
    });
  return _homePromise;
}

export async function getPlayerHistory(limit: number = 50, offset: number = 0): Promise<PlayerTrackItem[]> {
  return fetchJson<PlayerTrackItem[]>(`/api/player/history?limit=${limit}&offset=${offset}`);
}

export async function getPlayerExplore(country: string = "IN"): Promise<PlayerExploreResponse> {
  return cachedGet(
    _exploreCache,
    `explore:${country}`,
    300_000,
    12,
    () => fetchJson<PlayerExploreResponse>(`/api/player/explore?country=${encodeURIComponent(country)}`)
  );
}

export async function getMoodPlaylists(params: string): Promise<PlayerShelfItem[]> {
  return cachedGet(
    _moodCache,
    `mood:${params}`,
    300_000,
    32,
    () => fetchJson<PlayerShelfItem[]>(`/api/player/mood/${encodeURIComponent(params)}`)
  );
}

export async function searchPlayer(q: string, filter: string = "all", limit: number = 20): Promise<PlayerSearchResponse> {
  return fetchJson<PlayerSearchResponse>(
    `/api/player/search?q=${encodeURIComponent(q)}&filter=${encodeURIComponent(filter)}&limit=${limit}`
  );
}

export async function resolvePlayerTrack(artist: string, track: string): Promise<PlayerTrackItem> {
  return fetchJson<PlayerTrackItem>(
    `/api/player/resolve?artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(track)}`
  );
}

export async function getWatchQueue(videoId: string, limit: number = 25): Promise<PlayerWatchResponse> {
  return fetchJson<PlayerWatchResponse>(`/api/player/watch/${encodeURIComponent(videoId)}?limit=${limit}`);
}

export async function getSongRelated(videoId: string): Promise<PlayerRelatedResponse> {
  return cachedGet(
    _relatedCache,
    `related:${videoId}`,
    300_000,
    48,
    () => fetchJson<PlayerRelatedResponse>(`/api/player/related/${encodeURIComponent(videoId)}`)
  );
}

export async function getPlayerLyrics(
  videoId: string,
  opts?:
    | string
    | null
    | {
        browseId?: string | null;
        title?: string | null;
        artist?: string | null;
        durationSeconds?: number | null;
        source?: string | null;
        bypassCache?: boolean;
      }
): Promise<PlayerLyricsResponse> {
  const params = new URLSearchParams();
  let sourceKey = "";
  let bypassCache = false;
  if (typeof opts === "string") {
    if (opts) params.set("browse_id", opts);
  } else if (opts) {
    if (opts.browseId) params.set("browse_id", opts.browseId);
    if (opts.title) params.set("title", opts.title);
    if (opts.artist) params.set("artist", opts.artist);
    if (opts.durationSeconds && opts.durationSeconds > 0) {
      params.set("duration", String(Math.round(opts.durationSeconds)));
    }
    if (opts.source) {
      params.set("source", opts.source);
      sourceKey = opts.source;
    }
    bypassCache = Boolean(opts.bypassCache);
  }
  const qs = params.toString() ? `?${params.toString()}` : "";
  const cacheKey = `lyrics:${videoId}|${sourceKey}`;
  if (bypassCache) {
    _lyricsCache.delete(cacheKey);
  }
  return cachedGet(
    _lyricsCache,
    cacheKey,
    300_000,
    64,
    () => fetchJson<PlayerLyricsResponse>(`/api/player/lyrics/${encodeURIComponent(videoId)}${qs}`)
  ).then((res) => {
    if (res.auto_sync_status === "syncing") {
      _lyricsCache.delete(cacheKey);
    }
    return res;
  });
}

export async function getAnimatedArtwork(
  videoId: string,
  opts: {
    title: string;
    artist: string;
    album?: string | null;
    durationSeconds?: number | null;
  }
): Promise<PlayerAnimatedArtworkResponse> {
  const params = new URLSearchParams();
  params.set("title", opts.title);
  params.set("artist", opts.artist);
  if (opts.album) params.set("album", opts.album);
  if (opts.durationSeconds && opts.durationSeconds > 0) {
    params.set("duration", String(Math.round(opts.durationSeconds)));
  }
  const qs = params.toString();
  const cacheKey = `anim:${videoId}|${opts.title.toLowerCase()}|${opts.artist.toLowerCase()}`;
  return cachedGet(
    _animatedArtworkCache,
    cacheKey,
    3_600_000,
    96,
    () =>
      fetchJson<PlayerAnimatedArtworkResponse>(
        `/api/player/animated-artwork/${encodeURIComponent(videoId)}?${qs}`
      )
  );
}

export async function getMusicVideo(
  videoId: string,
  opts?: {
    title?: string | null;
    artist?: string | null;
    durationSeconds?: number | null;
  }
): Promise<PlayerMusicVideoResponse> {
  const params = new URLSearchParams();
  if (opts?.title) params.set("title", opts.title);
  if (opts?.artist) params.set("artist", opts.artist);
  if (opts?.durationSeconds && opts.durationSeconds > 0) {
    params.set("duration", String(Math.round(opts.durationSeconds)));
  }
  const qs = params.toString();
  const suffix = qs ? `?${qs}` : "";
  const cacheKey = `mv:${videoId}`;
  return cachedGet(
    _musicVideoCache,
    cacheKey,
    3_600_000,
    96,
    () => fetchJson<PlayerMusicVideoResponse>(`/api/player/music-video/${encodeURIComponent(videoId)}${suffix}`)
  );
}

const _musicVideoOffsetCache = new Map<string, TimedEntry<PlayerMusicVideoOffsetResponse>>();

export async function getMusicVideoOffset(
  videoId: string,
  musicVideoId: string,
  durationSeconds?: number | null,
  mvDurationSeconds?: number | null
): Promise<PlayerMusicVideoOffsetResponse> {
  const params = new URLSearchParams({ music_video_id: musicVideoId });
  if (durationSeconds && durationSeconds > 0) {
    params.set("duration", String(Math.round(durationSeconds)));
  }
  if (mvDurationSeconds && mvDurationSeconds > 0) {
    params.set("mv_duration", String(Math.round(mvDurationSeconds)));
  }
  const cacheKey = `mvoff:${videoId}:${musicVideoId}:${Math.round(durationSeconds || 0)}:${Math.round(mvDurationSeconds || 0)}`;
  return cachedGet(
    _musicVideoOffsetCache,
    cacheKey,
    3_600_000,
    128,
    () =>
      fetchJson<PlayerMusicVideoOffsetResponse>(
        `/api/player/music-video/${encodeURIComponent(videoId)}/offset?${params.toString()}`
      )
  );
}

export async function translatePlayerLyrics(payload: {
  lines: string[];
  target_lang?: string;
  romanize?: boolean;
  source_lang?: string | null;
}): Promise<PlayerLyricsTranslateResponse> {
  return fetchJson<PlayerLyricsTranslateResponse>("/api/player/lyrics/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lines: payload.lines,
      target_lang: payload.target_lang || "en",
      romanize: Boolean(payload.romanize),
      source_lang: payload.source_lang || null,
    }),
  });
}

export async function getBrowsePlaylist(playlistId: string, limit: number = 200): Promise<YTMPlaylistDetail> {
  return cachedGet(
    _browsePlaylistCache,
    `playlist:${playlistId}:${limit}`,
    120_000,
    32,
    () => fetchJson<YTMPlaylistDetail>(`/api/player/playlist/${encodeURIComponent(playlistId)}?limit=${limit}`)
  );
}

export async function getBrowseAlbum(browseId: string): Promise<PlayerAlbumDetail> {
  return cachedGet(
    _browseAlbumCache,
    `album:${browseId}`,
    300_000,
    48,
    () => fetchJson<PlayerAlbumDetail>(`/api/player/album/${encodeURIComponent(browseId)}`)
  );
}

export async function getBrowseArtist(channelId: string): Promise<PlayerArtistDetail> {
  return cachedGet(
    _browseArtistCache,
    `artist:${channelId}`,
    300_000,
    48,
    () => fetchJson<PlayerArtistDetail>(`/api/player/artist/${encodeURIComponent(channelId)}`)
  );
}

export async function getArtistLibrarySongs(
  artist: string,
  limit: number = 20
): Promise<PlayerTrackItem[]> {
  return fetchJson<PlayerTrackItem[]>(
    `/api/player/artist-library-songs?artist=${encodeURIComponent(artist)}&limit=${limit}`
  );
}

export async function getLikedSongs(limit: number = 100): Promise<PlayerTrackItem[]> {
  return cachedGet(
    _likedSongsCache,
    `liked:${limit}`,
    30_000,
    3,
    () => fetchJson<PlayerTrackItem[]>(`/api/player/liked?limit=${limit}`)
  );
}

export async function getTrackLikeStatus(
  videoId: string
): Promise<{ video_id: string; like_status: string | null }> {
  return fetchJson<{ video_id: string; like_status: string | null }>(
    `/api/player/rating/${encodeURIComponent(videoId)}`
  );
}

export async function prefetchPlayerStreams(
  videoIds: string[],
  video?: { videoIds?: string[]; quality?: number }
): Promise<void> {
  const videoIdsToPrefetch = video?.videoIds || [];
  if (!videoIds.length && !videoIdsToPrefetch.length) return;
  try {
    await fetchJson("/api/player/prefetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        video_ids: videoIds,
        video_video_ids: videoIdsToPrefetch,
        video_quality: video?.quality || 720,
      }),
    });
  } catch {
    // Non-critical prefetch
  }
}

export async function scrobblePlayerTrack(payload: {
  video_id: string;
  title: string;
  artist: string;
  album?: string | null;
  duration_ms: number;
  played_ms: number;
}): Promise<{ logged: boolean; reason: string }> {
  return fetchJson("/api/player/scrobble", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function ratePlayerTrack(
  videoId: string,
  rating: "LIKE" | "DISLIKE" | "INDIFFERENT"
): Promise<void> {
  await fetchJson("/api/player/like", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ video_id: videoId, rating }),
  });
  _likedSongsCache.clear();
  for (const key of Array.from(_browsePlaylistCache.keys())) {
    if (key.startsWith("playlist:LM:")) _browsePlaylistCache.delete(key);
  }
}

export interface LyricsSyncInstallJob {
  status: "idle" | "installing" | "ready" | "error";
  stage: string;
  percent: number;
  message: string;
  detail?: string;
  error?: string | null;
}

export interface LyricsSyncRuntimeStatus {
  installed: boolean;
  external_runtime_installed: boolean;
  in_process_available: boolean;
  update_available: boolean;
  installed_version?: string | null;
  installed_model_version?: string | null;
  target_version: string;
  target_model_version: string;
  has_nvidia_gpu: boolean;
  is_apple_silicon: boolean;
  accelerator: "cuda" | "mps" | "cpu";
  estimated_size_label: string;
  runtime_dir: string;
  install_job: LyricsSyncInstallJob;
}

export async function getLyricsSyncRuntimeStatus(): Promise<LyricsSyncRuntimeStatus> {
  return fetchJson<LyricsSyncRuntimeStatus>("/api/settings/lyrics-sync-runtime");
}

export async function installLyricsSyncRuntime(
  mode: "auto" | "cpu" | "cuda" = "auto"
): Promise<LyricsSyncInstallJob> {
  return fetchJson<LyricsSyncInstallJob>("/api/settings/lyrics-sync-runtime/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
}

export async function uninstallLyricsSyncRuntime(): Promise<LyricsSyncRuntimeStatus> {
  return fetchJson<LyricsSyncRuntimeStatus>("/api/settings/lyrics-sync-runtime", {
    method: "DELETE",
  });
}

export interface TrackStoryResponse {
  found: boolean;
  play_count: number;
  total_attempts?: number;
  qualified_plays: number;
  total_minutes: number;
  completion_rate: number | null;
  first_played_at: string | null;
  last_played_at: string | null;
  peak_hour: number | null;
  time_of_day_label: string | null;
  artist_total_plays: number;
  companion_track: { track: string; artist: string; co_plays: number } | null;
  headline: string;
}

export async function getTrackStory(
  title: string,
  artist: string,
  videoId?: string | null,
  tz: string = getLocalTimezone()
): Promise<TrackStoryResponse> {
  const qs = new URLSearchParams({ title, artist, tz });
  if (videoId) qs.set("video_id", videoId);
  return fetchJson<TrackStoryResponse>(`/api/player/track-story?${qs.toString()}`);
}

export interface RabbitHoleStep {
  track: PlayerTrackItem;
  why: string;
  tag: string;
}

export interface RabbitHoleResponse {
  seed: { track: string; artist: string; plays: number; genres: string[] };
  direction: string;
  steps: RabbitHoleStep[];
}

export async function stepRabbitHole(body: {
  seed_track?: string;
  seed_artist?: string;
  seed_video_id?: string;
  direction?: "stay_close" | "side_street" | "go_new" | "surprise" | "forgotten";
  closer_weirder?: number;
  exclude_keys?: string[];
}): Promise<RabbitHoleResponse> {
  const key = `rabbit:${JSON.stringify(body)}`;
  return cachedPost(_rabbitHoleCache, key, 5 * 60 * 1000, 64, () =>
    fetchJson<RabbitHoleResponse>("/api/playground/rabbit-hole/step", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

export interface MomentMixtapeResponse {
  title: string;
  subtitle: string;
  nudge: string;
  total_duration_text: string;
  side_a_duration_text: string;
  side_b_duration_text: string;
  side_a: PlayerTrackItem[];
  side_b: PlayerTrackItem[];
  tracks: PlayerTrackItem[];
}

export interface DeepCutResponse {
  found: boolean;
  queue: PlayerTrackItem[];
  deep_cut: PlayerTrackItem | null;
  reason: string;
}

export async function findDeepCut(tracks: PlayerTrackItem[]): Promise<DeepCutResponse> {
  return fetchJson<DeepCutResponse>("/api/playground/deep-cut", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tracks }),
  });
}

export async function buildMomentMixtape(body: {
  seed_track: string;
  seed_artist: string;
  seed_video_id?: string;
  nudge?: "balanced" | "softer" | "familiar" | "new";
  bridge_target?: { title: string; artist: string };
  tz?: string;
}, forceRefresh: boolean = false): Promise<MomentMixtapeResponse> {
  const fullBody = { ...body, tz: body.tz || getLocalTimezone() };
  const key = `mixtape:${JSON.stringify(fullBody)}`;
  if (forceRefresh) {
    _momentMixtapeCache.delete(key);
  }
  return cachedPost(_momentMixtapeCache, key, 10 * 60 * 1000, 32, () =>
    fetchJson<MomentMixtapeResponse>("/api/playground/mixtape", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fullBody),
    })
  );
}

// --- Wander / Playground Endpoints ---

export interface ListeningWeatherResponse {
  empty: boolean;
  scope: "month" | "day" | string;
  target: string | null;
  condition: string;
  title: string;
  summary: string;
  top_genre: string | null;
  metrics: {
    repeat_pct: number;
    late_night_pct: number;
    variety_pct: number;
    skip_pct: number;
    hours: number;
    plays: number;
    unique_artists: number;
    unique_tracks: number;
  };
  palette: {
    sky_top: string;
    sky_bottom: string;
    glow: string;
    particle: string;
  };
  featured_tracks: Array<{
    title: string;
    artist: string;
    plays: number;
    video_id: string | null;
    artwork_url: string | null;
  }>;
  featured_artists: Array<{
    artist: string;
    plays: number;
    genres: string[];
  }>;
  available_months: Array<{ ym: string; plays: number }>;
  notable_days: Array<{ date: string; plays: number }>;
}

export async function getListeningWeather(
  scope: "month" | "day" = "month",
  target?: string,
  tz: string = getLocalTimezone()
): Promise<ListeningWeatherResponse> {
  const qs = new URLSearchParams({ scope, tz });
  if (target) qs.set("target", target);
  return fetchJson<ListeningWeatherResponse>(`/api/playground/weather?${qs.toString()}`);
}

export interface ConstellationNode {
  id: string;
  artist: string;
  plays: number;
  hours: number;
  primary_genre: string;
  genres: string[];
  hue: number;
  top_track: string | null;
  video_id: string | null;
  artwork_url: string | null;
  x: number;
  y: number;
}

export interface ConstellationEdge {
  source: string;
  target: string;
  weight: number;
  reason: string;
}

export interface ConstellationCluster {
  genre: string;
  hue: number;
  x: number;
  y: number;
  count: number;
}

export interface ConstellationResponse {
  nodes: ConstellationNode[];
  edges: ConstellationEdge[];
  genres: Array<{ genre: string; hue: number }>;
  clusters?: ConstellationCluster[];
}

export async function getConstellation(limit: number = 0): Promise<ConstellationResponse> {
  return fetchJson<ConstellationResponse>(`/api/playground/constellation?limit=${limit}`);
}

export interface HistoryPlaygroundResponse {
  empty: boolean;
  split_brain: Array<{
    window: string;
    label: string;
    span: string;
    plays: number;
    share_pct: number;
    top_genre: string | null;
    signature_artists: Array<{
      artist: string;
      plays: number;
      lift: number;
      genres: string[];
    }>;
  }>;
  obsessions: Array<{
    artist: string;
    total_plays: number;
    active_months: number;
    peak_month: string;
    peak_plays: number;
    burstiness: number;
    archetype: string;
    gateway: { track: string; first_played_at: string; artwork_url?: string | null } | null;
    timeline: Array<{ ym: string; plays: number }>;
  }>;
  loyalty: {
    never_skip: Array<{
      track: string;
      artist: string;
      total_attempts: number;
      qualified_plays: number;
      skip_count: number;
      rate_pct: number;
      artwork_url: string | null;
      video_id: string | null;
    }>;
    false_starts: Array<{
      track: string;
      artist: string;
      total_attempts: number;
      qualified_plays: number;
      skip_count: number;
      rate_pct: number;
      artwork_url: string | null;
      video_id: string | null;
    }>;
  };
  calendar: {
    year: number;
    available_years: number[];
    days: Array<{
      date: string;
      plays: number;
      hours: number;
      primary_genre: string | null;
      hue: number;
    }>;
  };
  forgotten_gems: Array<{
    track: string;
    artist: string;
    plays: number;
    last_played_at: string;
    video_id: string | null;
    artwork_url: string | null;
  }>;
  blind_spots: Array<{
    bucket: string;
    genre: string;
    decade: number | null;
    seed_query: string;
    blurb?: string;
    reason?: string;
  }>;
}

export async function getHistoryPlayground(
  year?: number,
  tz: string = getLocalTimezone()
): Promise<HistoryPlaygroundResponse> {
  const qs = new URLSearchParams({ tz });
  if (year !== undefined) qs.set("year", String(year));
  return fetchJson<HistoryPlaygroundResponse>(`/api/playground/history?${qs.toString()}`);
}

export interface ReliveDayResponse {
  date: string | null;
  quick_jumps: Array<{ date: string; plays: number; label: string }>;
  streams: Array<{
    track: string;
    artist: string;
    album: string | null;
    platform: string;
    duration_seconds: number;
    is_qualified_play: boolean;
    local_time: string;
    local_dt: string;
    video_id: string | null;
    artwork_url: string | null;
  }>;
  summary: {
    total_streams: number;
    qualified_plays: number;
    hours: number;
    spotify_count: number;
    youtube_count: number;
  };
}

export async function getReliveDay(
  date?: string,
  tz: string = getLocalTimezone()
): Promise<ReliveDayResponse> {
  const qs = new URLSearchParams({ tz });
  if (date) qs.set("date", date);
  return fetchJson<ReliveDayResponse>(`/api/playground/relive?${qs.toString()}`);
}

export interface EraClashResponse {
  slice_a: string;
  slice_b: string;
  items: Array<{
    side: "A" | "B" | string;
    label: string;
    track: PlayerTrackItem;
  }>;
  tracks: PlayerTrackItem[];
}

export async function createEraClash(
  slice_a: { kind: string; value: string },
  slice_b: { kind: string; value: string },
  limit_per_side: number = 6
): Promise<EraClashResponse> {
  return fetchJson<EraClashResponse>("/api/playground/era-clash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slice_a, slice_b, limit_per_side }),
  });
}

export interface VaultTriviaRound {
  id: string;
  kind: "intro_clip" | "hours_duel" | "first_year" | "lyric_guess" | string;
  prompt: string;
  preview_url?: string | null;
  artwork_url?: string | null;
  options: string[];
  answer: string;
  fact: string;
}

export interface VaultTriviaResponse {
  rounds: VaultTriviaRound[];
}

export async function getVaultTrivia(count: number = 6): Promise<VaultTriviaResponse> {
  return fetchJson<VaultTriviaResponse>(`/api/playground/trivia?count=${count}`);
}

export interface BlindFlightResponse {
  items: Array<{
    sleeve_label: string;
    clue: string;
    track: PlayerTrackItem;
  }>;
}

export async function getBlindFlight(count: number = 6): Promise<BlindFlightResponse> {
  return fetchJson<BlindFlightResponse>(`/api/playground/blind-flight?count=${count}`);
}

export interface ArtistCreditsResponse {
  artist: string;
  mbid: string | null;
  country: string | null;
  type: string | null;
  disambiguation: string | null;
  tags: string[];
  relations: Array<{
    name: string;
    relation: string;
    direction?: string;
    mbid?: string | null;
    attributes?: string[];
    sample_track: PlayerTrackItem | null;
  }>;
}

export async function getArtistCredits(artist: string): Promise<ArtistCreditsResponse> {
  const qs = new URLSearchParams({ artist });
  return fetchJson<ArtistCreditsResponse>(`/api/playground/credits?${qs.toString()}`);
}


