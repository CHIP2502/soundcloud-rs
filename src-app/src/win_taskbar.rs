//! Windows 11 Taskbar Thumbnail Toolbar (`ITaskbarList3`: Previous / Play-Pause / Next)
//! and Monitor Usable Work-Area (`rcWork`) Window Geometry Helpers.

use sc_core::ScCore;
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Arc, OnceLock};

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct WinRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[cfg(windows)]
#[repr(C)]
struct MonitorInfo {
    cb_size: u32,
    rc_monitor: WinRect,
    rc_work: WinRect,
    dw_flags: u32,
}

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy)]
struct ThumbButton {
    dw_mask: u32,
    i_id: u32,
    i_bitmap: u32,
    h_icon: isize,
    sz_tip: [u16; 260],
    dw_flags: u32,
}

#[cfg(windows)]
#[repr(C)]
struct IconInfo {
    f_icon: i32,
    x_hotspot: u32,
    y_hotspot: u32,
    hbm_mask: isize,
    hbm_color: isize,
}

#[cfg(windows)]
#[repr(C)]
#[derive(Default)]
struct BitmapInfoHeader {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

#[cfg(windows)]
#[link(name = "ole32", kind = "raw-dylib")]
extern "system" {
    fn CoInitializeEx(pv_reserved: *mut c_void, dw_coinit: u32) -> i32;
    fn CoCreateInstance(
        rclsid: *const Guid,
        p_unk_outer: *mut c_void,
        dw_cls_context: u32,
        riid: *const Guid,
        ppv: *mut *mut c_void,
    ) -> i32;
}

#[cfg(windows)]
#[link(name = "user32", kind = "raw-dylib")]
extern "system" {
    fn RegisterWindowMessageW(lp_string: *const u16) -> u32;
    fn CreateIconIndirect(piconinfo: *const IconInfo) -> isize;
    fn DestroyIcon(h_icon: isize) -> i32;
    fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
    fn GetMonitorInfoW(h_monitor: isize, lpmi: *mut MonitorInfo) -> i32;
    fn SystemParametersInfoW(
        ui_action: u32,
        ui_param: u32,
        pv_param: *mut c_void,
        f_win_ini: u32,
    ) -> i32;
}

#[cfg(windows)]
#[link(name = "gdi32", kind = "raw-dylib")]
extern "system" {
    fn CreateDIBSection(
        hdc: isize,
        pbmi: *const BitmapInfoHeader,
        usage: u32,
        ppv_bits: *mut *mut u8,
        h_section: isize,
        offset: u32,
    ) -> isize;
    fn CreateBitmap(
        n_width: i32,
        n_height: i32,
        n_planes: u32,
        n_bit_count: u32,
        lp_bits: *const c_void,
    ) -> isize;
    fn DeleteObject(ho: isize) -> i32;
}

#[cfg(windows)]
#[link(name = "comctl32", kind = "raw-dylib")]
extern "system" {
    fn SetWindowSubclass(
        hwnd: isize,
        pfn_subclass: unsafe extern "system" fn(isize, u32, usize, isize, usize, usize) -> isize,
        u_id_subclass: usize,
        dw_ref_data: usize,
    ) -> i32;
    fn RemoveWindowSubclass(
        hwnd: isize,
        pfn_subclass: unsafe extern "system" fn(isize, u32, usize, isize, usize, usize) -> isize,
        u_id_subclass: usize,
    ) -> i32;
    fn DefSubclassProc(hwnd: isize, u_msg: u32, w_param: usize, l_param: isize) -> isize;
}

#[cfg(windows)]
const CLSID_TASKBAR_LIST: Guid = Guid {
    data1: 0x56fdf344,
    data2: 0xfd6d,
    data3: 0x11d0,
    data4: [0x95, 0x8a, 0x00, 0x60, 0x97, 0xc9, 0xa0, 0x90],
};

#[cfg(windows)]
const IID_ITASKBAR_LIST3: Guid = Guid {
    data1: 0xea1afb91,
    data2: 0x9e28,
    data3: 0x4b86,
    data4: [0x90, 0xe9, 0x9e, 0x9f, 0x8a, 0x5e, 0xef, 0xaf],
};

#[cfg(windows)]
#[repr(C)]
struct ITaskbarList3Vtbl {
    _query_interface: usize,
    _add_ref: usize,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    hr_init: unsafe extern "system" fn(*mut c_void) -> i32,
    _add_tab: usize,
    _delete_tab: usize,
    _activate_tab: usize,
    _set_active_alt: usize,
    _mark_fullscreen_window: usize,
    _set_progress_value: usize,
    _set_progress_state: usize,
    _register_tab: usize,
    _unregister_tab: usize,
    _set_tab_order: usize,
    _set_tab_active: usize,
    thumb_bar_add_buttons:
        unsafe extern "system" fn(*mut c_void, isize, u32, *const ThumbButton) -> i32,
    thumb_bar_update_buttons:
        unsafe extern "system" fn(*mut c_void, isize, u32, *const ThumbButton) -> i32,
    _thumb_bar_set_image_list: usize,
    _set_overlay_icon: usize,
    _set_thumbnail_tooltip: usize,
    _set_thumbnail_clip: usize,
}

#[cfg(windows)]
#[repr(C)]
struct ITaskbarList3Obj {
    vtbl: *const ITaskbarList3Vtbl,
}

#[cfg(windows)]
const THB_ICON: u32 = 0x0002;
#[cfg(windows)]
const THB_TOOLTIP: u32 = 0x0004;
#[cfg(windows)]
const THB_FLAGS: u32 = 0x0008;
#[cfg(windows)]
const THBF_ENABLED: u32 = 0x0000;
#[cfg(windows)]
const THBN_CLICKED: u16 = 0x1800;
#[cfg(windows)]
const WM_COMMAND: u32 = 0x0111;
#[cfg(windows)]
const WM_NCDESTROY: u32 = 0x0082;
#[cfg(windows)]
const SUBCLASS_ID: usize = 0x5343_5442;

#[cfg(windows)]
const BTN_PREV: u32 = 1;
#[cfg(windows)]
const BTN_PLAY_PAUSE: u32 = 2;
#[cfg(windows)]
const BTN_NEXT: u32 = 3;

#[cfg(windows)]
struct HwndThumbEntry {
    com_ptr: usize,
    icon_prev: isize,
    icon_play: isize,
    icon_pause: isize,
    icon_next: isize,
    added: bool,
    is_playing: bool,
    core: Arc<ScCore>,
    rt_handle: tokio::runtime::Handle,
}

#[cfg(windows)]
impl Drop for HwndThumbEntry {
    fn drop(&mut self) {
        unsafe {
            if self.icon_prev != 0 {
                let _ = DestroyIcon(self.icon_prev);
            }
            if self.icon_play != 0 {
                let _ = DestroyIcon(self.icon_play);
            }
            if self.icon_pause != 0 {
                let _ = DestroyIcon(self.icon_pause);
            }
            if self.icon_next != 0 {
                let _ = DestroyIcon(self.icon_next);
            }
            if self.com_ptr != 0 {
                let obj = self.com_ptr as *mut ITaskbarList3Obj;
                if let Some(v) = (*obj).vtbl.as_ref() {
                    (v.release)(obj as *mut c_void);
                }
            }
        }
    }
}

#[cfg(windows)]
fn taskbar_map() -> &'static parking_lot::Mutex<HashMap<isize, HwndThumbEntry>> {
    static MAP: OnceLock<parking_lot::Mutex<HashMap<isize, HwndThumbEntry>>> = OnceLock::new();
    MAP.get_or_init(|| parking_lot::Mutex::new(HashMap::new()))
}

