use crate::models::{LyricLine, LyricWord, TrackLyrics};
use crate::storage::StorageManager;
use parking_lot::Mutex;
use reqwest::header::USER_AGENT;
use reqwest::Client;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

const MAX_LYRICS_BYTES: usize = 512 * 1024;
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(5);
/// Aggregate wall-clock budget across all sequential lyrics providers (`v1.9.0-rc.3` hardening).
pub const TOTAL_LYRICS_TIMEOUT: Duration = Duration::from_secs(12);
const NEUTRAL_UA: &str = "SoundCloudRS/0.9.0-rc.3 (Desktop Audio Player)";

const EDITION_REMIX: u16 = 1 << 0;
const EDITION_LIVE: u16 = 1 << 1;
const EDITION_ACOUSTIC: u16 = 1 << 2;
const EDITION_SPED_UP: u16 = 1 << 3;
const EDITION_SLOWED: u16 = 1 << 4;
const EDITION_INSTRUMENTAL: u16 = 1 << 5;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrcLibDto {
    #[serde(default)]
    track_name: Option<String>,
    #[serde(default)]
    artist_name: Option<String>,
    #[serde(default)]
    duration: Option<f64>,
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
    #[serde(default)]
    instrumental: bool,
}

#[derive(Debug, Deserialize)]
struct NetEaseSearchDto {
    result: Option<NetEaseSongsWrap>,
}

#[derive(Debug, Deserialize)]
struct NetEaseSongsWrap {
    #[serde(default)]
    songs: Vec<NetEaseSongItem>,
}

#[derive(Debug, Deserialize)]
struct NetEaseArtistItem {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct NetEaseSongItem {
    id: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    artists: Vec<NetEaseArtistItem>,
    #[serde(default)]
    duration: u64,
}

#[derive(Debug, Deserialize)]
struct NetEaseLyricEnvelope {
    lrc: Option<NetEaseTextWrap>,
    yrc: Option<NetEaseTextWrap>,
}

#[derive(Debug, Deserialize)]
struct NetEaseTextWrap {
    lyric: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PlainLyricsDto {
    lyrics: Option<String>,
}

struct RankedCandidate {
    lyrics: TrackLyrics,
    score: f64,
}

pub struct LyricsEngine {
    http: Client,
    storage: Arc<StorageManager>,
    cache: Mutex<HashMap<u64, TrackLyrics>>,
    in_flight: Mutex<Option<(u64, tokio::task::AbortHandle)>>,
}

impl LyricsEngine {
    pub fn new(storage: Arc<StorageManager>) -> Arc<Self> {
        let http = Client::builder()
            .https_only(true)
            .timeout(PROVIDER_TIMEOUT)
            .build()
            .unwrap_or_else(|_| Client::new());

        Arc::new(Self {
            http,
            storage,
            cache: Mutex::new(HashMap::new()),
            in_flight: Mutex::new(None),
        })
    }

    /// Immediately cancels any active background lyrics lookup (on track switch, queue clear, or Tray hide).
    pub fn abort_active_lookup(&self) {
        if let Some((_, handle)) = self.in_flight.lock().take() {
            handle.abort();
        }
    }

