use anyhow::{anyhow, Result};
use sc_core::models::{
    AppSettings, DownloadJob, PlaybackSnapshot, RepeatMode, ScPlaylist, ScTrack, ScUser,
    VisionSearchRequest,
};
use sc_core::ScCore;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tao::event_loop::EventLoopProxy;

pub static ISLAND_VISIBLE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallerWindowKind {
    Main,
    Mini,
    Island,
}

#[derive(Debug, Clone)]
pub enum UiWindowCmd {
    DragWindow(CallerWindowKind),
    MinimizeMain,
    ToggleMaximizeMain,
    CloseWindow(CallerWindowKind),
    SwitchToMini,
    ExpandToMain,
    OpenMainFromTray,
    EnsureDynamicIsland,
    ToggleDynamicIsland,
    SetIslandExpanded(bool),
    SetMiniShade(bool),
    OpenLoginWebView,
    CloseLoginWebView,
    QuitApp,
}

#[derive(Serialize)]
struct FullStateSync {
    playback: PlaybackSnapshot,
    liked_ids: Vec<u64>,
    downloaded_ids: Vec<u64>,
    progress_map: std::collections::HashMap<u64, u8>,
    active_jobs: Vec<DownloadJob>,
    auth_user: Option<ScUser>,
    island_active: bool,
}

#[derive(Deserialize)]
struct DiscoverReq {
    genre: Option<String>,
}

#[derive(Deserialize)]
struct QueryReq {
    query: String,
}

#[derive(Deserialize)]
struct UrlReq {
    url: String,
}

#[derive(Deserialize)]
struct PlayTrackReq {
    track: ScTrack,
    #[serde(default)]
    queue: Vec<ScTrack>,
}

#[derive(Deserialize)]
struct SeekReq {
    ms: u64,
}

#[derive(Deserialize)]
struct VolumeReq {
    volume: f32,
}

#[derive(Deserialize)]
struct SpeedReq {
    speed: f32,
}

#[derive(Deserialize)]
struct RepeatReq {
    mode: RepeatMode,
}

#[derive(Deserialize)]
struct EqReq {
    gains: Vec<f32>,
}

#[derive(Deserialize)]
struct EnqueueReq {
    track: ScTrack,
    play_next: bool,
}

#[derive(Deserialize)]
struct IndexReq {
    index: usize,
}

#[derive(Deserialize)]
struct WaveformReq {
    track_id: u64,
    waveform_url: Option<String>,
}

#[derive(Deserialize)]
struct TrackIdReq {
    track_id: u64,
}

#[derive(Deserialize)]
struct PostCommentReq {
    track_id: u64,
    body: String,
    timestamp_ms: u64,
}

#[derive(Deserialize)]
struct UserIdReq {
    user_id: u64,
}

#[derive(Deserialize)]
struct PlaylistIdReq {
    playlist_id: u64,
}

#[derive(Deserialize)]
struct SingleTrackReq {
    track: ScTrack,
}

#[derive(Deserialize)]
struct CreateLocalPlReq {
    title: String,
    #[serde(default)]
    description: String,
}

#[derive(Deserialize)]
struct LocalPlIdReq {
    playlist_id: String,
}

#[derive(Deserialize)]
struct AddToPlReq {
    playlist_id: String,
    track: ScTrack,
}

#[derive(Deserialize)]
struct RemoveFromPlReq {
    playlist_id: String,
    track_id: u64,
}

#[derive(Deserialize)]
struct DownloadTrackReq {
    track: ScTrack,
    album_override: Option<String>,
}

#[derive(Deserialize)]
struct DownloadBatchReq {
    tracks: Vec<ScTrack>,
    playlist_name: Option<String>,
}

#[derive(Deserialize)]
struct RemoveDlReq {
    track_id: u64,
    delete_file: bool,
}

#[derive(Deserialize)]
struct TokenLoginReq {
    token: String,
}

#[derive(Deserialize)]
struct IslandExpandReq {
    expanded: bool,
}

#[derive(Deserialize)]
struct LyricsReq {
    track_id: u64,
    title: String,
    artist: String,
    duration_ms: u64,
}

#[derive(Deserialize)]
struct LyricsOffsetReq {
    track_id: u64,
    offset_ms: i32,
}

#[derive(Deserialize)]
struct HydrateMixReq {
    seeds: Vec<ScTrack>,
}

#[derive(Deserialize)]
struct AddBookmarkReq {
    track_id: u64,
    time_ms: u64,
    #[serde(default)]
    end_time_ms: Option<u64>,
    label: String,
}

