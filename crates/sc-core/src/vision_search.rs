use crate::api::SoundCloudClient;
use crate::models::{
    ArtworkHashEntry, ScTrack, VisionCandidate, VisionSearchRequest, VisionSearchResult,
};
use crate::storage::StorageManager;
use anyhow::{bail, Context, Result};
use base64::Engine as _;
use futures_util::stream::{self, StreamExt};
use image::{DynamicImage, GenericImageView, ImageFormat};
use regex::Regex;
use std::collections::HashMap;
use std::io::Cursor;
use std::sync::Arc;

pub struct VisionSearchEngine {
    api: Arc<SoundCloudClient>,
    storage: Arc<StorageManager>,
}

impl VisionSearchEngine {
    pub fn new(api: Arc<SoundCloudClient>, storage: Arc<StorageManager>) -> Arc<Self> {
        Arc::new(Self { api, storage })
    }

    /// Indexes a batch of tracks' cover artworks in background so local reverse-artwork pHash lookup grows richer automatically.
    pub fn index_tracks_artworks_background(self: &Arc<Self>, tracks: Vec<ScTrack>) {
        let engine = self.clone();
        tokio::spawn(async move {
            let existing_ids: std::collections::HashSet<u64> = engine
                .storage
                .get_artwork_hashes()
                .into_iter()
                .map(|e| e.track.id)
                .collect();

            let to_index: Vec<ScTrack> = tracks
                .into_iter()
                .filter(|t| !existing_ids.contains(&t.id) && t.artwork_url.is_some())
                .take(16)
                .collect();

            for tr in to_index {
                if let Some(ref url) = tr.artwork_url {
                    if let Ok(resp) = engine.api.http().get(url).send().await {
                        if let Ok(bytes) = resp.bytes().await {
                            if let Ok(img) = image::load_from_memory(&bytes) {
                                let (dhash, avg_rgb) = compute_dhash_and_rgb(&img);
                                engine.storage.store_artwork_hash(ArtworkHashEntry {
                                    track: tr,
                                    dhash,
                                    avg_rgb,
                                });
                            }
                        }
                    }
                }
            }
        });
    }

