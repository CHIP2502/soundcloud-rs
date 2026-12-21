use crate::api::SoundCloudClient;
use crate::eq::{SharedEqParams, TenBandEqSource};
use crate::lyrics::LyricsEngine;
use crate::models::{PlaybackSnapshot, RepeatMode, ScTrack};
use crate::storage::StorageManager;
use crate::stream_source::{ProgressiveAudioBuffer, SymphoniaStreamSource};
use parking_lot::{Mutex, RwLock};
use rodio::{OutputStream, Sink, Source};
use std::fs;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

pub const MAX_CONSECUTIVE_UNPLAYABLE_SKIPS: usize = 50;

pub fn is_unplayable_track_error(track: Option<&ScTrack>, error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    const NON_SKIP_PATTERNS: &[&str] = &[
        "aborted",
        "thiết bị đầu ra",
        "kênh âm thanh",
        "cpal",
        "timed out",
        "timeout",
        "dns error",
        "connection refused",
        "connection reset",
        "network is unreachable",
        "http 500",
        "http 502",
        "http 503",
        "http 504",
        "http 429",
    ];
    if NON_SKIP_PATTERNS.iter().any(|p| lower.contains(p)) {
        return false;
    }

    const UNPLAYABLE_PATTERNS: &[&str] = &[
        "go+",
        "widevine",
        "playready",
        "drm",
        "không hỗ trợ phát",
        "không có luồng",
        "no playable",
        "not streamable",
        "geo",
        "blocked",
        "restricted",
        "http 403",
        "http 404",
        "http 410",
        "403 forbidden",
        "404 not found",
    ];
    if UNPLAYABLE_PATTERNS.iter().any(|p| lower.contains(p)) {
        return true;
    }
    track.is_some_and(|t| {
        t.policy
            .as_deref()
            .is_some_and(|p| p.eq_ignore_ascii_case("BLOCK") || p.eq_ignore_ascii_case("SNIP"))
    })
}

enum AudioCmd {
    LoadStream {
        buffer: ProgressiveAudioBuffer,
        ext_hint: String,
        base_start_ms: u64,
        intra_skip_ms: u64,
        duration_ms: u64,
        volume: f32,
        speed: f32,
    },
    Play,
    Pause,
    Toggle,
    Stop,
    SetVolume(f32),
    SetSpeed(f32),
}

pub struct AudioPlayerEngine {
    cmd_tx: Sender<AudioCmd>,
    state: Arc<RwLock<PlaybackSnapshot>>,
    eq_params: Arc<SharedEqParams>,
    api: Arc<SoundCloudClient>,
    storage: Arc<StorageManager>,
    lyrics: Arc<LyricsEngine>,
    load_generation: Arc<AtomicU64>,
    persist_generation: Arc<AtomicU64>,
    consecutive_skips: AtomicUsize,
    active_buffer: Mutex<Option<ProgressiveAudioBuffer>>,
    sleep_deadline: Arc<Mutex<Option<Instant>>>,
    rt_handle: tokio::runtime::Handle,
}

