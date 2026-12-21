use parking_lot::Mutex;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

pub const ISLAND_COMPACT_W: f64 = 256.0;
pub const ISLAND_COMPACT_H: f64 = 42.0;
pub const ISLAND_COMPACT_DIAM: f64 = 42.0;

pub const ISLAND_EXPANDED_W: f64 = 448.0;
pub const ISLAND_EXPANDED_H: f64 = 148.0;
pub const ISLAND_EXPANDED_DIAM: f64 = 66.0;

#[cfg(windows)]
#[link(name = "gdi32", kind = "raw-dylib")]
extern "system" {
    fn CreateRoundRectRgn(x1: i32, y1: i32, x2: i32, y2: i32, w: i32, h: i32) -> isize;
}

#[cfg(windows)]
#[link(name = "user32", kind = "raw-dylib")]
extern "system" {
    fn SetWindowRgn(hwnd: isize, hrgn: isize, b_redraw: i32) -> i32;
    fn SetWindowPos(
        hwnd: isize,
        hwnd_insert_after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        u_flags: u32,
    ) -> i32;
    fn IsIconic(hwnd: isize) -> i32;
    fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
    fn BringWindowToTop(hwnd: isize) -> i32;
    fn SetForegroundWindow(hwnd: isize) -> i32;
}

#[cfg(windows)]
#[link(name = "dwmapi", kind = "raw-dylib")]
extern "system" {
    fn DwmSetWindowAttribute(
        hwnd: isize,
        dw_attribute: u32,
        pv_attribute: *const std::ffi::c_void,
        cb_attribute: u32,
    ) -> i32;
}

const SWP_NOZORDER: u32 = 0x0004;
const SWP_NOACTIVATE: u32 = 0x0010;
const SW_SHOW: i32 = 5;
const SW_RESTORE: i32 = 9;
const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
const DWMWCP_DONOTROUND: u32 = 1;
const DWMWA_BORDER_COLOR: u32 = 34;
const DWMWA_COLOR_NONE: u32 = 0xFFFFFFFE;

#[derive(Clone, Copy)]
struct AnimState {
    hwnd: isize,
    scale: f64,
    fixed_center_x: i32,
    fixed_top_y: i32,
    cur_w: f64,
    cur_h: f64,
    cur_diam: f64,
    generation: u64,
}

/// Manages Win32 GDI `CreateRoundRectRgn` capsule clipping & 120fps spring morphing
/// permanently locked at the top-center of the primary monitor (non-draggable).
pub struct IslandWin32Morpher {
    state: Arc<Mutex<Option<AnimState>>>,
}

