use crate::models::{
    upgrade_sc_image_url, AccountPlaylistsBundle, FeedTrackItem, ScComment, ScPlaylist, ScTrack,
    ScTranscoding, ScUser, WaveformBars,
};
use crate::storage::StorageManager;
use crate::stream_source::ProgressiveAudioBuffer;
use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use anyhow::{anyhow, bail, Context, Result};
use futures_util::stream::{self, StreamExt};
use parking_lot::RwLock;
use regex::Regex;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, ORIGIN, REFERER, USER_AGENT};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;

type Aes128CbcDec = cbc::Decryptor<aes::Aes128>;

const SC_BASE_V2: &str = "https://api-v2.soundcloud.com";
const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Deserialize)]
struct PagedCollection<T> {
    #[serde(default = "Vec::new")]
    collection: Vec<T>,
    pub next_href: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StreamUrlResponse {
    url: String,
}

#[derive(Debug, Deserialize)]
struct OriginalDownloadResponse {
    #[serde(rename = "redirectUri")]
    redirect_uri: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawWaveformJson {
    #[serde(default)]
    samples: Vec<f32>,
}

#[derive(Debug, Deserialize)]
struct LikedTrackEnvelope {
    #[serde(default)]
    track: Option<ScTrack>,
}

#[derive(Debug, Deserialize)]
struct LikedPlaylistEnvelope {
    #[serde(default)]
    playlist: Option<ScPlaylist>,
}

pub struct SoundCloudClient {
    http: reqwest::Client,
    storage: Arc<StorageManager>,
    client_id: RwLock<Option<String>>,
    last_rejected_token: RwLock<Option<String>>,
}

impl SoundCloudClient {
    pub fn new(storage: Arc<StorageManager>) -> Result<Self> {
        let mut headers = HeaderMap::new();
        headers.insert(USER_AGENT, HeaderValue::from_static(BROWSER_UA));
        headers.insert(ACCEPT, HeaderValue::from_static("application/json, text/plain, */*"));
        headers.insert(ORIGIN, HeaderValue::from_static("https://soundcloud.com"));
        headers.insert(REFERER, HeaderValue::from_static("https://soundcloud.com/"));

        let http = reqwest::Client::builder()
            .default_headers(headers)
            .timeout(Duration::from_secs(25))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .context("Failed to initialize HTTP client")?;

        let cached_cid = storage.get_settings().cached_client_id;

        Ok(Self {
            http,
            storage,
            client_id: RwLock::new(cached_cid),
            last_rejected_token: RwLock::new(None),
        })
    }

    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    /// Dynamically scrapes a fresh `client_id` from SoundCloud's `__sc_hydration` HTML or web JS bundles.
    pub async fn refresh_client_id(&self) -> Result<String> {
        let html = self
            .http
            .get("https://soundcloud.com")
            .send()
            .await
            .context("Failed to reach soundcloud.com")?
            .text()
            .await?;

        let hydration_re = Regex::new(
            r#""hydratable"\s*:\s*"apiClient"\s*,\s*"data"\s*:\s*\{\s*"id"\s*:\s*"([a-zA-Z0-9]{24,40})""#,
        )
        .unwrap();
        if let Some(caps) = hydration_re.captures(&html) {
            if let Some(m) = caps.get(1) {
                let found = m.as_str().to_string();
                *self.client_id.write() = Some(found.clone());
                self.storage.set_cached_client_id(found.clone());
                return Ok(found);
            }
        }

        let script_re =
            Regex::new(r#"https://a-v2\.sndcdn\.com/assets/[^\s"'<>]+\.js"#).unwrap();
        let cid_re =
            Regex::new(r#"client_id\s*[:=]\s*["']([a-zA-Z0-9]{24,40})["']"#).unwrap();

        let mut script_urls: Vec<String> = script_re
            .find_iter(&html)
            .map(|m| m.as_str().to_string())
            .collect();
        script_urls.reverse();
        script_urls.truncate(10);

        for js_url in script_urls {
            if let Ok(resp) = self.http.get(&js_url).send().await {
                if let Ok(js_body) = resp.text().await {
                    if let Some(caps) = cid_re.captures(&js_body) {
                        if let Some(m) = caps.get(1) {
                            let found = m.as_str().to_string();
                            *self.client_id.write() = Some(found.clone());
                            self.storage.set_cached_client_id(found.clone());
                            return Ok(found);
                        }
                    }
                }
            }
        }

        bail!("Could not extract SoundCloud client_id from web assets")
    }

    pub async fn ensure_client_id(&self) -> Result<String> {
        if let Some(existing) = self.client_id.read().clone() {
            if existing.len() >= 16 {
                return Ok(existing);
            }
        }
        self.refresh_client_id().await
    }

    fn active_token_and_header(&self) -> Option<(String, HeaderValue)> {
        let token = self.storage.get_settings().oauth_token?;
        let trimmed = token.trim();
        if trimmed.is_empty() {
            return None;
        }
        if self.last_rejected_token.read().as_deref() == Some(trimmed) {
            return None;
        }
        let hv = HeaderValue::from_str(&format!("OAuth {trimmed}")).ok()?;
        Some((trimmed.to_string(), hv))
    }

    fn auth_header(&self) -> Option<HeaderValue> {
        self.active_token_and_header().map(|(_, hv)| hv)
    }

    async fn get_v2_json<T: DeserializeOwned>(
        &self,
        path: &str,
        extra_query: &[(&str, String)],
    ) -> Result<T> {
        let mut cid = self.ensure_client_id().await?;
        let is_private_me_route = path == "/me"
            || path.starts_with("/me/")
            || path.starts_with("https://api-v2.soundcloud.com/me");

        for attempt in 0..3 {
            let url = if path.starts_with("http://") || path.starts_with("https://") {
                if !is_trusted_sc_api_host(path) {
                    bail!("Từ chối gửi yêu cầu API tới miền không thuộc SoundCloud: {path}");
                }
                path.to_string()
            } else {
                format!("{SC_BASE_V2}{path}")
            };

            let mut req = self.http.get(&url).query(&[
                ("client_id", cid.as_str()),
                ("app_version", "1734400000"),
                ("app_locale", "en"),
            ]);

            for (k, v) in extra_query {
                req = req.query(&[(*k, v.as_str())]);
            }

            let mut attached_token: Option<String> = None;
            if is_trusted_sc_api_host(&url) && attempt < 2 {
                if let Some((tok_str, auth_hv)) = self.active_token_and_header() {
                    req = req.header(AUTHORIZATION, auth_hv);
                    attached_token = Some(tok_str);
                }
            }

            let resp = req.send().await?;
            let status = resp.status();

            if status.as_u16() == 401 || status.as_u16() == 403 {
                if attempt == 0 {
                    cid = self.refresh_client_id().await?;
                    continue;
                }
                if attempt == 1 {
                    if let Some(bad_tok) = attached_token {
                        // Even with a freshly scraped public client_id, SoundCloud rejected the
                        // request with 401/403 — the stored OAuth/JWT token has expired.
                        // Suppress the dead token so public API/playback routes keep working 100%!
                        *self.last_rejected_token.write() = Some(bad_tok);
                        if !is_private_me_route {
                            continue;
                        }
                    }
                }
            }

            if !status.is_success() {
                let err_body = resp.text().await.unwrap_or_default();
                bail!("SoundCloud API HTTP {}: {}", status, err_body);
            }

            let parsed = resp.json::<T>().await?;
            return Ok(parsed);
        }

        bail!("SoundCloud API authentication retry exhausted")
    }

    pub async fn search_tracks(&self, query: &str, limit: u32, offset: u32) -> Result<Vec<ScTrack>> {
        if query.trim().is_empty() {
            return Ok(Vec::new());
        }
        let res: PagedCollection<ScTrack> = self
            .get_v2_json(
                "/search/tracks",
                &[
                    ("q", query.to_string()),
                    ("limit", limit.to_string()),
                    ("offset", offset.to_string()),
                ],
            )
            .await?;

        Ok(res
            .collection
            .into_iter()
            .filter(|t| t.id > 0 && !t.title.is_empty())
            .collect())
    }

    pub async fn search_playlists(&self, query: &str, limit: u32) -> Result<Vec<ScPlaylist>> {
        let res: PagedCollection<ScPlaylist> = self
            .get_v2_json(
                "/search/playlists",
                &[("q", query.to_string()), ("limit", limit.to_string())],
            )
            .await?;
        Ok(res.collection)
    }

    pub async fn search_users(&self, query: &str, limit: u32) -> Result<Vec<ScUser>> {
        let res: PagedCollection<ScUser> = self
            .get_v2_json(
                "/search/users",
                &[("q", query.to_string()), ("limit", limit.to_string())],
            )
            .await?;
        Ok(res.collection)
    }

    pub async fn get_discover_tracks(&self, genre_or_topic: Option<&str>) -> Result<Vec<ScTrack>> {
        // If authenticated and no specific genre requested, try user's live stream feed first
        if genre_or_topic.is_none() && self.auth_header().is_some() {
            if let Ok(feed) = self
                .get_v2_json::<PagedCollection<LikedTrackEnvelope>>(
                    "/stream",
                    &[("limit", "30".to_string())],
                )
                .await
            {
                let tracks: Vec<ScTrack> = feed
                    .collection
                    .into_iter()
                    .filter_map(|item| item.track)
                    .filter(|t| t.is_full_track())
                    .collect();
                if !tracks.is_empty() {
                    return Ok(tracks);
                }
            }
        }

        let topic = genre_or_topic
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("electronic remix");

        let mut found = self.search_tracks(topic, 28, 0).await?;
        if found.is_empty() && topic != "electronic remix" {
            // SoundCloud `/search/tracks` uses strict AND-matching across multi-word genre pills;
            // if a 4-5 word pill yields 0 exact AND-matches, fall back to its first 2 keywords!
            let short_topic: String = topic
                .split_whitespace()
                .take(2)
                .collect::<Vec<_>>()
                .join(" ");
            if !short_topic.is_empty() {
                found = self.search_tracks(&short_topic, 28, 0).await?;
            }
        }
        Ok(found)
    }

    pub async fn get_track(&self, track_id: u64) -> Result<ScTrack> {
        self.get_v2_json(&format!("/tracks/{track_id}"), &[]).await
    }

    pub async fn hydrate_tracks(&self, tracks: Vec<ScTrack>) -> Result<Vec<ScTrack>> {
        let missing_ids: Vec<u64> = tracks
            .iter()
            .filter(|t| !t.is_full_track() && t.id > 0)
            .map(|t| t.id)
            .collect();

        if missing_ids.is_empty() {
            return Ok(tracks);
        }

        let mut hydrated_map = std::collections::HashMap::new();
        for chunk in missing_ids.chunks(45) {
            let ids_csv = chunk
                .iter()
                .map(|id| id.to_string())
                .collect::<Vec<_>>()
                .join(",");
            if let Ok(batch) = self
                .get_v2_json::<Vec<ScTrack>>("/tracks", &[("ids", ids_csv)])
                .await
            {
                for tr in batch {
                    hydrated_map.insert(tr.id, tr);
                }
            }
        }

        Ok(tracks
            .into_iter()
            .filter_map(|t| {
                if t.is_full_track() {
                    Some(t)
                } else {
                    hydrated_map.remove(&t.id)
                }
            })
            .collect())
    }

    pub async fn get_playlist(&self, playlist_id: u64) -> Result<ScPlaylist> {
        let mut pl: ScPlaylist = self
            .get_v2_json(&format!("/playlists/{playlist_id}"), &[])
            .await?;
        pl.tracks = self.hydrate_tracks(pl.tracks).await?;
        Ok(pl)
    }

    pub async fn resolve_permalink(&self, sc_url: &str) -> Result<serde_json::Value> {
        if !is_trusted_sc_permalink(sc_url) {
            bail!("Chỉ chấp nhận đường dẫn https://soundcloud.com/... hoặc https://on.soundcloud.com/...");
        }
        self.get_v2_json("/resolve", &[("url", sc_url.to_string())])
            .await
    }

    pub async fn get_related_tracks(&self, track_id: u64, limit: u32) -> Result<Vec<ScTrack>> {
        let res: PagedCollection<ScTrack> = self
            .get_v2_json(
                &format!("/tracks/{track_id}/related"),
                &[("limit", limit.to_string())],
            )
            .await?;
        Ok(res.collection)
    }

    pub async fn get_timed_comments(&self, track_id: u64) -> Result<Vec<ScComment>> {
        let res: PagedCollection<ScComment> = self
            .get_v2_json(
                &format!("/tracks/{track_id}/comments"),
                &[
                    ("threaded", "0".to_string()),
                    ("filter_replies", "0".to_string()),
                    ("limit", "120".to_string()),
                ],
            )
            .await?;
        let mut comments = res.collection;
        comments.sort_by_key(|c| c.timestamp.unwrap_or(0));
        Ok(comments)
    }

    pub async fn post_timed_comment(
        &self,
        track_id: u64,
        body: &str,
        timestamp_ms: u64,
    ) -> Result<ScComment> {
        let auth = self
            .auth_header()
            .ok_or_else(|| anyhow!("Cần nhập OAuth Token trong Settings để gửi bình luận trực tiếp lên SoundCloud"))?;
        let cid = self.ensure_client_id().await?;
        let url = format!("{SC_BASE_V2}/tracks/{track_id}/comments");
        let payload = serde_json::json!({
            "comment": {
                "body": body,
                "timestamp": timestamp_ms
            }
        });

        let resp = self
            .http
            .post(&url)
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth)
            .json(&payload)
            .send()
            .await?;

        if !resp.status().is_success() {
            bail!("Không thể gửi bình luận: HTTP {}", resp.status());
        }
        Ok(resp.json::<ScComment>().await?)
    }

    pub async fn get_me(&self) -> Result<ScUser> {
        if self.auth_header().is_none() {
            bail!("Chưa đăng nhập tài khoản SoundCloud");
        }
        let me: ScUser = self.get_v2_json("/me", &[]).await?;
        let tok = self.storage.get_settings().oauth_token;
        self.storage.set_auth_session(tok, Some(me.clone()));
        Ok(me)
    }

    /// Validates an OAuth token (legacy token, modern Web JWT `eyJ...`, Cookie header, or cURL snippet)
    /// against `/me`, persists it in Windows Credential Vault, and pulls liked tracks + play history.
    pub async fn login_with_token(&self, raw_token: &str) -> Result<ScUser> {
        let clean = extract_clean_oauth_token(raw_token);
        if clean.len() < 10 {
            bail!("OAuth token không hợp lệ");
        }

        let cid = self.ensure_client_id().await?;
        let auth_val = HeaderValue::from_str(&format!("OAuth {clean}"))
            .context("Ký tự OAuth token không hợp lệ")?;

        let resp = self
            .http
            .get(format!("{SC_BASE_V2}/me"))
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth_val)
            .send()
            .await?;

        if !resp.status().is_success() {
            bail!(
                "Đăng nhập thất bại (HTTP {}). Token hết hạn hoặc không chính xác.",
                resp.status()
            );
        }

        let me: ScUser = resp.json().await?;
        *self.last_rejected_token.write() = None;
        self.storage
            .set_auth_session(Some(clean), Some(me.clone()));

        // Pull user's SoundCloud liked tracks into library
        if let Ok(remote_likes) = self
            .get_v2_json::<PagedCollection<LikedTrackEnvelope>>(
                &format!("/users/{}/track_likes", me.id),
                &[("limit", "60".to_string())],
            )
            .await
        {
            let tracks: Vec<ScTrack> = remote_likes
                .collection
                .into_iter()
                .filter_map(|item| item.track)
                .collect();
            self.storage.merge_remote_likes(tracks);
        }

        let _ = self.sync_remote_play_history().await;

        Ok(me)
    }