#[derive(Deserialize)]
struct RemoveBookmarkReq {
    track_id: u64,
    bookmark_id: String,
}

#[derive(Deserialize)]
struct ImportBookmarksReq {
    track_id: u64,
    raw_text: String,
}

#[derive(Deserialize)]
struct AbLoopReq {
    #[serde(default)]
    a_ms: Option<u64>,
    #[serde(default)]
    b_ms: Option<u64>,
}

#[derive(Deserialize)]
struct SleepTimerReq {
    #[serde(default)]
    minutes: Option<u32>,
}

#[derive(Deserialize)]
struct ImportExternalPlReq {
    raw_input: String,
    #[serde(default)]
    custom_title: Option<String>,
}

#[derive(Deserialize)]
struct CreateScPlReq {
    title: String,
    #[serde(default)]
    sharing_public: bool,
    #[serde(default)]
    initial_track_ids: Vec<u64>,
}

#[derive(Deserialize)]
struct MutateScPlTrackReq {
    playlist_id: u64,
    track_id: u64,
}

#[derive(Deserialize)]
struct MiniShadeReq {
    shade: bool,
}

#[derive(Deserialize)]
struct WrappedPngReq {
    png_base64: String,
}

#[derive(Deserialize)]
struct UiPrefsReq {
    #[serde(default)]
    theme_preset: Option<String>,
    #[serde(default)]
    track_view_mode: Option<String>,
}

#[derive(Deserialize)]
struct EqConfigReq {
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    auto_headroom: Option<bool>,
}