    pub async fn fetch_for_track(
        self: &Arc<Self>,
        track_id: u64,
        raw_title: &str,
        raw_artist: &str,
        duration_ms: u64,
    ) -> TrackLyrics {
        let saved_offset = self.storage.get_lyrics_offset(track_id);

        if let Some(mut hit) = self.cache.lock().get(&track_id).cloned() {
            hit.offset_ms = saved_offset;
            return hit;
        }

        // Cancel any superseded lookup for a previous track immediately
        {
            let mut guard = self.in_flight.lock();
            if let Some((prev_id, prev_handle)) = guard.take() {
                if prev_id != track_id {
                    prev_handle.abort();
                } else {
                    prev_handle.abort();
                }
            }
        }

        let eng = self.clone();
        let title_owned = raw_title.to_string();
        let artist_owned = raw_artist.to_string();
        let join_handle = tokio::spawn(async move {
            tokio::time::timeout(
                TOTAL_LYRICS_TIMEOUT,
                eng.resolve_multi_provider(track_id, &title_owned, &artist_owned, duration_ms),
            )
            .await
            .ok()
            .flatten()
        });
        *self.in_flight.lock() = Some((track_id, join_handle.abort_handle()));

        let outcome = join_handle.await;
        {
            let mut guard = self.in_flight.lock();
            if guard.as_ref().is_some_and(|(id, _)| *id == track_id) {
                *guard = None;
            }
        }

        let Ok(resolved_opt) = outcome else {
            // Task was aborted due to track switch or tray hide — do not cache empty abort!
            return TrackLyrics {
                track_id,
                offset_ms: saved_offset,
                ..Default::default()
            };
        };

        let mut resolved = resolved_opt.unwrap_or_else(|| TrackLyrics {
            track_id,
            ..Default::default()
        });

        resolved.offset_ms = saved_offset;

        {
            let mut guard = self.cache.lock();
            if guard.len() >= 64 {
                guard.clear();
            }
            guard.insert(track_id, resolved.clone());
        }

        resolved
    }

    pub fn set_track_offset(&self, track_id: u64, offset_ms: i32) -> i32 {
        let clamped = offset_ms.clamp(-30_000, 30_000);
        self.storage.set_lyrics_offset(track_id, clamped);
        if let Some(entry) = self.cache.lock().get_mut(&track_id) {
            entry.offset_ms = clamped;
        }
        clamped
    }

    async fn resolve_multi_provider(
        &self,
        track_id: u64,
        raw_title: &str,
        raw_artist: &str,
        duration_ms: u64,
    ) -> Option<TrackLyrics> {
        let pairs = build_artist_title_candidates(raw_title, raw_artist);
        if pairs.is_empty() {
            return None;
        }

        let edition_flags = detect_edition_flags(raw_title);
        let dur_secs = (duration_ms as f64 / 1000.0).max(1.0);

        let (lrc_synced, lrc_plain) = self
            .query_lrclib(track_id, &pairs, raw_title, edition_flags, dur_secs)
            .await;

        // If LRCLib already returned word-level Enhanced LRC with high score, return immediately
        if let Some(ref best) = lrc_synced {
            if best.lyrics.has_word_karaoke && best.score >= 135.0 {
                return Some(best.lyrics.clone());
            }
        }

        // Query NetEase for word-by-word YRC Karaoke or stronger Asian/V-Pop/EDM synced match
        let netease_synced = self
            .query_netease(track_id, &pairs, edition_flags, dur_secs)
            .await;

        match (lrc_synced, netease_synced) {
            (Some(a), Some(b)) => {
                // Prefer word-by-word karaoke when scores are reasonably close
                let b_boost = if b.lyrics.has_word_karaoke && !a.lyrics.has_word_karaoke {
                    22.0
                } else {
                    0.0
                };
                if b.score + b_boost >= a.score {
                    return Some(b.lyrics);
                }
                return Some(a.lyrics);
            }
            (Some(a), None) => return Some(a.lyrics),
            (None, Some(b)) => return Some(b.lyrics),
            (None, None) => {}
        }

        if let Some(plain) = lrc_plain {
            return Some(plain);
        }

        // Plain-text fallbacks: Lyrist -> Lyrics.ovh
        for (artist, title) in pairs.iter().take(2) {
            if let Some(plain) = self.query_lyrist(track_id, artist, title).await {
                return Some(plain);
            }
            if let Some(plain) = self.query_lyrics_ovh(track_id, artist, title).await {
                return Some(plain);
            }
        }

        None
    }