#[cfg(windows)]
fn taskbar_created_msg() -> u32 {
    static MSG: OnceLock<u32> = OnceLock::new();
    *MSG.get_or_init(|| {
        let wide: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
        unsafe { RegisterWindowMessageW(wide.as_ptr()) }
    })
}

/// Returns the usable desktop work area `[left, top, right, bottom]` in physical pixels
/// (excluding the Windows Taskbar).
pub fn query_work_area_px(hwnd_opt: Option<isize>) -> [i32; 4] {
    #[cfg(windows)]
    unsafe {
        if let Some(hwnd) = hwnd_opt.filter(|&h| h != 0) {
            let mon = MonitorFromWindow(hwnd, 2); // MONITOR_DEFAULTTONEAREST = 2
            if mon != 0 {
                let mut mi = MonitorInfo {
                    cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                    rc_monitor: WinRect::default(),
                    rc_work: WinRect::default(),
                    dw_flags: 0,
                };
                if GetMonitorInfoW(mon, &mut mi) != 0
                    && mi.rc_work.right > mi.rc_work.left
                    && mi.rc_work.bottom > mi.rc_work.top
                {
                    return [
                        mi.rc_work.left,
                        mi.rc_work.top,
                        mi.rc_work.right,
                        mi.rc_work.bottom,
                    ];
                }
            }
        }
        let mut rc = WinRect::default();
        // SPI_GETWORKAREA = 0x0030
        if SystemParametersInfoW(0x0030, 0, &mut rc as *mut _ as *mut c_void, 0) != 0
            && rc.right > rc.left
            && rc.bottom > rc.top
        {
            return [rc.left, rc.top, rc.right, rc.bottom];
        }
    }
    #[cfg(not(windows))]
    let _ = hwnd_opt;
    [0, 0, 1920, 1032]
}

