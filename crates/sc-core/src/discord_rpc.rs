use crate::models::PlaybackSnapshot;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::watch;

/// Registered public Discord Application ID for SoundCloud Desktop Rich Presence.
const DISCORD_CLIENT_ID: &str = "1579086432742678710";

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;

#[derive(Clone, Debug, PartialEq)]
struct PresenceKey {
    enabled: bool,
    track_id: Option<u64>,
    title: String,
    artist: String,
    artwork_url: Option<String>,
    permalink_url: String,
    is_playing: bool,
    duration_sec: i64,
    bucket_start_unix: i64,
}

pub struct DiscordPresenceManager {
    tx: watch::Sender<PresenceKey>,
}

impl DiscordPresenceManager {
    pub fn spawn(rt_handle: &tokio::runtime::Handle) -> Arc<Self> {
        let initial = PresenceKey {
            enabled: false,
            track_id: None,
            title: String::new(),
            artist: String::new(),
            artwork_url: None,
            permalink_url: String::new(),
            is_playing: false,
            duration_sec: 0,
            bucket_start_unix: 0,
        };
        let (tx, rx) = watch::channel(initial);

        rt_handle.spawn(run_discord_worker(rx));

        Arc::new(Self { tx })
    }

    pub fn sync_from_playback(&self, snap: &PlaybackSnapshot, enabled: bool) {
        let now_unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let next = if !enabled {
            PresenceKey {
                enabled: false,
                track_id: None,
                title: String::new(),
                artist: String::new(),
                artwork_url: None,
                permalink_url: String::new(),
                is_playing: false,
                duration_sec: 0,
                bucket_start_unix: 0,
            }
        } else if let Some(ref tr) = snap.current_track {
            let dur_sec = (snap.duration_ms.max(tr.effective_duration_ms()) / 1000) as i64;
            let pos_sec = (snap.position_ms / 1000) as i64;
            // Quantize start timestamp to 3-second buckets so normal playback doesn't spam IPC,
            // while seeking immediately shifts the bucket and updates Discord's progress bar.
            let raw_start = now_unix.saturating_sub(pos_sec);
            let quantized_start = (raw_start / 3) * 3;

            PresenceKey {
                enabled: true,
                track_id: Some(tr.id),
                title: tr.title.clone(),
                artist: tr.user.username.clone(),
                artwork_url: tr.high_res_artwork(),
                permalink_url: tr.permalink_url.clone(),
                is_playing: snap.is_playing,
                duration_sec: dur_sec,
                bucket_start_unix: if snap.is_playing { quantized_start } else { 0 },
            }
        } else {
            PresenceKey {
                enabled: true,
                track_id: None,
                title: String::new(),
                artist: String::new(),
                artwork_url: None,
                permalink_url: String::new(),
                is_playing: false,
                duration_sec: 0,
                bucket_start_unix: 0,
            }
        };

        self.tx.send_if_modified(|cur| {
            if *cur != next {
                *cur = next;
                true
            } else {
                false
            }
        });
    }
}

fn clamp_discord_str(raw: &str, fallback: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(96)
        .collect();
    if clean.chars().count() < 2 {
        fallback.to_string()
    } else {
        clean
    }
}

fn build_activity_packet(state: &PresenceKey, pid: u32, nonce: u64) -> Value {
    if !state.enabled || state.track_id.is_none() {
        return json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": Value::Null
            },
            "nonce": format!("scrs-{nonce}")
        });
    }

    let details = clamp_discord_str(&state.title, "SoundCloud RS");
    let artist_line = if state.is_playing {
        clamp_discord_str(&state.artist, "SoundCloud")
    } else {
        clamp_discord_str(&format!("Tạm dừng · {}", state.artist), "Tạm dừng")
    };

    let mut activity = serde_json::Map::new();
    activity.insert("type".into(), json!(2)); // 2 = Listening
    activity.insert("details".into(), json!(details));
    activity.insert("state".into(), json!(artist_line));
    activity.insert("instance".into(), json!(false));

    if state.is_playing && state.duration_sec > 0 && state.bucket_start_unix > 0 {
        activity.insert(
            "timestamps".into(),
            json!({
                "start": state.bucket_start_unix,
                "end": state.bucket_start_unix + state.duration_sec
            }),
        );
    }

    if let Some(ref art) = state.artwork_url {
        if art.starts_with("https://") && art.len() <= 256 {
            activity.insert(
                "assets".into(),
                json!({
                    "large_image": art,
                    "large_text": clamp_discord_str(&state.title, "SoundCloud RS")
                }),
            );
        }
    }

    if state.permalink_url.starts_with("https://soundcloud.com/") && state.permalink_url.len() <= 500
    {
        activity.insert(
            "buttons".into(),
            json!([
                {
                    "label": "Listen on SoundCloud",
                    "url": state.permalink_url
                }
            ]),
        );
    }

    json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": pid,
            "activity": Value::Object(activity)
        },
        "nonce": format!("scrs-{nonce}")
    })
}