    async fn query_lrclib(
        &self,
        track_id: u64,
        pairs: &[(String, String)],
        raw_title: &str,
        target_flags: u16,
        target_dur_secs: f64,
    ) -> (Option<RankedCandidate>, Option<TrackLyrics>) {
        let mut best_synced: Option<RankedCandidate> = None;
        let mut plain_fallback: Option<TrackLyrics> = None;
        let dur_int = target_dur_secs.round() as u64;

        for (artist, title) in pairs.iter().take(2) {
            let url = format!(
                "https://lrclib.net/api/get?artist_name={}&track_name={}&duration={}",
                urlencoding::encode(artist),
                urlencoding::encode(title),
                dur_int
            );
            if let Some(dto) = self.fetch_capped_json::<LrcLibDto>(&url, None).await {
                let c_title = dto.track_name.clone().unwrap_or_default();
                let c_artist = dto.artist_name.clone().unwrap_or_default();
                let c_dur = dto.duration;
                if let Some(parsed) = dto_to_lyrics(track_id, dto, "LRCLib") {
                    if !parsed.synced.is_empty() || parsed.instrumental {
                        let score = score_candidate(
                            pairs,
                            target_flags,
                            target_dur_secs,
                            &c_title,
                            &c_artist,
                            c_dur,
                            parsed.has_word_karaoke,
                        ) + 25.0;
                        return (
                            Some(RankedCandidate {
                                lyrics: parsed,
                                score,
                            }),
                            plain_fallback,
                        );
                    } else if plain_fallback.is_none() {
                        plain_fallback = Some(parsed);
                    }
                }
            }
        }

        let mut search_terms: Vec<String> = Vec::new();
        for (a, t) in pairs.iter().take(2) {
            let joined = if a.is_empty() {
                t.clone()
            } else {
                format!("{a} {t}")
            };
            if !joined.is_empty() && !search_terms.contains(&joined) {
                search_terms.push(joined);
            }
            if !t.is_empty() && !search_terms.contains(t) {
                search_terms.push(t.clone());
            }
        }
        let cleaned_raw = strip_sc_noise(raw_title);
        if !cleaned_raw.is_empty() && !search_terms.contains(&cleaned_raw) {
            search_terms.push(cleaned_raw);
        }

        for q in search_terms.into_iter().take(2) {
            let url = format!(
                "https://lrclib.net/api/search?q={}",
                urlencoding::encode(&q)
            );
            if let Some(items) = self.fetch_capped_json::<Vec<LrcLibDto>>(&url, None).await {
                for dto in items.into_iter().take(12) {
                    let c_title = dto.track_name.clone().unwrap_or_default();
                    let c_artist = dto.artist_name.clone().unwrap_or_default();
                    let c_dur = dto.duration;
                    let Some(parsed) = dto_to_lyrics(track_id, dto, "LRCLib") else {
                        continue;
                    };
                    if !parsed.synced.is_empty() || parsed.instrumental {
                        let score = score_candidate(
                            pairs,
                            target_flags,
                            target_dur_secs,
                            &c_title,
                            &c_artist,
                            c_dur,
                            parsed.has_word_karaoke,
                        );
                        if best_synced.as_ref().is_none_or(|cur| score > cur.score) {
                            best_synced = Some(RankedCandidate {
                                lyrics: parsed,
                                score,
                            });
                        }
                    } else if plain_fallback.is_none() {
                        plain_fallback = Some(parsed);
                    }
                }
                if best_synced.as_ref().is_some_and(|b| b.score >= 145.0) {
                    break;
                }
            }
        }

        (best_synced, plain_fallback)
    }