    pub async fn search_by_image_and_duration(
        &self,
        req: VisionSearchRequest,
    ) -> Result<VisionSearchResult> {
        if req.image_base64.len() > 20 * 1024 * 1024 {
            bail!("Kích thước ảnh vượt quá giới hạn an toàn (20 MB)");
        }
        let raw_b64 = req
            .image_base64
            .split(',')
            .next_back()
            .unwrap_or(&req.image_base64)
            .trim();
        if raw_b64.is_empty() {
            bail!("Chưa có dữ liệu ảnh đầu vào");
        }

        let img_bytes = base64::engine::general_purpose::STANDARD
            .decode(raw_b64)
            .context("Base64 ảnh không hợp lệ")?;

        let decoded_img =
            image::load_from_memory(&img_bytes).context("Không thể giải mã định dạng ảnh")?;

        // 1. Run Native Windows 10/11 OCR on full screenshot
        let ocr_lines = run_windows_ocr(&img_bytes).unwrap_or_default();

        // 2. Detect player total duration from OCR text (e.g., "01:24 / 03:28" or "3:28")
        let detected_duration_sec = extract_duration_from_ocr(&ocr_lines);
        let effective_target_sec = req.target_duration_sec.or(detected_duration_sec);
        let tolerance_sec = req.tolerance_sec.unwrap_or(5).max(1);

        // 3. Auto-crop square cover art region inside mobile/desktop screenshot
        let cropped_art = auto_crop_cover_artwork(&decoded_img);
        let (input_dhash, input_rgb) = compute_dhash_and_rgb(&cropped_art);
        let cropped_preview_base64 = encode_preview_jpeg_b64(&cropped_art);

        // 4. Build clean search queries from OCR lines + optional manual hint
        let mut extracted_queries = build_queries_from_ocr(&ocr_lines);
        if let Some(ref hint) = req.manual_hint {
            let trimmed = hint.trim();
            if !trimmed.is_empty() {
                extracted_queries.insert(0, trimmed.to_string());
            }
        }
        extracted_queries.truncate(5);

        let mut candidate_map: HashMap<u64, ScTrack> = HashMap::new();

        // 5. Instant local reverse-artwork pHash lookup (matches tracks even when image has ZERO text!)
        for entry in self.storage.get_artwork_hashes() {
            let sim = artwork_similarity(input_dhash, input_rgb, entry.dhash, entry.avg_rgb);
            if sim >= 0.70 {
                candidate_map.insert(entry.track.id, entry.track);
            }
        }
        for liked in self.storage.get_liked_tracks() {
            candidate_map.entry(liked.id).or_insert(liked);
        }
        for dl in self.storage.list_downloads() {
            candidate_map.entry(dl.track.id).or_insert(dl.track);
        }

        // 6. Query SoundCloud API v2 across extracted OCR queries
        for q in &extracted_queries {
            if let Ok(found) = self.api.search_tracks(q, 18, 0).await {
                for tr in found {
                    candidate_map.entry(tr.id).or_insert(tr);
                }
            }
        }

        let candidates_vec: Vec<ScTrack> = candidate_map.into_values().take(42).collect();
        let http = self.api.http().clone();
        let storage_ref = self.storage.clone();

        // 7. Fetch candidate thumbnails concurrently & compute perceptual hash + text + duration scores
        let query_corpus = extracted_queries.join(" ").to_lowercase();

        let scored: Vec<VisionCandidate> = stream::iter(candidates_vec.into_iter())
            .map(|track| {
                let client = http.clone();
                let store = storage_ref.clone();
                let corpus = query_corpus.clone();
                let lines_clone = ocr_lines.clone();
                async move {
                    let art_score = if let Some(ref art_url) = track.artwork_url {
                        if let Ok(resp) = client.get(art_url).send().await {
                            if let Ok(b) = resp.bytes().await {
                                if let Ok(c_img) = image::load_from_memory(&b) {
                                    let (dh, rgb) = compute_dhash_and_rgb(&c_img);
                                    store.store_artwork_hash(ArtworkHashEntry {
                                        track: track.clone(),
                                        dhash: dh,
                                        avg_rgb: rgb,
                                    });
                                    artwork_similarity(input_dhash, input_rgb, dh, rgb)
                                } else {
                                    0.0
                                }
                            } else {
                                0.0
                            }
                        } else {
                            0.0
                        }
                    } else {
                        0.0
                    };

                    let text_score = compute_text_similarity(&corpus, &lines_clone, &track);
                    let track_sec = (track.effective_duration_ms() / 1000) as i64;

                    let (dur_score, dur_delta_opt) = if let Some(target) = effective_target_sec {
                        let diff = (track_sec - target as i64).unsigned_abs() as f32;
                        let tol = tolerance_sec as f32;
                        let score = if diff <= tol {
                            1.0 - (diff / (tol * 2.5)).min(0.25)
                        } else {
                            (-(diff - tol) / (tol * 2.2)).exp() * 0.65
                        };
                        (score.clamp(0.0, 1.0), Some(diff as u32))
                    } else {
                        (0.5, None)
                    };

                    let has_text = !corpus.trim().is_empty();
                    let total_unit = match (has_text, effective_target_sec.is_some()) {
                        (true, true) => 0.44 * text_score + 0.31 * art_score + 0.25 * dur_score,
                        (true, false) => 0.62 * text_score + 0.38 * art_score,
                        (false, true) => 0.65 * art_score + 0.35 * dur_score,
                        (false, false) => art_score,
                    };

                    let mut reasons = Vec::new();
                    if art_score >= 0.74 {
                        reasons.push("Artwork khớp cao".to_string());
                    }
                    if text_score >= 0.62 {
                        reasons.push("OCR khớp tên/artist".to_string());
                    }
                    if let Some(delta) = dur_delta_opt {
                        if delta <= tolerance_sec {
                            reasons.push(format!("Độ dài chuẩn (±{delta}s)"));
                        } else {
                            reasons.push(format!("Lệch độ dài {delta}s"));
                        }
                    }
                    if reasons.is_empty() {
                        reasons.push("Ứng viên tương đồng".to_string());
                    }

                    VisionCandidate {
                        track,
                        total_score: (total_unit * 100.0).clamp(1.0, 99.8),
                        text_score: text_score * 100.0,
                        artwork_score: art_score * 100.0,
                        duration_score: dur_score * 100.0,
                        matched_reason: reasons.join(" • "),
                    }
                }
            })
            .buffer_unordered(8)
            .collect()
            .await;

        let mut ranked = scored;
        ranked.sort_by(|a, b| {
            b.total_score
                .partial_cmp(&a.total_score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        ranked.truncate(15);

        Ok(VisionSearchResult {
            ocr_lines,
            extracted_queries,
            detected_duration_sec,
            cropped_preview_base64,
            candidates: ranked,
        })
    }
}

/// Automatically locates a square cover-art sub-region inside vertical mobile or wide desktop player screenshots.
fn auto_crop_cover_artwork(img: &DynamicImage) -> DynamicImage {
    let (w, h) = img.dimensions();
    if w < 64 || h < 64 {
        return img.clone();
    }

    let ratio = w as f32 / h as f32;
    // Already roughly square album cover
    if (0.82..=1.22).contains(&ratio) {
        return img.clone();
    }

    // Mobile portrait screenshot (e.g. TikTok / Spotify / SoundCloud mobile player)
    if h > w {
        let side = ((w as f32) * 0.78) as u32;
        let x = (w - side) / 2;
        // Scan vertical candidate windows between 12% and 55% height and pick highest local color variance
        let mut best_y = (h as f32 * 0.20) as u32;
        let mut best_var = -1.0_f32;
        for pct in [0.14_f32, 0.20, 0.26, 0.32] {
            let cy = ((h as f32) * pct) as u32;
            if cy + side < h {
                let sub = img.crop_imm(x, cy, side, side);
                let v = estimate_color_variance(&sub);
                if v > best_var {
                    best_var = v;
                    best_y = cy;
                }
            }
        }
        return img.crop_imm(x, best_y.min(h.saturating_sub(side)), side, side);
    }

    // Wide desktop screenshot: test left-aligned square and center square, choose higher variance
    let side = ((h as f32) * 0.62) as u32;
    let cy = (h - side) / 2;
    let left_x = ((w as f32) * 0.08) as u32;
    let center_x = (w - side) / 2;

    let left_crop = img.crop_imm(left_x.min(w.saturating_sub(side)), cy, side, side);
    let center_crop = img.crop_imm(center_x, cy, side, side);

    if estimate_color_variance(&left_crop) >= estimate_color_variance(&center_crop) {
        left_crop
    } else {
        center_crop
    }
}

fn estimate_color_variance(img: &DynamicImage) -> f32 {
    let thumb = img.resize_exact(16, 16, image::imageops::FilterType::Triangle).to_rgb8();
    let n = (thumb.width() * thumb.height()) as f32;
    let mut sum = [0.0_f32; 3];
    for p in thumb.pixels() {
        sum[0] += p[0] as f32;
        sum[1] += p[1] as f32;
        sum[2] += p[2] as f32;
    }
    let mean = [sum[0] / n, sum[1] / n, sum[2] / n];
    let mut var = 0.0_f32;
    for p in thumb.pixels() {
        var += (p[0] as f32 - mean[0]).powi(2)
            + (p[1] as f32 - mean[1]).powi(2)
            + (p[2] as f32 - mean[2]).powi(2);
    }
    var / n
}

fn compute_dhash_and_rgb(img: &DynamicImage) -> (u64, [u8; 3]) {
    let gray = img
        .resize_exact(9, 8, image::imageops::FilterType::Triangle)
        .to_luma8();
    let mut hash = 0u64;
    let mut bit = 0;
    for y in 0..8 {
        for x in 0..8 {
            let left = gray.get_pixel(x, y)[0];
            let right = gray.get_pixel(x + 1, y)[0];
            if left > right {
                hash |= 1u64 << bit;
            }
            bit += 1;
        }
    }

    let rgb_thumb = img
        .resize_exact(8, 8, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let (mut r, mut g, mut b) = (0u32, 0u32, 0u32);
    for p in rgb_thumb.pixels() {
        r += p[0] as u32;
        g += p[1] as u32;
        b += p[2] as u32;
    }
    let avg = [(r / 64) as u8, (g / 64) as u8, (b / 64) as u8];
    (hash, avg)
}

fn artwork_similarity(h1: u64, rgb1: [u8; 3], h2: u64, rgb2: [u8; 3]) -> f32 {
    let hamming = (h1 ^ h2).count_ones() as f32;
    let dhash_sim = (1.0 - hamming / 64.0).clamp(0.0, 1.0);

    let dr = (rgb1[0] as f32 - rgb2[0] as f32).abs();
    let dg = (rgb1[1] as f32 - rgb2[1] as f32).abs();
    let db = (rgb1[2] as f32 - rgb2[2] as f32).abs();
    let color_sim = (1.0 - (dr + dg + db) / (255.0 * 3.0)).clamp(0.0, 1.0);

    (0.78 * dhash_sim + 0.22 * color_sim).clamp(0.0, 1.0)
}

fn encode_preview_jpeg_b64(img: &DynamicImage) -> Option<String> {
    let preview = img.resize(220, 220, image::imageops::FilterType::Triangle);
    let mut buf = Cursor::new(Vec::new());
    preview.write_to(&mut buf, ImageFormat::Jpeg).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
    Some(format!("data:image/jpeg;base64,{b64}"))
}

fn extract_duration_from_ocr(lines: &[String]) -> Option<u32> {
    let joined = lines.join("  ");
    // Match player pair e.g. "01:24 / 03:28" -> take second timestamp as total duration
    let pair_re = Regex::new(r"(\d{1,2}):(\d{2})\s*[/|]\s*(\d{1,2}):(\d{2})").unwrap();
    if let Some(caps) = pair_re.captures(&joined) {
        let mins: u32 = caps[3].parse().ok()?;
        let secs: u32 = caps[4].parse().ok()?;
        if secs < 60 && (mins * 60 + secs) >= 15 {
            return Some(mins * 60 + secs);
        }
    }

    // Otherwise collect standalone timestamps MM:SS and pick the largest realistic track duration (20s..55m)
    let single_re = Regex::new(r"\b(\d{1,2}):(\d{2})\b").unwrap();
    let mut candidates: Vec<u32> = Vec::new();
    for caps in single_re.captures_iter(&joined) {
        if let (Ok(m), Ok(s)) = (caps[1].parse::<u32>(), caps[2].parse::<u32>()) {
            let total = m * 60 + s;
            if s < 60 && (20..=3300).contains(&total) {
                candidates.push(total);
            }
        }
    }
    candidates.into_iter().max()
}

fn build_queries_from_ocr(lines: &[String]) -> Vec<String> {
    let noise_words = [
        "soundcloud",
        "spotify",
        "youtube",
        "tiktok",
        "following",
        "follow",
        "subscribe",
        "playlist",
        "comments",
        "comment",
        "shuffle",
        "download",
        "offline",
        "playing",
        "now playing",
        "up next",
        "lyrics",
        "share",
        "liked",
        "likes",
        "repost",
    ];
    let time_re = Regex::new(r"^\s*[-+]?\d{1,2}:\d{2}(\s*[/|]\s*\d{1,2}:\d{2})?\s*$").unwrap();
    let metric_re = Regex::new(r"^\s*[\d.,]+\s*[kKmMbB%]?\s*$").unwrap();

    let mut cleaned: Vec<String> = Vec::new();
    for line in lines {
        let trimmed = line.trim();
        if trimmed.len() < 3 || trimmed.len() > 80 {
            continue;
        }
        if time_re.is_match(trimmed) || metric_re.is_match(trimmed) {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if noise_words.iter().any(|&w| lower == w) {
            continue;
        }
        cleaned.push(trimmed.to_string());
    }

    let mut queries = Vec::new();
    if cleaned.len() >= 2 {
        queries.push(format!("{} {}", cleaned[0], cleaned[1]));
    }
    for item in cleaned.into_iter().take(4) {
        if !queries.contains(&item) {
            queries.push(item);
        }
    }
    queries
}

fn compute_text_similarity(query_corpus: &str, ocr_lines: &[String], track: &ScTrack) -> f32 {
    if query_corpus.trim().is_empty() {
        return 0.0;
    }
    let full_track_label = format!("{} {}", track.title, track.user.username).to_lowercase();
    let title_lower = track.title.to_lowercase();

    let mut best = strsim::jaro_winkler(query_corpus, &full_track_label) as f32;
    best = best.max(strsim::jaro_winkler(query_corpus, &title_lower) as f32);

    for line in ocr_lines {
        let l = line.trim().to_lowercase();
        if l.len() >= 3 {
            best = best.max(strsim::jaro_winkler(&l, &title_lower) as f32);
            best = best.max(strsim::jaro_winkler(&l, &full_track_label) as f32);
            if title_lower.contains(&l) && l.len() >= 5 {
                best = best.max(0.91);
            }
        }
    }
    best.clamp(0.0, 1.0)
}

#[cfg(windows)]
fn run_windows_ocr(image_bytes: &[u8]) -> Result<Vec<String>> {
    use windows::Graphics::Imaging::BitmapDecoder;
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(image_bytes)?;
    writer.StoreAsync()?.get()?;
    writer.FlushAsync()?.get()?;
    stream.Seek(0)?;

    let decoder = BitmapDecoder::CreateAsync(&stream)?.get()?;
    let bitmap = decoder.GetSoftwareBitmapAsync()?.get()?;

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let result = engine.RecognizeAsync(&bitmap)?.get()?;
    let lines = result.Lines()?;

    let mut out = Vec::new();
    for i in 0..lines.Size()? {
        if let Ok(line) = lines.GetAt(i) {
            if let Ok(txt) = line.Text() {
                let s = txt.to_string_lossy().trim().to_string();
                if !s.is_empty() {
                    out.push(s);
                }
            }
        }
    }
    Ok(out)
}

#[cfg(not(windows))]
fn run_windows_ocr(_image_bytes: &[u8]) -> Result<Vec<String>> {
    Ok(Vec::new())
}
