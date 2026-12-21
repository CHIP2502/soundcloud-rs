use crate::api::SoundCloudClient;
use crate::models::{DownloadJob, DownloadStatus, DownloadedTrack, ScTrack};
use crate::storage::StorageManager;
use anyhow::{Context, Result};
use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::{Accessor, ItemKey, TagExt};
use lofty::probe::Probe;
use lofty::tag::{Tag, TagType};
use parking_lot::RwLock;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Semaphore;

pub struct DownloadManager {
    api: Arc<SoundCloudClient>,
    storage: Arc<StorageManager>,
    jobs: Arc<RwLock<Vec<DownloadJob>>>,
    concurrency: Arc<Semaphore>,
}

impl DownloadManager {
    pub fn new(api: Arc<SoundCloudClient>, storage: Arc<StorageManager>) -> Arc<Self> {
        Arc::new(Self {
            api,
            storage,
            jobs: Arc::new(RwLock::new(Vec::new())),
            concurrency: Arc::new(Semaphore::new(2)),
        })
    }

    pub fn active_jobs(&self) -> Vec<DownloadJob> {
        self.jobs.read().clone()
    }

    pub fn enqueue_tracks(self: &Arc<Self>, tracks: Vec<ScTrack>, playlist_name: Option<String>) {
        for tr in tracks {
            self.enqueue_single(tr, playlist_name.clone());
        }
    }

    pub fn enqueue_single(self: &Arc<Self>, track: ScTrack, album_override: Option<String>) {
        {
            let mut jobs = self.jobs.write();
            if let Some(existing) = jobs.iter_mut().find(|j| j.track_id == track.id) {
                if matches!(
                    existing.status,
                    DownloadStatus::Queued | DownloadStatus::Downloading | DownloadStatus::Tagging
                ) {
                    return;
                }
                existing.status = DownloadStatus::Queued;
                existing.progress_percent = 0;
            } else {
                jobs.insert(
                    0,
                    DownloadJob {
                        track_id: track.id,
                        title: track.title.clone(),
                        artist: track.user.username.clone(),
                        artwork_url: track.high_res_artwork(),
                        progress_percent: 0,
                        status: DownloadStatus::Queued,
                        output_path: None,
                    },
                );
            }
        }

        let mgr = self.clone();
        tokio::spawn(async move {
            let _permit = mgr.concurrency.acquire().await;
            if let Err(err) = mgr.execute_download(track.clone(), album_override).await {
                mgr.update_job(
                    track.id,
                    0,
                    DownloadStatus::Failed(err.to_string()),
                    None,
                );
            }
        });
    }

    fn update_job(
        &self,
        track_id: u64,
        pct: u8,
        status: DownloadStatus,
        output_path: Option<String>,
    ) {
        let mut jobs = self.jobs.write();
        if let Some(job) = jobs.iter_mut().find(|j| j.track_id == track_id) {
            job.progress_percent = pct;
            job.status = status;
            if output_path.is_some() {
                job.output_path = output_path;
            }
        }
    }

