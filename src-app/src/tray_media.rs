use crate::rpc::UiWindowCmd;
use global_hotkey::hotkey::{Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use sc_core::ScCore;
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};
use std::ffi::c_void;
use std::sync::Arc;
use std::time::Duration;
use tao::event_loop::EventLoopProxy;
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

/// Generates a crisp 32x32 SoundCloud-orange gradient icon with white audio waveform bars.
pub fn generate_brand_rgba_icon() -> (Vec<u8>, u32, u32) {
    let w = 32u32;
    let h = 32u32;
    let mut rgba = vec![0u8; (w * h * 4) as usize];

    let bar_heights: [f32; 7] = [0.28, 0.52, 0.78, 0.92, 0.66, 0.82, 0.40];

    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;
            let fx = x as f32 + 0.5;
            let fy = y as f32 + 0.5;

            let dx = (fx - 16.0).abs() - 9.0;
            let dy = (fy - 16.0).abs() - 9.0;
            let dist = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt()
                + dx.max(dy).min(0.0)
                - 7.0;

            if dist > 0.6 {
                continue;
            }
            let alpha = ((0.6 - dist).clamp(0.0, 1.0) * 255.0) as u8;

            let t = ((fx + fy) / 64.0).clamp(0.0, 1.0);
            let mut r = (255.0 - t * 18.0) as u8;
            let mut g = (118.0 - t * 48.0) as u8;
            let mut b = (24.0 - t * 16.0) as u8;

            if (6..=25).contains(&x) {
                let rel_x = x - 6;
                if rel_x % 3 != 2 {
                    let bar_idx = ((rel_x / 3) as usize).min(6);
                    let half_h = bar_heights[bar_idx] * 9.5;
                    if (fy - 16.5).abs() <= half_h {
                        r = 255;
                        g = 250;
                        b = 246;
                    }
                }
            }

            rgba[idx] = r;
            rgba[idx + 1] = g;
            rgba[idx + 2] = b;
            rgba[idx + 3] = alpha;
        }
    }

    (rgba, w, h)
}

pub struct SystemTrayBundle {
    pub _tray: TrayIcon,
}

pub fn setup_system_tray(
    core: Arc<ScCore>,
    rt_handle: tokio::runtime::Handle,
    proxy: EventLoopProxy<UiWindowCmd>,
) -> anyhow::Result<SystemTrayBundle> {
    let (rgba, w, h) = generate_brand_rgba_icon();
    let icon = tray_icon::Icon::from_rgba(rgba, w, h)?;

    let menu = Menu::new();
    let item_header = MenuItem::new("SoundCloud RS • Spatial Audio Engine", false, None);
    let item_open = MenuItem::new("Mở cửa sổ chính (Open Player)", true, None);
    let item_island = MenuItem::new("Bật / Tắt Dynamic Island (Ctrl+Alt+D)", true, None);
    let item_mini = MenuItem::new("Bật Compact Mini-Player (Ctrl+Alt+M)", true, None);
    let item_play_pause = MenuItem::new("Phát / Tạm dừng (Play / Pause)", true, None);
    let item_next = MenuItem::new("Bài tiếp theo (Next Track)", true, None);
    let item_prev = MenuItem::new("Bài trước (Previous Track)", true, None);
    let item_quit = MenuItem::new("Thoát hẳn (Quit)", true, None);

    menu.append(&item_header)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&item_open)?;
    menu.append(&item_island)?;
    menu.append(&item_mini)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&item_play_pause)?;
    menu.append(&item_next)?;
    menu.append(&item_prev)?;
    menu.append(&PredefinedMenuItem::separator())?;
    menu.append(&item_quit)?;

    let id_open = item_open.id().clone();
    let id_island = item_island.id().clone();
    let id_mini = item_mini.id().clone();
    let id_pp = item_play_pause.id().clone();
    let id_next = item_next.id().clone();
    let id_prev = item_prev.id().clone();
    let id_quit = item_quit.id().clone();

    let tray = TrayIconBuilder::new()
        .with_tooltip("SoundCloud RS — Chạy nền & Dynamic Island")
        .with_icon(icon)
        .with_menu(Box::new(menu))
        .build()?;

    let proxy_click = proxy.clone();
    std::thread::spawn(move || {
        let tray_rx = TrayIconEvent::receiver();
        let menu_rx = MenuEvent::receiver();
        loop {
            while let Ok(ev) = tray_rx.try_recv() {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = ev
                {
                    let _ = proxy_click.send_event(UiWindowCmd::OpenMainFromTray);
                }
            }

            while let Ok(mev) = menu_rx.try_recv() {
                if mev.id == id_open {
                    let _ = proxy.send_event(UiWindowCmd::OpenMainFromTray);
                } else if mev.id == id_island {
                    let _ = proxy.send_event(UiWindowCmd::ToggleDynamicIsland);
                } else if mev.id == id_mini {
                    let _ = proxy.send_event(UiWindowCmd::SwitchToMini);
                } else if mev.id == id_pp {
                    core.player.toggle_play();
                } else if mev.id == id_next {
                    let c = core.clone();
                    rt_handle.spawn(async move {
                        c.player.next_track().await;
                    });
                } else if mev.id == id_prev {
                    let c = core.clone();
                    rt_handle.spawn(async move {
                        c.player.prev_track().await;
                    });
                } else if mev.id == id_quit {
                    let _ = proxy.send_event(UiWindowCmd::QuitApp);
                }
            }

            std::thread::sleep(Duration::from_millis(75));
        }
    });

    Ok(SystemTrayBundle { _tray: tray })
}