    /// Pulls cross-device SoundCloud Web listening history (`/me/play-history/tracks`) and merges
    /// into local `Recently Played` while respecting user session-removed items.
    pub async fn sync_remote_play_history(&self) -> Result<Vec<ScTrack>> {
        if self.auth_header().is_none() {
            return Ok(self.storage.get_history());
        }
        let val: serde_json::Value = self
            .get_v2_json(
                "/me/play-history/tracks",
                &[("limit", "40".to_string()), ("linked_partitioning", "1".into())],
            )
            .await?;
        let mut remote_tracks = Vec::new();
        if let Some(arr) = val.get("collection").and_then(|c| c.as_array()) {
            for item in arr {
                let tr_val = item.get("track").unwrap_or(item);
                if let Ok(tr) = serde_json::from_value::<ScTrack>(tr_val.clone()) {
                    if tr.id > 0 && !tr.title.is_empty() {
                        remote_tracks.push(tr);
                    }
                }
            }
        }
        Ok(self.storage.merge_remote_history(remote_tracks))
    }

    pub fn logout(&self) {
        self.storage.set_auth_session(None, None);
    }

    pub async fn get_user_profile(&self, user_id: u64) -> Result<ScUser> {
        self.get_v2_json(&format!("/users/{user_id}"), &[]).await
    }