impl IslandWin32Morpher {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
        }
    }

    pub fn attach_window(
        &self,
        hwnd: isize,
        scale: f64,
        monitor_phys_x: i32,
        monitor_phys_y: i32,
        monitor_phys_w: i32,
    ) {
        #[cfg(windows)]
        unsafe {
            let corner_pref: u32 = DWMWCP_DONOTROUND;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner_pref as *const u32 as *const _,
                4,
            );
            let no_border: u32 = DWMWA_COLOR_NONE;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &no_border as *const u32 as *const _,
                4,
            );
        }

        let fixed_center_x = monitor_phys_x + monitor_phys_w / 2;
        let fixed_top_y = monitor_phys_y + (8.0 * scale).round() as i32;

        let pw = (ISLAND_COMPACT_W * scale).round() as i32;
        let ph = (ISLAND_COMPACT_H * scale).round() as i32;
        let pd = (ISLAND_COMPACT_DIAM * scale).round() as i32;
        let px = fixed_center_x - pw / 2;

        apply_hwnd_capsule(hwnd, px, fixed_top_y, pw, ph, pd);

        *self.state.lock() = Some(AnimState {
            hwnd,
            scale,
            fixed_center_x,
            fixed_top_y,
            cur_w: ISLAND_COMPACT_W,
            cur_h: ISLAND_COMPACT_H,
            cur_diam: ISLAND_COMPACT_DIAM,
            generation: 1,
        });
    }

    pub fn detach(&self) {
        *self.state.lock() = None;
    }

    pub fn morph_to(&self, expanded: bool) {
        let (target_w, target_h, target_diam) = if expanded {
            (ISLAND_EXPANDED_W, ISLAND_EXPANDED_H, ISLAND_EXPANDED_DIAM)
        } else {
            (ISLAND_COMPACT_W, ISLAND_COMPACT_H, ISLAND_COMPACT_DIAM)
        };

        let snapshot = {
            let mut guard = self.state.lock();
            let Some(ref mut st) = *guard else {
                return;
            };
            st.generation += 1;
            *st
        };

        let state_arc = self.state.clone();
        thread::spawn(move || {
            let hwnd = snapshot.hwnd;
            let scale = snapshot.scale;
            let center_phys_x = snapshot.fixed_center_x;
            let top_phys_y = snapshot.fixed_top_y;
            let start_w = snapshot.cur_w;
            let start_h = snapshot.cur_h;
            let start_d = snapshot.cur_diam;
            let my_gen = snapshot.generation;

            let duration = Duration::from_millis(if expanded { 210 } else { 175 });
            let t0 = Instant::now();

            loop {
                {
                    let guard = state_arc.lock();
                    match *guard {
                        Some(ref s) if s.generation == my_gen && s.hwnd == hwnd => {}
                        _ => return,
                    }
                }

                let raw_t = (t0.elapsed().as_secs_f64() / duration.as_secs_f64()).clamp(0.0, 1.0);
                // Subtle iOS spring overshoot on expand, smooth cubic ease-out on collapse
                let ease = if expanded {
                    let c1 = 0.55_f64;
                    let c3 = c1 + 1.0;
                    1.0 + c3 * (raw_t - 1.0).powi(3) + c1 * (raw_t - 1.0).powi(2)
                } else {
                    1.0 - (1.0 - raw_t).powi(3)
                };

                let w = (start_w + (target_w - start_w) * ease).max(120.0);
                let h = (start_h + (target_h - start_h) * ease).max(28.0);
                let d = (start_d + (target_diam - start_d) * ease).max(24.0);

                let pw = (w * scale).round() as i32;
                let ph = (h * scale).round() as i32;
                let pd = (d * scale).round() as i32;
                let px = center_phys_x - pw / 2;

                apply_hwnd_capsule(hwnd, px, top_phys_y, pw, ph, pd);

                {
                    let mut guard = state_arc.lock();
                    if let Some(ref mut s) = *guard {
                        if s.generation == my_gen {
                            s.cur_w = w;
                            s.cur_h = h;
                            s.cur_diam = d;
                        }
                    }
                }

                if raw_t >= 1.0 {
                    break;
                }
                thread::sleep(Duration::from_millis(8));
            }
        });
    }
}

/// Restores a minimized Win32 window (without un-maximizing an already maximized window)
/// and brings it directly to the foreground.
pub fn restore_and_foreground_window(hwnd: isize) {
    #[cfg(windows)]
    unsafe {
        if IsIconic(hwnd) != 0 {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }
    #[cfg(not(windows))]
    let _ = hwnd;
}

#[cfg(windows)]
fn apply_hwnd_capsule(hwnd: isize, x: i32, y: i32, w: i32, h: i32, corner_diam: i32) {
    unsafe {
        let _ = SetWindowPos(hwnd, 0, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
        let hrgn = CreateRoundRectRgn(0, 0, w + 1, h + 1, corner_diam, corner_diam);
        if hrgn != 0 {
            let _ = SetWindowRgn(hwnd, hrgn, 1);
        }
    }
}

#[cfg(not(windows))]
fn apply_hwnd_capsule(_hwnd: isize, _x: i32, _y: i32, _w: i32, _h: i32, _d: i32) {}

pub fn apply_rounded_region_only(
    hwnd: isize,
    scale: f64,
    logical_w: f64,
    logical_h: f64,
    logical_diam: f64,
) {
    #[cfg(windows)]
    unsafe {
        let corner_pref: u32 = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_pref as *const u32 as *const _,
            4,
        );
        let no_border: u32 = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &no_border as *const u32 as *const _,
            4,
        );
        let pw = (logical_w * scale).round() as i32;
        let ph = (logical_h * scale).round() as i32;
        let pd = (logical_diam * scale).round() as i32;
        let hrgn = CreateRoundRectRgn(0, 0, pw + 1, ph + 1, pd, pd);
        if hrgn != 0 {
            let _ = SetWindowRgn(hwnd, hrgn, 1);
        }
    }
    #[cfg(not(windows))]
    let _ = (hwnd, scale, logical_w, logical_h, logical_diam);
}
