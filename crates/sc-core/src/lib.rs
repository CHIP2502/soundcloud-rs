pub mod api;
pub mod audio;
pub mod discord_rpc;
pub mod downloader;
pub mod eq;
pub mod importer;
pub mod lyrics;
pub mod mixes;
pub mod models;
pub mod mp4_muxer;
pub mod storage;
pub mod stream_source;
pub mod vision_search;

use anyhow::Result;
use api::SoundCloudClient;
use audio::AudioPlayerEngine;
use discord_rpc::DiscordPresenceManager;
use downloader::DownloadManager;
use lyrics::LyricsEngine;
use std::sync::Arc;
use storage::StorageManager;
use vision_search::VisionSearchEngine;

pub struct ScCore {
    pub storage: Arc<StorageManager>,
    pub api: Arc<SoundCloudClient>,
    pub player: Arc<AudioPlayerEngine>,
    pub downloader: Arc<DownloadManager>,
    pub vision: Arc<VisionSearchEngine>,
    pub lyrics: Arc<LyricsEngine>,
    pub discord: Arc<DiscordPresenceManager>,
}

impl ScCore {
    pub fn new(rt_handle: tokio::runtime::Handle) -> Result<Arc<Self>> {
        let storage = Arc::new(StorageManager::new()?);
        let api = Arc::new(SoundCloudClient::new(storage.clone())?);
        let lyrics = LyricsEngine::new(storage.clone());
        let player = AudioPlayerEngine::new(
            api.clone(),
            storage.clone(),
            lyrics.clone(),
            rt_handle.clone(),
        );
        let downloader = DownloadManager::new(api.clone(), storage.clone());
        let vision = VisionSearchEngine::new(api.clone(), storage.clone());
        let discord = DiscordPresenceManager::spawn(&rt_handle);

        Ok(Arc::new(Self {
            storage,
            api,
            player,
            downloader,
            vision,
            lyrics,
            discord,
        }))
    }
}
