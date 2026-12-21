#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod island_win32;
mod rpc;
mod single_instance;
mod tray_media;
mod win_taskbar;

use island_win32::{IslandWin32Morpher, ISLAND_COMPACT_H, ISLAND_COMPACT_W};
use rpc::{dispatch_rpc, CallerWindowKind, UiWindowCmd, ISLAND_VISIBLE};
use rust_embed::RustEmbed;
use sc_core::ScCore;
use std::borrow::Cow;
use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tao::dpi::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
#[cfg(windows)]
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Icon, Window, WindowBuilder};
use wry::http::{Response, StatusCode};
use wry::{WebContext, WebView, WebViewBuilder};

static ACTIVE_MAIN_HWND: AtomicIsize = AtomicIsize::new(0);

#[derive(RustEmbed)]
#[folder = "../ui/dist/"]
struct UiAssets;

struct ActiveWindowPair {
    window: Window,
    _webview: WebView,
}

/// Injected into SoundCloud Sign-In WebView2 popup to automatically capture OAuth session token
/// from either `document.cookie` or outgoing `Authorization: OAuth <token>` API headers.
const SC_OAUTH_CAPTURE_JS: &str = r#"
(function() {
  if (!location.hostname || !location.hostname.endsWith('soundcloud.com')) return;
  if (window.__scRsHooked) return;
  window.__scRsHooked = true;
  let sent = false;

  function reportToken(raw) {
    if (sent || !raw) return;
    const clean = String(raw).replace(/^OAuth\s+/i, '').trim();
    if (clean.length >= 12) {
      sent = true;
      window.ipc.postMessage(clean);
    }
  }

  function scanCookies() {
    try {
      const m = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/);
      if (m && m[1]) reportToken(decodeURIComponent(m[1]));
    } catch (_) {}
  }

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      try {
        const h = init && init.headers;
        if (h) {
          if (typeof h.get === 'function') {
            const a = h.get('Authorization') || h.get('authorization');
            if (a && /^OAuth\s+/i.test(a)) reportToken(a);
          } else if (Array.isArray(h)) {
            for (const [k, v] of h) {
              if (/^authorization$/i.test(k) && /^OAuth\s+/i.test(v)) reportToken(v);
            }
          } else if (typeof h === 'object') {
            const a = h['Authorization'] || h['authorization'];
            if (a && /^OAuth\s+/i.test(a)) reportToken(a);
          }
        }
      } catch (_) {}
      return origFetch.apply(this, arguments);
    };
  }

  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
    try {
      if (/^authorization$/i.test(name) && /^OAuth\s+/i.test(value)) {
        reportToken(value);
      }
    } catch (_) {}
    return origSetHeader.apply(this, arguments);
  };

  setInterval(scanCookies, 700);
  document.addEventListener('DOMContentLoaded', scanCookies);
  scanCookies();
})();
"#;