/// Computes bottom-right Miniplayer physical outer position `[x, y]` inset by `margin_px`
/// from the OS Taskbar/edges.
pub fn compute_miniplayer_corner_px(
    work: [i32; 4],
    mini_w_px: i32,
    mini_h_px: i32,
    margin_px: i32,
) -> [i32; 2] {
    let margin = margin_px.max(0);
    let max_x = (work[2] - mini_w_px.max(1) - margin).max(work[0]);
    let max_y = (work[3] - mini_h_px.max(1) - margin).max(work[1]);
    let min_x = (work[0] + margin).min(max_x);
    let min_y = (work[1] + margin).min(max_y);
    [max_x.max(min_x), max_y.max(min_y)]
}

/// Clamps any saved window position `[x, y]` so the window remains visible inside `work`.
pub fn clamp_pos_to_work_area(pos: [i32; 2], size_px: [i32; 2], work: [i32; 4]) -> [i32; 2] {
    let max_x = (work[2] - size_px[0].max(1)).max(work[0]);
    let max_y = (work[3] - size_px[1].max(1)).max(work[1]);
    [pos[0].clamp(work[0], max_x), pos[1].clamp(work[1], max_y)]
}

/// Attaches native Windows Taskbar Thumbnail media controls (`Prev | Play/Pause | Next`) to `hwnd`.
pub fn attach_taskbar_media_buttons(
    hwnd: isize,
    core: Arc<ScCore>,
    rt_handle: tokio::runtime::Handle,
    is_playing: bool,
) {
    #[cfg(windows)]
    unsafe {
        if hwnd == 0 {
            return;
        }
        let _ = taskbar_created_msg();
        let _ = CoInitializeEx(std::ptr::null_mut(), 0x2); // COINIT_APARTMENTTHREADED

        let icon_prev = create_media_hicon(MediaGlyph::Prev);
        let icon_play = create_media_hicon(MediaGlyph::Play);
        let icon_pause = create_media_hicon(MediaGlyph::Pause);
        let icon_next = create_media_hicon(MediaGlyph::Next);

        let entry = HwndThumbEntry {
            com_ptr: 0,
            icon_prev,
            icon_play,
            icon_pause,
            icon_next,
            added: false,
            is_playing,
            core,
            rt_handle,
        };
        taskbar_map().lock().insert(hwnd, entry);
        let _ = SetWindowSubclass(hwnd, taskbar_subclass_proc, SUBCLASS_ID, 0);
        try_commit_thumb_buttons(hwnd);
    }
    #[cfg(not(windows))]
    let _ = (hwnd, core, rt_handle, is_playing);
}

/// Detaches and releases COM & HICON handles when Main Window hides to System Tray or closes.
pub fn detach_taskbar_media_buttons(hwnd: isize) {
    #[cfg(windows)]
    unsafe {
        if hwnd != 0 {
            let _ = RemoveWindowSubclass(hwnd, taskbar_subclass_proc, SUBCLASS_ID);
            taskbar_map().lock().remove(&hwnd);
        }
    }
    #[cfg(not(windows))]
    let _ = hwnd;
}