impl AudioPlayerEngine {
    pub fn new(
        api: Arc<SoundCloudClient>,
        storage: Arc<StorageManager>,
        lyrics: Arc<LyricsEngine>,
        rt_handle: tokio::runtime::Handle,
    ) -> Arc<Self> {
        let initial_settings = storage.get_settings();
        let eq_params = SharedEqParams::new(
            initial_settings.eq_gains_db,
            initial_settings.eq_enabled,
            initial_settings.eq_auto_headroom,
        );

        let mut initial_snapshot = PlaybackSnapshot::default();
        initial_snapshot.volume = if initial_settings.volume.is_finite() {
            initial_settings.volume.clamp(0.0, 1.5)
        } else {
            0.85
        };
        initial_snapshot.eq_gains_db = eq_params.get_gains();
        initial_snapshot.eq_enabled = initial_settings.eq_enabled;
        initial_snapshot.eq_auto_headroom = initial_settings.eq_auto_headroom;

        let state = Arc::new(RwLock::new(initial_snapshot));
        let (cmd_tx, cmd_rx) = mpsc::channel::<AudioCmd>();
        let load_generation = Arc::new(AtomicU64::new(0));
        let sleep_deadline = Arc::new(Mutex::new(None));

        let engine = Arc::new(Self {
            cmd_tx,
            state: state.clone(),
            eq_params: eq_params.clone(),
            api,
            storage: storage.clone(),
            lyrics,
            load_generation,
            persist_generation: Arc::new(AtomicU64::new(0)),
            consecutive_skips: AtomicUsize::new(0),
            active_buffer: Mutex::new(None),
            sleep_deadline: sleep_deadline.clone(),
            rt_handle: rt_handle.clone(),
        });

        let thread_state = state.clone();
        let thread_eq = eq_params.clone();
        let thread_sleep = sleep_deadline;
        let thread_storage = storage;
        let engine_weak = Arc::downgrade(&engine);

        thread::Builder::new()
            .name("sc-audio-output".into())
            .spawn(move || {
                let mut stream_pair = OutputStream::try_default().ok();
                let mut sink: Option<Sink> = None;
                let mut base_start_ms: u64 = 0;
                let mut played_samples = Arc::new(AtomicU64::new(0));
                let mut underrun_flag = Arc::new(AtomicBool::new(false));
                let mut current_sample_rate: u32 = 44100;
                let mut current_channels: u16 = 2;
                let mut last_ab_trigger = Instant::now() - Duration::from_secs(5);
                let mut last_progress_save = Instant::now();

                loop {
                    while let Ok(cmd) = cmd_rx.try_recv() {
                        match cmd {
                            AudioCmd::LoadStream {
                                buffer,
                                ext_hint,
                                base_start_ms: start_ms,
                                intra_skip_ms,
                                duration_ms,
                                volume,
                                speed,
                            } => {
                                if stream_pair.is_none() {
                                    stream_pair = OutputStream::try_default().ok();
                                }
                                if let Some(old) = sink.take() {
                                    old.stop();
                                }

                                let Some((_, ref handle)) = stream_pair else {
                                    let mut st = thread_state.write();
                                    st.is_playing = false;
                                    st.is_buffering = false;
                                    st.last_error = Some(
                                        "Không tìm thấy thiết bị đầu ra âm thanh Windows".into(),
                                    );
                                    continue;
                                };

                                let next_played = Arc::new(AtomicU64::new(0));
                                let next_underrun = Arc::new(AtomicBool::new(false));
                                let p_clone = next_played.clone();
                                let u_clone = next_underrun.clone();

                                let decode_attempt = catch_unwind(AssertUnwindSafe(|| {
                                    SymphoniaStreamSource::new(
                                        buffer.into_reader(),
                                        &ext_hint,
                                        intra_skip_ms,
                                        duration_ms,
                                        p_clone,
                                        u_clone,
                                    )
                                }));

                                match decode_attempt {
                                    Ok(Ok(symph_source)) => {
                                        current_sample_rate = symph_source.sample_rate().max(8000);
                                        current_channels = symph_source.channels().max(1);
                                        let eq_source =
                                            TenBandEqSource::new(symph_source, thread_eq.clone());

                                        match Sink::try_new(handle) {
                                            Ok(new_sink) => {
                                                new_sink.set_volume(volume);
                                                new_sink.set_speed(speed);
                                                new_sink.append(eq_source);
                                                new_sink.play();

                                                sink = Some(new_sink);
                                                base_start_ms =
                                                    start_ms.saturating_add(intra_skip_ms);
                                                played_samples = next_played;
                                                underrun_flag = next_underrun;

                                                let mut st = thread_state.write();
                                                if duration_ms > 0 {
                                                    st.duration_ms = duration_ms;
                                                }
                                                st.position_ms = base_start_ms;
                                                st.is_playing = true;
                                                st.is_buffering = false;
                                                st.last_error = None;
                                            }
                                            Err(e) => {
                                                let mut st = thread_state.write();
                                                st.is_playing = false;
                                                st.is_buffering = false;
                                                st.last_error =
                                                    Some(format!("Lỗi khởi tạo kênh âm thanh: {e}"));
                                            }
                                        }
                                    }
                                    Ok(Err(e)) => {
                                        let mut st = thread_state.write();
                                        st.is_playing = false;
                                        st.is_buffering = false;
                                        st.last_error =
                                            Some(format!("Lỗi giải mã luồng nhạc: {e}"));
                                    }
                                    Err(_) => {
                                        let mut st = thread_state.write();
                                        st.is_playing = false;
                                        st.is_buffering = false;
                                        st.last_error =
                                            Some("Bộ giải mã âm thanh gặp gói dữ liệu lỗi".into());
                                    }
                                }
                            }
                            AudioCmd::Play => {
                                if let Some(ref s) = sink {
                                    if s.is_paused() {
                                        s.play();
                                        thread_state.write().is_playing = true;
                                    }
                                }
                            }
                            AudioCmd::Pause => {
                                if let Some(ref s) = sink {
                                    if !s.is_paused() {
                                        s.pause();
                                        thread_state.write().is_playing = false;
                                    }
                                }
                            }
                            AudioCmd::Toggle => {
                                if let Some(ref s) = sink {
                                    if s.is_paused() {
                                        s.play();
                                        thread_state.write().is_playing = true;
                                    } else {
                                        s.pause();
                                        thread_state.write().is_playing = false;
                                    }
                                }
                            }
                            AudioCmd::Stop => {
                                if let Some(old) = sink.take() {
                                    old.stop();
                                }
                                let mut st = thread_state.write();
                                st.is_playing = false;
                            }
                            AudioCmd::SetVolume(vol) => {
                                let clamped = if vol.is_finite() {
                                    vol.clamp(0.0, 1.5)
                                } else {
                                    0.85
                                };
                                if let Some(ref s) = sink {
                                    s.set_volume(clamped);
                                }
                                thread_state.write().volume = clamped;
                            }
                            AudioCmd::SetSpeed(spd) => {
                                let clamped = if spd.is_finite() {
                                    spd.clamp(0.5, 2.0)
                                } else {
                                    1.0
                                };
                                if let Some(ref s) = sink {
                                    s.set_speed(clamped);
                                }
                                thread_state.write().speed = clamped;
                            }
                        }
                    }

                    // Sample-accurate playback clock, A-B loop & Sleep Timer check
                    let mut track_finished = false;
                    let mut ab_jump_target: Option<u64> = None;

                    // Sleep timer countdown check
                    let mut sleep_expired = false;
                    let sleep_rem_sec = {
                        let mut guard = thread_sleep.lock();
                        if let Some(deadline) = *guard {
                            let now = Instant::now();
                            if now >= deadline {
                                *guard = None;
                                sleep_expired = true;
                                None
                            } else {
                                Some(deadline.saturating_duration_since(now).as_secs().max(1))
                            }
                        } else {
                            None
                        }
                    };

                    if sleep_expired {
                        if let Some(ref s) = sink {
                            if !s.is_paused() {
                                s.pause();
                            }
                        }
                        let mut st = thread_state.write();
                        st.is_playing = false;
                        st.sleep_timer_remaining_sec = None;
                    } else if thread_state.read().sleep_timer_remaining_sec != sleep_rem_sec {
                        thread_state.write().sleep_timer_remaining_sec = sleep_rem_sec;
                    }

                    if let Some(ref s) = sink {
                        if s.empty() {
                            track_finished = true;
                        } else {
                            let samples = played_samples.load(Ordering::Relaxed);
                            let frames = samples / (current_channels as u64).max(1);
                            let elapsed_ms =
                                ((frames as u128 * 1000) / (current_sample_rate as u128).max(1))
                                    as u64;
                            let cur_pos = base_start_ms.saturating_add(elapsed_ms);
                            let is_buf = underrun_flag.load(Ordering::Relaxed);

                            let mut st = thread_state.write();
                            st.position_ms = if st.duration_ms > 0 {
                                cur_pos.min(st.duration_ms)
                            } else {
                                cur_pos
                            };
                            st.is_buffering = is_buf;

                            if let (Some(a_ms), Some(b_ms)) = (st.ab_loop_a_ms, st.ab_loop_b_ms) {
                                if b_ms > a_ms + 800
                                    && st.position_ms >= b_ms
                                    && last_ab_trigger.elapsed() >= Duration::from_millis(550)
                                {
                                    ab_jump_target = Some(a_ms);
                                    last_ab_trigger = Instant::now();
                                }
                            }

                            if st.is_playing
                                && last_progress_save.elapsed() >= Duration::from_secs(5)
                            {
                                if let Some(ref cur) = st.current_track {
                                    thread_storage.record_track_progress(
                                        cur.id,
                                        st.position_ms,
                                        st.duration_ms,
                                        false,
                                    );
                                    last_progress_save = Instant::now();
                                }
                            }
                        }
                    }

                    if let Some(jump_a) = ab_jump_target {
                        if let Some(eng) = engine_weak.upgrade() {
                            eng.seek_ms(jump_a);
                        }
                    }

                    if track_finished {
                        sink = None;
                        {
                            let mut st = thread_state.write();
                            st.is_playing = false;
                            st.is_buffering = false;
                            st.position_ms = st.duration_ms;
                            if let Some(ref cur) = st.current_track {
                                thread_storage.record_track_progress(
                                    cur.id,
                                    st.duration_ms,
                                    st.duration_ms,
                                    true,
                                );
                            }
                        }
                        if let Some(eng) = engine_weak.upgrade() {
                            let h = rt_handle.clone();
                            h.spawn(async move {
                                eng.on_track_ended().await;
                            });
                        }
                    }

                    thread::sleep(Duration::from_millis(55));
                }
            })
            .expect("Failed to spawn audio output thread");

        engine
    }

