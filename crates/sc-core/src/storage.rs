use crate::models::{
    AppSettings, ArtworkHashEntry, DownloadedTrack, LocalPlaylist, ScTrack, ScUser,
    SystemDiagnostics, TrackBookmark, TrackProgressEntry, WrappedArtistRank, WrappedSummary,
    WrappedTrackRank, APP_VERSION,
};
use anyhow::{Context, Result};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct PersistedLibrary {
    #[serde(default)]
    pub liked_tracks: Vec<ScTrack>,
    #[serde(default)]
    pub reposted_track_ids: Vec<u64>,
    #[serde(default)]
    pub followed_user_ids: Vec<u64>,
    #[serde(default)]
    pub local_playlists: Vec<LocalPlaylist>,
    #[serde(default)]
    pub history: Vec<ScTrack>,
    #[serde(default)]
    pub downloads: HashMap<u64, DownloadedTrack>,
    #[serde(default)]
    pub artwork_hashes: HashMap<u64, ArtworkHashEntry>,
    #[serde(default)]
    pub track_bookmarks: HashMap<u64, Vec<TrackBookmark>>,
    #[serde(default)]
    pub lyrics_offsets: HashMap<u64, i32>,
    #[serde(default)]
    pub play_counts: HashMap<u64, u64>,
    #[serde(default)]
    pub playback_progress: Vec<TrackProgressEntry>,
}

pub struct StorageManager {
    base_dir: PathBuf,
    cache_audio_dir: PathBuf,
    settings: RwLock<AppSettings>,
    library: RwLock<PersistedLibrary>,
    removed_history_ids: RwLock<std::collections::HashSet<u64>>,
    vault_has_token: AtomicBool,
}

