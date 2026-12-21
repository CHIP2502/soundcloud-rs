use crate::api::SoundCloudClient;
use crate::models::{ImportPlaylistResult, ScTrack};
use crate::storage::StorageManager;
use anyhow::{anyhow, Result};
use regex::Regex;
use reqwest::header::USER_AGENT;
use reqwest::redirect::Policy;
use reqwest::Client;
use std::time::Duration;
use url::{Host, Url};

const MAX_IMPORT_BYTES: usize = 2 * 1024 * 1024;
const MAX_IMPORT_SEEDS: usize = 45;
const IMPORT_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Clone)]
struct TrackSeed {
    artist: String,
    title: String,
}

/// Strictly validates allowlisted public streaming playlist URLs (Spotify, YouTube,
/// YouTube Music, Apple Music, Deezer, Tidal) — blocks IP literals, non-HTTPS, and custom ports.
fn validate_allowlisted_playlist_url(raw: &str) -> Result<(Url, &'static str)> {
    let parsed = Url::parse(raw.trim()).map_err(|_| anyhow!("URL playlist không hợp lệ"))?;
    if parsed.scheme() != "https" {
        return Err(anyhow!("Chỉ hỗ trợ link playlist HTTPS công khai"));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err(anyhow!("URL không được chứa cổng tùy chỉnh hoặc thông tin xác thực"));
    }
    let Some(Host::Domain(host_raw)) = parsed.host() else {
        return Err(anyhow!("Không cho phép địa chỉ IP trực tiếp"));
    };
    let host = host_raw.trim_end_matches('.').to_ascii_lowercase();
    let platform = match host.as_str() {
        "open.spotify.com" => "Spotify",
        "youtube.com" | "www.youtube.com" | "m.youtube.com" => "YouTube",
        "music.youtube.com" => "YouTube Music",
        "music.apple.com" => "Apple Music",
        "deezer.com" | "www.deezer.com" | "api.deezer.com" => "Deezer",
        "tidal.com" | "www.tidal.com" | "listen.tidal.com" => "Tidal",
        "music.amazon.com" => "Amazon Music",
        "resso.com" | "www.resso.com" | "m.resso.com" => "Resso",
        _ => {
            return Err(anyhow!(
                "Nền tảng chưa hỗ trợ URL trực tiếp ({host}). Hãy dùng Spotify, YouTube, YouTube Music, Apple Music, Deezer, Tidal, Amazon Music, Resso hoặc dán danh sách 'Nghệ sĩ - Tên bài'."
            ))
        }
    };
    Ok((parsed, platform))
}

async fn fetch_safe_public_html(url_str: &str) -> Result<(String, &'static str)> {
    let (mut cur_url, mut platform) = validate_allowlisted_playlist_url(url_str)?;
    let client = Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .timeout(Duration::from_secs(14))
        .build()?;

    let mut resp_opt = None;
    for _ in 0..=4 {
        let r = client
            .get(cur_url.clone())
            .header(USER_AGENT, IMPORT_UA)
            .send()
            .await?;
        if r.status().is_redirection() {
            let loc = r
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| anyhow!("Redirect thiếu Location"))?;
            let joined = cur_url.join(loc.trim())?;
            let (validated, next_plat) = validate_allowlisted_playlist_url(joined.as_str())?;
            cur_url = validated;
            platform = next_plat;
            continue;
        }
        resp_opt = Some(r);
        break;
    }

    let mut resp = resp_opt.ok_or_else(|| anyhow!("Quá số lần chuyển hướng URL"))?;
    if !resp.status().is_success() {
        return Err(anyhow!("{platform} trả về mã HTTP {}", resp.status()));
    }
    let mut bytes = Vec::with_capacity(16 * 1024);
    while let Some(chunk) = resp.chunk().await? {
        if bytes.len() + chunk.len() > MAX_IMPORT_BYTES {
            break;
        }
        bytes.extend_from_slice(&chunk);
    }
    let html = String::from_utf8_lossy(&bytes).into_owned();
    Ok((html, platform))
}

fn decode_html_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&ndash;", "-")
        .replace("&mdash;", "-")
}