    pub async fn get_user_tracks(&self, user_id: u64, limit: u32) -> Result<Vec<ScTrack>> {
        let res: PagedCollection<ScTrack> = self
            .get_v2_json(
                &format!("/users/{user_id}/tracks"),
                &[("limit", limit.to_string())],
            )
            .await?;
        Ok(res.collection)
    }

    pub async fn get_user_playlists(&self, user_id: u64, limit: u32) -> Result<Vec<ScPlaylist>> {
        let res: PagedCollection<ScPlaylist> = self
            .get_v2_json(
                &format!("/users/{user_id}/playlists"),
                &[("limit", limit.to_string())],
            )
            .await?;
        Ok(res.collection)
    }

    pub async fn get_user_top_tracks(&self, user_id: u64, limit: u32) -> Result<Vec<ScTrack>> {
        let res: PagedCollection<ScTrack> = self
            .get_v2_json(
                &format!("/users/{user_id}/toptracks"),
                &[("limit", limit.to_string()), ("linked_partitioning", "1".into())],
            )
            .await?;
        Ok(res.collection.into_iter().filter(|t| t.id > 0).collect())
    }

    pub async fn get_user_reposts(&self, user_id: u64, limit: u32) -> Result<Vec<ScTrack>> {
        let val: serde_json::Value = self
            .get_v2_json(
                &format!("/stream/users/{user_id}/reposts"),
                &[("limit", limit.to_string()), ("linked_partitioning", "1".into())],
            )
            .await?;
        let mut tracks = Vec::new();
        let mut seen = std::collections::HashSet::new();
        if let Some(arr) = val.get("collection").and_then(|c| c.as_array()) {
            for item in arr {
                let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if kind.contains("playlist") {
                    continue;
                }
                if let Some(tr_val) = item.get("track").or_else(|| item.get("origin")) {
                    if let Ok(tr) = serde_json::from_value::<ScTrack>(tr_val.clone()) {
                        if tr.id > 0 && !tr.title.is_empty() && seen.insert(tr.id) {
                            tracks.push(tr);
                        }
                    }
                }
            }
        }
        Ok(tracks)
    }

    pub async fn get_user_likes(&self, user_id: u64, limit: u32) -> Result<Vec<ScTrack>> {
        let val: serde_json::Value = self
            .get_v2_json(
                &format!("/users/{user_id}/track_likes"),
                &[("limit", limit.to_string()), ("linked_partitioning", "1".into())],
            )
            .await?;
        let mut tracks = Vec::new();
        let mut seen = std::collections::HashSet::new();
        if let Some(arr) = val.get("collection").and_then(|c| c.as_array()) {
            for item in arr {
                if let Some(tr_val) = item.get("track") {
                    if let Ok(tr) = serde_json::from_value::<ScTrack>(tr_val.clone()) {
                        if tr.id > 0 && !tr.title.is_empty() && seen.insert(tr.id) {
                            tracks.push(tr);
                        }
                    }
                }
            }
        }
        Ok(tracks)
    }

    pub async fn sync_remote_follow(
        &self,
        my_user_id: u64,
        target_user_id: u64,
        follow: bool,
    ) -> Result<()> {
        let Some(auth) = self.auth_header() else {
            return Ok(());
        };
        let cid = self.ensure_client_id().await?;
        let url = format!("{SC_BASE_V2}/users/{my_user_id}/followings/{target_user_id}");
        let builder = if follow {
            self.http.put(&url)
        } else {
            self.http.delete(&url)
        };
        let _ = builder
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth)
            .send()
            .await;
        Ok(())
    }

    /// Fetches the logged-in user's SoundCloud Following Stream (`GET /stream`), distinguishing
    /// fresh uploads vs reposts by followed creators (falling back to Discover if guest).
    pub async fn get_following_feed(&self, limit: u32) -> Result<Vec<FeedTrackItem>> {
        if self.auth_header().is_none() {
            let fallback = self.get_discover_tracks(None).await?;
            return Ok(fallback
                .into_iter()
                .map(|track| FeedTrackItem {
                    track,
                    is_repost: false,
                    reposter_name: None,
                    activity_at: None,
                })
                .collect());
        }

        let val: serde_json::Value = match self
            .get_v2_json(
                "/stream",
                &[("limit", limit.to_string()), ("linked_partitioning", "1".into())],
            )
            .await
        {
            Ok(v) => v,
            Err(_) => {
                let fallback = self.get_discover_tracks(None).await?;
                return Ok(fallback
                    .into_iter()
                    .map(|track| FeedTrackItem {
                        track,
                        is_repost: false,
                        reposter_name: None,
                        activity_at: None,
                    })
                    .collect());
            }
        };

        let mut items = Vec::new();
        let mut seen = std::collections::HashSet::new();
        if let Some(arr) = val.get("collection").and_then(|c| c.as_array()) {
            for entry in arr {
                let kind = entry.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if !kind.is_empty() && kind != "track" && kind != "track-repost" && kind != "track:repost" {
                    continue;
                }
                let is_repost = kind.contains("repost");
                let activity_at = entry
                    .get("created_at")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let actor_name = entry
                    .get("user")
                    .and_then(|u| u.get("username"))
                    .and_then(|v| v.as_str())
                    .map(str::to_string);

                let track_opt = entry
                    .get("track")
                    .or_else(|| entry.get("origin"))
                    .and_then(|tv| serde_json::from_value::<ScTrack>(tv.clone()).ok());

                if let Some(tr) = track_opt {
                    if tr.id > 0 && !tr.title.is_empty() && seen.insert(tr.id) {
                        let reposter_name = if is_repost {
                            actor_name.filter(|a| !a.eq_ignore_ascii_case(&tr.user.username))
                        } else {
                            None
                        };
                        items.push(FeedTrackItem {
                            track: tr,
                            is_repost,
                            reposter_name,
                            activity_at,
                        });
                    }
                }
            }
        }

        if items.is_empty() {
            let fallback = self.get_discover_tracks(None).await?;
            return Ok(fallback
                .into_iter()
                .map(|track| FeedTrackItem {
                    track,
                    is_repost: false,
                    reposter_name: None,
                    activity_at: None,
                })
                .collect());
        }

        Ok(items)
    }