    async fn query_netease(
        &self,
        track_id: u64,
        pairs: &[(String, String)],
        target_flags: u16,
        target_dur_secs: f64,
    ) -> Option<RankedCandidate> {
        let mut best: Option<RankedCandidate> = None;

        for (artist, title) in pairs.iter().take(2) {
            let q = if artist.is_empty() {
                title.clone()
            } else {
                format!("{title} {artist}")
            };
            let search_url = format!(
                "https://music.163.com/api/search/get/web?s={}&type=1&limit=6&offset=0",
                urlencoding::encode(q.trim())
            );
            let Some(resp) = self
                .fetch_capped_json::<NetEaseSearchDto>(&search_url, Some("https://music.163.com/"))
                .await
            else {
                continue;
            };
            let songs = resp.result.map(|r| r.songs).unwrap_or_default();
            if songs.is_empty() {
                continue;
            }

            let mut ranked_songs: Vec<(u64, f64)> = songs
                .into_iter()
                .map(|s| {
                    let joined_artists = s
                        .artists
                        .into_iter()
                        .map(|a| a.name)
                        .collect::<Vec<_>>()
                        .join(" ");
                    let c_dur = (s.duration > 1000).then_some(s.duration as f64 / 1000.0);
                    let sc = score_candidate(
                        pairs,
                        target_flags,
                        target_dur_secs,
                        &s.name,
                        &joined_artists,
                        c_dur,
                        false,
                    );
                    (s.id, sc)
                })
                .collect();
            ranked_songs.sort_by(|a, b| b.1.total_cmp(&a.1));

            for (song_id, base_score) in ranked_songs.into_iter().take(2) {
                if base_score < 28.0 {
                    continue;
                }
                let lyr_url = format!(
                    "https://music.163.com/api/song/lyric?id={song_id}&lv=1&kv=1&tv=-1&yv=1"
                );
                let Some(env) = self
                    .fetch_capped_json::<NetEaseLyricEnvelope>(
                        &lyr_url,
                        Some("https://music.163.com/"),
                    )
                    .await
                else {
                    continue;
                };

                let yrc_lines = env
                    .yrc
                    .and_then(|b| b.lyric)
                    .map(|raw| parse_netease_yrc(&raw))
                    .unwrap_or_default();

                if !yrc_lines.is_empty() {
                    let cand = RankedCandidate {
                        lyrics: TrackLyrics {
                            track_id,
                            synced: yrc_lines,
                            plain: None,
                            instrumental: false,
                            source: Some("NetEase Karaoke (YRC)".to_string()),
                            has_word_karaoke: true,
                            offset_ms: 0,
                        },
                        score: base_score + 16.0,
                    };
                    if best.as_ref().is_none_or(|cur| cand.score > cur.score) {
                        best = Some(cand);
                    }
                    break;
                }

                let lrc_lines = env
                    .lrc
                    .and_then(|b| b.lyric)
                    .map(|raw| parse_lrc_lines(&raw))
                    .unwrap_or_default();
                if !lrc_lines.is_empty() {
                    let has_words = lrc_lines.iter().any(|l| !l.words.is_empty());
                    let cand = RankedCandidate {
                        lyrics: TrackLyrics {
                            track_id,
                            synced: lrc_lines,
                            plain: None,
                            instrumental: false,
                            source: Some("NetEase LRC".to_string()),
                            has_word_karaoke: has_words,
                            offset_ms: 0,
                        },
                        score: base_score,
                    };
                    if best.as_ref().is_none_or(|cur| cand.score > cur.score) {
                        best = Some(cand);
                    }
                }
            }
        }

        best
    }

    async fn query_lyrist(&self, track_id: u64, artist: &str, title: &str) -> Option<TrackLyrics> {
        if title.is_empty() {
            return None;
        }
        let url = if artist.is_empty() {
            format!(
                "https://lyrist.vercel.app/api/{}",
                urlencoding::encode(title)
            )
        } else {
            format!(
                "https://lyrist.vercel.app/api/{}/{}",
                urlencoding::encode(title),
                urlencoding::encode(artist)
            )
        };
        let dto = self.fetch_capped_json::<PlainLyricsDto>(&url, None).await?;
        let text = dto.lyrics?.trim().to_string();
        if text.len() < 16 {
            return None;
        }
        Some(TrackLyrics {
            track_id,
            synced: Vec::new(),
            plain: Some(text),
            instrumental: false,
            source: Some("Lyrist".to_string()),
            has_word_karaoke: false,
            offset_ms: 0,
        })
    }