#[derive(Deserialize)]
struct LikesPageReq {
    #[serde(default)]
    cursor: Option<String>,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct WhatsNewPrefsReq {
    #[serde(default)]
    show_on_update: Option<bool>,
    #[serde(default)]
    seen_version: Option<String>,
}

pub async fn dispatch_rpc(
    endpoint: &str,
    body: &[u8],
    caller: CallerWindowKind,
    core: Arc<ScCore>,
    proxy: EventLoopProxy<UiWindowCmd>,
) -> Result<Vec<u8>> {
    match endpoint {
        "sync_state" => {
            let playback = core.player.snapshot();
            let liked_ids: Vec<u64> = core
                .storage
                .get_liked_tracks()
                .into_iter()
                .map(|t| t.id)
                .collect();
            let downloaded_ids: Vec<u64> = core
                .storage
                .list_downloads()
                .into_iter()
                .map(|d| d.track.id)
                .collect();
            let active_jobs = core.downloader.active_jobs();
            let progress_map = core.storage.get_progress_percent_map();
            let auth_user = core.storage.get_settings().auth_user;
            let island_active = ISLAND_VISIBLE.load(Ordering::Relaxed);
            ok_json(&FullStateSync {
                playback,
                liked_ids,
                downloaded_ids,
                progress_map,
                active_jobs,
                auth_user,
                island_active,
            })
        }
        "discover" => {
            let req: DiscoverReq = parse_body(body)?;
            let tracks = core
                .api
                .get_discover_tracks(req.genre.as_deref())
                .await?;
            core.vision.index_tracks_artworks_background(tracks.clone());
            ok_json(&tracks)
        }
        "search_tracks" => {
            let req: QueryReq = parse_body(body)?;
            let tracks = core.api.search_tracks(&req.query, 32, 0).await?;
            core.vision.index_tracks_artworks_background(tracks.clone());
            ok_json(&tracks)
        }
        "search_playlists" => {
            let req: QueryReq = parse_body(body)?;
            let lists = core.api.search_playlists(&req.query, 20).await?;
            ok_json(&lists)
        }
        "search_users" => {
            let req: QueryReq = parse_body(body)?;
            let users = core.api.search_users(&req.query, 20).await?;
            ok_json(&users)
        }
        "resolve_url" => {
            let req: UrlReq = parse_body(body)?;
            let val = core.api.resolve_permalink(&req.url).await?;
            let kind = val
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown")
                .to_string();
            if kind == "track" {
                let track: ScTrack = serde_json::from_value(val)?;
                ok_json(&serde_json::json!({ "kind": "track", "track": track }))
            } else if kind == "playlist" {
                let mut pl: ScPlaylist = serde_json::from_value(val)?;
                pl.tracks = core.api.hydrate_tracks(pl.tracks).await?;
                ok_json(&serde_json::json!({ "kind": "playlist", "playlist": pl }))
            } else if kind == "user" {
                let user: ScUser = serde_json::from_value(val)?;
                ok_json(&serde_json::json!({ "kind": "user", "user": user }))
            } else {
                Err(anyhow!("Loại link SoundCloud không hỗ trợ: {kind}"))
            }
        }
        "play_track" => {
            let req: PlayTrackReq = parse_body(body)?;
            if core.storage.get_settings().dynamic_island_enabled {
                let _ = proxy.send_event(UiWindowCmd::EnsureDynamicIsland);
            }
            core.player
                .play_track_with_queue(req.track, req.queue)
                .await;
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "play_queue_index" => {
            let req: IndexReq = parse_body(body)?;
            if core.storage.get_settings().dynamic_island_enabled {
                let _ = proxy.send_event(UiWindowCmd::EnsureDynamicIsland);
            }
            core.player.play_queue_index(req.index).await;
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "toggle_play" => {
            if core.storage.get_settings().dynamic_island_enabled {
                let _ = proxy.send_event(UiWindowCmd::EnsureDynamicIsland);
            }
            if core.player.snapshot().current_track.is_some() {
                core.player.toggle_play();
            } else {
                let fallback_queue = {
                    let hist = core.storage.get_history();
                    if !hist.is_empty() {
                        hist
                    } else {
                        let likes = core.storage.get_liked_tracks();
                        if !likes.is_empty() {
                            likes
                        } else {
                            core.api.get_discover_tracks(None).await.unwrap_or_default()
                        }
                    }
                };
                if let Some(first) = fallback_queue.first().cloned() {
                    core.player.play_track_with_queue(first, fallback_queue).await;
                }
            }
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "next_track" => {
            core.player.next_track().await;
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "prev_track" => {
            core.player.prev_track().await;
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "seek_ms" => {
            let req: SeekReq = parse_body(body)?;
            core.player.seek_ms(req.ms);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "set_volume" => {
            let req: VolumeReq = parse_body(body)?;
            core.player.set_volume(req.volume);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "set_speed" => {
            let req: SpeedReq = parse_body(body)?;
            core.player.set_speed(req.speed);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "set_repeat" => {
            let req: RepeatReq = parse_body(body)?;
            core.player.set_repeat_mode(req.mode);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "toggle_shuffle" => {
            let state = core.player.toggle_shuffle();
            ok_json(&state)
        }
        "set_eq" => {
            let req: EqReq = parse_body(body)?;
            let mut arr = [0.0_f32; 10];
            for (i, &v) in req.gains.iter().take(10).enumerate() {
                arr[i] = if v.is_finite() {
                    v.clamp(-12.0, 12.0)
                } else {
                    0.0
                };
            }
            core.player.set_eq_gains(arr);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "set_eq_config" => {
            let req: EqConfigReq = parse_body(body)?;
            core.player.set_eq_config(req.enabled, req.auto_headroom);
            ok_json(&serde_json::json!({
                "eq_enabled": core.player.snapshot().eq_enabled,
                "eq_auto_headroom": core.player.snapshot().eq_auto_headroom,
            }))
        }
        "enqueue_track" => {
            let req: EnqueueReq = parse_body(body)?;
            core.player.enqueue_track(req.track, req.play_next);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "remove_from_queue" => {
            let req: IndexReq = parse_body(body)?;
            core.player.remove_from_queue(req.index);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "get_waveform" => {
            let req: WaveformReq = parse_body(body)?;
            let bars = core
                .api
                .get_waveform(req.track_id, req.waveform_url.as_deref())
                .await;
            ok_json(&bars)
        }
        "get_comments" => {
            let req: TrackIdReq = parse_body(body)?;
            let comments = core
                .api
                .get_timed_comments(req.track_id)
                .await
                .unwrap_or_default();
            ok_json(&comments)
        }
        "post_comment" => {
            let req: PostCommentReq = parse_body(body)?;
            let c = core
                .api
                .post_timed_comment(req.track_id, &req.body, req.timestamp_ms)
                .await?;
            ok_json(&c)
        }
        "get_related" => {
            let req: TrackIdReq = parse_body(body)?;
            let tracks = core.api.get_related_tracks(req.track_id, 15).await?;
            ok_json(&tracks)
        }
        "get_artist_detail" => {
            let req: UserIdReq = parse_body(body)?;
            let (user_res, top_res, tracks_res, pl_res) = tokio::join!(
                core.api.get_user_profile(req.user_id),
                core.api.get_user_top_tracks(req.user_id, 30),
                core.api.get_user_tracks(req.user_id, 40),
                core.api.get_user_playlists(req.user_id, 20),
            );
            let user = user_res?;
            let tracks = tracks_res.unwrap_or_default();
            let mut popular = top_res.unwrap_or_default();
            if popular.is_empty() && !tracks.is_empty() {
                popular = tracks.clone();
                popular.sort_by(|a, b| {
                    b.playback_count
                        .unwrap_or(0)
                        .cmp(&a.playback_count.unwrap_or(0))
                });
            }
            let playlists = pl_res.unwrap_or_default();
            let is_following = core.storage.is_following_user(req.user_id);
            ok_json(&serde_json::json!({
                "user": user,
                "is_following": is_following,
                "popular": popular,
                "tracks": tracks,
                "playlists": playlists,
            }))
        }
        "get_artist_reposts" => {
            let req: UserIdReq = parse_body(body)?;
            let tracks = core.api.get_user_reposts(req.user_id, 40).await.unwrap_or_default();
            ok_json(&tracks)
        }
        "get_artist_likes" => {
            let req: UserIdReq = parse_body(body)?;
            let tracks = core.api.get_user_likes(req.user_id, 40).await.unwrap_or_default();
            ok_json(&tracks)
        }
        "toggle_follow_artist" => {
            let req: UserIdReq = parse_body(body)?;
            let now_following = core.storage.toggle_follow_local(req.user_id);
            if let Some(me) = core.storage.get_settings().auth_user {
                let api_ref = core.api.clone();
                let uid = req.user_id;
                tokio::spawn(async move {
                    let _ = api_ref.sync_remote_follow(me.id, uid, now_following).await;
                });
            }
            ok_json(&now_following)
        }
        "get_following_feed" => {
            let items = core.api.get_following_feed(45).await?;
            ok_json(&items)
        }
        "get_system_diagnostics" => {
            let diag = core.storage.get_system_diagnostics();
            ok_json(&diag)
        }
        "clear_audio_cache" => {
            let removed = core.storage.clear_audio_cache();
            ok_json(&serde_json::json!({ "removed_files": removed }))
        }
        "open_config_folder" => {
            let p = core.storage.base_dir().to_path_buf();
            let _ = open::that(p);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "get_wrapped_summary" => {
            let summary = core.storage.get_wrapped_summary();
            ok_json(&summary)
        }
        "save_wrapped_png" => {
            let req: WrappedPngReq = parse_body(body)?;
            let saved = core.storage.save_wrapped_png_base64(&req.png_base64)?;
            #[cfg(windows)]
            {
                let _ = std::process::Command::new("explorer.exe")
                    .arg(format!("/select,{}", saved.display()))
                    .spawn();
            }
            ok_json(&serde_json::json!({ "path": saved.to_string_lossy() }))
        }
        "win_set_mini_shade" => {
            let req: MiniShadeReq = parse_body(body)?;
            let _ = proxy.send_event(UiWindowCmd::SetMiniShade(req.shade));
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "get_playlist_detail" => {
            let req: PlaylistIdReq = parse_body(body)?;
            let pl = core.api.get_playlist(req.playlist_id).await?;
            ok_json(&pl)
        }
        "get_likes" => ok_json(&core.storage.get_liked_tracks()),
        "fetch_likes_page" => {
            let req: LikesPageReq = parse_body(body)?;
            let page = core
                .api
                .fetch_remote_likes_page(req.cursor.as_deref(), req.limit.unwrap_or(36))
                .await?;
            ok_json(&page)
        }
        "toggle_like" => {
            let req: SingleTrackReq = parse_body(body)?;
            let track_id = req.track.id;
            let now_liked = core.storage.toggle_like(req.track);
            let api_clone = core.api.clone();
            tokio::spawn(async move {
                if let Ok(me) = api_clone.get_me().await {
                    let _ = api_clone.sync_remote_like(me.id, track_id, now_liked).await;
                }
            });
            ok_json(&now_liked)
        }
        "get_history" => ok_json(&core.storage.get_history()),
        "remove_history_track" => {
            let req: TrackIdReq = parse_body(body)?;
            let remaining = core.storage.remove_history_track(req.track_id);
            ok_json(&remaining)
        }
        "sync_remote_history" => {
            let merged = core
                .api
                .sync_remote_play_history()
                .await
                .unwrap_or_else(|_| core.storage.get_history());
            ok_json(&merged)
        }
        "get_local_playlists" => ok_json(&core.storage.get_local_playlists()),
        "get_account_playlists" => {
            let bundle = core.api.get_account_playlists().await.unwrap_or_default();
            ok_json(&bundle)
        }
        "create_local_playlist" => {
            let req: CreateLocalPlReq = parse_body(body)?;
            let pl = core
                .storage
                .create_local_playlist(req.title, req.description);
            ok_json(&pl)
        }
        "delete_local_playlist" => {
            let req: LocalPlIdReq = parse_body(body)?;
            core.storage.delete_local_playlist(&req.playlist_id);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "add_track_to_playlist" => {
            let req: AddToPlReq = parse_body(body)?;
            let res = core
                .storage
                .add_track_to_playlist(&req.playlist_id, req.track);
            ok_json(&res)
        }
        "remove_track_from_playlist" => {
            let req: RemoveFromPlReq = parse_body(body)?;
            let res = core
                .storage
                .remove_track_from_playlist(&req.playlist_id, req.track_id);
            ok_json(&res)
        }
        "download_track" => {
            let req: DownloadTrackReq = parse_body(body)?;
            core.downloader
                .enqueue_single(req.track, req.album_override);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "download_batch" => {
            let req: DownloadBatchReq = parse_body(body)?;
            core.downloader
                .enqueue_tracks(req.tracks, req.playlist_name);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "list_downloads" => ok_json(&core.storage.list_downloads()),
        "remove_download" => {
            let req: RemoveDlReq = parse_body(body)?;
            core.storage.remove_download(req.track_id, req.delete_file);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "open_downloads_folder" => {
            let dir = core.storage.get_settings().download_dir;
            let _ = std::fs::create_dir_all(&dir);
            let _ = open::that(&dir);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "reveal_file" => {
            let req: TrackIdReq = parse_body(body)?;
            if let Some(file_path) = core.storage.get_downloaded_file(req.track_id) {
                if let Ok(canonical) = std::fs::canonicalize(&file_path) {
                    #[cfg(windows)]
                    {
                        let clean = canonical
                            .to_string_lossy()
                            .trim_start_matches(r"\\?\")
                            .to_string();
                        let _ = std::process::Command::new("explorer.exe")
                            .arg(format!("/select,{clean}"))
                            .spawn();
                    }
                    #[cfg(not(windows))]
                    if let Some(parent) = canonical.parent() {
                        let _ = open::that(parent);
                    }
                }
            }
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "vision_search" => {
            let req: VisionSearchRequest = parse_body(body)?;
            let res = core.vision.search_by_image_and_duration(req).await?;
            ok_json(&res)
        }
        "get_settings" => ok_json(&core.storage.get_public_settings()),
        "update_settings" => {
            let req: AppSettings = parse_body(body)?;
            let updated = core.storage.update_settings(req)?;
            ok_json(&updated)
        }
        "set_ui_prefs" => {
            let req: UiPrefsReq = parse_body(body)?;
            let updated = core
                .storage
                .patch_ui_prefs(req.theme_preset.as_deref(), req.track_view_mode.as_deref())?;
            ok_json(&updated)
        }
        "set_whats_new_prefs" => {
            let req: WhatsNewPrefsReq = parse_body(body)?;
            let updated = core.storage.patch_whats_new_prefs(
                req.show_on_update,
                req.seen_version.as_deref(),
            )?;
            ok_json(&updated)
        }
        "abort_lyrics" => {
            core.lyrics.abort_active_lookup();
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "pick_download_folder" => {
            let folder = tokio::task::spawn_blocking(|| {
                rfd::FileDialog::new()
                    .set_title("Chọn thư mục tải nhạc SoundCloud RS")
                    .pick_folder()
                    .map(|p| p.to_string_lossy().to_string())
            })
            .await?;
            ok_json(&folder)
        }
        "auth_open_webview" => {
            let _ = proxy.send_event(UiWindowCmd::OpenLoginWebView);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "auth_login_token" => {
            let req: TokenLoginReq = parse_body(body)?;
            let user = core.api.login_with_token(&req.token).await?;
            ok_json(&user)
        }
        "auth_logout" => {
            let _ = proxy.send_event(UiWindowCmd::CloseLoginWebView);
            core.api.logout();
            let login_profile = core.storage.base_dir().join("login_webview_profile");
            let _ = std::fs::remove_dir_all(login_profile);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_drag" => {
            let _ = proxy.send_event(UiWindowCmd::DragWindow(caller));
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_minimize" => {
            let _ = proxy.send_event(UiWindowCmd::MinimizeMain);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_toggle_maximize" => {
            let _ = proxy.send_event(UiWindowCmd::ToggleMaximizeMain);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_close" => {
            let _ = proxy.send_event(UiWindowCmd::CloseWindow(caller));
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_open_mini" => {
            let _ = proxy.send_event(UiWindowCmd::SwitchToMini);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_expand_main" => {
            let _ = proxy.send_event(UiWindowCmd::ExpandToMain);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_toggle_island" => {
            let _ = proxy.send_event(UiWindowCmd::ToggleDynamicIsland);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "win_island_expand" => {
            let req: IslandExpandReq = parse_body(body)?;
            let _ = proxy.send_event(UiWindowCmd::SetIslandExpanded(req.expanded));
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "get_lyrics" => {
            let req: LyricsReq = parse_body(body)?;
            let lyr = core
                .lyrics
                .fetch_for_track(req.track_id, &req.title, &req.artist, req.duration_ms)
                .await;
            ok_json(&lyr)
        }
        "set_lyrics_offset" => {
            let req: LyricsOffsetReq = parse_body(body)?;
            let saved = core.lyrics.set_track_offset(req.track_id, req.offset_ms);
            ok_json(&serde_json::json!({ "offset_ms": saved }))
        }
        "get_made_for_you" => {
            let cards = sc_core::mixes::build_made_for_you_shelf(&core.api, &core.storage).await;
            ok_json(&cards)
        }
        "hydrate_mix" => {
            let req: HydrateMixReq = parse_body(body)?;
            let tracks = sc_core::mixes::hydrate_mix_tracks(&core.api, req.seeds).await?;
            core.vision.index_tracks_artworks_background(tracks.clone());
            ok_json(&tracks)
        }
        "get_bookmarks" => {
            let req: TrackIdReq = parse_body(body)?;
            let items = core.storage.get_track_bookmarks(req.track_id);
            ok_json(&items)
        }
        "add_bookmark" => {
            let req: AddBookmarkReq = parse_body(body)?;
            let items = core.storage.add_track_bookmark(
                req.track_id,
                req.time_ms,
                req.end_time_ms,
                &req.label,
            );
            ok_json(&items)
        }
        "remove_bookmark" => {
            let req: RemoveBookmarkReq = parse_body(body)?;
            let items = core
                .storage
                .remove_track_bookmark(req.track_id, &req.bookmark_id);
            ok_json(&items)
        }
        "import_tracklist_bookmarks" => {
            let req: ImportBookmarksReq = parse_body(body)?;
            let items = core
                .storage
                .import_tracklist_bookmarks(req.track_id, &req.raw_text);
            ok_json(&items)
        }
        "set_ab_loop" => {
            let req: AbLoopReq = parse_body(body)?;
            core.player.set_ab_loop(req.a_ms, req.b_ms);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "set_sleep_timer" => {
            let req: SleepTimerReq = parse_body(body)?;
            core.player.set_sleep_timer_minutes(req.minutes);
            ok_json(&serde_json::json!({ "ok": true }))
        }
        "import_external_playlist" => {
            let req: ImportExternalPlReq = parse_body(body)?;
            let res = sc_core::importer::import_external_playlist(
                &core.api,
                &core.storage,
                &req.raw_input,
                req.custom_title.as_deref(),
            )
            .await?;
            ok_json(&res)
        }
        "sc_playlist_create" => {
            let req: CreateScPlReq = parse_body(body)?;
            let pl = core
                .api
                .create_sc_playlist(&req.title, req.sharing_public, &req.initial_track_ids)
                .await?;
            ok_json(&pl)
        }
        "sc_playlist_add_track" => {
            let req: MutateScPlTrackReq = parse_body(body)?;
            let pl = core
                .api
                .add_track_to_sc_playlist(req.playlist_id, req.track_id)
                .await?;
            ok_json(&pl)
        }
        "sc_playlist_remove_track" => {
            let req: MutateScPlTrackReq = parse_body(body)?;
            let pl = core
                .api
                .remove_track_from_sc_playlist(req.playlist_id, req.track_id)
                .await?;
            ok_json(&pl)
        }
        _ => Err(anyhow!("Unknown RPC endpoint: {endpoint}")),
    }
}

fn parse_body<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T> {
    if body.is_empty() {
        Ok(serde_json::from_slice(b"{}")?)
    } else {
        Ok(serde_json::from_slice(body)?)
    }
}

fn ok_json<T: Serialize>(value: &T) -> Result<Vec<u8>> {
    Ok(serde_json::to_vec(value)?)
}
