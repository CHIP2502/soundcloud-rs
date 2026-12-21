use sc_core::ScCore;
use std::time::Duration;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let core = ScCore::new(tokio::runtime::Handle::current())?;

    // 1. Verify Account Playlists Synchronization
    println!("[1/3] Testing get_account_playlists()...");
    let bundle = core.api.get_account_playlists().await?;
    println!(
        "      Verified Created Playlists: {}, Liked/Saved Playlists: {}",
        bundle.created_playlists.len(),
        bundle.liked_playlists.len()
    );
    let with_art = bundle
        .liked_playlists
        .iter()
        .chain(bundle.created_playlists.iter())
        .filter(|p| p.artwork_url.is_some())
        .count();
    println!("      Playlists with hydrated cover artwork: {}", with_art);

    // 2. Verify Live Streaming Audio Playback through SymphoniaStreamSource + CPAL
    println!("[2/3] Testing live streaming playback on SoundCloud fMP4 track...");
    let tracks = core.api.get_discover_tracks(None).await?;
    let first = tracks
        .first()
        .cloned()
        .ok_or_else(|| anyhow::anyhow!("No tracks returned"))?;
    println!("      Playing [{}] {}", first.id, first.title);
    core.player
        .play_track_with_queue(first.clone(), vec![first.clone()])
        .await;

    tokio::time::sleep(Duration::from_millis(1600)).await;
    let snap1 = core.player.snapshot();
    println!(
        "      Snapshot @ +1.6s: is_playing={} pos_ms={} quality={} err={:?}",
        snap1.is_playing, snap1.position_ms, snap1.stream_quality_label, snap1.last_error
    );
    assert!(snap1.is_playing, "Expected audio player to be actively playing!");
    assert!(snap1.position_ms > 500, "Expected playback clock to advance!");

    // 3. Verify HLS Segment-Jump Seeking
    println!("[3/3] Testing HLS seek_ms(45_000)...");
    core.player.seek_ms(45_000);
    tokio::time::sleep(Duration::from_millis(1400)).await;
    let snap2 = core.player.snapshot();
    println!(
        "      Snapshot after seek(45s): is_playing={} pos_ms={} err={:?}",
        snap2.is_playing, snap2.position_ms, snap2.last_error
    );
    assert!(snap2.is_playing, "Expected audio player to continue playing after seek!");
    assert!(snap2.position_ms >= 45_200, "Expected position_ms >= 45200 after seek!");

    core.player.pause();
    println!("ALL LIVE AUDIO & PLAYLIST CHECKS PASSED!");
    Ok(())
}