    pub fn snapshot(&self) -> PlaybackSnapshot {
        self.state.read().clone()
    }

    fn cancel_active_buffer(&self) {
        if let Some(prev) = self.active_buffer.lock().take() {
            prev.abort();
        }
    }

    pub async fn play_track_with_queue(self: &Arc<Self>, track: ScTrack, queue: Vec<ScTrack>) {
        self.consecutive_skips.store(0, Ordering::Relaxed);
        let final_queue = if queue.is_empty() {
            vec![track.clone()]
        } else {
            queue
        };
        let idx = final_queue
            .iter()
            .position(|t| t.id == track.id)
            .unwrap_or(0);

        {
            let mut st = self.state.write();
            st.queue = final_queue;
            st.queue_index = idx;
        }

        let resume_ms = self.storage.get_resume_position_ms(track.id).unwrap_or(0);
        self.start_loading_track_at(track, resume_ms, true).await;
    }

    pub async fn play_queue_index(self: &Arc<Self>, index: usize) {
        self.consecutive_skips.store(0, Ordering::Relaxed);
        let chosen = {
            let mut st = self.state.write();
            if index >= st.queue.len() {
                return;
            }
            st.queue_index = index;
            st.queue.get(index).cloned()
        };
        if let Some(tr) = chosen {
            let resume_ms = self.storage.get_resume_position_ms(tr.id).unwrap_or(0);
            self.start_loading_track_at(tr, resume_ms, true).await;
        }
    }