pub fn setup_smtc_and_hotkeys(
    hwnd_raw: *mut c_void,
    core: Arc<ScCore>,
    rt_handle: tokio::runtime::Handle,
    proxy: EventLoopProxy<UiWindowCmd>,
) -> Option<GlobalHotKeyManager> {
    let config = PlatformConfig {
        dbus_name: "soundcloud_rs",
        display_name: "SoundCloud RS",
        hwnd: Some(hwnd_raw),
    };

    if let Ok(mut controls) = MediaControls::new(config) {
        // Seed initial metadata on startup so Windows SMTC responds immediately
        let _ = controls.set_metadata(MediaMetadata {
            title: Some("SoundCloud RS"),
            artist: Some("Ready to Play"),
            album: None,
            cover_url: None,
            duration: None,
        });
        let _ = controls.set_playback(MediaPlayback::Paused { progress: None });

        let core_ev = core.clone();
        let rt_ev = rt_handle.clone();
        let _ = controls.attach(move |event: MediaControlEvent| match event {
            MediaControlEvent::Play => {
                if core_ev.player.snapshot().current_track.is_some() {
                    core_ev.player.play();
                } else {
                    let c = core_ev.clone();
                    rt_ev.spawn(async move {
                        let q = c.storage.get_history();
                        if let Some(first) = q.first().cloned() {
                            c.player.play_track_with_queue(first, q).await;
                        }
                    });
                }
            }
            MediaControlEvent::Pause => core_ev.player.pause(),
            MediaControlEvent::Toggle => {
                if core_ev.player.snapshot().current_track.is_some() {
                    core_ev.player.toggle_play();
                } else {
                    let c = core_ev.clone();
                    rt_ev.spawn(async move {
                        let q = c.storage.get_history();
                        if let Some(first) = q.first().cloned() {
                            c.player.play_track_with_queue(first, q).await;
                        }
                    });
                }
            }
            MediaControlEvent::Next => {
                let c = core_ev.clone();
                rt_ev.spawn(async move {
                    c.player.next_track().await;
                });
            }
            MediaControlEvent::Previous => {
                let c = core_ev.clone();
                rt_ev.spawn(async move {
                    c.player.prev_track().await;
                });
            }
            MediaControlEvent::SetPosition(pos) => {
                core_ev.player.seek_ms(pos.0.as_millis() as u64);
            }
            _ => {}
        });

        let core_meta = core.clone();
        std::thread::spawn(move || {
            let mut last_track_id: Option<u64> = None;
            let mut last_playing: Option<bool> = None;
            loop {
                let snap = core_meta.player.snapshot();
                let cur_id = snap.current_track.as_ref().map(|t| t.id);
                if cur_id != last_track_id {
                    last_track_id = cur_id;
                    if let Some(ref tr) = snap.current_track {
                        let cover = tr.high_res_artwork();
                        let _ = controls.set_metadata(MediaMetadata {
                            title: Some(&tr.title),
                            artist: Some(&tr.user.username),
                            album: tr.genre.as_deref(),
                            cover_url: cover.as_deref(),
                            duration: Some(Duration::from_millis(tr.effective_duration_ms())),
                        });
                    }
                }
                if Some(snap.is_playing) != last_playing {
                    last_playing = Some(snap.is_playing);
                    let playback = if snap.is_playing {
                        MediaPlayback::Playing { progress: None }
                    } else {
                        MediaPlayback::Paused { progress: None }
                    };
                    let _ = controls.set_playback(playback);
                }
                std::thread::sleep(Duration::from_millis(500));
            }
        });
    }

    let manager = GlobalHotKeyManager::new().ok()?;
    let hk_toggle = HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
    let hk_next = HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::ArrowRight);
    let hk_prev = HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::ArrowLeft);
    let hk_mini = HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyM);
    let hk_island = HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyD);

    let _ = manager.register(hk_toggle);
    let _ = manager.register(hk_next);
    let _ = manager.register(hk_prev);
    let _ = manager.register(hk_mini);
    let _ = manager.register(hk_island);

    let id_toggle = hk_toggle.id();
    let id_next = hk_next.id();
    let id_prev = hk_prev.id();
    let id_mini = hk_mini.id();
    let id_island = hk_island.id();

    std::thread::spawn(move || {
        let rx = GlobalHotKeyEvent::receiver();
        while let Ok(ev) = rx.recv() {
            if ev.state != HotKeyState::Pressed {
                continue;
            }
            if ev.id == id_toggle {
                core.player.toggle_play();
            } else if ev.id == id_next {
                let c = core.clone();
                rt_handle.spawn(async move {
                    c.player.next_track().await;
                });
            } else if ev.id == id_prev {
                let c = core.clone();
                rt_handle.spawn(async move {
                    c.player.prev_track().await;
                });
            } else if ev.id == id_mini {
                let _ = proxy.send_event(UiWindowCmd::SwitchToMini);
            } else if ev.id == id_island {
                let _ = proxy.send_event(UiWindowCmd::ToggleDynamicIsland);
            }
        }
    });

    Some(manager)
}