    /// Fetches all Created Playlists AND Saved/Liked Playlists of the logged-in SoundCloud account,
    /// guaranteeing 100% cover thumbnail resolution across full/compact responses & creator avatars.
    pub async fn get_account_playlists(&self) -> Result<AccountPlaylistsBundle> {
        let user_id = match self.get_me().await {
            Ok(me) => me.id,
            Err(_) => self
                .storage
                .get_settings()
                .auth_user
                .map(|u| u.id)
                .filter(|&id| id > 0)
                .ok_or_else(|| anyhow!("Chưa đăng nhập tài khoản SoundCloud"))?,
        };

        let fetch_created = async {
            let mut all = Vec::new();
            let mut next_url: Option<String> = Some(format!(
                "{SC_BASE_V2}/users/{}/playlists?limit=50&representation=full&linked_partitioning=1",
                user_id
            ));
            for _ in 0..4 {
                let Some(url) = next_url.take() else { break };
                match self.get_v2_json::<PagedCollection<ScPlaylist>>(&url, &[]).await {
                    Ok(page) => {
                        all.extend(page.collection.into_iter().filter(|p| p.id > 0));
                        next_url = page.next_href;
                    }
                    Err(_) => break,
                }
            }
            all
        };

        let fetch_liked = async {
            let mut all = Vec::new();
            let mut next_url: Option<String> = Some(format!(
                "{SC_BASE_V2}/users/{}/playlist_likes?limit=50&representation=full&linked_partitioning=1",
                user_id
            ));
            for _ in 0..4 {
                let Some(url) = next_url.take() else { break };
                match self
                    .get_v2_json::<PagedCollection<LikedPlaylistEnvelope>>(&url, &[])
                    .await
                {
                    Ok(page) => {
                        all.extend(
                            page.collection
                                .into_iter()
                                .filter_map(|env| env.playlist)
                                .filter(|p| p.id > 0),
                        );
                        next_url = page.next_href;
                    }
                    Err(_) => break,
                }
            }
            all
        };

        let (mut created_playlists, mut liked_playlists) =
            tokio::join!(fetch_created, fetch_liked);

        // Step 1: Upgrade existing playlist artwork_url or grab first track that already carries artwork
        for pl in created_playlists
            .iter_mut()
            .chain(liked_playlists.iter_mut())
        {
            if let Some(ref raw_art) = pl.artwork_url {
                pl.artwork_url = upgrade_sc_image_url(raw_art);
            }
            if pl.artwork_url.is_none() {
                if let Some(found) = pl.tracks.iter().find_map(|t| t.high_res_artwork()) {
                    pl.artwork_url = Some(found);
                }
            }
        }

        // Step 2: For playlists with empty `tracks` vec (`representation=compact` from `/playlist_likes`),
        // fetch lightweight `/playlists/{id}` summary concurrently to discover their first track ID / cover!
        let empty_track_pl_ids: Vec<u64> = created_playlists
            .iter()
            .chain(liked_playlists.iter())
            .filter(|pl| pl.artwork_url.is_none() && pl.tracks.is_empty() && pl.track_count > 0)
            .map(|pl| pl.id)
            .collect();

        if !empty_track_pl_ids.is_empty() {
            let fetched_summaries: Vec<(u64, ScPlaylist)> =
                stream::iter(empty_track_pl_ids.into_iter())
                    .map(|pid| async move {
                        let pl = self
                            .get_v2_json::<ScPlaylist>(&format!("/playlists/{pid}"), &[])
                            .await
                            .ok()?;
                        Some((pid, pl))
                    })
                    .buffer_unordered(6)
                    .filter_map(|x| async move { x })
                    .collect()
                    .await;

            let mut summary_map: std::collections::HashMap<u64, ScPlaylist> =
                fetched_summaries.into_iter().collect();

            for pl in created_playlists
                .iter_mut()
                .chain(liked_playlists.iter_mut())
            {
                if pl.artwork_url.is_none() {
                    if let Some(full_pl) = summary_map.remove(&pl.id) {
                        if let Some(ref art) = full_pl.artwork_url {
                            pl.artwork_url = upgrade_sc_image_url(art);
                        }
                        if pl.tracks.is_empty() {
                            pl.tracks = full_pl.tracks;
                        }
                        if pl.artwork_url.is_none() {
                            pl.artwork_url = pl.tracks.iter().find_map(|t| t.high_res_artwork());
                        }
                    }
                }
            }
        }

        // Step 3: Batch-hydrate up to 2 stub track IDs per remaining coverless playlist
        let mut rep_track_ids: Vec<u64> = Vec::new();
        for pl in created_playlists.iter().chain(liked_playlists.iter()) {
            if pl.artwork_url.is_none() {
                for tr in pl.tracks.iter().take(2) {
                    if tr.id > 0 {
                        rep_track_ids.push(tr.id);
                    }
                }
            }
        }
        rep_track_ids.sort_unstable();
        rep_track_ids.dedup();

        if !rep_track_ids.is_empty() {
            let mut art_map = std::collections::HashMap::new();
            for chunk in rep_track_ids.chunks(45) {
                let csv = chunk
                    .iter()
                    .map(|id| id.to_string())
                    .collect::<Vec<_>>()
                    .join(",");
                if let Ok(hydrated) = self
                    .get_v2_json::<Vec<ScTrack>>("/tracks", &[("ids", csv)])
                    .await
                {
                    for tr in hydrated {
                        if let Some(art) = tr.high_res_artwork() {
                            art_map.insert(tr.id, art);
                        }
                    }
                }
            }

            for pl in created_playlists
                .iter_mut()
                .chain(liked_playlists.iter_mut())
            {
                if pl.artwork_url.is_none() {
                    pl.artwork_url = pl
                        .tracks
                        .iter()
                        .take(2)
                        .find_map(|tr| art_map.get(&tr.id).cloned());
                }
            }
        }

        // Step 4: Final fallback to playlist owner's high-res avatar so 100% of playlists have a valid thumbnail
        for pl in created_playlists
            .iter_mut()
            .chain(liked_playlists.iter_mut())
        {
            if pl.artwork_url.is_none() {
                pl.artwork_url = pl
                    .user
                    .avatar_url
                    .as_deref()
                    .and_then(upgrade_sc_image_url);
            }
        }

        Ok(AccountPlaylistsBundle {
            created_playlists,
            liked_playlists,
        })
    }

    /// Paginates the logged-in account's Liked Tracks (`linked_partitioning=1`) for Infinite Scroll (`v1.9.0-rc.3`).
    pub async fn fetch_remote_likes_page(
        &self,
        cursor_url: Option<&str>,
        limit: usize,
    ) -> Result<crate::models::RemoteLikesPage> {
        let target_url = if let Some(cur) = cursor_url.map(str::trim).filter(|s| !s.is_empty()) {
            if !cur.starts_with("https://api-v2.soundcloud.com/users/") {
                bail!("Cursor SoundCloud Likes không hợp lệ");
            }
            cur.to_string()
        } else {
            let uid_opt = match self.get_me().await {
                Ok(me) => Some(me.id),
                Err(_) => self
                    .storage
                    .get_settings()
                    .auth_user
                    .map(|u| u.id)
                    .filter(|&id| id > 0),
            };
            let Some(uid) = uid_opt else {
                return Ok(crate::models::RemoteLikesPage {
                    tracks: self.storage.get_liked_tracks(),
                    next_cursor: None,
                });
            };
            format!(
                "{SC_BASE_V2}/users/{}/track_likes?limit={}&linked_partitioning=1",
                uid,
                limit.clamp(12, 80)
            )
        };

        let page: PagedCollection<LikedTrackEnvelope> =
            self.get_v2_json(&target_url, &[]).await?;
        let tracks: Vec<ScTrack> = page
            .collection
            .into_iter()
            .filter_map(|env| env.track)
            .filter(|t| t.id > 0 && !t.title.is_empty())
            .collect();
        self.storage.merge_remote_likes(tracks.clone());

        let safe_next = page
            .next_href
            .filter(|u| u.starts_with("https://api-v2.soundcloud.com/users/"));
        Ok(crate::models::RemoteLikesPage {
            tracks,
            next_cursor: safe_next,
        })
    }