fn main() -> anyhow::Result<()> {
    // Offline SHA-256 CLI verification mode (`soundcloud-rs.exe --verify-sha256 [file] [SHA256SUMS.txt]`)
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--verify-sha256") {
        let idx = args.iter().position(|a| a == "--verify-sha256").unwrap();
        let target_path = args
            .get(idx + 1)
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::current_exe().ok())
            .ok_or_else(|| anyhow::anyhow!("Cannot determine target executable path"))?;
        let (digest, size) = sc_core::storage::compute_file_sha256_hex(&target_path)?;
        println!("{digest}  {} ({size} bytes)", target_path.display());
        if let Some(sums_file) = args.get(idx + 2) {
            let content = std::fs::read_to_string(sums_file)?;
            let matched = content
                .lines()
                .any(|line| line.to_ascii_lowercase().contains(&digest));
            if matched {
                println!("VERIFIED OK against {sums_file}");
                return Ok(());
            } else {
                anyhow::bail!("SHA-256 mismatch against {sums_file}");
            }
        }
        return Ok(());
    }

    let Some(instance_guard) = single_instance::acquire_or_signal_existing() else {
        return Ok(());
    };

    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()?;
    let rt_handle = rt.handle().clone();

    let core = ScCore::new(rt_handle.clone())?;

    // Warm up dynamic SoundCloud client_id and refresh logged-in /me profile if token exists
    {
        let api = core.api.clone();
        rt_handle.spawn(async move {
            let _ = api.ensure_client_id().await;
            let _ = api.get_me().await;
        });
    }

    // Background Discord Rich Presence & Windows Taskbar Thumbnail media button synchronizer
    {
        let core_bg = core.clone();
        rt_handle.spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(650));
            let mut discord_ticks = 0u32;
            loop {
                ticker.tick().await;
                let snap = core_bg.player.snapshot();
                let main_hwnd = ACTIVE_MAIN_HWND.load(Ordering::Relaxed);
                if main_hwnd != 0 {
                    win_taskbar::sync_taskbar_play_state(main_hwnd, snap.is_playing);
                }
                discord_ticks = discord_ticks.wrapping_add(1);
                if discord_ticks % 3 == 0 {
                    let enabled = core_bg.storage.get_settings().discord_rpc_enabled;
                    core_bg.discord.sync_from_playback(&snap, enabled);
                }
            }
        });
    }

    let event_loop = EventLoopBuilder::<UiWindowCmd>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    instance_guard.spawn_wakeup_listener(proxy.clone());

    let smtc_anchor = WindowBuilder::new()
        .with_title("SoundCloudRS_MediaAnchor")
        .with_visible(false)
        .with_inner_size(LogicalSize::new(1.0, 1.0))
        .build(&event_loop)?;

    #[cfg(windows)]
    let anchor_hwnd = smtc_anchor.hwnd() as *mut c_void;
    #[cfg(not(windows))]
    let anchor_hwnd = std::ptr::null_mut();

    let _tray_bundle =
        tray_media::setup_system_tray(core.clone(), rt_handle.clone(), proxy.clone())?;
    let _hotkey_mgr = tray_media::setup_smtc_and_hotkeys(
        anchor_hwnd,
        core.clone(),
        rt_handle.clone(),
        proxy.clone(),
    );

    let data_dir = core.storage.base_dir().join("webview2_profile");
    let mut web_context = WebContext::new(Some(data_dir));

    let mut main_pair: Option<ActiveWindowPair> = Some(spawn_ui_window(
        &event_loop,
        &mut web_context,
        CallerWindowKind::Main,
        core.clone(),
        rt_handle.clone(),
        proxy.clone(),
    )?);
    let mut mini_pair: Option<ActiveWindowPair> = None;
    let mut island_pair: Option<ActiveWindowPair> = None;
    let island_morpher = Arc::new(IslandWin32Morpher::new());
    let mut login_pair: Option<(Window, WebView, WebContext)> = None;
    let mut last_tray_restore_at = Instant::now() - Duration::from_secs(5);
    let mut last_normal_main_rect: Option<[i32; 4]> =
        core.storage.get_settings().saved_window_rect;

    event_loop.run(move |event, elwt, control_flow| {
        *control_flow = ControlFlow::Wait;
        let _keep_anchor = &smtc_anchor;
        let _keep_instance = &instance_guard;

        match event {
            Event::WindowEvent {
                window_id,
                event: win_ev,
                ..
            } => {
                match win_ev {
                    WindowEvent::Moved(pos) => {
                        if mini_pair
                            .as_ref()
                            .is_some_and(|p| p.window.id() == window_id)
                        {
                            if pos.x > -16_000 && pos.y > -16_000 {
                                core.storage.save_mini_window_pos([pos.x, pos.y]);
                            }
                        } else if let Some(ref p) = main_pair {
                            if p.window.id() == window_id
                                && !p.window.is_minimized()
                                && !p.window.is_maximized()
                                && pos.x > -16_000
                                && pos.y > -16_000
                            {
                                let sz = p.window.inner_size();
                                if sz.width >= 620 && sz.height >= 400 {
                                    last_normal_main_rect =
                                        Some([pos.x, pos.y, sz.width as i32, sz.height as i32]);
                                }
                            }
                        }
                    }
                    WindowEvent::Resized(sz) => {
                        if let Some(ref p) = main_pair {
                            if p.window.id() == window_id {
                                if p.window.is_minimized() {
                                    // Release idle background RAM on Taskbar minimize
                                    core.lyrics.abort_active_lookup();
                                    schedule_background_ram_trim(&rt_handle);
                                } else if !p.window.is_maximized()
                                    && sz.width >= 620
                                    && sz.height >= 400
                                {
                                    if let Ok(pos) = p.window.outer_position() {
                                        if pos.x > -16_000 && pos.y > -16_000 {
                                            last_normal_main_rect = Some([
                                                pos.x,
                                                pos.y,
                                                sz.width as i32,
                                                sz.height as i32,
                                            ]);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    WindowEvent::CloseRequested => {
                        if login_pair
                            .as_ref()
                            .map(|(w, _, _)| w.id() == window_id)
                            .unwrap_or(false)
                        {
                            login_pair = None;
                        } else if island_pair
                            .as_ref()
                            .map(|p| p.window.id() == window_id)
                            .unwrap_or(false)
                        {
                            island_morpher.detach();
                            island_pair = None;
                            ISLAND_VISIBLE.store(false, Ordering::Relaxed);
                        } else if mini_pair
                            .as_ref()
                            .map(|p| p.window.id() == window_id)
                            .unwrap_or(false)
                        {
                            mini_pair = None;
                        } else if core.storage.get_settings().close_to_tray {
                            persist_and_detach_main(&main_pair, &mut last_normal_main_rect, &core);
                            main_pair = None;
                            core.lyrics.abort_active_lookup();
                            schedule_background_ram_trim(&rt_handle);
                        } else {
                            persist_and_detach_main(&main_pair, &mut last_normal_main_rect, &core);
                            main_pair = None;
                            mini_pair = None;
                            island_pair = None;
                            login_pair = None;
                            *control_flow = ControlFlow::Exit;
                        }
                    }
                    _ => {}
                }
            }
            Event::UserEvent(cmd) => match cmd {
                UiWindowCmd::DragWindow(kind) => match kind {
                    CallerWindowKind::Main => {
                        if let Some(ref p) = main_pair {
                            let _ = p.window.drag_window();
                        }
                    }
                    CallerWindowKind::Mini => {
                        if let Some(ref p) = mini_pair {
                            let _ = p.window.drag_window();
                        }
                    }
                    CallerWindowKind::Island => {
                        // Dynamic Island is locked fixed at top-center; dragging disabled.
                    }
                },
                UiWindowCmd::MinimizeMain => {
                    if let Some(ref p) = main_pair {
                        p.window.set_minimized(true);
                        core.lyrics.abort_active_lookup();
                        schedule_background_ram_trim(&rt_handle);
                    }
                }
                UiWindowCmd::ToggleMaximizeMain => {
                    if let Some(ref p) = main_pair {
                        p.window.set_maximized(!p.window.is_maximized());
                    }
                }
                UiWindowCmd::CloseWindow(kind) => match kind {
                    CallerWindowKind::Mini => {
                        mini_pair = None;
                    }
                    CallerWindowKind::Island => {
                        island_morpher.detach();
                        island_pair = None;
                        ISLAND_VISIBLE.store(false, Ordering::Relaxed);
                    }
                    CallerWindowKind::Main => {
                        if core.storage.get_settings().close_to_tray {
                            persist_and_detach_main(&main_pair, &mut last_normal_main_rect, &core);
                            main_pair = None;
                            core.lyrics.abort_active_lookup();
                            schedule_background_ram_trim(&rt_handle);
                        } else {
                            persist_and_detach_main(&main_pair, &mut last_normal_main_rect, &core);
                            main_pair = None;
                            mini_pair = None;
                            island_pair = None;
                            *control_flow = ControlFlow::Exit;
                        }
                    }
                },
                UiWindowCmd::SwitchToMini => {
                    persist_and_detach_main(&main_pair, &mut last_normal_main_rect, &core);
                    main_pair = None;
                    core.lyrics.abort_active_lookup();
                    if let Some(ref p) = mini_pair {
                        p.window.set_focus();
                    } else if let Ok(created) = spawn_ui_window(
                        elwt,
                        &mut web_context,
                        CallerWindowKind::Mini,
                        core.clone(),
                        rt_handle.clone(),
                        proxy.clone(),
                    ) {
                        mini_pair = Some(created);
                    }
                    schedule_background_ram_trim(&rt_handle);
                }
                UiWindowCmd::ExpandToMain | UiWindowCmd::OpenMainFromTray => {
                    if matches!(cmd, UiWindowCmd::OpenMainFromTray) {
                        // Guard against rapid double-click bounce on System Tray
                        if last_tray_restore_at.elapsed() < Duration::from_millis(240)
                            && main_pair.is_some()
                        {
                            return;
                        }
                        last_tray_restore_at = Instant::now();
                    }
                    if matches!(cmd, UiWindowCmd::ExpandToMain) {
                        mini_pair = None;
                    }
                    if let Some(ref p) = main_pair {
                        #[cfg(windows)]
                        island_win32::restore_and_foreground_window(p.window.hwnd() as isize);
                        #[cfg(not(windows))]
                        {
                            p.window.set_minimized(false);
                            p.window.set_visible(true);
                        }
                        p.window.set_focus();
                    } else if let Ok(created) = spawn_ui_window(
                        elwt,
                        &mut web_context,
                        CallerWindowKind::Main,
                        core.clone(),
                        rt_handle.clone(),
                        proxy.clone(),
                    ) {
                        #[cfg(windows)]
                        island_win32::restore_and_foreground_window(created.window.hwnd() as isize);
                        main_pair = Some(created);
                    }
                }
                UiWindowCmd::EnsureDynamicIsland => {
                    if island_pair.is_none() {
                        if let Ok(created) = spawn_ui_window(
                            elwt,
                            &mut web_context,
                            CallerWindowKind::Island,
                            core.clone(),
                            rt_handle.clone(),
                            proxy.clone(),
                        ) {
                            attach_island_win32(elwt, &created.window, &island_morpher);
                            island_pair = Some(created);
                            ISLAND_VISIBLE.store(true, Ordering::Relaxed);
                        }
                    }
                }
                UiWindowCmd::ToggleDynamicIsland => {
                    if island_pair.is_some() {
                        island_morpher.detach();
                        island_pair = None;
                        ISLAND_VISIBLE.store(false, Ordering::Relaxed);
                    } else if let Ok(created) = spawn_ui_window(
                        elwt,
                        &mut web_context,
                        CallerWindowKind::Island,
                        core.clone(),
                        rt_handle.clone(),
                        proxy.clone(),
                    ) {
                        attach_island_win32(elwt, &created.window, &island_morpher);
                        island_pair = Some(created);
                        ISLAND_VISIBLE.store(true, Ordering::Relaxed);
                    }
                }
                UiWindowCmd::SetIslandExpanded(expanded) => {
                    island_morpher.morph_to(expanded);
                }
                UiWindowCmd::SetMiniShade(shade) => {
                    if let Some(ref p) = mini_pair {
                        let (w, h, diam) = if shade {
                            (380.0, 56.0, 28.0)
                        } else {
                            (380.0, 134.0, 42.0)
                        };
                        p.window.set_inner_size(LogicalSize::new(w, h));
                        #[cfg(windows)]
                        island_win32::apply_rounded_region_only(
                            p.window.hwnd() as isize,
                            p.window.scale_factor(),
                            w,
                            h,
                            diam,
                        );
                    }
                }
                UiWindowCmd::OpenLoginWebView => {
                    if let Some((ref w, _, _)) = login_pair {
                        w.set_focus();
                    } else if let Ok(pair) = spawn_soundcloud_login_window(
                        elwt,
                        core.clone(),
                        rt_handle.clone(),
                        proxy.clone(),
                    ) {
                        login_pair = Some(pair);
                    }
                }
                UiWindowCmd::CloseLoginWebView => {
                    login_pair = None;
                    if let Some(ref p) = main_pair {
                        p.window.set_focus();
                    }
                }
                UiWindowCmd::QuitApp => {
                    persist_and_detach_main(&main_pair, &mut last_normal_main_rect, &core);
                    main_pair = None;
                    mini_pair = None;
                    island_pair = None;
                    login_pair = None;
                    *control_flow = ControlFlow::Exit;
                }
            },
            _ => {}
        }
    });
}

fn spawn_soundcloud_login_window(
    elwt: &EventLoopWindowTarget<UiWindowCmd>,
    core: Arc<ScCore>,
    rt_handle: tokio::runtime::Handle,
    proxy: EventLoopProxy<UiWindowCmd>,
) -> anyhow::Result<(Window, WebView, WebContext)> {
    let (rgba, iw, ih) = tray_media::generate_brand_rgba_icon();
    let win_icon = Icon::from_rgba(rgba, iw, ih).ok();

    let login_window = WindowBuilder::new()
        .with_title("Đăng nhập SoundCloud — SoundCloud RS")
        .with_inner_size(LogicalSize::new(490.0, 700.0))
        .with_resizable(true)
        .with_window_icon(win_icon)
        .build(elwt)?;

    let profile_dir = core.storage.base_dir().join("login_webview_profile");
    let mut login_ctx = WebContext::new(Some(profile_dir));

    let webview = WebViewBuilder::with_web_context(&mut login_ctx)
        .with_user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .with_initialization_script(SC_OAUTH_CAPTURE_JS)
        .with_ipc_handler(move |req| {
            let captured_token = req.body().trim().to_string();
            if captured_token.len() >= 12 {
                let c = core.clone();
                let p = proxy.clone();
                rt_handle.spawn(async move {
                    if c.api.login_with_token(&captured_token).await.is_ok() {
                        let _ = p.send_event(UiWindowCmd::CloseLoginWebView);
                    }
                });
            }
        })
        .with_url("https://soundcloud.com/signin")
        .build(&login_window)?;

    Ok((login_window, webview, login_ctx))
}

fn spawn_ui_window(
    elwt: &EventLoopWindowTarget<UiWindowCmd>,
    web_context: &mut WebContext,
    kind: CallerWindowKind,
    core: Arc<ScCore>,
    rt_handle: tokio::runtime::Handle,
    proxy: EventLoopProxy<UiWindowCmd>,
) -> anyhow::Result<ActiveWindowPair> {
    let (rgba, iw, ih) = tray_media::generate_brand_rgba_icon();
    let win_icon = Icon::from_rgba(rgba, iw, ih).ok();

    let window = match kind {
        CallerWindowKind::Island => {
            let mut wb = WindowBuilder::new()
                .with_title("SoundCloud RS Dynamic Island")
                .with_decorations(false)
                .with_always_on_top(true)
                .with_resizable(false)
                .with_inner_size(LogicalSize::new(ISLAND_COMPACT_W, ISLAND_COMPACT_H));

            #[cfg(windows)]
            {
                wb = wb.with_skip_taskbar(true).with_undecorated_shadow(false);
            }

            if let Some(monitor) = elwt.primary_monitor() {
                let scale = monitor.scale_factor();
                let m_size = monitor.size().to_logical::<f64>(scale);
                let m_pos = monitor.position().to_logical::<f64>(scale);
                wb = wb.with_position(LogicalPosition::new(
                    m_pos.x + (m_size.width - ISLAND_COMPACT_W) / 2.0,
                    m_pos.y + 8.0,
                ));
            }
            wb.build(elwt)?
        }
        CallerWindowKind::Mini => {
            let mut wb = WindowBuilder::new()
                .with_title("SoundCloud RS Mini")
                .with_decorations(false)
                .with_always_on_top(true)
                .with_resizable(false)
                .with_inner_size(LogicalSize::new(380.0, 134.0))
                .with_window_icon(win_icon);

            #[cfg(windows)]
            {
                wb = wb.with_skip_taskbar(true).with_undecorated_shadow(false);
            }

            let scale = elwt
                .primary_monitor()
                .map(|m| m.scale_factor())
                .unwrap_or(1.0)
                .max(1.0);
            let work = win_taskbar::query_work_area_px(None);
            let mini_w_px = (380.0 * scale).round() as i32;
            let mini_h_px = (134.0 * scale).round() as i32;
            let margin_px = (20.0 * scale).round() as i32;

            let target_px = if let Some(saved_pos) = core.storage.get_settings().saved_mini_pos {
                win_taskbar::clamp_pos_to_work_area(saved_pos, [mini_w_px, mini_h_px], work)
            } else {
                win_taskbar::compute_miniplayer_corner_px(work, mini_w_px, mini_h_px, margin_px)
            };
            wb = wb.with_position(PhysicalPosition::new(target_px[0], target_px[1]));

            let built = wb.build(elwt)?;
            #[cfg(windows)]
            island_win32::apply_rounded_region_only(
                built.hwnd() as isize,
                built.scale_factor(),
                380.0,
                134.0,
                42.0,
            );
            built
        }
        CallerWindowKind::Main => {
            let saved = core.storage.get_settings();
            let work = win_taskbar::query_work_area_px(None);
            let mut wb = WindowBuilder::new()
                .with_title("SoundCloud RS")
                .with_decorations(false)
                .with_resizable(true)
                .with_min_inner_size(LogicalSize::new(920.0, 600.0))
                .with_window_icon(win_icon);

            if let Some([sx, sy, sw, sh]) = saved.saved_window_rect {
                let cw = sw.clamp(920, (work[2] - work[0]).max(920));
                let ch = sh.clamp(600, (work[3] - work[1]).max(600));
                let clamped_pos = win_taskbar::clamp_pos_to_work_area([sx, sy], [cw, ch], work);
                wb = wb
                    .with_inner_size(PhysicalSize::new(cw as u32, ch as u32))
                    .with_position(PhysicalPosition::new(clamped_pos[0], clamped_pos[1]));
            } else {
                wb = wb.with_inner_size(LogicalSize::new(1320.0, 840.0));
            }

            let built = wb.build(elwt)?;
            if saved.saved_window_maximized {
                built.set_maximized(true);
            }
            #[cfg(windows)]
            {
                let hwnd = built.hwnd() as isize;
                ACTIVE_MAIN_HWND.store(hwnd, Ordering::Relaxed);
                win_taskbar::attach_taskbar_media_buttons(
                    hwnd,
                    core.clone(),
                    rt_handle.clone(),
                    core.player.snapshot().is_playing,
                );
            }
            built
        }
    };

    let entry_url = match kind {
        CallerWindowKind::Island => "http://sc.localhost/index.html?mode=island",
        CallerWindowKind::Mini => "http://sc.localhost/index.html?mode=mini",
        CallerWindowKind::Main => "http://sc.localhost/index.html",
    };

    let bg_color = match kind {
        CallerWindowKind::Island => (5, 5, 8, 255),
        CallerWindowKind::Mini => (15, 17, 25, 255),
        CallerWindowKind::Main => (8, 10, 15, 255),
    };

    let webview = WebViewBuilder::with_web_context(web_context)
        .with_background_color(bg_color)
        .with_navigation_handler(|uri| {
            uri == "http://sc.localhost"
                || uri.starts_with("http://sc.localhost/")
                || uri.starts_with("http://sc.localhost?")
                || uri == "sc://localhost"
                || uri.starts_with("sc://localhost/")
        })
        .with_asynchronous_custom_protocol("sc".into(), move |_wv_id, request, responder| {
            let path = request.uri().path().to_string();

            if let Some(endpoint) = path.strip_prefix("/api/") {
                if request.method() == wry::http::Method::OPTIONS {
                    let resp = Response::builder()
                        .status(StatusCode::NO_CONTENT)
                        .header("Access-Control-Allow-Origin", "http://sc.localhost")
                        .header("Access-Control-Allow-Methods", "POST, OPTIONS")
                        .header("Access-Control-Allow-Headers", "Content-Type")
                        .body(Cow::Borrowed(b"" as &[u8]))
                        .unwrap();
                    responder.respond(resp);
                    return;
                }

                if request.method() != wry::http::Method::POST {
                    let resp = Response::builder()
                        .status(StatusCode::METHOD_NOT_ALLOWED)
                        .header("Content-Type", "text/plain; charset=utf-8")
                        .body(Cow::Borrowed(b"RPC requires POST" as &[u8]))
                        .unwrap();
                    responder.respond(resp);
                    return;
                }

                // Enforce strict exact same-origin isolation on RPC endpoints (prevent subdomain prefix bypass)
                let origin_allowed = request
                    .headers()
                    .get("Origin")
                    .and_then(|v| v.to_str().ok())
                    .map(|o| {
                        matches!(
                            o,
                            "http://sc.localhost" | "https://sc.localhost" | "sc://localhost"
                        )
                    })
                    .unwrap_or(true);

                if !origin_allowed {
                    let resp = Response::builder()
                        .status(StatusCode::FORBIDDEN)
                        .header("Content-Type", "text/plain; charset=utf-8")
                        .body(Cow::Borrowed(b"Forbidden cross-origin RPC" as &[u8]))
                        .unwrap();
                    responder.respond(resp);
                    return;
                }

                let ep = endpoint.trim_matches('/').to_string();
                let body_bytes = request.body().to_vec();
                let c = core.clone();
                let p = proxy.clone();

                rt_handle.spawn(async move {
                    match dispatch_rpc(&ep, &body_bytes, kind, c, p).await {
                        Ok(json_bytes) => {
                            let resp = Response::builder()
                                .status(StatusCode::OK)
                                .header("Content-Type", "application/json; charset=utf-8")
                                .header("Access-Control-Allow-Origin", "http://sc.localhost")
                                .body(Cow::Owned(json_bytes))
                                .unwrap();
                            responder.respond(resp);
                        }
                        Err(err) => {
                            let resp = Response::builder()
                                .status(StatusCode::BAD_REQUEST)
                                .header("Content-Type", "text/plain; charset=utf-8")
                                .header("Access-Control-Allow-Origin", "http://sc.localhost")
                                .body(Cow::Owned(err.to_string().into_bytes()))
                                .unwrap();
                            responder.respond(resp);
                        }
                    }
                });
                return;
            }

            let clean_path = path.trim_start_matches('/');
            if clean_path.contains("..") || clean_path.contains('\\') {
                let resp = Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Cow::Borrowed(b"Invalid asset path" as &[u8]))
                    .unwrap();
                responder.respond(resp);
                return;
            }
            let lookup = if clean_path.is_empty() {
                "index.html"
            } else {
                clean_path
            };

            let (asset_opt, final_name) = match UiAssets::get(lookup) {
                Some(file) => (Some(file), lookup),
                None => (UiAssets::get("index.html"), "index.html"),
            };

            if let Some(asset) = asset_opt {
                let mime = mime_guess::from_path(final_name)
                    .first_or_octet_stream()
                    .as_ref()
                    .to_string();
                let resp = Response::builder()
                    .status(StatusCode::OK)
                    .header("Content-Type", mime)
                    .body(Cow::Owned(asset.data.into_owned()))
                    .unwrap();
                responder.respond(resp);
            } else {
                let resp = Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Cow::Borrowed(b"Asset not found" as &[u8]))
                    .unwrap();
                responder.respond(resp);
            }
        })
        .with_url(entry_url)
        .build(&window)?;

    Ok(ActiveWindowPair {
        window,
        _webview: webview,
    })
}

fn attach_island_win32(
    elwt: &EventLoopWindowTarget<UiWindowCmd>,
    window: &Window,
    morpher: &IslandWin32Morpher,
) {
    let monitor = window
        .current_monitor()
        .or_else(|| elwt.primary_monitor());
    let (mx, my, mw, scale) = if let Some(m) = monitor {
        let pos = m.position();
        let sz = m.size();
        (pos.x, pos.y, sz.width as i32, m.scale_factor())
    } else {
        (0, 0, 1920, window.scale_factor())
    };
    #[cfg(windows)]
    morpher.attach_window(window.hwnd() as isize, scale, mx, my, mw);
    #[cfg(not(windows))]
    let _ = (morpher, scale, mx, my, mw);
}

fn persist_and_detach_main(
    main_pair: &Option<ActiveWindowPair>,
    last_normal_rect: &mut Option<[i32; 4]>,
    core: &Arc<ScCore>,
) {
    if let Some(ref p) = main_pair {
        let is_max = p.window.is_maximized();
        if !is_max && !p.window.is_minimized() {
            let sz = p.window.inner_size();
            if sz.width >= 620 && sz.height >= 400 {
                if let Ok(pos) = p.window.outer_position() {
                    if pos.x > -16_000 && pos.y > -16_000 {
                        *last_normal_rect =
                            Some([pos.x, pos.y, sz.width as i32, sz.height as i32]);
                    }
                }
            }
        }
        core.storage
            .save_main_window_geometry(*last_normal_rect, is_max);
        #[cfg(windows)]
        {
            let hwnd = p.window.hwnd() as isize;
            ACTIVE_MAIN_HWND.store(0, Ordering::Relaxed);
            win_taskbar::detach_taskbar_media_buttons(hwnd);
        }
    }
}

fn schedule_background_ram_trim(rt_handle: &tokio::runtime::Handle) {
    rt_handle.spawn(async {
        tokio::time::sleep(Duration::from_millis(450)).await;
        sc_core::storage::trim_process_working_set();
    });
}
