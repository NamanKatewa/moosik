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
export type GenreSyncStatus = components["schemas"]["GenreSyncStatus"];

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

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const fullUrl = url.startsWith("http") ? url : `${API_BASE}${url}`;
  const res = await fetch(fullUrl, {
    ...options,
    headers: {
      Accept: "application/json",
      ...options?.headers,
    },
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

export async function getBehaviorStats(timeframe: string = "all", tz: string = "Asia/Kolkata"): Promise<BehaviorResponse> {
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

export async function getGenreStatus(): Promise<GenreSyncStatus> {
  return fetchJson<GenreSyncStatus>("/api/settings/genre-status");
}

export async function triggerGenreSync(): Promise<{ message: string }> {
  return fetchJson<{ message: string }>("/api/settings/sync-genres", {
    method: "POST",
  });
}

// --- YouTube Music Auth & Management ---

export async function getYtmStatus(): Promise<YTMAuthStatus> {
  return fetchJson<YTMAuthStatus>("/api/auth/ytm/status");
}

export async function startYtmDeviceCode(client_id: string, client_secret: string): Promise<YTMDeviceCodeResponse> {
  return fetchJson<YTMDeviceCodeResponse>("/api/auth/ytm/device-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id, client_secret }),
  });
}

export async function finishYtmDeviceToken(client_id: string, client_secret: string, device_code: string): Promise<{ success: boolean; message: string }> {
  return fetchJson<{ success: boolean; message: string }>("/api/auth/ytm/device-token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id, client_secret, device_code }),
  });
}

export async function setupYtmBrowserHeaders(headers_raw: string): Promise<{ success: boolean; message: string }> {
  return fetchJson<{ success: boolean; message: string }>("/api/auth/ytm/browser-headers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ headers_raw }),
  });
}

export async function logoutYtm(): Promise<{ success: boolean; message: string }> {
  return fetchJson<{ success: boolean; message: string }>("/api/auth/ytm/logout", {
    method: "POST",
  });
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
  return fetchJson<CleanupExecutionResponse>("/api/playlists/cleanup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playlist_id, set_video_ids_to_remove }),
  });
}

export async function listSnapshots(playlist_id: string): Promise<SnapshotItem[]> {
  return fetchJson<SnapshotItem[]>(`/api/playlists/${encodeURIComponent(playlist_id)}/snapshots`);
}

export async function restoreSnapshot(snapshot_id: string): Promise<{ success: boolean; restored_title: string; tracks_restored: number; message: string }> {
  return fetchJson<{ success: boolean; restored_title: string; tracks_restored: number; message: string }>(
    `/api/playlists/snapshots/${encodeURIComponent(snapshot_id)}/restore`,
    { method: "POST" }
  );
}

// --- AI Studio Endpoints ---

export async function generateStudioTracks(prompt: string, track_count: number = 25): Promise<StudioGenerateResponse> {
  return fetchJson<StudioGenerateResponse>("/api/studio/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, track_count, include_ytm_search: true }),
  });
}

export async function createYtmPlaylist(
  title: string,
  description: string,
  video_ids: string[],
  privacy_status: string = "PRIVATE"
): Promise<CreatePlaylistResponse> {
  return fetchJson<CreatePlaylistResponse>("/api/studio/create-playlist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, description, video_ids, privacy_status }),
  });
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
