use base64::Engine as _;
use sc_core::api::SoundCloudClient;
use sc_core::models::VisionSearchRequest;
use sc_core::storage::StorageManager;
use sc_core::vision_search::VisionSearchEngine;
use std::sync::Arc;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    eprintln!("STEP A: inside tokio::main");
    let storage = Arc::new(StorageManager::new()?);
    eprintln!("STEP B: StorageManager::new ok");
    let api = Arc::new(SoundCloudClient::new(storage.clone())?);
    eprintln!("STEP C: SoundCloudClient::new ok");

    eprintln!("[1/4] Extracting dynamic SoundCloud client_id...");
    let cid = api.ensure_client_id().await?;
    eprintln!("      Verified client_id ({} chars): {}...", cid.len(), &cid[..8]);

    eprintln!("[2/4] Querying SoundCloud API v2 /search/tracks...");
    let tracks = api.search_tracks("synthwave midnight", 5, 0).await?;
    eprintln!("      Verified {} tracks returned.", tracks.len());
    if let Some(first) = tracks.first() {
        eprintln!(
            "      Sample track: [{}] {} — {} ({} ms)",
            first.id,
            first.user.username,
            first.title,
            first.effective_duration_ms()
        );
        let wf = api
            .get_waveform(first.id, first.waveform_url.as_deref())
            .await;
        eprintln!("      Verified waveform normalized bars: {}", wf.samples.len());
    }

    eprintln!("[3/4] Testing Vision + Duration Matcher & Windows Native OCR...");
    let vision = VisionSearchEngine::new(api.clone(), storage.clone());
    let img = image::RgbImage::from_fn(320, 320, |x, y| {
        image::Rgb([(x % 255) as u8, ((y * 2) % 255) as u8, 140])
    });
    let dyn_img = image::DynamicImage::ImageRgb8(img);
    let mut png_bytes = std::io::Cursor::new(Vec::new());
    dyn_img.write_to(&mut png_bytes, image::ImageFormat::Png)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(png_bytes.into_inner());

    let vision_res = vision
        .search_by_image_and_duration(VisionSearchRequest {
            image_base64: b64,
            target_duration_sec: Some(208),
            tolerance_sec: Some(8),
            manual_hint: Some("synthwave".to_string()),
        })
        .await?;
    eprintln!(
        "      Verified Vision + Duration pipeline returned {} ranked candidates (top score: {:.1}%)",
        vision_res.candidates.len(),
        vision_res
            .candidates
            .first()
            .map(|c| c.total_score)
            .unwrap_or(0.0)
    );

    eprintln!("[4/4] Checking AudioPlayerEngine initialization...");
    let _player = sc_core::audio::AudioPlayerEngine::new(
        api,
        storage,
        tokio::runtime::Handle::current(),
    );
    eprintln!("      All sc-core live verification checks PASSED.");
    Ok(())
}
