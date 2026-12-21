use crate::api::SoundCloudClient;
use crate::models::{MadeForYouCard, ScTrack};
use crate::storage::StorageManager;
use anyhow::Result;
use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

fn pick_deterministic_seeds(pool: &[ScTrack], count: usize, epoch: u64) -> Vec<ScTrack> {
    let mut seen = HashSet::new();
    let mut unique: Vec<&ScTrack> = pool
        .iter()
        .filter(|t| t.id > 0 && seen.insert(t.id))
        .collect();
    if epoch > 0 {
        unique.sort_by_key(|t| splitmix64(t.id ^ splitmix64(epoch)));
    }
    unique.into_iter().take(count).cloned().collect()
}

/// Builds lightweight personalized "Made For You" shelf cards (Daily Mix, Weekly Mix,
/// Taste Mix, Top Artist Stations, and Track Stations) powered by SoundCloud API v2.
pub async fn build_made_for_you_shelf(
    api: &SoundCloudClient,
    storage: &StorageManager,
) -> Vec<MadeForYouCard> {
    let mut pool = Vec::new();
    let mut seen = HashSet::new();

    for t in storage
        .get_history()
        .into_iter()
        .chain(storage.get_liked_tracks().into_iter())
    {
        if t.id > 0 && seen.insert(t.id) {
            pool.push(t);
        }
    }

    if pool.len() < 4 {
        if let Ok(disc) = api.get_discover_tracks(None).await {
            for t in disc {
                if t.id > 0 && seen.insert(t.id) {
                    pool.push(t);
                }
            }
        }
    }

    if pool.is_empty() {
        return Vec::new();
    }

    let unix_days = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(1, |d| (d.as_secs() / 86_400).max(1));
    let unix_weeks = (unix_days / 7).max(1);

    let mut cards = Vec::new();

    // 1. Daily Mix
    let daily_seeds = pick_deterministic_seeds(&pool, 3, unix_days);
    if !daily_seeds.is_empty() {
        let sub = daily_seeds
            .iter()
            .map(|t| t.user.username.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        cards.push(MadeForYouCard {
            id: "mfy-daily".into(),
            kind: "daily".into(),
            title: "Daily Mix Hôm Nay".into(),
            subtitle: format!("Từ {sub} & nghệ sĩ tương tự"),
            badge: "DAILY MIX".into(),
            accent_from: "#ff5500".into(),
            accent_to: "#f43f5e".into(),
            artwork_url: daily_seeds[0].high_res_artwork(),
            seed_tracks: daily_seeds,
        });
    }

    // 2. Weekly Discovery Mix
    let weekly_seeds = pick_deterministic_seeds(&pool, 3, unix_weeks ^ 0xA5A5);
    if !weekly_seeds.is_empty() {
        let sub = weekly_seeds
            .iter()
            .map(|t| t.user.username.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        cards.push(MadeForYouCard {
            id: "mfy-weekly".into(),
            kind: "weekly".into(),
            title: "Weekly Wave".into(),
            subtitle: format!(" Tuyển tập mới mỗi tuần · {sub}"),
            badge: "WEEKLY".into(),
            accent_from: "#8b5cf6".into(),
            accent_to: "#06b6d4".into(),
            artwork_url: weekly_seeds.get(1).or(weekly_seeds.first()).and_then(|t| t.high_res_artwork()),
            seed_tracks: weekly_seeds,
        });
    }

    // 3. Matches Your Taste (natural recent favorites order)
    let taste_seeds = pick_deterministic_seeds(&pool, 3, 0);
    if !taste_seeds.is_empty() {
        cards.push(MadeForYouCard {
            id: "mfy-taste".into(),
            kind: "taste".into(),
            title: "Hợp Gu Bạn Nhất".into(),
            subtitle: " Pha trộn trực tiếp từ lịch sử nghe & bài đã thả tim".into(),
            badge: "FOR YOU".into(),
            accent_from: "#10b981".into(),
            accent_to: "#3b82f6".into(),
            artwork_url: taste_seeds.last().and_then(|t| t.high_res_artwork()),
            seed_tracks: taste_seeds,
        });
    }

    // 4. Top Artist Mixes (up to 3 distinct favorite artists)
    let mut artist_groups: HashMap<u64, Vec<ScTrack>> = HashMap::new();
    let mut artist_order: Vec<u64> = Vec::new();
    for tr in &pool {
        if tr.user.id > 0 && !tr.user.username.trim().is_empty() {
            let entry = artist_groups.entry(tr.user.id).or_insert_with(|| {
                artist_order.push(tr.user.id);
                Vec::new()
            });
            if entry.len() < 3 {
                entry.push(tr.clone());
            }
        }
    }

    for uid in artist_order.into_iter().take(3) {
        if let Some(seeds) = artist_groups.remove(&uid) {
            if let Some(first) = seeds.first() {
                let name = first.user.username.clone();
                cards.push(MadeForYouCard {
                    id: format!("mfy-artist-{uid}"),
                    kind: "artist_mix".into(),
                    title: format!(" Đài Radio: {name}"),
                    subtitle: format!("Nhạc của {name} và các producer cùng màu sắc"),
                    badge: "ARTIST RADIO".into(),
                    accent_from: "#f59e0b".into(),
                    accent_to: "#ef4444".into(),
                    artwork_url: first.high_res_artwork(),
                    seed_tracks: seeds,
                });
            }
        }
    }

    cards
}

/// Hydrates a clicked `MadeForYouCard` into a ~32-track deduplicated playlist:
/// familiar user seed tracks sit at the top, followed by genre-ranked round-robin
/// related tracks fetched from SoundCloud `/tracks/{id}/related`.
pub async fn hydrate_mix_tracks(
    api: &SoundCloudClient,
    seeds: Vec<ScTrack>,
) -> Result<Vec<ScTrack>> {
    let valid_seeds: Vec<ScTrack> = seeds.into_iter().filter(|t| t.id > 0).take(3).collect();
    if valid_seeds.is_empty() {
        return api.get_discover_tracks(None).await;
    }

    let seed_genres: HashSet<String> = valid_seeds
        .iter()
        .filter_map(|t| t.genre.as_deref())
        .map(|g| g.trim().to_ascii_lowercase())
        .filter(|g| !g.is_empty())
        .collect();

    let mut buckets: Vec<Vec<ScTrack>> = Vec::with_capacity(valid_seeds.len());
    for s in &valid_seeds {
        if let Ok(mut rel) = api.get_related_tracks(s.id, 18).await {
            // Boost related tracks sharing seed genre or strong engagement
            rel.sort_by_key(|t| {
                let genre_hit = t
                    .genre
                    .as_deref()
                    .map(|g| seed_genres.contains(&g.trim().to_ascii_lowercase()))
                    .unwrap_or(false);
                let g_bonus: i64 = if genre_hit { -40 } else { 0 };
                let pop_bonus: i64 = if t.playback_count.unwrap_or(0) >= 20_000 {
                    -10
                } else {
                    0
                };
                g_bonus + pop_bonus
            });
            buckets.push(rel);
        }
    }

    let mut seen = HashSet::with_capacity(36);
    let mut out = Vec::with_capacity(34);

    for s in valid_seeds {
        if seen.insert(s.id) {
            out.push(s);
        }
    }

    let mut cursors = vec![0usize; buckets.len()];
    while out.len() < 34 {
        let mut advanced = false;
        for (idx, b) in buckets.iter().enumerate() {
            while cursors[idx] < b.len() {
                let cand = &b[cursors[idx]];
                cursors[idx] += 1;
                if cand.id > 0 && seen.insert(cand.id) {
                    out.push(cand.clone());
                    advanced = true;
                    break;
                }
            }
            if out.len() >= 34 {
                break;
            }
        }
        if !advanced {
            break;
        }
    }

    Ok(out)
}