    async fn start_loading_track_at(
        self: &Arc<Self>,
        mut track: ScTrack,
        mut start_offset_ms: u64,
        mut record_history: bool,
    ) {
        loop {
            let gen = self.load_generation.fetch_add(1, Ordering::SeqCst) + 1;
            self.cancel_active_buffer();

            let (volume, speed, prefer_hq) = {
                let mut st = self.state.write();
                let prev_id = st.current_track.as_ref().map(|t| t.id);
                let track_changed = prev_id != Some(track.id);
                if track_changed {
                    if let Some(pid) = prev_id {
                        self.storage
                            .record_track_progress(pid, st.position_ms, st.duration_ms, false);
                    }
                    self.lyrics.abort_active_lookup();
                    st.ab_loop_a_ms = None;
                    st.ab_loop_b_ms = None;
                }
                st.current_track = Some(track.clone());
                st.is_buffering = true;
                st.is_playing = false;
                st.position_ms = start_offset_ms;
                st.duration_ms = track.effective_duration_ms();
                st.last_error = None;
                (
                    st.volume,
                    st.speed,
                    self.storage.get_settings().prefer_hq_stream,
                )
            };

            let _ = self.cmd_tx.send(AudioCmd::Stop);
            if record_history {
                self.storage.push_history(track.clone());
            }

            // 1. Offline downloaded file priority
            if let Some(local_path) = self.storage.get_downloaded_file(track.id) {
                if let Ok(bytes) = tokio::fs::read(&local_path).await {
                    if self.load_generation.load(Ordering::SeqCst) == gen {
                        let ext = local_path
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("m4a")
                            .to_string();
                        {
                            let mut st = self.state.write();
                            st.is_offline_file = true;
                            st.stream_quality_label = format!("OFFLINE • {}", ext.to_uppercase());
                        }
                        let buf = ProgressiveAudioBuffer::from_complete_bytes(bytes);
                        *self.active_buffer.lock() = Some(buf.clone());
                        let _ = self.cmd_tx.send(AudioCmd::LoadStream {
                            buffer: buf,
                            ext_hint: ext,
                            base_start_ms: 0,
                            intra_skip_ms: start_offset_ms,
                            duration_ms: track.effective_duration_ms(),
                            volume,
                            speed,
                        });
                        return;
                    }
                }
            }

            // 2. Local audio stream disk cache
            let cache_dir = self.storage.cache_audio_dir().to_path_buf();
            for ext_candidate in ["m4a", "mp3", "ogg"] {
                let cached_file = cache_dir.join(format!("{}.{ext_candidate}", track.id));
                if cached_file.exists() {
                    if let Ok(bytes) = tokio::fs::read(&cached_file).await {
                        if !bytes.is_empty() && self.load_generation.load(Ordering::SeqCst) == gen {
                            {
                                let mut st = self.state.write();
                                st.is_offline_file = false;
                                st.stream_quality_label =
                                    format!("CACHE • {}", ext_candidate.to_uppercase());
                            }
                            let buf = ProgressiveAudioBuffer::from_complete_bytes(bytes);
                            *self.active_buffer.lock() = Some(buf.clone());
                            let _ = self.cmd_tx.send(AudioCmd::LoadStream {
                                buffer: buf,
                                ext_hint: ext_candidate.to_string(),
                                base_start_ms: 0,
                                intra_skip_ms: start_offset_ms,
                                duration_ms: track.effective_duration_ms(),
                                volume,
                                speed,
                            });
                            return;
                        }
                    }
                }
            }

            // 3. Low-latency Progressive HLS / HTTP Streaming from SoundCloud API v2
            let save_target = if start_offset_ms == 0 {
                Some(cache_dir.clone())
            } else {
                None
            };

            let provisional_cache = save_target
                .as_ref()
                .map(|d| d.join(format!("{}.m4a", track.id)));

            match self
                .api
                .open_progressive_stream(&track, prefer_hq, start_offset_ms, provisional_cache)
                .await
            {
                Ok((prog_buf, ext, label, base_start_ms, intra_skip_ms)) => {
                    if self.load_generation.load(Ordering::SeqCst) != gen {
                        prog_buf.abort();
                        return;
                    }
                    self.consecutive_skips.store(0, Ordering::Relaxed);

                    tokio::spawn(async move {
                        prune_cache_dir(&cache_dir, 40);
                    });

                    {
                        let mut st = self.state.write();
                        st.is_offline_file = false;
                        st.stream_quality_label = label;
                    }
                    *self.active_buffer.lock() = Some(prog_buf.clone());
                    let _ = self.cmd_tx.send(AudioCmd::LoadStream {
                        buffer: prog_buf,
                        ext_hint: ext.to_string(),
                        base_start_ms,
                        intra_skip_ms,
                        duration_ms: track.effective_duration_ms(),
                        volume,
                        speed,
                    });
                    return;
                }
                Err(err) => {
                    if self.load_generation.load(Ordering::SeqCst) == gen {
                        let err_msg = err.to_string();
                        let skip_target = if is_unplayable_track_error(Some(&track), &err_msg) {
                            let mut st = self.state.write();
                            let q_len = st.queue.len();
                            let max_skips = q_len
                                .saturating_sub(1)
                                .min(MAX_CONSECUTIVE_UNPLAYABLE_SKIPS);
                            let cur_skips = self.consecutive_skips.load(Ordering::Relaxed);
                            if q_len > 1 && cur_skips < max_skips {
                                self.consecutive_skips
                                    .store(cur_skips + 1, Ordering::Relaxed);
                                let next_idx = if st.queue_index + 1 < q_len {
                                    Some(st.queue_index + 1)
                                } else if st.repeat_mode == RepeatMode::All || st.shuffle {
                                    Some(0)
                                } else {
                                    None
                                };
                                if let Some(ni) = next_idx {
                                    st.queue_index = ni;
                                    st.last_error = Some(format!(
                                        "Tự động bỏ qua bài khóa Go+/DRM: {}",
                                        track.title
                                    ));
                                    st.queue.get(ni).cloned()
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        } else {
                            None
                        };

                        if let Some(next_tr) = skip_target {
                            track = next_tr;
                            start_offset_ms = 0;
                            record_history = true;
                            continue;
                        } else {
                            let mut st = self.state.write();
                            st.is_buffering = false;
                            st.is_playing = false;
                            st.last_error = Some(err_msg);
                        }
                    }
                    return;
                }
            }
        }
    }

    async fn on_track_ended(self: &Arc<Self>) {
        let (repeat, current, queue_len, idx) = {
            let st = self.state.read();
            (
                st.repeat_mode,
                st.current_track.clone(),
                st.queue.len(),
                st.queue_index,
            )
        };

        if repeat == RepeatMode::One {
            if let Some(tr) = current {
                self.start_loading_track_at(tr, 0, false).await;
                return;
            }
        }

        if idx + 1 < queue_len {
            self.next_track().await;
            return;
        }

        if repeat == RepeatMode::All && queue_len > 0 {
            let first = {
                let mut st = self.state.write();
                st.queue_index = 0;
                st.queue.first().cloned()
            };
            if let Some(tr) = first {
                self.start_loading_track_at(tr, 0, true).await;
            }
            return;
        }

        if self.storage.get_settings().autoplay_related {
            if let Some(cur) = current {
                if let Ok(related) = self.api.get_related_tracks(cur.id, 12).await {
                    let existing_ids: std::collections::HashSet<u64> =
                        self.state.read().queue.iter().map(|t| t.id).collect();
                    let fresh: Vec<ScTrack> = related
                        .into_iter()
                        .filter(|t| !existing_ids.contains(&t.id))
                        .collect();
                    if let Some(next_tr) = fresh.first().cloned() {
                        {
                            let mut st = self.state.write();
                            let start_idx = st.queue.len();
                            st.queue.extend(fresh);
                            st.queue_index = start_idx;
                        }
                        self.start_loading_track_at(next_tr, 0, true).await;
                    }
                }
            }
        }
    }

    pub async fn next_track(self: &Arc<Self>) {
        let next = {
            let mut st = self.state.write();
            if st.queue.is_empty() {
                return;
            }
            if st.shuffle && st.queue.len() > 1 {
                let step =
                    ((Instant::now().elapsed().subsec_nanos() as usize) % (st.queue.len() - 1)) + 1;
                st.queue_index = (st.queue_index + step) % st.queue.len();
            } else if st.queue_index + 1 < st.queue.len() {
                st.queue_index += 1;
            } else {
                st.queue_index = 0;
            }
            st.queue.get(st.queue_index).cloned()
        };

        if let Some(tr) = next {
            self.start_loading_track_at(tr, 0, true).await;
        }
    }

    pub async fn prev_track(self: &Arc<Self>) {
        let restart_current = self.state.read().position_ms > 3500;
        if restart_current {
            self.seek_ms(0);
            return;
        }

        let prev = {
            let mut st = self.state.write();
            if st.queue.is_empty() {
                return;
            }
            if st.queue_index > 0 {
                st.queue_index -= 1;
            } else {
                st.queue_index = st.queue.len() - 1;
            }
            st.queue.get(st.queue_index).cloned()
        };

        if let Some(tr) = prev {
            self.start_loading_track_at(tr, 0, true).await;
        }
    }

    pub fn play(&self) {
        let _ = self.cmd_tx.send(AudioCmd::Play);
    }

    pub fn pause(&self) {
        let _ = self.cmd_tx.send(AudioCmd::Pause);
    }

    pub fn toggle_play(&self) {
        let _ = self.cmd_tx.send(AudioCmd::Toggle);
    }

    pub fn seek_ms(self: &Arc<Self>, ms: u64) {
        let current = {
            let st = self.state.read();
            let clamped = if st.duration_ms > 0 {
                ms.min(st.duration_ms.saturating_sub(250))
            } else {
                ms
            };
            st.current_track.clone().map(|t| (t, clamped))
        };
        if let Some((track, target_ms)) = current {
            let eng = self.clone();
            self.rt_handle.spawn(async move {
                eng.start_loading_track_at(track, target_ms, false).await;
            });
        }
    }

    fn schedule_debounced_settings_flush(&self) {
        let seq = self.persist_generation.fetch_add(1, Ordering::Relaxed) + 1;
        let seq_ref = self.persist_generation.clone();
        let store = self.storage.clone();
        self.rt_handle.spawn(async move {
            tokio::time::sleep(Duration::from_millis(650)).await;
            if seq_ref.load(Ordering::Relaxed) == seq {
                let _ = tokio::task::spawn_blocking(move || {
                    store.flush_settings();
                })
                .await;
            }
        });
    }

    pub fn set_volume(&self, volume: f32) {
        if !volume.is_finite() {
            return;
        }
        let clamped = volume.clamp(0.0, 1.5);
        self.state.write().volume = clamped;
        let _ = self.cmd_tx.send(AudioCmd::SetVolume(clamped));
        let eq = self.eq_params.get_gains();
        self.storage.set_volume_and_eq_in_memory(clamped, eq);
        self.schedule_debounced_settings_flush();
    }

    pub fn set_speed(&self, speed: f32) {
        if !speed.is_finite() {
            return;
        }
        let _ = self.cmd_tx.send(AudioCmd::SetSpeed(speed.clamp(0.5, 2.0)));
    }

    pub fn set_eq_gains(&self, gains_db: [f32; 10]) {
        let sanitized = SharedEqParams::sanitize_gains(gains_db);
        self.eq_params.set_gains(sanitized);
        if !self.eq_params.is_enabled() && sanitized.iter().any(|g| g.abs() >= 0.05) {
            self.eq_params.set_enabled(true);
            self.state.write().eq_enabled = true;
            self.storage
                .set_eq_config_in_memory(true, self.eq_params.is_auto_headroom());
        }
        self.state.write().eq_gains_db = sanitized;
        let vol = self.state.read().volume;
        self.storage.set_volume_and_eq_in_memory(vol, sanitized);
        self.schedule_debounced_settings_flush();
    }

    pub fn set_eq_config(&self, enabled: Option<bool>, auto_headroom: Option<bool>) {
        if let Some(en) = enabled {
            self.eq_params.set_enabled(en);
            self.state.write().eq_enabled = en;
        }
        if let Some(ah) = auto_headroom {
            self.eq_params.set_auto_headroom(ah);
            self.state.write().eq_auto_headroom = ah;
        }
        self.storage.set_eq_config_in_memory(
            self.eq_params.is_enabled(),
            self.eq_params.is_auto_headroom(),
        );
        self.schedule_debounced_settings_flush();
    }

    pub fn set_repeat_mode(&self, mode: RepeatMode) {
        self.state.write().repeat_mode = mode;
    }

    pub fn toggle_shuffle(&self) -> bool {
        let mut st = self.state.write();
        st.shuffle = !st.shuffle;
        st.shuffle
    }

    pub fn enqueue_track(&self, track: ScTrack, play_next: bool) {
        let mut st = self.state.write();
        if st.queue.is_empty() {
            st.queue.push(track);
            st.queue_index = 0;
            return;
        }
        if play_next {
            let insert_at = (st.queue_index + 1).min(st.queue.len());
            st.queue.insert(insert_at, track);
        } else {
            st.queue.push(track);
        }
    }

    pub fn remove_from_queue(&self, index: usize) {
        let mut st = self.state.write();
        if index < st.queue.len() && index != st.queue_index {
            st.queue.remove(index);
            if index < st.queue_index {
                st.queue_index = st.queue_index.saturating_sub(1);
            }
        }
    }

    pub fn set_ab_loop(&self, a_ms: Option<u64>, b_ms: Option<u64>) {
        let mut st = self.state.write();
        match (a_ms, b_ms) {
            (Some(a), Some(b)) if b != a => {
                let lo = a.min(b);
                let hi = a.max(b);
                st.ab_loop_a_ms = Some(lo);
                st.ab_loop_b_ms = (hi > lo + 800).then_some(hi);
            }
            (Some(a), None) => {
                st.ab_loop_a_ms = Some(a);
                st.ab_loop_b_ms = None;
            }
            _ => {
                st.ab_loop_a_ms = None;
                st.ab_loop_b_ms = None;
            }
        }
    }

    pub fn set_sleep_timer_minutes(&self, minutes: Option<u32>) {
        match minutes.filter(|&m| m > 0) {
            Some(mins) => {
                let secs = (mins as u64).saturating_mul(60);
                *self.sleep_deadline.lock() = Some(Instant::now() + Duration::from_secs(secs));
                self.state.write().sleep_timer_remaining_sec = Some(secs);
            }
            None => {
                *self.sleep_deadline.lock() = None;
                self.state.write().sleep_timer_remaining_sec = None;
            }
        }
    }
}

fn prune_cache_dir(dir: &std::path::Path, max_files: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(std::time::SystemTime, std::path::PathBuf)> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let mtime = e.metadata().ok()?.modified().ok()?;
            Some((mtime, e.path()))
        })
        .collect();
    if files.len() <= max_files {
        return;
    }
    files.sort_by_key(|(t, _)| *t);
    let excess = files.len().saturating_sub(max_files);
    for (_, p) in files.into_iter().take(excess) {
        let _ = fs::remove_file(p);
    }
}