fn encode_ipc_frame(opcode: u32, json_val: &Value) -> Option<Vec<u8>> {
    let bytes = serde_json::to_vec(json_val).ok()?;
    if bytes.len() > 60 * 1024 {
        return None;
    }
    let mut out = Vec::with_capacity(8 + bytes.len());
    out.extend_from_slice(&opcode.to_le_bytes());
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(&bytes);
    Some(out)
}

#[cfg(windows)]
async fn run_discord_worker(mut rx: watch::Receiver<PresenceKey>) {
    use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient};

    let pid = std::process::id();
    let mut pipe: Option<NamedPipeClient> = None;
    let mut seq: u64 = 1;

    loop {
        if rx.changed().await.is_err() {
            if let Some(mut client) = pipe.take() {
                if let Some(frame) = encode_ipc_frame(OP_CLOSE, &json!({})) {
                    let _ = client.write_all(&frame).await;
                }
            }
            return;
        }

        let cur = rx.borrow_and_update().clone();
        if !cur.enabled || cur.track_id.is_none() {
            if let Some(mut client) = pipe.take() {
                let clear = build_activity_packet(&cur, pid, seq);
                seq = seq.wrapping_add(1);
                if let Some(frame) = encode_ipc_frame(OP_FRAME, &clear) {
                    let _ =
                        tokio::time::timeout(Duration::from_millis(400), client.write_all(&frame))
                            .await;
                }
                if let Some(close_frame) = encode_ipc_frame(OP_CLOSE, &json!({})) {
                    let _ = tokio::time::timeout(
                        Duration::from_millis(300),
                        client.write_all(&close_frame),
                    )
                    .await;
                }
            }
            continue;
        }

        if pipe.is_none() {
            for slot in 0..10 {
                let path = format!(r"\\.\pipe\discord-ipc-{slot}");
                if let Ok(mut client) = ClientOptions::new().open(&path) {
                    let hs = json!({ "v": 1, "client_id": DISCORD_CLIENT_ID });
                    if let Some(frame) = encode_ipc_frame(OP_HANDSHAKE, &hs) {
                        if tokio::time::timeout(Duration::from_secs(2), client.write_all(&frame))
                            .await
                            .is_ok()
                        {
                            let mut hdr = [0u8; 8];
                            if tokio::time::timeout(
                                Duration::from_secs(2),
                                client.read_exact(&mut hdr),
                            )
                            .await
                            .is_ok()
                            {
                                let len =
                                    u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
                                if len <= 64 * 1024 {
                                    let mut body = vec![0u8; len];
                                    if tokio::time::timeout(
                                        Duration::from_secs(2),
                                        client.read_exact(&mut body),
                                    )
                                    .await
                                    .is_ok()
                                    {
                                        pipe = Some(client);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if let Some(ref mut client) = pipe {
            let pkt = build_activity_packet(&cur, pid, seq);
            seq = seq.wrapping_add(1);
            if let Some(frame) = encode_ipc_frame(OP_FRAME, &pkt) {
                let ok = tokio::time::timeout(Duration::from_secs(2), client.write_all(&frame))
                    .await
                    .is_ok_and(|r| r.is_ok());
                if !ok {
                    pipe = None;
                } else {
                    // Drain any non-blocking incoming ACK frame so pipe buffer never fills
                    let mut drain_buf = [0u8; 2048];
                    let _ = tokio::time::timeout(
                        Duration::from_millis(25),
                        client.read(&mut drain_buf),
                    )
                    .await;
                }
            }
        }
    }
}

#[cfg(not(windows))]
async fn run_discord_worker(mut rx: watch::Receiver<PresenceKey>) {
    while rx.changed().await.is_ok() {}
}