    async fn execute_download(&self, track: ScTrack, album_override: Option<String>) -> Result<()> {
        let settings = self.storage.get_settings();
        let base_dl_dir = PathBuf::from(&settings.download_dir);
        let target_dir = if let Some(ref sub) = album_override {
            let safe_sub = safe_truncated_filename(sub, 56);
            if safe_sub.is_empty() {
                base_dl_dir.clone()
            } else {
                base_dl_dir.join(safe_sub)
            }
        } else {
            base_dl_dir.clone()
        };
        tokio::fs::create_dir_all(&target_dir)
            .await
            .context("Không thể tạo thư mục lưu nhạc")?;

        self.update_job(track.id, 3, DownloadStatus::Downloading, None);

        let tid = track.id;
        // 1. Try downloading artist's untouched standalone original master file first (if enabled on SoundCloud)
        let jobs_master = self.jobs.clone();
        let fetched_pair = if let Some((master_bytes, master_ext)) = self
            .api
            .try_fetch_original_master_file(&track, move |pct| {
                let mut jobs = jobs_master.write();
                if let Some(j) = jobs.iter_mut().find(|j| j.track_id == tid) {
                    j.progress_percent = pct.min(91);
                }
            })
            .await
        {
            (master_bytes, master_ext)
        } else {
            let jobs_ref = self.jobs.clone();
            let (stream_bytes, stream_ext, _) = self
                .api
                .fetch_audio_bytes_with_progress(&track, true, move |pct| {
                    let mut jobs = jobs_ref.write();
                    if let Some(j) = jobs.iter_mut().find(|j| j.track_id == tid) {
                        j.progress_percent = pct.min(90);
                    }
                })
                .await?;
            (stream_bytes, stream_ext)
        };

        let (raw_bytes, ext) = fetched_pair;

        // 2. Losslessly remux / add seek index table so the saved standalone file scrubs smoothly
        // in Windows Media Player, VLC, Explorer, browsers, mobile players, and DJ software!
        let seekable_bytes = if ext == "m4a" {
            crate::mp4_muxer::remux_fmp4_to_seekable_m4a(&raw_bytes).unwrap_or(raw_bytes)
        } else if ext == "mp3" {
            crate::mp4_muxer::ensure_seekable_mp3(&raw_bytes)
        } else {
            raw_bytes
        };

        // Strip any path separators from user template to prevent directory traversal (`..\`)
        let safe_template = settings
            .filename_template
            .replace(['/', '\\'], "_")
            .replace("..", "_");

        let raw_stem = safe_template
            .replace("{artist}", track.user.username.trim())
            .replace("{title}", track.title.trim())
            .replace("{id}", &track.id.to_string());

        let mut clean_stem = safe_truncated_filename(&raw_stem, 130);
        if clean_stem.is_empty() {
            clean_stem = format!("track_{}", track.id);
        }

        let final_path = target_dir.join(format!("{clean_stem}.{ext}"));
        let tmp_path = target_dir.join(format!(".{clean_stem}.{}.part", track.id));
        tokio::fs::write(&tmp_path, &seekable_bytes)
            .await
            .context("Không thể ghi file âm thanh xuống ổ cứng")?;
        tokio::fs::rename(&tmp_path, &final_path)
            .await
            .context("Không thể hoàn tất xuất file âm thanh")?;

        self.update_job(track.id, 95, DownloadStatus::Tagging, None);

        // Fetch high-resolution 500x500 cover art for metadata embedding
        let cover_bytes = if let Some(art_url) = track.high_res_artwork() {
            self.api
                .http()
                .get(&art_url)
                .send()
                .await
                .ok()
                .and_then(|r| if r.status().is_success() { Some(r) } else { None })
                .map(|r| async move { r.bytes().await.ok() })
        } else {
            None
        };

        let resolved_cover = match cover_bytes {
            Some(fut) => fut.await.map(|b| b.to_vec()),
            None => None,
        };

        let album_title = album_override.unwrap_or_else(|| "SoundCloud Singles".to_string());
        let _ = embed_metadata_tags(&final_path, &track, &album_title, resolved_cover.as_deref());

        let file_size = tokio::fs::metadata(&final_path)
            .await
            .map(|m| m.len())
            .unwrap_or(seekable_bytes.len() as u64);

        let now_ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
            .to_string();

        let path_str = final_path.to_string_lossy().to_string();
        self.storage.register_download(DownloadedTrack {
            track: track.clone(),
            file_path: path_str.clone(),
            format: ext.to_uppercase(),
            file_size_bytes: file_size,
            downloaded_at: now_ts,
        });

        self.update_job(
            track.id,
            100,
            DownloadStatus::Completed,
            Some(path_str),
        );
        Ok(())
    }
}

fn embed_metadata_tags(
    file_path: &Path,
    track: &ScTrack,
    album_title: &str,
    cover_jpeg: Option<&[u8]>,
) -> Result<()> {
    let mut tagged_file = match Probe::open(file_path)?.read() {
        Ok(tf) => tf,
        Err(_) => return Ok(()),
    };

    let tag_type = tagged_file.primary_tag_type();
    if tagged_file.tag(tag_type).is_none() {
        let fallback_type = if file_path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| e.eq_ignore_ascii_case("m4a"))
            .unwrap_or(false)
        {
            TagType::Mp4Ilst
        } else {
            TagType::Id3v2
        };
        tagged_file.insert_tag(Tag::new(fallback_type));
    }

    if let Some(tag) = tagged_file.primary_tag_mut() {
        tag.set_title(track.title.clone());
        tag.set_artist(track.user.username.clone());
        tag.set_album(album_title.to_string());
        if let Some(ref genre) = track.genre {
            if !genre.trim().is_empty() {
                tag.set_genre(genre.clone());
            }
        }
        if let Some(ref created) = track.created_at {
            if created.len() >= 4 {
                if let Ok(year) = created[0..4].parse::<u32>() {
                    tag.set_year(year);
                }
            }
        }
        if !track.permalink_url.is_empty() {
            tag.insert_text(ItemKey::Comment, track.permalink_url.clone());
        }

        if let Some(img_data) = cover_jpeg {
            let mime = if img_data.starts_with(&[0x89, b'P', b'N', b'G']) {
                MimeType::Png
            } else {
                MimeType::Jpeg
            };
            let pic = Picture::new_unchecked(
                PictureType::CoverFront,
                Some(mime),
                None,
                img_data.to_vec(),
            );
            tag.push_picture(pic);
        }
        let _ = tag.save_to_path(file_path, WriteOptions::default());

        // Re-align MP4 `stco` / `co64` chunk offsets if `lofty` grew `moov` before `mdat`!
        if file_path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| e.eq_ignore_ascii_case("m4a") || e.eq_ignore_ascii_case("mp4"))
            .unwrap_or(false)
        {
            if let Ok(mut tagged_bytes) = std::fs::read(file_path) {
                if crate::mp4_muxer::fixup_mp4_chunk_offsets(&mut tagged_bytes) {
                    let _ = std::fs::write(file_path, tagged_bytes);
                }
            }
        }
    }

    Ok(())
}

/// Sanitizes untrusted metadata strings against path traversal, Windows reserved device names,
/// trailing dots/spaces, and Windows MAX_PATH (260 chars) overflow on long UTF-8 titles.
pub fn safe_truncated_filename(raw: &str, max_chars: usize) -> String {
    let stripped = raw
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|', '\0'], " ")
        .replace("..", "_");
    let sanitized = sanitize_filename::sanitize(stripped.trim());
    let truncated: String = sanitized.chars().take(max_chars).collect();
    truncated
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string()
}
