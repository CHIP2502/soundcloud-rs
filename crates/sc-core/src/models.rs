use serde::{Deserialize, Serialize};

pub const APP_VERSION: &str = "0.9.0-rc.3";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackProgressEntry {
    pub track_id: u64,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub updated_at: u64,
    pub completed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RemoteLikesPage {
    pub tracks: Vec<ScTrack>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScUser {
    pub id: u64,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub permalink: String,
    #[serde(default)]
    pub permalink_url: String,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub followers_count: u64,
    #[serde(default)]
    pub followings_count: u64,
    #[serde(default)]
    pub track_count: u64,
    #[serde(default)]
    pub likes_count: u64,
    #[serde(default)]
    pub verified: bool,
    pub city: Option<String>,
    pub country_code: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScTranscodingFormat {
    #[serde(default)]
    pub protocol: String,
    #[serde(default)]
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScTranscoding {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub preset: String,
    #[serde(default)]
    pub duration: u64,
    #[serde(default)]
    pub snipped: bool,
    #[serde(default)]
    pub format: ScTranscodingFormat,
    #[serde(default)]
    pub quality: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScMedia {
    #[serde(default)]
    pub transcodings: Vec<ScTranscoding>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScTrack {
    pub id: u64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub permalink_url: String,
    pub artwork_url: Option<String>,
    pub waveform_url: Option<String>,
    #[serde(default)]
    pub duration: u64,
    #[serde(default)]
    pub full_duration: Option<u64>,
    #[serde(default)]
    pub playback_count: Option<u64>,
    #[serde(default)]
    pub likes_count: Option<u64>,
    #[serde(default)]
    pub reposts_count: Option<u64>,
    #[serde(default)]
    pub comment_count: Option<u64>,
    pub genre: Option<String>,
    pub tag_list: Option<String>,
    pub created_at: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub downloadable: bool,
    #[serde(default)]
    pub has_downloads_left: bool,
    pub download_url: Option<String>,
    #[serde(default)]
    pub streamable: bool,
    pub policy: Option<String>,
    #[serde(default)]
    pub track_authorization: Option<String>,
    #[serde(default)]
    pub user: ScUser,
    pub media: Option<ScMedia>,
}

pub fn upgrade_sc_image_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.contains("default_avatar") {
        return Some(trimmed.to_string());
    }
    Some(
        trimmed
            .replace("-large.", "-t500x500.")
            .replace("-t300x300.", "-t500x500.")
            .replace("-badge.", "-t500x500.")
            .replace("-small.", "-t500x500."),
    )
}

impl ScTrack {
    pub fn effective_duration_ms(&self) -> u64 {
        self.full_duration.unwrap_or(self.duration).max(self.duration)
    }

    pub fn high_res_artwork(&self) -> Option<String> {
        if let Some(ref art) = self.artwork_url {
            if let Some(up) = upgrade_sc_image_url(art) {
                return Some(up);
            }
        }
        if let Some(ref av) = self.user.avatar_url {
            if !av.contains("default_avatar") {
                return upgrade_sc_image_url(av);
            }
        }
        self.user
            .avatar_url
            .as_deref()
            .and_then(upgrade_sc_image_url)
    }

    pub fn is_full_track(&self) -> bool {
        !self.title.is_empty() && self.media.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScPlaylist {
    pub id: u64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub permalink_url: String,
    pub artwork_url: Option<String>,
    #[serde(default)]
    pub duration: u64,
    #[serde(default)]
    pub track_count: u64,
    pub likes_count: Option<u64>,
    #[serde(default)]
    pub is_album: bool,
    pub description: Option<String>,
    pub created_at: Option<String>,
    #[serde(default)]
    pub user: ScUser,
    #[serde(default)]
    pub tracks: Vec<ScTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AccountPlaylistsBundle {
    pub created_playlists: Vec<ScPlaylist>,
    pub liked_playlists: Vec<ScPlaylist>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalPlaylist {
    pub id: String,
    pub title: String,
    pub description: String,
    pub created_at: String,
    pub tracks: Vec<ScTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScComment {
    pub id: u64,
    #[serde(default)]
    pub body: String,
    pub timestamp: Option<u64>,
    pub created_at: Option<String>,
    #[serde(default)]
    pub user: ScUser,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaveformBars {
    pub track_id: u64,
    pub samples: Vec<f32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum RepeatMode {
    #[default]
    Off,
    All,
    One,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackSnapshot {
    pub current_track: Option<ScTrack>,
    pub queue: Vec<ScTrack>,
    pub queue_index: usize,
    pub is_playing: bool,
    pub is_buffering: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume: f32,
    pub speed: f32,
    pub repeat_mode: RepeatMode,
    pub shuffle: bool,
    pub eq_gains_db: [f32; 10],
    #[serde(default = "default_true")]
    pub eq_enabled: bool,
    #[serde(default = "default_true")]
    pub eq_auto_headroom: bool,
    pub is_offline_file: bool,
    pub stream_quality_label: String,
    pub last_error: Option<String>,
    #[serde(default)]
    pub ab_loop_a_ms: Option<u64>,
    #[serde(default)]
    pub ab_loop_b_ms: Option<u64>,
    #[serde(default)]
    pub sleep_timer_remaining_sec: Option<u64>,
}

impl Default for PlaybackSnapshot {
    fn default() -> Self {
        Self {
            current_track: None,
            queue: Vec::new(),
            queue_index: 0,
            is_playing: false,
            is_buffering: false,
            position_ms: 0,
            duration_ms: 0,
            volume: 0.85,
            speed: 1.0,
            repeat_mode: RepeatMode::Off,
            shuffle: false,
            eq_gains_db: [0.0; 10],
            eq_enabled: true,
            eq_auto_headroom: true,
            is_offline_file: false,
            stream_quality_label: "READY".to_string(),
            last_error: None,
            ab_loop_a_ms: None,
            ab_loop_b_ms: None,
            sleep_timer_remaining_sec: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadedTrack {
    pub track: ScTrack,
    pub file_path: String,
    pub format: String,
    pub file_size_bytes: u64,
    pub downloaded_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Tagging,
    Completed,
    Failed(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadJob {
    pub track_id: u64,
    pub title: String,
    pub artist: String,
    pub artwork_url: Option<String>,
    pub progress_percent: u8,
    pub status: DownloadStatus,
    pub output_path: Option<String>,
}

fn default_true() -> bool {
    true
}

fn default_theme_preset() -> String {
    "obsidian".to_string()
}

fn default_track_view_mode() -> String {
    "wave".to_string()
}

fn default_filename_template() -> String {
    "{artist} - {title}".to_string()
}

fn default_volume() -> f32 {
    0.85
}

fn default_eq_gains() -> [f32; 10] {
    [0.0; 10]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomEqPreset {
    pub name: String,
    pub gains: [f32; 10],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default)]
    pub download_dir: String,
    #[serde(default = "default_filename_template")]
    pub filename_template: String,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    #[serde(default = "default_true")]
    pub autoplay_related: bool,
    #[serde(default = "default_true")]
    pub prefer_hq_stream: bool,
    #[serde(default = "default_true")]
    pub dynamic_island_enabled: bool,
    #[serde(default = "default_true")]
    pub discord_rpc_enabled: bool,
    #[serde(default = "default_true")]
    pub liquid_glass_enabled: bool,
    #[serde(default)]
    pub ultra_lite_mode: bool,
    #[serde(default = "default_theme_preset")]
    pub theme_preset: String,
    #[serde(default = "default_track_view_mode")]
    pub track_view_mode: String,
    #[serde(default = "default_true")]
    pub eq_enabled: bool,
    #[serde(default = "default_true")]
    pub eq_auto_headroom: bool,
    #[serde(default = "default_true")]
    pub resume_playback_progress: bool,
    #[serde(default = "default_true")]
    pub show_whats_new_on_update: bool,
    #[serde(default)]
    pub last_seen_version: String,
    #[serde(default)]
    pub saved_window_rect: Option<[i32; 4]>,
    #[serde(default)]
    pub saved_window_maximized: bool,
    #[serde(default)]
    pub saved_mini_pos: Option<[i32; 2]>,
    #[serde(default)]
    pub custom_eq_presets: Vec<CustomEqPreset>,
    #[serde(default)]
    pub oauth_token: Option<String>,
    #[serde(default)]
    pub auth_user: Option<ScUser>,
    #[serde(default)]
    pub cached_client_id: Option<String>,
    #[serde(default = "default_eq_gains")]
    pub eq_gains_db: [f32; 10],
    #[serde(default = "default_volume")]
    pub volume: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricWord {
    pub start_ms: u64,
    pub duration_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
    #[serde(default)]
    pub words: Vec<LyricWord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TrackLyrics {
    pub track_id: u64,
    pub synced: Vec<LyricLine>,
    pub plain: Option<String>,
    pub instrumental: bool,
    pub source: Option<String>,
    pub has_word_karaoke: bool,
    pub offset_ms: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackBookmark {
    pub id: String,
    pub time_ms: u64,
    #[serde(default)]
    pub end_time_ms: Option<u64>,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MadeForYouCard {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub subtitle: String,
    pub badge: String,
    pub accent_from: String,
    pub accent_to: String,
    pub artwork_url: Option<String>,
    pub seed_tracks: Vec<ScTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportPlaylistResult {
    pub playlist: LocalPlaylist,
    pub source_platform: String,
    pub matched_count: usize,
    pub total_seeds: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedTrackItem {
    pub track: ScTrack,
    pub is_repost: bool,
    pub reposter_name: Option<String>,
    pub activity_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemDiagnostics {
    pub process_ram_mb: f64,
    pub audio_cache_mb: f64,
    pub audio_cache_files: usize,
    pub downloads_count: usize,
    pub downloads_total_mb: f64,
    pub config_dir_path: String,
    pub cache_dir_path: String,
    #[serde(default)]
    pub app_version: String,
    #[serde(default)]
    pub binary_sha256: String,
    #[serde(default)]
    pub binary_size_mb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WrappedTrackRank {
    pub track_id: u64,
    pub title: String,
    pub artist: String,
    pub artwork_url: Option<String>,
    pub plays: u64,
    pub minutes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WrappedArtistRank {
    pub artist: String,
    pub avatar_url: Option<String>,
    pub plays: u64,
    pub minutes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WrappedSummary {
    pub listener_name: String,
    pub total_plays: u64,
    pub total_minutes: u64,
    pub unique_artists: usize,
    pub top_genre: String,
    pub top_tracks: Vec<WrappedTrackRank>,
    pub top_artists: Vec<WrappedArtistRank>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtworkHashEntry {
    pub track: ScTrack,
    pub dhash: u64,
    pub avg_rgb: [u8; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VisionSearchRequest {
    pub image_base64: String,
    pub target_duration_sec: Option<u32>,
    pub tolerance_sec: Option<u32>,
    pub manual_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisionCandidate {
    pub track: ScTrack,
    pub total_score: f32,
    pub text_score: f32,
    pub artwork_score: f32,
    pub duration_score: f32,
    pub matched_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VisionSearchResult {
    pub ocr_lines: Vec<String>,
    pub extracted_queries: Vec<String>,
    pub detected_duration_sec: Option<u32>,
    pub cropped_preview_base64: Option<String>,
    pub candidates: Vec<VisionCandidate>,
}