/// Updates the Windows Taskbar Thumbnail Play <-> Pause icon only when `is_playing` changes.
pub fn sync_taskbar_play_state(hwnd: isize, is_playing: bool) {
    #[cfg(windows)]
    {
        if hwnd == 0 {
            return;
        }
        let needs_commit = {
            let mut map = taskbar_map().lock();
            if let Some(entry) = map.get_mut(&hwnd) {
                if entry.is_playing != is_playing || !entry.added {
                    entry.is_playing = is_playing;
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if needs_commit {
            unsafe {
                try_commit_thumb_buttons(hwnd);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (hwnd, is_playing);
}

#[cfg(windows)]
unsafe fn try_commit_thumb_buttons(hwnd: isize) {
    let mut map = taskbar_map().lock();
    let Some(entry) = map.get_mut(&hwnd) else {
        return;
    };

    if entry.com_ptr == 0 {
        let mut raw_ptr: *mut c_void = std::ptr::null_mut();
        // CLSCTX_INPROC_SERVER = 0x1
        let hr = CoCreateInstance(
            &CLSID_TASKBAR_LIST,
            std::ptr::null_mut(),
            0x1,
            &IID_ITASKBAR_LIST3,
            &mut raw_ptr,
        );
        if hr < 0 || raw_ptr.is_null() {
            return;
        }
        let obj = raw_ptr as *mut ITaskbarList3Obj;
        if let Some(v) = (*obj).vtbl.as_ref() {
            if (v.hr_init)(raw_ptr) < 0 {
                (v.release)(raw_ptr);
                return;
            }
        }
        entry.com_ptr = raw_ptr as usize;
    }

    let play_icon = if entry.is_playing {
        entry.icon_pause
    } else {
        entry.icon_play
    };
    let play_tip = if entry.is_playing {
        "Tạm dừng (Pause)"
    } else {
        "Phát (Play)"
    };

    let buttons = [
        build_thumb_btn(BTN_PREV, entry.icon_prev, "Bài trước (Previous)"),
        build_thumb_btn(BTN_PLAY_PAUSE, play_icon, play_tip),
        build_thumb_btn(BTN_NEXT, entry.icon_next, "Bài kế tiếp (Next)"),
    ];

    let obj = entry.com_ptr as *mut ITaskbarList3Obj;
    if let Some(v) = (*obj).vtbl.as_ref() {
        if !entry.added {
            let hr = (v.thumb_bar_add_buttons)(
                obj as *mut c_void,
                hwnd,
                buttons.len() as u32,
                buttons.as_ptr(),
            );
            if hr >= 0 {
                entry.added = true;
            }
        } else {
            let _ = (v.thumb_bar_update_buttons)(
                obj as *mut c_void,
                hwnd,
                buttons.len() as u32,
                buttons.as_ptr(),
            );
        }
    }
}

#[cfg(windows)]
fn build_thumb_btn(id: u32, h_icon: isize, tip: &str) -> ThumbButton {
    let mut sz_tip = [0u16; 260];
    for (i, ch) in tip.encode_utf16().take(258).enumerate() {
        sz_tip[i] = ch;
    }
    ThumbButton {
        dw_mask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
        i_id: id,
        i_bitmap: 0,
        h_icon,
        sz_tip,
        dw_flags: THBF_ENABLED,
    }
}

#[cfg(windows)]
unsafe extern "system" fn taskbar_subclass_proc(
    hwnd: isize,
    u_msg: u32,
    w_param: usize,
    l_param: isize,
    _u_id_subclass: usize,
    _dw_ref_data: usize,
) -> isize {
    if u_msg == WM_NCDESTROY {
        let _ = RemoveWindowSubclass(hwnd, taskbar_subclass_proc, SUBCLASS_ID);
        taskbar_map().lock().remove(&hwnd);
        return DefSubclassProc(hwnd, u_msg, w_param, l_param);
    }

    let tb_msg = taskbar_created_msg();
    if tb_msg != 0 && u_msg == tb_msg {
        {
            let mut map = taskbar_map().lock();
            if let Some(entry) = map.get_mut(&hwnd) {
                entry.added = false;
            }
        }
        try_commit_thumb_buttons(hwnd);
        return DefSubclassProc(hwnd, u_msg, w_param, l_param);
    }

    if u_msg == WM_COMMAND {
        let notif = ((w_param >> 16) & 0xFFFF) as u16;
        let btn_id = (w_param & 0xFFFF) as u32;
        if notif == THBN_CLICKED && matches!(btn_id, BTN_PREV | BTN_PLAY_PAUSE | BTN_NEXT) {
            let pair = {
                let map = taskbar_map().lock();
                map.get(&hwnd)
                    .map(|e| (e.core.clone(), e.rt_handle.clone()))
            };
            if let Some((core, rt)) = pair {
                match btn_id {
                    BTN_PREV => {
                        rt.spawn(async move {
                            core.player.prev_track().await;
                        });
                    }
                    BTN_PLAY_PAUSE => {
                        if core.player.snapshot().current_track.is_some() {
                            core.player.toggle_play();
                        } else {
                            rt.spawn(async move {
                                let queue = core.storage.get_history();
                                if let Some(first) = queue.first().cloned() {
                                    core.player.play_track_with_queue(first, queue).await;
                                }
                            });
                        }
                    }
                    BTN_NEXT => {
                        rt.spawn(async move {
                            core.player.next_track().await;
                        });
                    }
                    _ => {}
                }
            }
            return 0;
        }
    }

    DefSubclassProc(hwnd, u_msg, w_param, l_param)
}

#[cfg(windows)]
#[derive(Clone, Copy)]
enum MediaGlyph {
    Prev,
    Play,
    Pause,
    Next,
}

#[cfg(windows)]
unsafe fn create_media_hicon(glyph: MediaGlyph) -> isize {
    const SIDE: i32 = 24;
    let bmi = BitmapInfoHeader {
        bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
        bi_width: SIDE,
        bi_height: -SIDE, // top-down
        bi_planes: 1,
        bi_bit_count: 32,
        bi_compression: 0,
        ..Default::default()
    };

    let mut bits_ptr: *mut u8 = std::ptr::null_mut();
    let hbm_color = CreateDIBSection(0, &bmi, 0, &mut bits_ptr, 0, 0);
    if hbm_color == 0 || bits_ptr.is_null() {
        return 0;
    }

    let pixels = std::slice::from_raw_parts_mut(bits_ptr, (SIDE * SIDE * 4) as usize);
    pixels.fill(0);

    let mut set_px = |x: i32, y: i32, alpha: u8| {
        if (0..SIDE).contains(&x) && (0..SIDE).contains(&y) {
            let off = ((y * SIDE + x) * 4) as usize;
            // Premultiplied white BGRA
            pixels[off] = alpha;
            pixels[off + 1] = alpha;
            pixels[off + 2] = alpha;
            pixels[off + 3] = alpha;
        }
    };

    match glyph {
        MediaGlyph::Play => {
            for y in 4..20 {
                let half = (y - 4).min(19 - y);
                let max_x = 7 + (half * 11) / 8;
                for x in 7..=max_x {
                    set_px(x, y, 255);
                }
            }
        }
        MediaGlyph::Pause => {
            for y in 5..19 {
                for x in 6..10 {
                    set_px(x, y, 255);
                }
                for x in 14..18 {
                    set_px(x, y, 255);
                }
            }
        }
        MediaGlyph::Next => {
            for y in 5..19 {
                let half = (y - 5).min(18 - y);
                let max_x = 5 + (half * 9) / 7;
                for x in 5..=max_x {
                    set_px(x, y, 255);
                }
                for x in 16..19 {
                    set_px(x, y, 255);
                }
            }
        }
        MediaGlyph::Prev => {
            for y in 5..19 {
                for x in 5..8 {
                    set_px(x, y, 255);
                }
                let half = (y - 5).min(18 - y);
                let min_x = 18 - (half * 9) / 7;
                for x in min_x..=18 {
                    set_px(x, y, 255);
                }
            }
        }
    }

    let mask_bytes = [0u8; ((SIDE * SIDE) / 8) as usize];
    let hbm_mask = CreateBitmap(SIDE, SIDE, 1, 1, mask_bytes.as_ptr() as *const c_void);
    let ii = IconInfo {
        f_icon: 1,
        x_hotspot: 0,
        y_hotspot: 0,
        hbm_mask,
        hbm_color,
    };
    let hicon = CreateIconIndirect(&ii);
    if hbm_mask != 0 {
        let _ = DeleteObject(hbm_mask);
    }
    let _ = DeleteObject(hbm_color);
    hicon
}