impl StorageManager {
    pub fn new() -> Result<Self> {
        let base_dir = dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("soundcloud-rs");
        let cache_audio_dir = base_dir.join("audio_cache");
        fs::create_dir_all(&base_dir).context("Failed to create app data directory")?;
        fs::create_dir_all(&cache_audio_dir).context("Failed to create audio cache directory")?;

        let default_download_dir = dirs::audio_dir()
            .or_else(dirs::download_dir)
            .unwrap_or_else(|| base_dir.join("Downloads"))
            .join("SoundCloud-RS");
        let _ = fs::create_dir_all(&default_download_dir);

        let settings_path = base_dir.join("settings.json");
        let mut settings: AppSettings = if settings_path.exists() {
            fs::read_to_string(&settings_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_else(|| Self::default_settings(&default_download_dir))
        } else {
            Self::default_settings(&default_download_dir)
        };

        if settings.download_dir.trim().is_empty()
            || settings.download_dir.contains('\0')
            || settings.download_dir.starts_with(r"\\.\")
        {
            settings.download_dir = default_download_dir.to_string_lossy().to_string();
        }
        if !matches!(
            settings.track_view_mode.as_str(),
            "list" | "grid" | "wave"
        ) {
            settings.track_view_mode = "wave".to_string();
        }
        if !settings.volume.is_finite() {
            settings.volume = 0.85;
        } else {
            settings.volume = settings.volume.clamp(0.0, 1.5);
        }
        settings.eq_gains_db = crate::eq::SharedEqParams::sanitize_gains(settings.eq_gains_db);

        // Load OAuth token from Windows Credential Locker if stored there
        let mut vault_loaded = false;
        if let Some(vault_token) = Self::load_token_from_credential_vault() {
            if !vault_token.is_empty() {
                settings.oauth_token = Some(vault_token);
                vault_loaded = true;
            }
        }

        let library_path = base_dir.join("library.json");
        let mut library: PersistedLibrary = if library_path.exists() {
            fs::read_to_string(&library_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        } else {
            PersistedLibrary::default()
        };

        // Prune downloaded entries whose files were removed manually on disk
        library
            .downloads
            .retain(|_, dl| Path::new(&dl.file_path).exists());

        Ok(Self {
            base_dir,
            cache_audio_dir,
            settings: RwLock::new(settings),
            library: RwLock::new(library),
            removed_history_ids: RwLock::new(std::collections::HashSet::new()),
            vault_has_token: AtomicBool::new(vault_loaded),
        })
    }

    fn default_settings(download_dir: &Path) -> AppSettings {
        AppSettings {
            download_dir: download_dir.to_string_lossy().to_string(),
            filename_template: "{artist} - {title}".to_string(),
            close_to_tray: true,
            autoplay_related: true,
            prefer_hq_stream: true,
            dynamic_island_enabled: true,
            discord_rpc_enabled: true,
            liquid_glass_enabled: true,
            ultra_lite_mode: false,
            theme_preset: "obsidian".to_string(),
            track_view_mode: "wave".to_string(),
            eq_enabled: true,
            eq_auto_headroom: true,
            resume_playback_progress: true,
            show_whats_new_on_update: true,
            last_seen_version: String::new(),
            saved_window_rect: None,
            saved_window_maximized: false,
            saved_mini_pos: None,
            custom_eq_presets: Vec::new(),
            oauth_token: None,
            auth_user: None,
            cached_client_id: None,
            eq_gains_db: [0.0; 10],
            volume: 0.85,
        }
    }

    pub fn base_dir(&self) -> &Path {
        &self.base_dir
    }

    pub fn set_auth_session(&self, token: Option<String>, user: Option<ScUser>) {
        let mut s = self.settings.write();
        if let Some(tok) = token {
            let clean = tok.trim().trim_start_matches("OAuth ").trim().to_string();
            if clean.is_empty() {
                s.oauth_token = None;
                s.auth_user = None;
                Self::clear_token_in_credential_vault();
                self.vault_has_token.store(false, Ordering::Relaxed);
            } else {
                let saved_in_vault = Self::save_token_to_credential_vault(&clean);
                self.vault_has_token
                    .store(saved_in_vault, Ordering::Relaxed);
                s.oauth_token = Some(clean);
                s.auth_user = user;
            }
        } else {
            s.oauth_token = None;
            s.auth_user = None;
            Self::clear_token_in_credential_vault();
            self.vault_has_token.store(false, Ordering::Relaxed);
        }
        drop(s);
        let _ = self.persist_settings();
    }

    pub fn merge_remote_likes(&self, remote_tracks: Vec<ScTrack>) {
        if remote_tracks.is_empty() {
            return;
        }
        let mut lib = self.library.write();
        let existing_ids: std::collections::HashSet<u64> =
            lib.liked_tracks.iter().map(|t| t.id).collect();
        for tr in remote_tracks {
            if tr.is_full_track() && !existing_ids.contains(&tr.id) {
                lib.liked_tracks.push(tr);
            }
        }
        drop(lib);
        let _ = self.persist_library();
    }

    pub fn cache_audio_dir(&self) -> &Path {
        &self.cache_audio_dir
    }

    pub fn get_settings(&self) -> AppSettings {
        self.settings.read().clone()
    }

    /// Redacts secret `oauth_token` before returning settings over RPC to the WebView UI.
    pub fn get_public_settings(&self) -> AppSettings {
        let mut s = self.settings.read().clone();
        s.oauth_token = None;
        s
    }

    pub fn update_settings(&self, mut next: AppSettings) -> Result<AppSettings> {
        {
            let current = self.settings.read();
            if next.download_dir.trim().is_empty()
                || next.download_dir.contains('\0')
                || next.download_dir.starts_with(r"\\.\")
            {
                next.download_dir = current.download_dir.clone();
            }
            if next.filename_template.trim().is_empty() {
                next.filename_template = "{artist} - {title}".to_string();
            }
            if !matches!(next.track_view_mode.as_str(), "list" | "grid" | "wave") {
                next.track_view_mode = current.track_view_mode.clone();
            }
            // Preserve live audio engine state, window geometry & authentication session
            next.volume = current.volume;
            next.eq_gains_db = current.eq_gains_db;
            next.eq_enabled = current.eq_enabled;
            next.eq_auto_headroom = current.eq_auto_headroom;
            if next.saved_window_rect.is_none() {
                next.saved_window_rect = current.saved_window_rect;
                next.saved_window_maximized = current.saved_window_maximized;
            }
            if next.saved_mini_pos.is_none() {
                next.saved_mini_pos = current.saved_mini_pos;
            }
            if next.last_seen_version.is_empty() {
                next.last_seen_version = current.last_seen_version.clone();
            }
            if next.oauth_token.is_none() {
                next.oauth_token = current.oauth_token.clone();
            }
            if next.auth_user.is_none() {
                next.auth_user = current.auth_user.clone();
            }
            if next.cached_client_id.is_none() {
                next.cached_client_id = current.cached_client_id.clone();
            }
        }
        let _ = fs::create_dir_all(&next.download_dir);
        *self.settings.write() = next;
        self.persist_settings()?;
        Ok(self.get_public_settings())
    }

    pub fn patch_whats_new_prefs(
        &self,
        show_on_update: Option<bool>,
        seen_version: Option<&str>,
    ) -> Result<AppSettings> {
        {
            let mut s = self.settings.write();
            if let Some(flag) = show_on_update {
                s.show_whats_new_on_update = flag;
            }
            if let Some(ver) = seen_version.map(str::trim).filter(|v| !v.is_empty()) {
                s.last_seen_version = ver.to_string();
            }
        }
        self.persist_settings()?;
        Ok(self.get_public_settings())
    }

    pub fn save_main_window_geometry(&self, rect: Option<[i32; 4]>, maximized: bool) {
        {
            let mut s = self.settings.write();
            if let Some(r) = rect {
                if r[2] >= 620 && r[3] >= 400 && r[2] <= 7680 && r[3] <= 4320 {
                    s.saved_window_rect = Some(r);
                }
            }
            s.saved_window_maximized = maximized;
        }
        let _ = self.persist_settings();
    }

    pub fn save_mini_window_pos(&self, pos: [i32; 2]) {
        self.settings.write().saved_mini_pos = Some(pos);
        let _ = self.persist_settings();
    }

    /// Bounded 200-entry MRU YouTube-style mid-track progress recorder.
    pub fn record_track_progress(
        &self,
        track_id: u64,
        position_ms: u64,
        duration_ms: u64,
        force_complete: bool,
    ) {
        if track_id == 0 || duration_ms < 15_000 {
            return;
        }
        if !self.settings.read().resume_playback_progress {
            return;
        }
        let completed = force_complete
            || position_ms >= duration_ms.saturating_sub(5_000)
            || (position_ms as f64 / duration_ms as f64) >= 0.97;
        if !completed && position_ms < 5_000 {
            return;
        }
        let stored_pos = if completed {
            0
        } else {
            position_ms.min(duration_ms)
        };
        let now_ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let mut dirty = false;
        {
            let mut lib = self.library.write();
            if let Some(idx) = lib
                .playback_progress
                .iter()
                .position(|e| e.track_id == track_id)
            {
                let prev = lib.playback_progress[idx];
                if prev.completed != completed
                    || prev.position_ms.abs_diff(stored_pos) >= 3_500
                    || force_complete
                {
                    lib.playback_progress.remove(idx);
                    lib.playback_progress.insert(
                        0,
                        TrackProgressEntry {
                            track_id,
                            position_ms: stored_pos,
                            duration_ms,
                            updated_at: now_ts,
                            completed,
                        },
                    );
                    dirty = true;
                }
            } else {
                lib.playback_progress.insert(
                    0,
                    TrackProgressEntry {
                        track_id,
                        position_ms: stored_pos,
                        duration_ms,
                        updated_at: now_ts,
                        completed,
                    },
                );
                if lib.playback_progress.len() > 200 {
                    lib.playback_progress.truncate(200);
                }
                dirty = true;
            }
        }
        if dirty {
            let _ = self.persist_library();
        }
    }

    pub fn get_resume_position_ms(&self, track_id: u64) -> Option<u64> {
        if !self.settings.read().resume_playback_progress {
            return None;
        }
        let lib = self.library.read();
        let entry = lib
            .playback_progress
            .iter()
            .find(|e| e.track_id == track_id)?;
        if entry.completed || entry.position_ms < 5_000 {
            None
        } else {
            Some(entry.position_ms)
        }
    }

    pub fn remove_track_progress(&self, track_id: u64) {
        let mut removed = false;
        {
            let mut lib = self.library.write();
            let before = lib.playback_progress.len();
            lib.playback_progress.retain(|e| e.track_id != track_id);
            if lib.playback_progress.len() != before {
                removed = true;
            }
        }
        if removed {
            let _ = self.persist_library();
        }
    }

    pub fn get_progress_percent_map(&self) -> HashMap<u64, u8> {
        let mut out = HashMap::new();
        if !self.settings.read().resume_playback_progress {
            return out;
        }
        let lib = self.library.read();
        for e in &lib.playback_progress {
            if e.completed {
                out.insert(e.track_id, 100);
            } else if e.duration_ms > 0 && e.position_ms >= 5_000 {
                let pct = ((e.position_ms * 100) / e.duration_ms).clamp(1, 99) as u8;
                out.insert(e.track_id, pct);
            }
        }
        out
    }

    pub fn patch_ui_prefs(
        &self,
        theme_preset: Option<&str>,
        track_view_mode: Option<&str>,
    ) -> Result<AppSettings> {
        {
            let mut s = self.settings.write();
            if let Some(th) = theme_preset.map(str::trim).filter(|t| !t.is_empty()) {
                s.theme_preset = th.to_string();
            }
            if let Some(vm) = track_view_mode.map(str::trim) {
                if matches!(vm, "list" | "grid" | "wave") {
                    s.track_view_mode = vm.to_string();
                }
            }
        }
        self.persist_settings()?;
        Ok(self.get_public_settings())
    }

    pub fn set_cached_client_id(&self, client_id: String) {
        self.settings.write().cached_client_id = Some(client_id);
        let _ = self.persist_settings();
    }

    pub fn set_volume_and_eq_in_memory(&self, volume: f32, eq_gains_db: [f32; 10]) {
        let mut s = self.settings.write();
        if volume.is_finite() {
            s.volume = volume.clamp(0.0, 1.5);
        }
        s.eq_gains_db = crate::eq::SharedEqParams::sanitize_gains(eq_gains_db);
    }

    pub fn set_eq_config_in_memory(&self, enabled: bool, auto_headroom: bool) {
        let mut s = self.settings.write();
        s.eq_enabled = enabled;
        s.eq_auto_headroom = auto_headroom;
    }

    pub fn flush_settings(&self) {
        let _ = self.persist_settings();
    }

    fn persist_settings(&self) -> Result<()> {
        let mut snapshot = self.settings.read().clone();
        if self.vault_has_token.load(Ordering::Relaxed) {
            snapshot.oauth_token = None;
        }
        Self::atomic_write_json(&self.base_dir.join("settings.json"), &snapshot)
    }

    fn persist_library(&self) -> Result<()> {
        let snapshot = self.library.read().clone();
        Self::atomic_write_json(&self.base_dir.join("library.json"), &snapshot)
    }

    fn atomic_write_json<T: Serialize>(target: &Path, value: &T) -> Result<()> {
        let tmp = target.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(value)?;
        fs::write(&tmp, bytes)?;
        fs::rename(&tmp, target)?;
        Ok(())
    }

    pub fn get_liked_tracks(&self) -> Vec<ScTrack> {
        self.library.read().liked_tracks.clone()
    }

    pub fn is_liked(&self, track_id: u64) -> bool {
        self.library
            .read()
            .liked_tracks
            .iter()
            .any(|t| t.id == track_id)
    }

    pub fn toggle_like(&self, track: ScTrack) -> bool {
        let mut lib = self.library.write();
        let now_liked = if let Some(pos) = lib.liked_tracks.iter().position(|t| t.id == track.id) {
            lib.liked_tracks.remove(pos);
            false
        } else {
            lib.liked_tracks.insert(0, track);
            true
        };
        drop(lib);
        let _ = self.persist_library();
        now_liked
    }

    pub fn toggle_repost_local(&self, track_id: u64) -> bool {
        let mut lib = self.library.write();
        let state = if let Some(pos) = lib.reposted_track_ids.iter().position(|&id| id == track_id)
        {
            lib.reposted_track_ids.remove(pos);
            false
        } else {
            lib.reposted_track_ids.push(track_id);
            true
        };
        drop(lib);
        let _ = self.persist_library();
        state
    }

    pub fn toggle_follow_local(&self, user_id: u64) -> bool {
        let mut lib = self.library.write();
        let state = if let Some(pos) = lib.followed_user_ids.iter().position(|&id| id == user_id) {
            lib.followed_user_ids.remove(pos);
            false
        } else {
            lib.followed_user_ids.push(user_id);
            true
        };
        drop(lib);
        let _ = self.persist_library();
        state
    }

    pub fn is_following_user(&self, user_id: u64) -> bool {
        self.library.read().followed_user_ids.contains(&user_id)
    }

    pub fn push_history(&self, track: ScTrack) {
        self.removed_history_ids.write().remove(&track.id);
        let mut lib = self.library.write();
        let cnt = lib.play_counts.entry(track.id).or_insert(0);
        *cnt = cnt.saturating_add(1);
        lib.history.retain(|t| t.id != track.id);
        lib.history.insert(0, track);
        if lib.history.len() > 150 {
            lib.history.truncate(150);
        }
        drop(lib);
        let _ = self.persist_library();
    }

    pub fn remove_history_track(&self, track_id: u64) -> Vec<ScTrack> {
        self.removed_history_ids.write().insert(track_id);
        let out = {
            let mut lib = self.library.write();
            lib.history.retain(|t| t.id != track_id);
            lib.history.clone()
        };
        let _ = self.persist_library();
        out
    }

    pub fn merge_remote_history(&self, remote_tracks: Vec<ScTrack>) -> Vec<ScTrack> {
        if remote_tracks.is_empty() {
            return self.get_history();
        }
        let blocked = self.removed_history_ids.read().clone();
        let mut dirty = false;
        let out = {
            let mut lib = self.library.write();
            let existing: std::collections::HashSet<u64> =
                lib.history.iter().map(|t| t.id).collect();
            for tr in remote_tracks {
                if tr.id > 0
                    && !tr.title.is_empty()
                    && !blocked.contains(&tr.id)
                    && !existing.contains(&tr.id)
                    && lib.history.len() < 150
                {
                    lib.history.push(tr);
                    dirty = true;
                }
            }
            lib.history.clone()
        };
        if dirty {
            let _ = self.persist_library();
        }
        out
    }

    pub fn get_history(&self) -> Vec<ScTrack> {
        self.library.read().history.clone()
    }

    pub fn get_local_playlists(&self) -> Vec<LocalPlaylist> {
        self.library.read().local_playlists.clone()
    }

    pub fn create_local_playlist(&self, title: String, description: String) -> LocalPlaylist {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let pl = LocalPlaylist {
            id: format!("pl_{ts}"),
            title,
            description,
            created_at: format!("{ts}"),
            tracks: Vec::new(),
        };
        self.library.write().local_playlists.insert(0, pl.clone());
        let _ = self.persist_library();
        pl
    }

    pub fn delete_local_playlist(&self, playlist_id: &str) {
        self.library
            .write()
            .local_playlists
            .retain(|p| p.id != playlist_id);
        let _ = self.persist_library();
    }

    pub fn add_track_to_playlist(&self, playlist_id: &str, track: ScTrack) -> Option<LocalPlaylist> {
        let mut lib = self.library.write();
        let updated = if let Some(pl) = lib
            .local_playlists
            .iter_mut()
            .find(|p| p.id == playlist_id)
        {
            if !pl.tracks.iter().any(|t| t.id == track.id) {
                pl.tracks.push(track);
            }
            Some(pl.clone())
        } else {
            None
        };
        drop(lib);
        let _ = self.persist_library();
        updated
    }

    pub fn remove_track_from_playlist(
        &self,
        playlist_id: &str,
        track_id: u64,
    ) -> Option<LocalPlaylist> {
        let mut lib = self.library.write();
        let updated = if let Some(pl) = lib
            .local_playlists
            .iter_mut()
            .find(|p| p.id == playlist_id)
        {
            pl.tracks.retain(|t| t.id != track_id);
            Some(pl.clone())
        } else {
            None
        };
        drop(lib);
        let _ = self.persist_library();
        updated
    }

    pub fn register_download(&self, dl: DownloadedTrack) {
        self.library.write().downloads.insert(dl.track.id, dl);
        let _ = self.persist_library();
    }

    pub fn remove_download(&self, track_id: u64, delete_file: bool) {
        let removed = self.library.write().downloads.remove(&track_id);
        if delete_file {
            if let Some(dl) = removed {
                let _ = fs::remove_file(&dl.file_path);
            }
        }
        let _ = self.persist_library();
    }

    pub fn get_downloaded_file(&self, track_id: u64) -> Option<PathBuf> {
        let lib = self.library.read();
        let dl = lib.downloads.get(&track_id)?;
        let path = PathBuf::from(&dl.file_path);
        if path.exists() {
            Some(path)
        } else {
            None
        }
    }

    pub fn list_downloads(&self) -> Vec<DownloadedTrack> {
        let mut list: Vec<DownloadedTrack> =
            self.library.read().downloads.values().cloned().collect();
        list.sort_by(|a, b| b.downloaded_at.cmp(&a.downloaded_at));
        list
    }

    pub fn store_artwork_hash(&self, entry: ArtworkHashEntry) {
        let mut lib = self.library.write();
        if lib.artwork_hashes.len() > 2500 {
            if let Some(&first_key) = lib.artwork_hashes.keys().next() {
                lib.artwork_hashes.remove(&first_key);
            }
        }
        lib.artwork_hashes.insert(entry.track.id, entry);
        drop(lib);
        let _ = self.persist_library();
    }

    pub fn get_artwork_hashes(&self) -> Vec<ArtworkHashEntry> {
        self.library
            .read()
            .artwork_hashes
            .values()
            .cloned()
            .collect()
    }

    pub fn get_system_diagnostics(&self) -> SystemDiagnostics {
        let mut cache_bytes: u64 = 0;
        let mut cache_files: usize = 0;
        if let Ok(rd) = fs::read_dir(&self.cache_audio_dir) {
            for e in rd.flatten() {
                if let Ok(meta) = e.metadata() {
                    if meta.is_file() {
                        cache_files += 1;
                        cache_bytes = cache_bytes.saturating_add(meta.len());
                    }
                }
            }
        }
        let lib = self.library.read();
        let downloads_count = lib.downloads.len();
        let downloads_bytes: u64 = lib.downloads.values().map(|d| d.file_size_bytes).sum();
        drop(lib);

        let (binary_sha256, binary_bytes) = cached_current_exe_sha256();

        SystemDiagnostics {
            process_ram_mb: query_current_process_working_set_mb(),
            audio_cache_mb: (cache_bytes as f64) / (1024.0 * 1024.0),
            audio_cache_files: cache_files,
            downloads_count,
            downloads_total_mb: (downloads_bytes as f64) / (1024.0 * 1024.0),
            config_dir_path: self.base_dir.to_string_lossy().to_string(),
            cache_dir_path: self.cache_audio_dir.to_string_lossy().to_string(),
            app_version: APP_VERSION.to_string(),
            binary_sha256,
            binary_size_mb: (binary_bytes as f64) / (1024.0 * 1024.0),
        }
    }

    pub fn clear_audio_cache(&self) -> usize {
        let mut removed = 0usize;
        if let Ok(rd) = fs::read_dir(&self.cache_audio_dir) {
            for e in rd.flatten() {
                if fs::remove_file(e.path()).is_ok() {
                    removed += 1;
                }
            }
        }
        removed
    }

    pub fn save_wrapped_png_base64(&self, png_base64: &str) -> Result<PathBuf> {
        use anyhow::bail;
        use base64::Engine;
        if png_base64.len() > 20 * 1024 * 1024 {
            bail!("Dữ liệu ảnh Wrapped vượt quá giới hạn an toàn (20 MB)");
        }
        let clean = png_base64
            .trim()
            .strip_prefix("data:image/png;base64,")
            .unwrap_or_else(|| png_base64.trim());
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(clean)
            .context("Không thể giải mã dữ liệu ảnh PNG Wrapped")?;
        if bytes.len() < 24
            || bytes.len() > 15 * 1024 * 1024
            || !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
        {
            bail!("Dữ liệu xuất ra không phải định dạng ảnh PNG hợp lệ");
        }
        let dir = PathBuf::from(self.settings.read().download_dir.clone());
        let _ = fs::create_dir_all(&dir);
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let out_path = dir.join(format!("SoundCloud-RS-Wrapped-{ts}.png"));
        fs::write(&out_path, bytes).context("Không thể ghi tệp PNG Wrapped ra đĩa")?;
        Ok(out_path)
    }

    pub fn get_wrapped_summary(&self) -> WrappedSummary {
        let settings = self.settings.read();
        let listener_name = settings
            .auth_user
            .as_ref()
            .map(|u| u.username.clone())
            .unwrap_or_else(|| "SoundCloud RS Listener".to_string());
        drop(settings);

        let lib = self.library.read();
        let mut seen = std::collections::HashSet::new();
        let mut pool: Vec<(ScTrack, u64)> = Vec::new();

        for tr in lib.history.iter().chain(lib.liked_tracks.iter()) {
            if tr.id > 0 && seen.insert(tr.id) {
                let plays = lib.play_counts.get(&tr.id).copied().unwrap_or(1).max(1);
                pool.push((tr.clone(), plays));
            }
        }
        drop(lib);

        let mut total_plays: u64 = 0;
        let mut total_ms: u64 = 0;
        let mut artist_map: HashMap<String, (Option<String>, u64, u64)> = HashMap::new();
        let mut genre_counts: HashMap<String, u64> = HashMap::new();

        for (tr, plays) in &pool {
            total_plays = total_plays.saturating_add(*plays);
            let dur_ms = tr.effective_duration_ms().max(120_000);
            let listened_ms = dur_ms.saturating_mul(*plays);
            total_ms = total_ms.saturating_add(listened_ms);

            let artist_name = if tr.user.username.trim().is_empty() {
                "SoundCloud Creator".to_string()
            } else {
                tr.user.username.trim().to_string()
            };
            let entry = artist_map
                .entry(artist_name)
                .or_insert_with(|| (tr.high_res_artwork(), 0, 0));
            entry.1 = entry.1.saturating_add(*plays);
            entry.2 = entry.2.saturating_add(listened_ms);

            if let Some(ref g) = tr.genre {
                let clean_g = g.trim();
                if !clean_g.is_empty() {
                    *genre_counts.entry(clean_g.to_string()).or_insert(0) += *plays;
                }
            }
        }

        let unique_artists = artist_map.len();
        let top_genre = genre_counts
            .into_iter()
            .max_by_key(|(_, c)| *c)
            .map(|(g, _)| g)
            .unwrap_or_else(|| "Electronic & Remix".to_string());

        pool.sort_by(|a, b| b.1.cmp(&a.1));
        let top_tracks: Vec<WrappedTrackRank> = pool
            .into_iter()
            .take(5)
            .map(|(tr, plays)| WrappedTrackRank {
                track_id: tr.id,
                title: tr.title.clone(),
                artist: tr.user.username.clone(),
                artwork_url: tr.high_res_artwork(),
                plays,
                minutes: (tr.effective_duration_ms().saturating_mul(plays) / 60_000).max(1),
            })
            .collect();

        let mut artists_vec: Vec<WrappedArtistRank> = artist_map
            .into_iter()
            .map(|(artist, (avatar_url, plays, ms))| WrappedArtistRank {
                artist,
                avatar_url,
                plays,
                minutes: (ms / 60_000).max(1),
            })
            .collect();
        artists_vec.sort_by(|a, b| b.plays.cmp(&a.plays).then_with(|| b.minutes.cmp(&a.minutes)));
        artists_vec.truncate(5);

        WrappedSummary {
            listener_name,
            total_plays,
            total_minutes: total_ms / 60_000,
            unique_artists,
            top_genre,
            top_tracks,
            top_artists: artists_vec,
        }
    }

    pub fn get_lyrics_offset(&self, track_id: u64) -> i32 {
        self.library
            .read()
            .lyrics_offsets
            .get(&track_id)
            .copied()
            .unwrap_or(0)
    }

    pub fn set_lyrics_offset(&self, track_id: u64, offset_ms: i32) {
        {
            let mut lib = self.library.write();
            if offset_ms == 0 {
                lib.lyrics_offsets.remove(&track_id);
            } else {
                lib.lyrics_offsets.insert(track_id, offset_ms);
            }
        }
        let _ = self.persist_library();
    }

    pub fn get_track_bookmarks(&self, track_id: u64) -> Vec<TrackBookmark> {
        let mut items = self
            .library
            .read()
            .track_bookmarks
            .get(&track_id)
            .cloned()
            .unwrap_or_default();
        items.sort_by_key(|b| b.time_ms);
        items
    }

    pub fn add_track_bookmark(
        &self,
        track_id: u64,
        time_ms: u64,
        end_time_ms: Option<u64>,
        label: &str,
    ) -> Vec<TrackBookmark> {
        let clean_label: String = label
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(80)
            .collect();
        let final_label = if clean_label.is_empty() {
            "Mốc đánh dấu".to_string()
        } else {
            clean_label
        };
        let norm_end = end_time_ms.filter(|&e| e > time_ms + 800);
        let stamp_id = format!(
            "bm-{}-{}",
            track_id,
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );
        let out = {
            let mut lib = self.library.write();
            let list = lib.track_bookmarks.entry(track_id).or_default();
            if list.len() >= 64 {
                list.remove(0);
            }
            list.push(TrackBookmark {
                id: stamp_id,
                time_ms,
                end_time_ms: norm_end,
                label: final_label,
            });
            list.sort_by_key(|b| b.time_ms);
            list.clone()
        };
        let _ = self.persist_library();
        out
    }

    pub fn remove_track_bookmark(&self, track_id: u64, bookmark_id: &str) -> Vec<TrackBookmark> {
        let out = {
            let mut lib = self.library.write();
            if let Some(list) = lib.track_bookmarks.get_mut(&track_id) {
                list.retain(|b| b.id != bookmark_id);
                list.clone()
            } else {
                Vec::new()
            }
        };
        let _ = self.persist_library();
        out
    }

    /// Parses bulk pasted DJ tracklist lines like `00:00 Intro` or `[03:15 - 05:40] Drop`
    pub fn import_tracklist_bookmarks(&self, track_id: u64, raw_text: &str) -> Vec<TrackBookmark> {
        let mut parsed_items = Vec::new();
        for (idx, line) in raw_text.lines().take(100).enumerate() {
            if let Some((start_ms, end_ms, label)) = parse_tracklist_bookmark_line(line) {
                parsed_items.push(TrackBookmark {
                    id: format!("bm-{track_id}-paste-{idx}-{start_ms}"),
                    time_ms: start_ms,
                    end_time_ms: end_ms,
                    label,
                });
                if parsed_items.len() >= 64 {
                    break;
                }
            }
        }
        if parsed_items.is_empty() {
            return self.get_track_bookmarks(track_id);
        }
        let out = {
            let mut lib = self.library.write();
            let list = lib.track_bookmarks.entry(track_id).or_default();
            for item in parsed_items {
                if !list.iter().any(|e| e.time_ms.abs_diff(item.time_ms) < 900) && list.len() < 64 {
                    list.push(item);
                }
            }
            list.sort_by_key(|b| b.time_ms);
            list.clone()
        };
        let _ = self.persist_library();
        out
    }

    #[cfg(windows)]
    fn save_token_to_credential_vault(token: &str) -> bool {
        use windows::core::HSTRING;
        use windows::Security::Credentials::{PasswordCredential, PasswordVault};
        if let Ok(vault) = PasswordVault::new() {
            let res = HSTRING::from("SoundCloudRS");
            let user = HSTRING::from("oauth_token");
            let pass = HSTRING::from(token);
            if let Ok(cred) = PasswordCredential::CreatePasswordCredential(&res, &user, &pass) {
                return vault.Add(&cred).is_ok();
            }
        }
        false
    }

    #[cfg(not(windows))]
    fn save_token_to_credential_vault(_token: &str) -> bool {
        false
    }

    #[cfg(windows)]
    fn load_token_from_credential_vault() -> Option<String> {
        use windows::core::HSTRING;
        use windows::Security::Credentials::PasswordVault;
        let vault = PasswordVault::new().ok()?;
        let res = HSTRING::from("SoundCloudRS");
        let user = HSTRING::from("oauth_token");
        let cred = vault.Retrieve(&res, &user).ok()?;
        cred.RetrievePassword().ok()?;
        let pw = cred.Password().ok()?.to_string_lossy();
        if pw.is_empty() {
            None
        } else {
            Some(pw)
        }
    }

    #[cfg(not(windows))]
    fn load_token_from_credential_vault() -> Option<String> {
        None
    }

    #[cfg(windows)]
    fn clear_token_in_credential_vault() {
        use windows::core::HSTRING;
        use windows::Security::Credentials::PasswordVault;
        if let Ok(vault) = PasswordVault::new() {
            let res = HSTRING::from("SoundCloudRS");
            let user = HSTRING::from("oauth_token");
            if let Ok(cred) = vault.Retrieve(&res, &user) {
                let _ = vault.Remove(&cred);
            }
        }
    }

    #[cfg(not(windows))]
    fn clear_token_in_credential_vault() {}
}

fn parse_clock_to_ms(token: &str) -> Option<u64> {
    let clean = token.trim().trim_matches(|c| matches!(c, '[' | ']' | '(' | ')' | '-'));
    let parts: Vec<&str> = clean.split(':').collect();
    match parts.as_slice() {
        [m, s] => {
            let mins: u64 = m.trim().parse().ok()?;
            let secs: u64 = s.trim().parse().ok()?;
            if secs >= 60 {
                return None;
            }
            Some((mins * 60 + secs) * 1000)
        }
        [h, m, s] => {
            let hrs: u64 = h.trim().parse().ok()?;
            let mins: u64 = m.trim().parse().ok()?;
            let secs: u64 = s.trim().parse().ok()?;
            if mins >= 60 || secs >= 60 {
                return None;
            }
            Some((hrs * 3600 + mins * 60 + secs) * 1000)
        }
        _ => None,
    }
}

fn parse_tracklist_bookmark_line(raw: &str) -> Option<(u64, Option<u64>, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Case 1: Bracketed range or timestamp at start, e.g. `[01:15 - 02:30] Drop` or `01:15 Intro`
    let mut tokens = trimmed.split_whitespace();
    let first = tokens.next()?;
    if let Some(start_ms) = parse_clock_to_ms(first) {
        let rest_vec: Vec<&str> = tokens.collect();
        if rest_vec.len() >= 2 && matches!(rest_vec[0], "-" | "–" | "—" | "->") {
            if let Some(end_ms) = parse_clock_to_ms(rest_vec[1]) {
                let label = rest_vec[2..].join(" ").trim_matches(|c| matches!(c, '-' | '–' | ' ')).to_string();
                return Some((
                    start_ms.min(end_ms),
                    (end_ms.abs_diff(start_ms) >= 1000).then_some(start_ms.max(end_ms)),
                    if label.is_empty() { "Đoạn lặp".into() } else { label },
                ));
            }
        }
        let label = rest_vec
            .join(" ")
            .trim_start_matches(|c| matches!(c, '-' | '–' | '—' | ':' | ']' | ')'))
            .trim()
            .to_string();
        return Some((
            start_ms,
            None,
            if label.is_empty() {
                "Mốc nhạc".into()
            } else {
                label
            },
        ));
    }

    // Case 2: Trailing timestamp, e.g. `Intro - 00:45`
    let all_toks: Vec<&str> = trimmed.split_whitespace().collect();
    if let Some(&last) = all_toks.last() {
        if let Some(start_ms) = parse_clock_to_ms(last) {
            let label = all_toks[..all_toks.len() - 1]
                .join(" ")
                .trim_end_matches(|c| matches!(c, '-' | '–' | '—' | ':'))
                .trim()
                .to_string();
            return Some((
                start_ms,
                None,
                if label.is_empty() {
                    "Mốc nhạc".into()
                } else {
                    label
                },
            ));
        }
    }

    None
}

#[cfg(windows)]
fn query_current_process_working_set_mb() -> f64 {
    #[repr(C)]
    #[derive(Default)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }

    #[link(name = "kernel32", kind = "raw-dylib")]
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn K32GetProcessMemoryInfo(
            process: isize,
            ppsmem_counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
    }

    unsafe {
        let mut pmc = ProcessMemoryCounters {
            cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
            ..Default::default()
        };
        if K32GetProcessMemoryInfo(GetCurrentProcess(), &mut pmc, pmc.cb) != 0 {
            (pmc.working_set_size as f64) / (1024.0 * 1024.0)
        } else {
            0.0
        }
    }
}

#[cfg(not(windows))]
fn query_current_process_working_set_mb() -> f64 {
    0.0
}

/// Gently trims idle Working-Set pages when SoundCloud RS hides to System Tray or minimizes to Taskbar
/// (background playback Working-Set memory optimization).
pub fn trim_process_working_set() {
    #[cfg(windows)]
    {
        #[link(name = "kernel32", kind = "raw-dylib")]
        extern "system" {
            fn GetCurrentProcess() -> isize;
            fn K32EmptyWorkingSet(h_process: isize) -> i32;
        }
        unsafe {
            let _ = K32EmptyWorkingSet(GetCurrentProcess());
        }
    }
}

fn cached_current_exe_sha256() -> (String, u64) {
    static CACHE: std::sync::OnceLock<(String, u64)> = std::sync::OnceLock::new();
    CACHE
        .get_or_init(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| compute_file_sha256_hex(&p).ok())
                .unwrap_or_else(|| ("unavailable".to_string(), 0))
        })
        .clone()
}

/// Pure-Rust FIPS 180-4 streaming SHA-256 file verifier (`--verify-sha256` & Diagnostics).
pub fn compute_file_sha256_hex(path: &Path) -> Result<(String, u64)> {
    use std::io::Read;
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    fn compress_block(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    let mut file = fs::File::open(path)?;
    let mut state: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let mut total_bytes: u64 = 0;
    let mut tail = Vec::with_capacity(128);
    let mut chunk = [0u8; 65536];

    loop {
        let n = file.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        total_bytes = total_bytes.saturating_add(n as u64);
        tail.extend_from_slice(&chunk[..n]);
        let full_blocks = tail.len() / 64;
        for b in 0..full_blocks {
            let block: &[u8; 64] = tail[b * 64..(b + 1) * 64].try_into().unwrap();
            compress_block(&mut state, block);
        }
        if full_blocks > 0 {
            tail.drain(..full_blocks * 64);
        }
    }

    tail.push(0x80);
    while (tail.len() % 64) != 56 {
        tail.push(0x00);
    }
    tail.extend_from_slice(&(total_bytes.saturating_mul(8)).to_be_bytes());
    for b in 0..(tail.len() / 64) {
        let block: &[u8; 64] = tail[b * 64..(b + 1) * 64].try_into().unwrap();
        compress_block(&mut state, block);
    }

    let mut hex = String::with_capacity(64);
    for word in state {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{word:08x}");
    }
    Ok((hex, total_bytes))
}