fn extract_seeds_from_html(html: &str, platform: &str) -> (String, Vec<TrackSeed>) {
    let title_re = Regex::new(r#"(?i)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']"#).ok();
    let page_title = title_re
        .and_then(|re| re.captures(html))
        .and_then(|c| c.get(1))
        .map(|m| decode_html_entities(m.as_str().trim()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("Imported từ {platform}"));

    let mut seeds = Vec::new();
    let mut seen = std::collections::HashSet::new();

    // 1. JSON-embedded track objects (`"name":"...","artists":[{"name":"..."}]` or YouTube `"title":{"runs":[{"text":"..."}]}`)
    if let Ok(re_yt) = Regex::new(r#""title":\{"runs":\[\{"text":"([^"\\]{2,110})"\}\]"#) {
        for cap in re_yt.captures_iter(html) {
            let raw = decode_html_entities(&cap[1]);
            if raw.eq_ignore_ascii_case(&page_title) || raw.contains("YouTube") {
                continue;
            }
            if let Some(seed) = parse_line_to_seed(&raw) {
                let key = format!("{}|{}", seed.artist.to_lowercase(), seed.title.to_lowercase());
                if seen.insert(key) {
                    seeds.push(seed);
                    if seeds.len() >= MAX_IMPORT_SEEDS {
                        return (page_title, seeds);
                    }
                }
            }
        }
    }

    // 2. Spotify / Apple Music / Deezer meta song description or JSON-LD track names
    if let Ok(re_name) = Regex::new(r#""name"\s*:\s*"([^"\\]{2,100})""#) {
        for cap in re_name.captures_iter(html) {
            let val = decode_html_entities(cap[1].trim());
            if val.len() < 2
                || val == page_title
                || matches!(
                    val.as_str(),
                    "Spotify" | "Apple Music" | "Deezer" | "Music" | "Playlist"
                )
            {
                continue;
            }
            let key = val.to_lowercase();
            if seen.insert(key) {
                seeds.push(TrackSeed {
                    artist: String::new(),
                    title: val,
                });
                if seeds.len() >= MAX_IMPORT_SEEDS {
                    break;
                }
            }
        }
    }

    (page_title, seeds)
}

fn parse_line_to_seed(line: &str) -> Option<TrackSeed> {
    let mut trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    // Strip leading numbering like "1. " or "01) "
    if let Some(idx) = trimmed.find(['.', ')']) {
        if idx <= 3 && trimmed[..idx].chars().all(|c| c.is_ascii_digit()) {
            trimmed = trimmed[idx + 1..].trim();
        }
    }
    if trimmed.len() < 2 {
        return None;
    }

    for sep in [" - ", " – ", " — ", "\t", ","] {
        if let Some((a, b)) = trimmed.split_once(sep) {
            let left = a.trim().trim_matches('"');
            let right = b.trim().trim_matches('"');
            if !left.is_empty() && !right.is_empty() {
                return Some(TrackSeed {
                    artist: left.to_string(),
                    title: right.to_string(),
                });
            }
        }
    }

    Some(TrackSeed {
        artist: String::new(),
        title: trimmed.trim_matches('"').to_string(),
    })
}

/// Imports a playlist either from an allowlisted HTTPS streaming URL OR from pasted
/// multi-line text / CSV (`Artist - Title`), matches tracks on SoundCloud, and creates a `LocalPlaylist`.
pub async fn import_external_playlist(
    api: &SoundCloudClient,
    storage: &StorageManager,
    raw_input: &str,
    custom_title: Option<&str>,
) -> Result<ImportPlaylistResult> {
    let trimmed = raw_input.trim();
    if trimmed.is_empty() {
        return Err(anyhow!("Vui lòng dán link playlist hoặc danh sách bài hát"));
    }

    let (detected_title, source_platform, seeds) = if !trimmed.contains('\n')
        && (trimmed.contains("://")
            || trimmed.starts_with("www.")
            || trimmed.starts_with("http:")
            || trimmed.starts_with("file:"))
    {
        // Check if Deezer public API can be queried directly for rich artist + title pairs
        if let Ok((parsed, plat)) = validate_allowlisted_playlist_url(trimmed) {
            if plat == "Deezer" {
                if let Some(pl_id) = parsed
                    .path_segments()
                    .and_then(|segs| segs.skip_while(|s| *s != "playlist").nth(1))
                    .filter(|id| id.chars().all(|c| c.is_ascii_digit()))
                {
                    let api_url = format!("https://api.deezer.com/playlist/{pl_id}");
                    if let Ok((json_txt, _)) = fetch_safe_public_html(&api_url).await {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&json_txt) {
                            let pl_name = val
                                .get("title")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Deezer Playlist")
                                .to_string();
                            let mut dz_seeds = Vec::new();
                            if let Some(arr) = val
                                .get("tracks")
                                .and_then(|t| t.get("data"))
                                .and_then(|d| d.as_array())
                            {
                                for item in arr.iter().take(MAX_IMPORT_SEEDS) {
                                    let t = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
                                    let a = item
                                        .get("artist")
                                        .and_then(|ar| ar.get("name"))
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("");
                                    if !t.is_empty() {
                                        dz_seeds.push(TrackSeed {
                                            artist: a.to_string(),
                                            title: t.to_string(),
                                        });
                                    }
                                }
                            }
                            if !dz_seeds.is_empty() {
                                return finalize_seed_matching(
                                    api,
                                    storage,
                                    custom_title.unwrap_or(&pl_name),
                                    "Deezer",
                                    dz_seeds,
                                )
                                .await;
                            }
                        }
                    }
                }
            }
        }

        let (html, plat) = fetch_safe_public_html(trimmed).await?;
        let (page_title, extracted) = extract_seeds_from_html(&html, plat);
        if extracted.is_empty() {
            return Err(anyhow!(
                "Không trích xuất được danh sách bài từ trang {plat} (có thể trang yêu cầu JS/đăng nhập). Bạn có thể copy & dán thẳng danh sách 'Nghệ sĩ - Tên bài' vào ô bên dưới!"
            ));
        }
        (page_title, plat.to_string(), extracted)
    } else {
        let mut list = Vec::new();
        for line in trimmed.lines().take(200) {
            if let Some(s) = parse_line_to_seed(line) {
                list.push(s);
                if list.len() >= MAX_IMPORT_SEEDS {
                    break;
                }
            }
        }
        if list.is_empty() {
            return Err(anyhow!("Không tìm thấy dòng 'Nghệ sĩ - Tên bài' hợp lệ nào"));
        }
        (
            "Playlist Nhập Nhanh".to_string(),
            "Tracklist / CSV".to_string(),
            list,
        )
    };

    let final_title = custom_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&detected_title);

    finalize_seed_matching(api, storage, final_title, &source_platform, seeds).await
}