    async fn query_lyrics_ovh(
        &self,
        track_id: u64,
        artist: &str,
        title: &str,
    ) -> Option<TrackLyrics> {
        if artist.is_empty() || title.is_empty() {
            return None;
        }
        let url = format!(
            "https://api.lyrics.ovh/v1/{}/{}",
            urlencoding::encode(artist),
            urlencoding::encode(title)
        );
        let dto = self.fetch_capped_json::<PlainLyricsDto>(&url, None).await?;
        let text = dto.lyrics?.trim().to_string();
        if text.len() < 16 {
            return None;
        }
        Some(TrackLyrics {
            track_id,
            synced: Vec::new(),
            plain: Some(text),
            instrumental: false,
            source: Some("Lyrics.ovh".to_string()),
            has_word_karaoke: false,
            offset_ms: 0,
        })
    }

    async fn fetch_capped_json<T: serde::de::DeserializeOwned>(
        &self,
        url: &str,
        referer: Option<&str>,
    ) -> Option<T> {
        let mut req = self.http.get(url).header(USER_AGENT, NEUTRAL_UA);
        if let Some(r) = referer {
            req = req.header("Referer", r);
        }
        let mut resp = req.send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        if resp.content_length().is_some_and(|n| n > MAX_LYRICS_BYTES as u64) {
            return None;
        }
        let mut buf = Vec::with_capacity(4096);
        while let Ok(Some(chunk)) = resp.chunk().await {
            if buf.len() + chunk.len() > MAX_LYRICS_BYTES {
                return None;
            }
            buf.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&buf).ok()
    }
}

fn dto_to_lyrics(track_id: u64, dto: LrcLibDto, source: &str) -> Option<TrackLyrics> {
    let synced = dto
        .synced_lyrics
        .as_deref()
        .map(parse_lrc_lines)
        .unwrap_or_default();
    let plain = dto
        .plain_lyrics
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if synced.is_empty() && plain.is_none() && !dto.instrumental {
        return None;
    }
    let has_word_karaoke = synced.iter().any(|l| !l.words.is_empty());
    Some(TrackLyrics {
        track_id,
        synced,
        plain,
        instrumental: dto.instrumental,
        source: Some(source.to_string()),
        has_word_karaoke,
        offset_ms: 0,
    })
}

fn detect_edition_flags(raw: &str) -> u16 {
    let low = raw.to_lowercase();
    let mut f = 0u16;
    if ["remix", "bootleg", "mashup", "vip mix", "flip", "vinahouse"]
        .iter()
        .any(|k| low.contains(k))
    {
        f |= EDITION_REMIX;
    }
    if ["live", "concert", "unplugged", "session"]
        .iter()
        .any(|k| low.contains(k))
    {
        f |= EDITION_LIVE;
    }
    if ["acoustic", "piano ver", "stripped"]
        .iter()
        .any(|k| low.contains(k))
    {
        f |= EDITION_ACOUSTIC;
    }
    if ["sped up", "speed up", "nightcore"]
        .iter()
        .any(|k| low.contains(k))
    {
        f |= EDITION_SPED_UP;
    }
    if ["slowed", "reverb"].iter().any(|k| low.contains(k)) {
        f |= EDITION_SLOWED;
    }
    if ["instrumental", "karaoke", "beat"]
        .iter()
        .any(|k| low.contains(k))
    {
        f |= EDITION_INSTRUMENTAL;
    }
    f
}

fn strip_brackets(raw: &str) -> String {
    let mut s = raw
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    for (open, close) in [('(', ')'), ('[', ']'), ('【', '】'), ('「', '」')] {
        while let Some(i) = s.find(open) {
            if let Some(j) = s[i..].find(close) {
                s.replace_range(i..(i + j + close.len_utf8()), " ");
            } else {
                break;
            }
        }
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn strip_sc_noise(raw: &str) -> String {
    let mut s = strip_brackets(raw);
    if let Some((left, _)) = s.split_once('|') {
        if !left.trim().is_empty() {
            s = left.trim().to_string();
        }
    }
    let lower = s.to_lowercase();
    for marker in [
        " prod.",
        " prod by ",
        " feat.",
        " feat ",
        " ft.",
        " ft ",
        " official audio",
        " official mv",
        " official music video",
        " official video",
        " lyric video",
        " free dl",
    ] {
        if let Some(pos) = lower.find(marker) {
            if pos > 1 && s.is_char_boundary(pos) {
                s.truncate(pos);
                break;
            }
        }
    }
    s.split_whitespace()
        .filter(|tok| {
            let t = tok.to_ascii_lowercase();
            !tok.starts_with('@')
                && !matches!(t.as_str(), "hq" | "hd" | "4k" | "mv" | "audio" | "fix")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn build_artist_title_candidates(raw_title: &str, raw_artist: &str) -> Vec<(String, String)> {
    let clean_t = strip_sc_noise(raw_title);
    let clean_a = strip_sc_noise(raw_artist);
    let mut out = Vec::new();

    for sep in [" - ", " – ", " — "] {
        if let Some((left, right)) = clean_t.split_once(sep) {
            let l = left.trim();
            let r = right.trim();
            if !l.is_empty() && !r.is_empty() {
                out.push((l.to_string(), r.to_string()));
                break;
            }
        }
    }

    let fallback_title = out
        .first()
        .map(|(_, t)| t.clone())
        .unwrap_or_else(|| {
            if clean_t.is_empty() {
                raw_title.trim().to_string()
            } else {
                clean_t.clone()
            }
        });
    let fallback_artist = if clean_a.is_empty() {
        raw_artist.trim().to_string()
    } else {
        clean_a
    };

    if !fallback_title.is_empty()
        && !out.iter().any(|(a, t)| {
            a.eq_ignore_ascii_case(&fallback_artist) && t.eq_ignore_ascii_case(&fallback_title)
        })
    {
        out.push((fallback_artist, fallback_title));
    }

    out
}

fn token_set(s: &str) -> Vec<String> {
    let mut v: Vec<String> = s
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect();
    v.sort();
    v.dedup();
    v
}

fn jaccard_overlap(a: &str, b: &str) -> f64 {
    let ta = token_set(a);
    let tb = token_set(b);
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    let inter = ta.iter().filter(|w| tb.binary_search(w).is_ok()).count();
    let union = ta.len() + tb.len() - inter;
    if union == 0 {
        0.0
    } else {
        inter as f64 / union as f64
    }
}

fn score_candidate(
    pairs: &[(String, String)],
    target_flags: u16,
    target_dur_secs: f64,
    cand_title: &str,
    cand_artist: &str,
    cand_dur: Option<f64>,
    has_words: bool,
) -> f64 {
    let ct = strip_sc_noise(cand_title);
    let ca = strip_sc_noise(cand_artist);
    let mut best_txt = 0.0_f64;
    for (qa, qt) in pairs {
        let s = jaccard_overlap(qt, &ct) * 75.0 + jaccard_overlap(qa, &ca) * 35.0;
        if s > best_txt {
            best_txt = s;
        }
    }

    let dur_score = match cand_dur.filter(|&d| d > 5.0 && target_dur_secs > 5.0) {
        Some(d) => {
            let diff = (d - target_dur_secs).abs();
            if diff <= 3.0 {
                125.0 - diff * 5.0
            } else if diff <= 8.0 {
                95.0 - (diff - 3.0) * 10.0
            } else {
                (35.0 - (diff - 8.0) * 5.5).max(-140.0)
            }
        }
        None => 18.0,
    };

    let c_flags = detect_edition_flags(cand_title);
    let mismatch_penalty = ((c_flags & !target_flags).count_ones() as f64) * 42.0
        + ((target_flags & !c_flags).count_ones() as f64) * 20.0;

    best_txt + dur_score - mismatch_penalty + if has_words { 12.0 } else { 0.0 }
}

fn parse_mm_ss_ms(tag: &str) -> Option<u64> {
    let (m_str, s_str) = tag.split_once(':')?;
    let mins: f64 = m_str.trim().parse().ok()?;
    let secs: f64 = s_str.trim().parse().ok()?;
    if !mins.is_finite() || !secs.is_finite() || mins < 0.0 || secs < 0.0 {
        return None;
    }
    Some(((mins * 60.0 + secs) * 1000.0).round() as u64)
}

fn parse_inline_enhanced_words(raw: &str) -> (String, Vec<LyricWord>) {
    if !raw.contains('<') || !raw.contains('>') {
        return (raw.trim().to_string(), Vec::new());
    }
    let mut words = Vec::new();
    let mut plain = String::with_capacity(raw.len());
    let mut rest = raw;
    let mut cur_ms: Option<u64> = None;

    while let Some(open) = rest.find('<') {
        let before = &rest[..open];
        if !before.is_empty() {
            if let Some(t) = cur_ms {
                words.push(LyricWord {
                    start_ms: t,
                    duration_ms: 250,
                    text: before.to_string(),
                });
            }
            plain.push_str(before);
        }
        let after = &rest[open + 1..];
        let Some(close) = after.find('>') else {
            plain.push_str(&rest[open..]);
            rest = "";
            break;
        };
        if let Some(ms) = parse_mm_ss_ms(&after[..close]) {
            cur_ms = Some(ms);
            rest = &after[close + 1..];
        } else {
            plain.push_str(&rest[open..open + close + 2]);
            rest = &after[close + 1..];
        }
    }
    if !rest.is_empty() {
        if let Some(t) = cur_ms {
            words.push(LyricWord {
                start_ms: t,
                duration_ms: 400,
                text: rest.to_string(),
            });
        }
        plain.push_str(rest);
    }

    for i in 0..words.len() {
        if i + 1 < words.len() {
            words[i].duration_ms = words[i + 1]
                .start_ms
                .saturating_sub(words[i].start_ms)
                .clamp(70, 5000);
        }
    }
    (plain.trim().to_string(), words)
}

pub fn parse_lrc_lines(raw: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for row in raw.lines() {
        let mut rest = row.trim();
        let mut stamps = Vec::new();
        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else {
                break;
            };
            if let Some(ms) = parse_mm_ss_ms(&rest[1..end]) {
                stamps.push(ms);
                rest = rest[end + 1..].trim_start();
            } else {
                rest = "";
                break;
            }
        }
        let (text, words) = parse_inline_enhanced_words(rest.trim());
        if !stamps.is_empty() && !text.is_empty() {
            for t in stamps {
                lines.push(LyricLine {
                    time_ms: t,
                    text: text.clone(),
                    words: words.clone(),
                });
            }
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    lines
}

pub fn parse_netease_yrc(raw: &str) -> Vec<LyricLine> {
    let mut out = Vec::new();
    for row in raw.lines() {
        let line = row.trim();
        if !line.starts_with('[') {
            continue;
        }
        let Some(end_b) = line.find(']') else {
            continue;
        };
        let Some((start_s, _)) = line[1..end_b].split_once(',') else {
            continue;
        };
        let Ok(line_start_ms) = start_s.trim().parse::<u64>() else {
            continue;
        };

        let mut rest = &line[end_b + 1..];
        let mut words = Vec::new();
        let mut full = String::new();

        while let Some(open) = rest.find('(') {
            let after_open = &rest[open + 1..];
            let Some(close) = after_open.find(')') else {
                break;
            };
            let mut meta = after_open[..close].split(',');
            let w_start = meta.next().and_then(|v| v.trim().parse::<u64>().ok());
            let w_dur = meta.next().and_then(|v| v.trim().parse::<u64>().ok());
            let after_close = &after_open[close + 1..];
            let next_open = after_close.find('(').unwrap_or(after_close.len());
            let chunk = &after_close[..next_open];
            if let (Some(ws), Some(wd)) = (w_start, w_dur) {
                if !chunk.is_empty() {
                    full.push_str(chunk);
                    words.push(LyricWord {
                        start_ms: ws,
                        duration_ms: wd.max(60),
                        text: chunk.to_string(),
                    });
                }
            }
            rest = &after_close[next_open..];
        }

        let trimmed = full.trim().to_string();
        if !trimmed.is_empty() {
            out.push(LyricLine {
                time_ms: line_start_ms,
                text: trimmed,
                words,
            });
        }
    }
    out.sort_by_key(|l| l.time_ms);
    out
}
