use anyhow::{anyhow, Result};
use parking_lot::{Condvar, Mutex};
use rodio::Source;
use std::collections::VecDeque;
use std::io::{Read, Seek, SeekFrom};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{Decoder as SymphDecoder, DecoderOptions};
use symphonia::core::errors::Error as SymphError;
use symphonia::core::formats::{FormatOptions, FormatReader};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

struct BufferState {
    data: Vec<u8>,
    eof: bool,
    aborted: bool,
    random_access_ready: bool,
}

/// Thread-safe growing byte buffer fed asynchronously by Tokio network tasks
/// while Symphonia reads & decodes audio packets concurrently on the audio thread.
#[derive(Clone)]
pub struct ProgressiveAudioBuffer {
    inner: Arc<(Mutex<BufferState>, Condvar)>,
}

impl ProgressiveAudioBuffer {
    pub fn new() -> Self {
        Self {
            inner: Arc::new((
                Mutex::new(BufferState {
                    data: Vec::with_capacity(512 * 1024),
                    eof: false,
                    aborted: false,
                    random_access_ready: false,
                }),
                Condvar::new(),
            )),
        }
    }

    pub fn from_complete_bytes(bytes: Vec<u8>) -> Self {
        // Enable O(1) container seeking if this is a complete unfragmented file (no `moof` fragments)
        let is_unfragmented = !has_top_level_moof_box(&bytes);
        Self {
            inner: Arc::new((
                Mutex::new(BufferState {
                    data: bytes,
                    eof: true,
                    aborted: false,
                    random_access_ready: is_unfragmented,
                }),
                Condvar::new(),
            )),
        }
    }

    pub fn push_chunk(&self, chunk: &[u8]) {
        let (lock, cvar) = &*self.inner;
        let mut st = lock.lock();
        if !st.aborted {
            st.data.extend_from_slice(chunk);
            cvar.notify_all();
        }
    }

    pub fn finish(&self) {
        let (lock, cvar) = &*self.inner;
        let mut st = lock.lock();
        st.eof = true;
        cvar.notify_all();
    }

    pub fn abort(&self) {
        let (lock, cvar) = &*self.inner;
        let mut st = lock.lock();
        st.aborted = true;
        st.eof = true;
        cvar.notify_all();
    }

    pub fn is_aborted(&self) -> bool {
        self.inner.0.lock().aborted
    }

    pub fn take_completed_bytes(&self) -> Option<Vec<u8>> {
        let st = self.inner.0.lock();
        if st.eof && !st.aborted && !st.data.is_empty() {
            Some(st.data.clone())
        } else {
            None
        }
    }

    pub fn into_reader(self) -> ProgressiveReader {
        ProgressiveReader {
            buf: self,
            pos: 0,
        }
    }
}

pub struct ProgressiveReader {
    buf: ProgressiveAudioBuffer,
    pos: usize,
}

impl Read for ProgressiveReader {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        let (lock, cvar) = &*self.buf.inner;
        let mut st = lock.lock();
        loop {
            if st.aborted {
                return Ok(0);
            }
            if self.pos < st.data.len() {
                let avail = st.data.len() - self.pos;
                let n = avail.min(out.len());
                out[..n].copy_from_slice(&st.data[self.pos..self.pos + n]);
                self.pos += n;
                return Ok(n);
            }
            if st.eof {
                return Ok(0);
            }
            cvar.wait(&mut st);
        }
    }
}

impl Seek for ProgressiveReader {
    fn seek(&mut self, style: SeekFrom) -> std::io::Result<u64> {
        let (lock, _) = &*self.buf.inner;
        let st = lock.lock();
        let next_pos: i64 = match style {
            SeekFrom::Start(n) => n as i64,
            SeekFrom::Current(delta) => self.pos as i64 + delta,
            SeekFrom::End(delta) => st.data.len() as i64 + delta,
        };
        if next_pos < 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Negative seek position",
            ));
        }
        self.pos = next_pos as usize;
        Ok(self.pos as u64)
    }
}

impl MediaSource for ProgressiveReader {
    fn is_seekable(&self) -> bool {
        self.buf.inner.0.lock().random_access_ready
    }

    fn byte_len(&self) -> Option<u64> {
        let st = self.buf.inner.0.lock();
        if st.random_access_ready {
            Some(st.data.len() as u64)
        } else {
            None
        }
    }
}

fn has_top_level_moof_box(data: &[u8]) -> bool {
    if data.len() < 16 || &data[4..8] != b"ftyp" {
        return false;
    }
    let mut pos = 0usize;
    while pos + 8 <= data.len() {
        let sz = u32::from_be_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
        if &data[pos + 4..pos + 8] == b"moof" {
            return true;
        }
        if sz < 8 || pos + sz > data.len() {
            break;
        }
        pos += sz;
    }
    false
}

/// Rodio `Source<Item = f32>` backed directly by Symphonia sequential packet decoding.
/// Never calls `format.seek()` during init, avoiding `rodio 0.20`'s panic on `ftypiso5` fMP4 streams.
pub struct SymphoniaStreamSource {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn SymphDecoder>,
    track_id: u32,
    sample_rate: u32,
    channels: u16,
    sample_buf: Option<SampleBuffer<f32>>,
    pending_samples: VecDeque<f32>,
    played_samples: Arc<AtomicU64>,
    underrun_flag: Arc<AtomicBool>,
    total_duration: Option<Duration>,
}

