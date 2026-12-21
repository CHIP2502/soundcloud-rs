export interface ScUser {
  id: number;
  username: string;
  permalink: string;
  permalink_url: string;
  avatar_url: string | null;
  followers_count: number;
  followings_count: number;
  track_count: number;
  likes_count?: number;
  verified: boolean;
  city?: string | null;
  country_code?: string | null;
  description?: string | null;
}

export interface ScTrack {
  id: number;
  title: string;
  permalink_url: string;
  artwork_url: string | null;
  waveform_url: string | null;
  duration: number;
  full_duration?: number | null;
  playback_count?: number | null;
  likes_count?: number | null;
  reposts_count?: number | null;
  comment_count?: number | null;
  genre?: string | null;
  created_at?: string | null;
  description?: string | null;
  downloadable: boolean;
  user: ScUser;
}

export interface ScPlaylist {
  id: number;
  title: string;
  permalink_url: string;
  artwork_url: string | null;
  duration: number;
  track_count: number;
  likes_count?: number | null;
  is_album: boolean;
  description?: string | null;
  user: ScUser;
  tracks: ScTrack[];
}

export interface RemoteLikesPage {
  tracks: ScTrack[];
  next_cursor: string | null;
}

export interface LocalPlaylist {
  id: string;
  title: string;
  description: string;
  created_at: string;
  tracks: ScTrack[];
}

export interface AccountPlaylistsBundle {
  created_playlists: ScPlaylist[];
  liked_playlists: ScPlaylist[];
}

export interface ScComment {
  id: number;
  body: string;
  timestamp: number | null;
  created_at?: string | null;
  user: ScUser;
}

export interface WaveformBars {
  track_id: number;
  samples: number[];
}

export type RepeatMode = 'off' | 'all' | 'one';
export type ThemePresetId =
  | 'obsidian'
  | 'pearl_light'
  | 'apple_velvet'
  | 'deezer_dark'
  | 'oled_black'
  | 'midnight_navy'
  | 'nord_arctic'
  | 'rose_pine'
  | 'flat_minimal';
export type TrackViewMode = 'list' | 'grid' | 'wave';

export interface PlaybackSnapshot {
  current_track: ScTrack | null;
  queue: ScTrack[];
  queue_index: number;
  is_playing: boolean;
  is_buffering: boolean;
  position_ms: number;
  duration_ms: number;
  volume: number;
  speed: number;
  repeat_mode: RepeatMode;
  shuffle: boolean;
  eq_gains_db: number[];
  eq_enabled?: boolean;
  eq_auto_headroom?: boolean;
  is_offline_file: boolean;
  stream_quality_label: string;
  last_error: string | null;
  ab_loop_a_ms?: number | null;
  ab_loop_b_ms?: number | null;
  sleep_timer_remaining_sec?: number | null;
}

export interface DownloadedTrack {
  track: ScTrack;
  file_path: string;
  format: string;
  file_size_bytes: number;
  downloaded_at: string;
}

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'tagging'
  | 'completed'
  | { failed: string };

export interface DownloadJob {
  track_id: number;
  title: string;
  artist: string;
  artwork_url: string | null;
  progress_percent: number;
  status: DownloadStatus;
  output_path: string | null;
}

export interface CustomEqPreset {
  name: string;
  gains: number[];
}

export interface AppSettings {
  download_dir: string;
  filename_template: string;
  close_to_tray: boolean;
  autoplay_related: boolean;
  prefer_hq_stream: boolean;
  dynamic_island_enabled: boolean;
  discord_rpc_enabled: boolean;
  liquid_glass_enabled: boolean;
  ultra_lite_mode: boolean;
  theme_preset: string;
  track_view_mode: string;
  eq_enabled?: boolean;
  eq_auto_headroom?: boolean;
  resume_playback_progress?: boolean;
  show_whats_new_on_update?: boolean;
  last_seen_version?: string;
  custom_eq_presets: CustomEqPreset[];
  oauth_token: string | null;
  auth_user: ScUser | null;
  cached_client_id: string | null;
  eq_gains_db: number[];
  volume: number;
}

export interface LyricWord {
  start_ms: number;
  duration_ms: number;
  text: string;
}

export interface LyricLine {
  time_ms: number;
  text: string;
  words: LyricWord[];
}

export interface TrackLyrics {
  track_id: number;
  synced: LyricLine[];
  plain: string | null;
  instrumental: boolean;
  source: string | null;
  has_word_karaoke: boolean;
  offset_ms: number;
}

export interface TrackBookmark {
  id: string;
  time_ms: number;
  end_time_ms?: number | null;
  label: string;
}

export interface MadeForYouCard {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  badge: string;
  accent_from: string;
  accent_to: string;
  artwork_url: string | null;
  seed_tracks: ScTrack[];
}

export interface ImportPlaylistResult {
  playlist: LocalPlaylist;
  source_platform: string;
  matched_count: number;
  total_seeds: number;
}

export interface FeedTrackItem {
  track: ScTrack;
  is_repost: boolean;
  reposter_name: string | null;
  activity_at: string | null;
}

export interface SystemDiagnostics {
  process_ram_mb: number;
  audio_cache_mb: number;
  audio_cache_files: number;
  downloads_count: number;
  downloads_total_mb: number;
  config_dir_path: string;
  cache_dir_path: string;
  app_version?: string;
  binary_sha256?: string;
  binary_size_mb?: number;
}

export interface WrappedTrackRank {
  track_id: number;
  title: string;
  artist: string;
  artwork_url: string | null;
  plays: number;
  minutes: number;
}

export interface WrappedArtistRank {
  artist: string;
  avatar_url: string | null;
  plays: number;
  minutes: number;
}

export interface WrappedSummary {
  listener_name: string;
  total_plays: number;
  total_minutes: number;
  unique_artists: number;
  top_genre: string;
  top_tracks: WrappedTrackRank[];
  top_artists: WrappedArtistRank[];
}

export interface VisionCandidate {
  track: ScTrack;
  total_score: number;
  text_score: number;
  artwork_score: number;
  duration_score: number;
  matched_reason: string;
}

export interface VisionSearchResult {
  ocr_lines: string[];
  extracted_queries: string[];
  detected_duration_sec: number | null;
  cropped_preview_base64: string | null;
  candidates: VisionCandidate[];
}

export interface FullStateSync {
  playback: PlaybackSnapshot;
  liked_ids: number[];
  downloaded_ids: number[];
  progress_map?: Record<string, number>;
  active_jobs: DownloadJob[];
  auth_user: ScUser | null;
  island_active: boolean;
}
