use parking_lot::RwLock;
use rodio::Source;
use std::sync::Arc;
use std::time::Duration;

pub const EQ_FREQS: [f32; 10] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

#[derive(Clone, Copy, Default)]
struct BiquadCoeffs {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}

impl BiquadCoeffs {
    fn peaking_eq(freq: f32, sample_rate: f32, q: f32, gain_db: f32) -> Self {
        if gain_db.abs() < 0.05 || freq >= sample_rate * 0.48 {
            return Self {
                b0: 1.0,
                b1: 0.0,
                b2: 0.0,
                a1: 0.0,
                a2: 0.0,
            };
        }
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * std::f32::consts::PI * freq / sample_rate;
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let alpha = sin_w0 / (2.0 * q);

        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * cos_w0;
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha / a;

        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
        }
    }
}

#[derive(Clone, Copy, Default)]
struct BiquadState {
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl BiquadState {
    #[inline]
    fn process(&mut self, x: f32, c: &BiquadCoeffs) -> f32 {
        let y = c.b0 * x + c.b1 * self.x1 + c.b2 * self.x2 - c.a1 * self.y1 - c.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

pub struct SharedEqParams {
    gains_db: RwLock<[f32; 10]>,
    enabled: std::sync::atomic::AtomicBool,
    auto_headroom: std::sync::atomic::AtomicBool,
    version: std::sync::atomic::AtomicU64,
}

impl SharedEqParams {
    pub fn new(initial: [f32; 10], enabled: bool, auto_headroom: bool) -> Arc<Self> {
        let sanitized = Self::sanitize_gains(initial);
        Arc::new(Self {
            gains_db: RwLock::new(sanitized),
            enabled: std::sync::atomic::AtomicBool::new(enabled),
            auto_headroom: std::sync::atomic::AtomicBool::new(auto_headroom),
            version: std::sync::atomic::AtomicU64::new(1),
        })
    }

    pub fn sanitize_gains(raw: [f32; 10]) -> [f32; 10] {
        let mut out = [0.0_f32; 10];
        for (i, &g) in raw.iter().enumerate() {
            out[i] = if g.is_finite() {
                g.clamp(-12.0, 12.0)
            } else {
                0.0
            };
        }
        out
    }

    pub fn set_gains(&self, gains: [f32; 10]) {
        *self.gains_db.write() = Self::sanitize_gains(gains);
        self.version
            .fetch_add(1, std::sync::atomic::Ordering::Release);
    }

    pub fn get_gains(&self) -> [f32; 10] {
        *self.gains_db.read()
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled
            .store(enabled, std::sync::atomic::Ordering::Release);
        self.version
            .fetch_add(1, std::sync::atomic::Ordering::Release);
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(std::sync::atomic::Ordering::Acquire)
    }

    pub fn set_auto_headroom(&self, auto_headroom: bool) {
        self.auto_headroom
            .store(auto_headroom, std::sync::atomic::Ordering::Release);
        self.version
            .fetch_add(1, std::sync::atomic::Ordering::Release);
    }

    pub fn is_auto_headroom(&self) -> bool {
        self.auto_headroom
            .load(std::sync::atomic::Ordering::Acquire)
    }
}

pub struct TenBandEqSource<S>
where
    S: Source<Item = f32>,
{
    inner: S,
    params: Arc<SharedEqParams>,
    local_version: u64,
    bypass: bool,
    preamp_linear: f32,
    channels: usize,
    sample_rate: f32,
    current_channel: usize,
    coeffs: [BiquadCoeffs; 10],
    states: Vec<[BiquadState; 10]>,
}

impl<S> TenBandEqSource<S>
where
    S: Source<Item = f32>,
{
    pub fn new(inner: S, params: Arc<SharedEqParams>) -> Self {
        let channels = (inner.channels() as usize).max(1);
        let sample_rate = (inner.sample_rate() as f32).max(8000.0);
        let mut src = Self {
            inner,
            params,
            local_version: 0,
            bypass: true,
            preamp_linear: 1.0,
            channels,
            sample_rate,
            current_channel: 0,
            coeffs: [BiquadCoeffs::default(); 10],
            states: vec![[BiquadState::default(); 10]; channels],
        };
        src.refresh_coeffs_if_needed();
        src
    }

    fn refresh_coeffs_if_needed(&mut self) {
        let latest = self
            .params
            .version
            .load(std::sync::atomic::Ordering::Acquire);
        if latest != self.local_version {
            self.local_version = latest;
            let enabled = self.params.is_enabled();
            let gains = self.params.get_gains();
            self.bypass = !enabled || gains.iter().all(|g| g.abs() < 0.05);
            if !self.bypass {
                let max_pos_db = gains.iter().copied().fold(0.0_f32, f32::max);
                self.preamp_linear = if self.params.is_auto_headroom() && max_pos_db > 0.25 {
                    10.0_f32.powf(-(max_pos_db * 0.55) / 20.0)
                } else {
                    1.0
                };
                for (i, &freq) in EQ_FREQS.iter().enumerate() {
                    self.coeffs[i] =
                        BiquadCoeffs::peaking_eq(freq, self.sample_rate, 1.41, gains[i]);
                }
            } else {
                self.preamp_linear = 1.0;
            }
        }
    }
}

impl<S> Iterator for TenBandEqSource<S>
where
    S: Source<Item = f32>,
{
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        let sample = self.inner.next()?;
        if self.current_channel == 0 {
            self.refresh_coeffs_if_needed();
        }
        let ch = self.current_channel;
        self.current_channel = (self.current_channel + 1) % self.channels;

        if self.bypass {
            return Some(sample);
        }

        let mut out = sample * self.preamp_linear;
        let ch_states = &mut self.states[ch];
        for band in 0..10 {
            out = ch_states[band].process(out, &self.coeffs[band]);
        }
        if !out.is_finite() {
            *ch_states = [BiquadState::default(); 10];
            return Some(0.0);
        }
        Some(out.clamp(-1.0, 1.0))
    }
}

impl<S> Source for TenBandEqSource<S>
where
    S: Source<Item = f32>,
{
    fn current_frame_len(&self) -> Option<usize> {
        self.inner.current_frame_len()
    }

    fn channels(&self) -> u16 {
        self.inner.channels()
    }

    fn sample_rate(&self) -> u32 {
        self.inner.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        for ch in &mut self.states {
            *ch = [BiquadState::default(); 10];
        }
        self.inner.try_seek(pos)
    }
}