async fn finalize_seed_matching(
    api: &SoundCloudClient,
    storage: &StorageManager,
    title: &str,
    source_platform: &str,
    seeds: Vec<TrackSeed>,
) -> Result<ImportPlaylistResult> {
    let total_seeds = seeds.len();
    let mut matched_tracks: Vec<ScTrack> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    for seed in seeds {
        let q = if seed.artist.is_empty() {
            seed.title.clone()
        } else {
            format!("{} {}", seed.artist, seed.title)
        };
        if let Ok(results) = api.search_tracks(&q, 3, 0).await {
            if let Some(first) = results.into_iter().find(|t| t.id > 0 && !seen_ids.contains(&t.id))
            {
                seen_ids.insert(first.id);
                matched_tracks.push(first);
            }
        }
    }

    if matched_tracks.is_empty() {
        return Err(anyhow!(
            "Không tìm thấy bài hát tương ứng nào trên SoundCloud từ {total_seeds} mục."
        ));
    }

    let desc = format!(
        "Nhập từ {source_platform} ({}/{} bài khớp trên SoundCloud)",
        matched_tracks.len(),
        total_seeds
    );
    let created = storage.create_local_playlist(title.to_string(), desc);
    for tr in &matched_tracks {
        let _ = storage.add_track_to_playlist(&created.id, tr.clone());
    }

    let hydrated = storage
        .get_local_playlists()
        .into_iter()
        .find(|p| p.id == created.id)
        .unwrap_or(created);

    Ok(ImportPlaylistResult {
        matched_count: matched_tracks.len(),
        total_seeds,
        source_platform: source_platform.to_string(),
        playlist: hydrated,
    })
}