    pub async fn sync_remote_like(&self, my_user_id: u64, track_id: u64, like: bool) -> Result<()> {
        let Some(auth) = self.auth_header() else {
            return Ok(());
        };
        let cid = self.ensure_client_id().await?;
        let url = format!("{SC_BASE_V2}/users/{my_user_id}/track_likes/{track_id}");
        let builder = if like {
            self.http.put(&url)
        } else {
            self.http.delete(&url)
        };
        let _ = builder
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth)
            .send()
            .await;
        Ok(())
    }

    /// Creates a new playlist directly on the logged-in user's SoundCloud account (`POST /playlists`).
    pub async fn create_sc_playlist(
        &self,
        title: &str,
        sharing_public: bool,
        initial_track_ids: &[u64],
    ) -> Result<ScPlaylist> {
        let auth = self
            .auth_header()
            .ok_or_else(|| anyhow!("Bạn cần đăng nhập SoundCloud để tạo Playlist trực tuyến"))?;
        let clean_title = title.trim();
        if clean_title.is_empty() {
            return Err(anyhow!("Tên Playlist không được để trống"));
        }
        let cid = self.ensure_client_id().await?;
        let url = format!("{SC_BASE_V2}/playlists");
        let body = serde_json::json!({
            "playlist": {
                "title": clean_title,
                "sharing": if sharing_public { "public" } else { "private" },
                "tracks": initial_track_ids
            }
        });
        let resp = self
            .http
            .post(&url)
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth)
            .json(&body)
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let txt = resp.text().await.unwrap_or_default();
            return Err(anyhow!("SoundCloud từ chối tạo Playlist ({status}): {txt}"));
        }
        let mut created = resp.json::<ScPlaylist>().await?;
        if let Some(ref art) = created.artwork_url {
            created.artwork_url = upgrade_sc_image_url(art);
        }
        Ok(created)
    }

    /// Appends `track_id` to an existing SoundCloud playlist owned by the logged-in user (`PUT /playlists/{id}`).
    pub async fn add_track_to_sc_playlist(
        &self,
        playlist_id: u64,
        track_id: u64,
    ) -> Result<ScPlaylist> {
        let auth = self
            .auth_header()
            .ok_or_else(|| anyhow!("Bạn cần đăng nhập SoundCloud để chỉnh sửa Playlist"))?;
        let cid = self.ensure_client_id().await?;

        let existing: ScPlaylist = self
            .get_v2_json(&format!("/playlists/{playlist_id}"), &[])
            .await?;
        let mut track_ids: Vec<u64> = existing
            .tracks
            .iter()
            .map(|t| t.id)
            .filter(|&id| id > 0)
            .collect();
        if !track_ids.contains(&track_id) {
            track_ids.push(track_id);
        }

        let url = format!("{SC_BASE_V2}/playlists/{playlist_id}");
        let body = serde_json::json!({
            "playlist": {
                "tracks": track_ids
            }
        });
        let resp = self
            .http
            .put(&url)
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth)
            .json(&body)
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let txt = resp.text().await.unwrap_or_default();
            return Err(anyhow!(
                "Không thể thêm bài vào Playlist SoundCloud ({status}): {txt}"
            ));
        }
        let mut updated = resp.json::<ScPlaylist>().await?;
        if let Some(ref art) = updated.artwork_url {
            updated.artwork_url = upgrade_sc_image_url(art);
        }
        Ok(updated)
    }

    /// Removes `track_id` from an existing SoundCloud playlist owned by the logged-in user (`PUT /playlists/{id}`).
    pub async fn remove_track_from_sc_playlist(
        &self,
        playlist_id: u64,
        track_id: u64,
    ) -> Result<ScPlaylist> {
        let auth = self
            .auth_header()
            .ok_or_else(|| anyhow!("Bạn cần đăng nhập SoundCloud để chỉnh sửa Playlist"))?;
        let cid = self.ensure_client_id().await?;

        let existing: ScPlaylist = self
            .get_v2_json(&format!("/playlists/{playlist_id}"), &[])
            .await?;
        let track_ids: Vec<u64> = existing
            .tracks
            .iter()
            .map(|t| t.id)
            .filter(|&id| id > 0 && id != track_id)
            .collect();

        let url = format!("{SC_BASE_V2}/playlists/{playlist_id}");
        let body = serde_json::json!({
            "playlist": {
                "tracks": track_ids
            }
        });
        let resp = self
            .http
            .put(&url)
            .query(&[("client_id", cid.as_str())])
            .header(AUTHORIZATION, auth)
            .json(&body)
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let txt = resp.text().await.unwrap_or_default();
            return Err(anyhow!(
                "Không thể xóa bài khỏi Playlist SoundCloud ({status}): {txt}"
            ));
        }
        let mut updated = resp.json::<ScPlaylist>().await?;
        if let Ok(hydrated) = self.hydrate_tracks(updated.tracks.clone()).await {
            updated.tracks = hydrated;
        }
        Ok(updated)
    }

    pub async fn get_waveform(&self, track_id: u64, waveform_url: Option<&str>) -> WaveformBars {
        const TARGET_BARS: usize = 180;
        if let Some(url) = waveform_url {
            if let Ok(resp) = self.http.get(url).send().await {
                if let Ok(raw) = resp.json::<RawWaveformJson>().await {
                    if !raw.samples.is_empty() {
                        let max_val = raw
                            .samples
                            .iter()
                            .copied()
                            .fold(1.0_f32, f32::max);
                        let chunk_size = (raw.samples.len() as f32 / TARGET_BARS as f32).max(1.0);
                        let mut bars = Vec::with_capacity(TARGET_BARS);
                        for i in 0..TARGET_BARS {
                            let start = ((i as f32) * chunk_size) as usize;
                            let end = (((i + 1) as f32) * chunk_size) as usize;
                            let slice =
                                &raw.samples[start.min(raw.samples.len() - 1)..end.min(raw.samples.len()).max(start + 1)];
                            let avg = slice.iter().sum::<f32>() / (slice.len() as f32);
                            bars.push((avg / max_val).clamp(0.08, 1.0));
                        }
                        return WaveformBars {
                            track_id,
                            samples: bars,
                        };
                    }
                }
            }
        }

        // Deterministic fallback waveform when track omits JSON waveform URL
        let mut samples = Vec::with_capacity(TARGET_BARS);
        let mut seed = track_id.wrapping_mul(6364136223846793005).wrapping_add(1);
        for i in 0..TARGET_BARS {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let rand_unit = ((seed >> 33) as f32) / (u32::MAX as f32);
            let envelope = ((i as f32 / TARGET_BARS as f32) * std::f32::consts::PI).sin();
            samples.push((0.22 + rand_unit * 0.55 * (0.4 + 0.6 * envelope)).clamp(0.12, 0.98));
        }
        WaveformBars { track_id, samples }
    }

    /// Selects the highest-compatibility & highest-quality transcoding supported by Symphonia (MP3 / AAC / fMP4).
    pub fn select_best_transcoding<'a>(
        track: &'a ScTrack,
        prefer_hq: bool,
    ) -> Option<(&'a ScTranscoding, &'static str, String)> {
        let transcodings = &track.media.as_ref()?.transcodings;
        if transcodings.is_empty() {
            return None;
        }

        let score_tc = |tc: &ScTranscoding| -> i32 {
            let mime = tc.format.mime_type.to_lowercase();
            let proto = tc.format.protocol.to_lowercase();
            let preset = tc.preset.to_lowercase();

            if mime.contains("mpegurl") {
                return -400; // Skip master ABR playlist; choose concrete audio stream
            }

            // Full tracks strongly outrank 30s Go+ previews (+180), while official 30s previews
            // remain playable (`PREVIEW 30S`) when a track is browser-DRM locked.
            let full_stream_bonus = if tc.snipped { -40 } else { 180 };

            let codec_score = if mime.contains("mp4") || mime.contains("aac") {
                if prefer_hq { 48 } else { 32 }
            } else if mime.contains("mpeg") || mime.contains("mp3") {
                42
            } else if mime.contains("ogg") && !mime.contains("opus") {
                24
            } else {
                -250
            };

            let bitrate_bonus = if preset.contains("256") {
                40
            } else if preset.contains("160") {
                28
            } else if preset.contains("96") || tc.quality.eq_ignore_ascii_case("lq") {
                -25
            } else {
                10
            };

            let quality_score = if tc.quality.eq_ignore_ascii_case("hq") && prefer_hq {
                55
            } else {
                20
            };

            let proto_score = if proto == "progressive" { 14 } else { 10 };
            full_stream_bonus + codec_score + bitrate_bonus + quality_score + proto_score
        };

        let best = transcodings.iter().max_by_key(|tc| score_tc(tc))?;
        if score_tc(best) < -100 {
            return None;
        }
        let mime = best.format.mime_type.to_lowercase();
        let preset = best.preset.to_lowercase();
        let ext = if mime.contains("mp4") || mime.contains("aac") {
            "m4a"
        } else if mime.contains("ogg") {
            "ogg"
        } else {
            "mp3"
        };
        let label = if best.snipped {
            format!("PREVIEW 30S • {}", ext.to_uppercase())
        } else {
            let kbps = if best.quality.eq_ignore_ascii_case("hq") || preset.contains("256") {
                "HQ 256kbps"
            } else if preset.contains("160") {
                "HQ 160kbps"
            } else {
                "SQ 128kbps"
            };
            format!("{} • {}", kbps, ext.to_uppercase())
        };
        Some((best, ext, label))
    }

    /// Opens a low-latency progressive audio stream starting at `start_offset_ms` (supports <400ms startup
    /// and instant segment-jump seeking even on 3-hour DJ mixsets).
    pub async fn open_progressive_stream(
        &self,
        track: &ScTrack,
        prefer_hq: bool,
        start_offset_ms: u64,
        cache_save_path: Option<std::path::PathBuf>,
    ) -> Result<(ProgressiveAudioBuffer, &'static str, String, u64, u64)> {
        let full_track = if track.is_full_track() {
            track.clone()
        } else {
            self.get_track(track.id).await?
        };

        let (tc, ext, quality_label) = Self::select_best_transcoding(&full_track, prefer_hq)
            .ok_or_else(|| {
                anyhow!(
                    "Bài nhạc không có luồng stream khả dụng (có thể bị giới hạn vùng hoặc Go+)"
                )
            })?;

        let mut extra_q = Vec::new();
        if let Some(ref tr_auth) = full_track.track_authorization {
            if !tr_auth.is_empty() {
                extra_q.push(("track_authorization", tr_auth.clone()));
            }
        }
        let stream_info: StreamUrlResponse = self.get_v2_json(&tc.url, &extra_q).await?;

        // Case A: Progressive HTTP stream
        if tc.format.protocol.eq_ignore_ascii_case("progressive") {
            let mut resp = self.http.get(&stream_info.url).send().await?;
            if !resp.status().is_success() {
                bail!("Progressive stream HTTP {}", resp.status());
            }

            let prog_buf = ProgressiveAudioBuffer::new();
            let mut prebuffered = 0usize;
            while prebuffered < 192 * 1024 {
                match resp.chunk().await? {
                    Some(ch) => {
                        prebuffered += ch.len();
                        prog_buf.push_chunk(&ch);
                    }
                    None => {
                        prog_buf.finish();
                        return Ok((prog_buf, ext, quality_label, 0, start_offset_ms));
                    }
                }
            }

            let bg_buf = prog_buf.clone();
            tokio::spawn(async move {
                while !bg_buf.is_aborted() {
                    match resp.chunk().await {
                        Ok(Some(ch)) => bg_buf.push_chunk(&ch),
                        Ok(None) => {
                            bg_buf.finish();
                            if let Some(save_p) = cache_save_path {
                                if let Some(all) = bg_buf.take_completed_bytes() {
                                    if all.len() <= 35 * 1024 * 1024 {
                                        let _ = tokio::fs::write(save_p.with_extension(ext), all).await;
                                    }
                                }
                            }
                            break;
                        }
                        Err(_) => {
                            bg_buf.finish();
                            break;
                        }
                    }
                }
            });

            return Ok((prog_buf, ext, quality_label, 0, start_offset_ms));
        }

        // Case B: HLS (.m3u8) segmented stream (fMP4 `ftypiso5` / MP3 / AES-128)
        let m3u8_text = self
            .http
            .get(&stream_info.url)
            .send()
            .await?
            .text()
            .await?;

        let base_url = url::Url::parse(&stream_info.url).ok();
        let resolve_uri = |raw_uri: &str| -> String {
            if raw_uri.starts_with("http://") || raw_uri.starts_with("https://") {
                raw_uri.to_string()
            } else if let Some(ref b) = base_url {
                b.join(raw_uri)
                    .map(|u| u.to_string())
                    .unwrap_or_else(|_| raw_uri.to_string())
            } else {
                raw_uri.to_string()
            }
        };

        let mut init_map_url: Option<String> = None;
        let mut aes_key_url: Option<String> = None;
        let mut aes_iv: Option<[u8; 16]> = None;
        let mut segments: Vec<(f64, String)> = Vec::new();
        let mut pending_dur_sec: f64 = 10.0;

        let uri_attr_re = Regex::new(r#"URI="([^"]+)""#).unwrap();
        let iv_attr_re = Regex::new(r#"IV=0[xX]([0-9a-fA-F]{32})"#).unwrap();

        for line in m3u8_text.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix("#EXTINF:") {
                let num_part = rest.split(',').next().unwrap_or("10.0").trim();
                pending_dur_sec = num_part.parse::<f64>().unwrap_or(10.0).max(0.1);
            } else if trimmed.starts_with("#EXT-X-MAP:") {
                if let Some(caps) = uri_attr_re.captures(trimmed) {
                    init_map_url = Some(resolve_uri(&caps[1]));
                }
            } else if trimmed.starts_with("#EXT-X-KEY:") && trimmed.contains("METHOD=AES-128") {
                if let Some(caps) = uri_attr_re.captures(trimmed) {
                    aes_key_url = Some(resolve_uri(&caps[1]));
                }
                if let Some(caps) = iv_attr_re.captures(trimmed) {
                    if let Ok(iv_bytes) = decode_hex_16(&caps[1]) {
                        aes_iv = Some(iv_bytes);
                    }
                }
            } else if !trimmed.starts_with('#') {
                segments.push((pending_dur_sec, resolve_uri(trimmed)));
            }
        }

        if segments.is_empty() {
            bail!("Playlist HLS trống");
        }

        let aes_key: Option<[u8; 16]> = if let Some(key_url) = aes_key_url {
            let mut req = self.http.get(&key_url);
            if is_trusted_sc_api_host(&key_url) {
                if let Some(auth) = self.auth_header() {
                    req = req.header(AUTHORIZATION, auth);
                }
            }
            let key_bytes = req.send().await?.bytes().await?;
            if key_bytes.len() == 16 {
                let mut arr = [0u8; 16];
                arr.copy_from_slice(&key_bytes);
                Some(arr)
            } else {
                bail!("HLS AES-128 key không hợp lệ");
            }
        } else {
            None
        };

        // Locate target starting segment from `start_offset_ms`
        let target_sec = start_offset_ms as f64 / 1000.0;
        let mut accum_sec = 0.0_f64;
        let mut start_seg_idx = 0usize;
        for (idx, (seg_dur, _)) in segments.iter().enumerate() {
            if accum_sec + seg_dur > target_sec || idx + 1 == segments.len() {
                start_seg_idx = idx;
                break;
            }
            accum_sec += seg_dur;
        }
        let base_start_ms = (accum_sec * 1000.0) as u64;
        let intra_skip_ms = start_offset_ms.saturating_sub(base_start_ms);

        let prog_buf = ProgressiveAudioBuffer::new();

        // 1. Push fMP4 initialization header (`ftyp` + `moov`) first if present
        if let Some(map_url) = init_map_url {
            let init_bytes = self.http.get(&map_url).send().await?.bytes().await?;
            prog_buf.push_chunk(&init_bytes);
        }

        let decrypt_seg = |idx: usize, raw: bytes::Bytes| -> Result<Vec<u8>> {
            if let Some(key) = aes_key {
                let iv = aes_iv.unwrap_or_else(|| {
                    let mut seq_iv = [0u8; 16];
                    seq_iv[8..16].copy_from_slice(&(idx as u64).to_be_bytes());
                    seq_iv
                });
                let mut buf = raw.to_vec();
                let dec = Aes128CbcDec::new(&key.into(), &iv.into())
                    .decrypt_padded_mut::<Pkcs7>(&mut buf)
                    .map_err(|_| anyhow!("Giải mã HLS AES-128 lỗi ở segment #{idx}"))?;
                Ok(dec.to_vec())
            } else {
                Ok(raw.to_vec())
            }
        };

        // 2. Prebuffer only the first 2 segments (~200 KB) so playback begins in <400ms!
        let prebuffer_end = (start_seg_idx + 2).min(segments.len());
        for idx in start_seg_idx..prebuffer_end {
            let raw = self.http.get(&segments[idx].1).send().await?.bytes().await?;
            let clean = decrypt_seg(idx, raw)?;
            prog_buf.push_chunk(&clean);
        }

        if prebuffer_end >= segments.len() {
            prog_buf.finish();
            return Ok((prog_buf, ext, quality_label, base_start_ms, intra_skip_ms));
        }

        // 3. Stream remaining segments asynchronously into `prog_buf`
        let remaining: Vec<(usize, String)> = segments
            .into_iter()
            .enumerate()
            .skip(prebuffer_end)
            .map(|(i, (_, u))| (i, u))
            .collect();

        let bg_buf = prog_buf.clone();
        let client = self.http.clone();
        let save_cache = if start_seg_idx == 0 {
            cache_save_path
        } else {
            None
        };

        tokio::spawn(async move {
            let mut seg_stream = stream::iter(remaining.into_iter())
                .map(|(idx, seg_url)| {
                    let c = client.clone();
                    async move {
                        let b = c.get(&seg_url).send().await?.bytes().await?;
                        Ok::<(usize, bytes::Bytes), anyhow::Error>((idx, b))
                    }
                })
                .buffered(4);

            let mut all_ok = true;
            while !bg_buf.is_aborted() {
                match seg_stream.next().await {
                    Some(Ok((idx, raw))) => {
                        if let Some(key) = aes_key {
                            let iv = aes_iv.unwrap_or_else(|| {
                                let mut seq_iv = [0u8; 16];
                                seq_iv[8..16].copy_from_slice(&(idx as u64).to_be_bytes());
                                seq_iv
                            });
                            let mut buf = raw.to_vec();
                            if let Ok(dec) = Aes128CbcDec::new(&key.into(), &iv.into())
                                .decrypt_padded_mut::<Pkcs7>(&mut buf)
                            {
                                bg_buf.push_chunk(dec);
                            } else {
                                all_ok = false;
                                break;
                            }
                        } else {
                            bg_buf.push_chunk(&raw);
                        }
                    }
                    Some(Err(_)) => {
                        all_ok = false;
                        break;
                    }
                    None => break,
                }
            }

            bg_buf.finish();
            if all_ok && !bg_buf.is_aborted() {
                if let Some(save_p) = save_cache {
                    if let Some(all) = bg_buf.take_completed_bytes() {
                        if all.len() <= 35 * 1024 * 1024 {
                            let clean_bytes = if ext == "m4a" {
                                crate::mp4_muxer::remux_fmp4_to_seekable_m4a(&all)
                                    .unwrap_or(all)
                            } else {
                                all
                            };
                            let _ = tokio::fs::write(save_p.with_extension(ext), clean_bytes).await;
                        }
                    }
                }
            }
        });

        Ok((prog_buf, ext, quality_label, base_start_ms, intra_skip_ms))
    }

    /// Downloads complete playable audio bytes (Progressive or HLS `.m3u8` with `EXT-X-MAP` & `AES-128` support).
    pub async fn fetch_audio_bytes_with_progress<F>(
        &self,
        track: &ScTrack,
        prefer_hq: bool,
        mut on_progress: F,
    ) -> Result<(Vec<u8>, &'static str, String)>
    where
        F: FnMut(u8),
    {
        let full_track = if track.is_full_track() {
            track.clone()
        } else {
            self.get_track(track.id).await?
        };

        let (tc, ext, quality_label) = Self::select_best_transcoding(&full_track, prefer_hq)
            .ok_or_else(|| anyhow!("Track không có luồng stream hợp lệ (có thể bị giới hạn vùng địa lý hoặc Go+ độc quyền)"))?;

        on_progress(5);
        let mut dl_extra_q = Vec::new();
        if let Some(ref tr_auth) = full_track.track_authorization {
            if !tr_auth.is_empty() {
                dl_extra_q.push(("track_authorization", tr_auth.clone()));
            }
        }
        let stream_info: StreamUrlResponse = self.get_v2_json(&tc.url, &dl_extra_q).await?;
        on_progress(10);

        if tc.format.protocol.eq_ignore_ascii_case("progressive") {
            let mut resp = self.http.get(&stream_info.url).send().await?;
            if !resp.status().is_success() {
                bail!("Progressive stream HTTP {}", resp.status());
            }
            let total = resp.content_length().unwrap_or(0);
            let mut buf = Vec::with_capacity(total as usize);
            while let Some(chunk) = resp.chunk().await? {
                buf.extend_from_slice(&chunk);
                if total > 0 {
                    let pct = 10 + ((buf.len() as f64 / total as f64) * 85.0) as u8;
                    on_progress(pct.min(96));
                }
            }
            on_progress(100);
            return Ok((buf, ext, quality_label));
        }

        // HLS (.m3u8) stream resolution + AES-128 decryption + fMP4 EXT-X-MAP init segment
        let m3u8_text = self
            .http
            .get(&stream_info.url)
            .send()
            .await?
            .text()
            .await?;

        let base_url = url::Url::parse(&stream_info.url).ok();
        let resolve_uri = |raw_uri: &str| -> String {
            if raw_uri.starts_with("http://") || raw_uri.starts_with("https://") {
                raw_uri.to_string()
            } else if let Some(ref b) = base_url {
                b.join(raw_uri)
                    .map(|u| u.to_string())
                    .unwrap_or_else(|_| raw_uri.to_string())
            } else {
                raw_uri.to_string()
            }
        };

        let mut init_map_url: Option<String> = None;
        let mut aes_key_url: Option<String> = None;
        let mut aes_iv: Option<[u8; 16]> = None;
        let mut segment_urls: Vec<String> = Vec::new();

        let uri_attr_re = Regex::new(r#"URI="([^"]+)""#).unwrap();
        let iv_attr_re = Regex::new(r#"IV=0[xX]([0-9a-fA-F]{32})"#).unwrap();

        for line in m3u8_text.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if trimmed.starts_with("#EXT-X-MAP:") {
                if let Some(caps) = uri_attr_re.captures(trimmed) {
                    init_map_url = Some(resolve_uri(&caps[1]));
                }
            } else if trimmed.starts_with("#EXT-X-KEY:") && trimmed.contains("METHOD=AES-128") {
                if let Some(caps) = uri_attr_re.captures(trimmed) {
                    aes_key_url = Some(resolve_uri(&caps[1]));
                }
                if let Some(caps) = iv_attr_re.captures(trimmed) {
                    if let Ok(iv_bytes) = decode_hex_16(&caps[1]) {
                        aes_iv = Some(iv_bytes);
                    }
                }
            } else if !trimmed.starts_with('#') {
                segment_urls.push(resolve_uri(trimmed));
            }
        }

        if segment_urls.is_empty() {
            bail!("Playlist HLS trống");
        }

        let aes_key: Option<[u8; 16]> = if let Some(key_url) = aes_key_url {
            let mut req = self.http.get(&key_url);
            if is_trusted_sc_api_host(&key_url) {
                if let Some(auth) = self.auth_header() {
                    req = req.header(AUTHORIZATION, auth);
                }
            }
            let key_bytes = req.send().await?.bytes().await?;
            if key_bytes.len() == 16 {
                let mut arr = [0u8; 16];
                arr.copy_from_slice(&key_bytes);
                Some(arr)
            } else {
                bail!("HLS AES-128 key không hợp lệ ({} bytes)", key_bytes.len());
            }
        } else {
            None
        };

        let mut output = Vec::with_capacity(segment_urls.len() * 160_000);
        if let Some(map_url) = init_map_url {
            let init_bytes = self.http.get(&map_url).send().await?.bytes().await?;
            output.extend_from_slice(&init_bytes);
        }

        let total_segs = segment_urls.len();
        let http = self.http.clone();

        let mut fetched_stream = stream::iter(segment_urls.into_iter().enumerate())
            .map(|(idx, seg_url)| {
                let client = http.clone();
                async move {
                    let bytes = client.get(&seg_url).send().await?.bytes().await?;
                    Ok::<(usize, bytes::Bytes), anyhow::Error>((idx, bytes))
                }
            })
            .buffered(6);

        let mut completed = 0usize;
        while let Some(item) = fetched_stream.next().await {
            let (idx, seg_bytes) = item?;
            if let Some(key) = aes_key {
                let iv = aes_iv.unwrap_or_else(|| {
                    let mut seq_iv = [0u8; 16];
                    seq_iv[8..16].copy_from_slice(&(idx as u64).to_be_bytes());
                    seq_iv
                });
                let mut buf = seg_bytes.to_vec();
                let decrypted = Aes128CbcDec::new(&key.into(), &iv.into())
                    .decrypt_padded_mut::<Pkcs7>(&mut buf)
                    .map_err(|_| anyhow!("Giải mã HLS AES-128 thất bại ở segment #{idx}"))?;
                output.extend_from_slice(decrypted);
            } else {
                output.extend_from_slice(&seg_bytes);
            }

            completed += 1;
            let pct = 12 + ((completed as f64 / total_segs as f64) * 85.0) as u8;
            on_progress(pct.min(98));
        }

        on_progress(100);
        Ok((output, ext, quality_label))
    }

    /// Attempts to download the artist's untouched original master file via `/tracks/{id}/download`
    /// whenever the artist enabled direct SoundCloud downloads (`downloadable && has_downloads_left`).
    pub async fn try_fetch_original_master_file<F>(
        &self,
        track: &ScTrack,
        mut on_progress: F,
    ) -> Option<(Vec<u8>, &'static str)>
    where
        F: FnMut(u8),
    {
        if !track.downloadable || !track.has_downloads_left {
            return None;
        }
        let info: OriginalDownloadResponse = self
            .get_v2_json(&format!("/tracks/{}/download", track.id), &[])
            .await
            .ok()?;
        let dl_url = info.redirect_uri?;
        let mut resp = self.http.get(&dl_url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();

        let ext = if content_type.contains("flac") || dl_url.contains(".flac") {
            "flac"
        } else if content_type.contains("wav") || dl_url.contains(".wav") {
            "wav"
        } else if content_type.contains("mp4")
            || content_type.contains("m4a")
            || dl_url.contains(".m4a")
        {
            "m4a"
        } else {
            "mp3"
        };

        let total = resp.content_length().unwrap_or(0);
        let mut buf = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
        while let Ok(Some(chunk)) = resp.chunk().await {
            buf.extend_from_slice(&chunk);
            if total > 0 {
                let pct = 5 + ((buf.len() as f64 / total as f64) * 87.0) as u8;
                on_progress(pct.min(92));
            }
        }

        if buf.len() < 4096 {
            return None;
        }
        Some((buf, ext))
    }
}

pub fn is_trusted_sc_api_host(raw_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    h == "api-v2.soundcloud.com"
        || h == "api.soundcloud.com"
        || h == "soundcloud.com"
        || h.ends_with(".soundcloud.com")
        || h.ends_with(".sndcdn.com")
}

pub fn is_trusted_sc_permalink(raw_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    h == "soundcloud.com"
        || h == "www.soundcloud.com"
        || h == "m.soundcloud.com"
        || h == "on.soundcloud.com"
}

fn decode_hex_16(hex_str: &str) -> Result<[u8; 16]> {
    if hex_str.len() != 32 {
        bail!("Invalid hex IV length");
    }
    let mut out = [0u8; 16];
    for i in 0..16 {
        out[i] = u8::from_str_radix(&hex_str[i * 2..i * 2 + 2], 16)?;
    }
    Ok(out)
}

/// Extracts a clean SoundCloud `oauth_token` (legacy `2-...` or modern Web JWT `eyJ...`)
/// from raw paste, `oauth_token=...;`, `Authorization: OAuth ...`, or cURL snippet.
pub fn extract_clean_oauth_token(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(idx) = trimmed.find("oauth_token=") {
        let after = &trimmed[idx + "oauth_token=".len()..];
        let end = after
            .find([';', '"', '\'', ' ', '\r', '\n', '&'])
            .unwrap_or(after.len());
        let candidate = after[..end].trim();
        if !candidate.is_empty() {
            return candidate.to_string();
        }
    }
    for line in trimmed.lines() {
        let lower = line.to_ascii_lowercase();
        if let Some(pos) = lower.find("authorization") {
            let after_key = &line[pos + "authorization".len()..];
            let after_sep = after_key
                .trim_start()
                .trim_start_matches([':', '=', '"', '\'', ' ']);
            let scheme_stripped = after_sep
                .strip_prefix("OAuth ")
                .or_else(|| after_sep.strip_prefix("oauth "))
                .or_else(|| after_sep.strip_prefix("Bearer "))
                .or_else(|| after_sep.strip_prefix("bearer "))
                .unwrap_or(after_sep)
                .trim_start();
            let end = scheme_stripped
                .find(['\'', '"', ';', ' ', '\r', '\n', ',', '}'])
                .unwrap_or(scheme_stripped.len());
            let tok = scheme_stripped[..end].trim();
            if tok.len() >= 10 {
                return tok.to_string();
            }
        }
    }
    trimmed
        .trim_start_matches("OAuth ")
        .trim_start_matches("oauth ")
        .trim_start_matches("Bearer ")
        .trim_matches(|c| matches!(c, '"' | '\'' | ';'))
        .trim()
        .to_string()
}