impl SymphoniaStreamSource {
    pub fn new(
        reader: ProgressiveReader,
        ext_hint: &str,
        skip_initial_ms: u64,
        total_duration_ms: u64,
        played_samples: Arc<AtomicU64>,
        underrun_flag: Arc<AtomicBool>,
    ) -> Result<Self> {
        let mss = MediaSourceStream::new(Box::new(reader), Default::default());
        let mut hint = Hint::new();
        if !ext_hint.is_empty() {
            hint.with_extension(ext_hint);
        }

        let probed = symphonia::default::get_probe().format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )?;

        let format = probed.format;
        let track = format
            .default_track()
            .ok_or_else(|| anyhow!("Luồng âm thanh không chứa audio track hợp lệ"))?;
        let track_id = track.id;

        let sample_rate = track.codec_params.sample_rate.unwrap_or(44100).max(8000);
        let channels = track
            .codec_params
            .channels
            .map(|c| c.count() as u16)
            .unwrap_or(2)
            .max(1);

        let decoder = symphonia::default::get_codecs()
            .make(&track.codec_params, &DecoderOptions::default())?;

        let mut source = Self {
            format,
            decoder,
            track_id,
            sample_rate,
            channels,
            sample_buf: None,
            pending_samples: VecDeque::with_capacity(8192),
            played_samples,
            underrun_flag,
            total_duration: if total_duration_ms > 0 {
                Some(Duration::from_millis(total_duration_ms))
            } else {
                None
            },
        };

        // Decode at least the first valid packet to lock exact output sample_rate & channels
        let _ = source.decode_next_valid_packet();

        // Fast-forward or O(1) container-seek to `skip_initial_ms`
        if skip_initial_ms > 0 {
            let secs = skip_initial_ms / 1000;
            let frac = (skip_initial_ms % 1000) as f64 / 1000.0;
            let native_seek_ok = source
                .format
                .seek(
                    symphonia::core::formats::SeekMode::Accurate,
                    symphonia::core::formats::SeekTo::Time {
                        time: symphonia::core::units::Time::new(secs, frac),
                        track_id: Some(track_id),
                    },
                )
                .is_ok();

            if native_seek_ok {
                source.pending_samples.clear();
                source.decoder.reset();
                let _ = source.decode_next_valid_packet();
            } else {
                let frames_to_skip =
                    ((skip_initial_ms as u128 * source.sample_rate as u128) / 1000) as usize;
                let mut samples_to_skip = frames_to_skip.saturating_mul(source.channels as usize);
                while samples_to_skip > 0 {
                    if !source.pending_samples.is_empty() {
                        let drain_n = samples_to_skip.min(source.pending_samples.len());
                        source.pending_samples.drain(..drain_n);
                        samples_to_skip -= drain_n;
                    } else if !source.decode_next_valid_packet() {
                        break;
                    }
                }
            }
        }

        Ok(source)
    }

    fn decode_next_valid_packet(&mut self) -> bool {
        loop {
            let packet = match self.format.next_packet() {
                Ok(pkt) => pkt,
                Err(SymphError::IoError(ref io_err))
                    if io_err.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    return false;
                }
                Err(SymphError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(_) => return false,
            };

            if packet.track_id() != self.track_id {
                continue;
            }

            match self.decoder.decode(&packet) {
                Ok(audio_buf) => {
                    let spec = *audio_buf.spec();
                    self.sample_rate = spec.rate.max(8000);
                    self.channels = (spec.channels.count() as u16).max(1);
                    let cap = audio_buf.capacity() as u64;
                    if self
                        .sample_buf
                        .as_ref()
                        .map(|b| b.capacity() < audio_buf.capacity())
                        .unwrap_or(true)
                    {
                        self.sample_buf = Some(SampleBuffer::<f32>::new(cap, spec));
                    }
                    if let Some(ref mut sb) = self.sample_buf {
                        sb.copy_interleaved_ref(audio_buf);
                        let samples = sb.samples();
                        if !samples.is_empty() {
                            self.pending_samples.extend(samples.iter().copied());
                            return true;
                        }
                    }
                }
                Err(SymphError::DecodeError(_)) => {
                    // Skip corrupt frame cleanly
                    continue;
                }
                Err(SymphError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(_) => return false,
            }
        }
    }
}

impl Iterator for SymphoniaStreamSource {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        if let Some(s) = self.pending_samples.pop_front() {
            self.played_samples.fetch_add(1, Ordering::Relaxed);
            return Some(s);
        }
        self.underrun_flag.store(true, Ordering::Relaxed);
        let ok = self.decode_next_valid_packet();
        self.underrun_flag.store(false, Ordering::Relaxed);
        if ok {
            let s = self.pending_samples.pop_front()?;
            self.played_samples.fetch_add(1, Ordering::Relaxed);
            Some(s)
        } else {
            None
        }
    }
}

impl Source for SymphoniaStreamSource {
    fn current_frame_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> u16 {
        self.channels
    }

    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    fn total_duration(&self) -> Option<Duration> {
        self.total_duration
    }
}
