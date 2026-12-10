//! Window management: overlay windows, click-through hit testing, gaming mode,
//! global shortcuts, theme scheduling and the background ticker.
//!
//! Windows used (kept to a minimum to save RAM; every WebView2 costs memory):
//!   dock-0      full-monitor transparent overlay: dock + menu bar + island + Control Center
//!   dock-N      thin strip with just the dock on additional monitors
//!   widgets     desktop-level widget layer (only exists if there are widgets)
//!   wallpaper-N animated wallpaper attached behind the desktop icons (only in "live" mode)
//!   settings    the settings app (only while open)

use crate::{guard, settings as cfg, shell, sys, AppState};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::c_void,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use windows::{
    core::w,
    Win32::{
        Foundation::{BOOL, HWND, LPARAM, POINT, RECT, WPARAM},
        System::SystemInformation::GetLocalTime,
        UI::WindowsAndMessaging::*,
    },
};

/// Logical thickness of the dock strip on secondary monitors.
const BAND: f64 = 440.0;

#[derive(Default, Clone)]
pub struct HitEntry {
    pub pos: (i32, i32),
    pub size: (i32, i32),
    pub scale: f64,
    pub rects: Vec<[f64; 4]>,
    pub full: bool,
    pub inside: bool,
    pub pill: Option<[f64; 4]>,
}

#[derive(Clone, Copy)]
struct Mon {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
}

fn monitors(app: &AppHandle) -> Vec<Mon> {
    let mut v: Vec<(Mon, bool)> = Vec::new();
    let primary = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|p| (p.position().x, p.position().y));
    for m in app.available_monitors().unwrap_or_default() {
        let mon = Mon {
            x: m.position().x,
            y: m.position().y,
            w: m.size().width as i32,
            h: m.size().height as i32,
            scale: m.scale_factor(),
        };
        v.push((mon, primary == Some((mon.x, mon.y))));
    }
    v.sort_by_key(|(_, is_primary)| if *is_primary { 0 } else { 1 });
    v.into_iter().map(|(m, _)| m).collect()
}

fn is_overlay(label: &str) -> bool {
    label.starts_with("dock-") || label == "widgets" || label.starts_with("wallpaper-")
}

fn dock_strip(m: &Mon, pos: &str) -> (i32, i32, i32, i32) {
    let b = (BAND * m.scale) as i32;
    match pos {
        "top" => (m.x, m.y, m.w, b),
        "left" => (m.x, m.y, b, m.h),
        "right" => (m.x + m.w - b, m.y, b, m.h),
        _ => (m.x, m.y + m.h - b, m.w, b),
    }
}

pub fn enabled(app: &AppHandle, s: &Value) -> bool {
    cfg::get_bool(s, "general.enabled", true)
        && !app.state::<AppState>().safe_mode.load(Ordering::Relaxed)
}

fn hwnd_of_window(w: &WebviewWindow) -> Option<HWND> {
    w.hwnd().ok().map(|h| HWND(h.0 as isize as *mut c_void))
}

fn style_overlay(w: &WebviewWindow, noactivate: bool) {
    if let Some(hw) = hwnd_of_window(w) {
        unsafe {
            let mut ex = GetWindowLongPtrW(hw, GWL_EXSTYLE);
            ex |= WS_EX_TOOLWINDOW.0 as isize;
            if noactivate {
                ex |= WS_EX_NOACTIVATE.0 as isize;
            }
            SetWindowLongPtrW(hw, GWL_EXSTYLE, ex);
        }
    }
}

// ------------------------------------------------------------ hit testing

/// Called by the pages: the rectangles (CSS px, relative to the window) that must
/// receive the mouse. Everywhere else the window is click-through.
pub fn set_hits(
    app: &AppHandle,
    label: &str,
    rects: Vec<[f64; 4]>,
    full: bool,
    pill: Option<[f64; 4]>,
) {
    let st = app.state::<AppState>();
    let mut g = st.hits.lock().unwrap();
    if let Some(e) = g.get_mut(label) {
        e.rects = rects;
        e.full = full;
        e.pill = pill;
    }
}

pub fn start_hit_thread(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(15));
        let mut pt = POINT::default();
        if unsafe { GetCursorPos(&mut pt) }.is_err() {
            continue;
        }
        let st = app.state::<AppState>();
        let mut changes: Vec<(String, bool)> = Vec::new();
        {
            let mut g = st.hits.lock().unwrap();
            for (label, e) in g.iter_mut() {
                let rx = (pt.x - e.pos.0) as f64;
                let ry = (pt.y - e.pos.1) as f64;
                let in_win = rx >= 0.0 && ry >= 0.0 && rx < e.size.0 as f64 && ry < e.size.1 as f64;
                let inside = in_win
                    && (e.full
                        || e.rects.iter().any(|r| {
                            let (x, y, w, h) = (
                                r[0] * e.scale,
                                r[1] * e.scale,
                                r[2] * e.scale,
                                r[3] * e.scale,
                            );
                            rx >= x && rx <= x + w && ry >= y && ry <= y + h
                        }));
                if inside != e.inside {
                    e.inside = inside;
                    changes.push((label.clone(), inside));
                }
            }
        }
        for (label, inside) in changes {
            if let Some(w) = app.get_webview_window(&label) {
                let _ = w.set_ignore_cursor_events(!inside);
            }
            let _ = app.emit_to(
                label.as_str(),
                if inside { "hit-enter" } else { "hit-leave" },
                (),
            );
        }
    });
}

// ----------------------------------------------------------- window setup

fn place(
    app: &AppHandle,
    w: &WebviewWindow,
    label: &str,
    r: (i32, i32, i32, i32),
    scale: f64,
    hit: bool,
) {
    let _ = w.set_position(PhysicalPosition::new(r.0, r.1));
    let _ = w.set_size(PhysicalSize::new(r.2 as u32, r.3 as u32));
    if hit {
        let st = app.state::<AppState>();
        let mut g = st.hits.lock().unwrap();
        let e = g.entry(label.to_string()).or_default();
        e.pos = (r.0, r.1);
        e.size = (r.2, r.3);
        e.scale = scale;
    }
}

struct Spec<'a> {
    label: &'a str,
    url: &'a str,
    rect: (i32, i32, i32, i32),
    scale: f64,
    noactivate: bool,
    hit: bool,
    topmost: bool,
}

fn ensure_window(app: &AppHandle, sp: Spec) {
    if let Some(w) = app.get_webview_window(sp.label) {
        place(app, &w, sp.label, sp.rect, sp.scale, sp.hit);
        let _ = w.set_always_on_top(sp.topmost);
        return;
    }
    let built = WebviewWindowBuilder::new(app, sp.label, WebviewUrl::App(sp.url.into()))
        .title("Winglass")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(sp.topmost)
        .focused(false)
        .visible(false)
        .inner_size(100.0, 100.0)
        .build();
    if let Ok(w) = built {
        style_overlay(&w, sp.noactivate);
        place(app, &w, sp.label, sp.rect, sp.scale, sp.hit);
        if sp.hit {
            let _ = w.set_ignore_cursor_events(true);
        }
        let _ = w.show();
    }
}

// ------------------------------------------------------- desktop wallpaper

unsafe extern "system" fn find_worker(h: HWND, lp: LPARAM) -> BOOL {
    if FindWindowExW(h, None, w!("SHELLDLL_DefView"), None).is_ok() {
        if let Ok(wk) = FindWindowExW(None, h, w!("WorkerW"), None) {
            *(lp.0 as *mut HWND) = wk;
        }
    }
    BOOL(1)
}

/// Re-parent a window behind the desktop icons (classic WorkerW method, plus the
/// Windows 11 24H2 layout where WorkerW is a child of Progman).
fn attach_to_desktop(hwnd: HWND, r: (i32, i32, i32, i32)) -> bool {
    unsafe {
        let progman = match FindWindowW(w!("Progman"), None) {
            Ok(p) => p,
            Err(_) => return false,
        };
        let mut res = 0usize;
        let _ = SendMessageTimeoutW(
            progman,
            0x052C,
            WPARAM(0xD),
            LPARAM(1),
            SMTO_NORMAL,
            1000,
            Some(&mut res),
        );
        let mut worker = HWND::default();
        let _ = EnumWindows(Some(find_worker), LPARAM(&mut worker as *mut _ as isize));
        let (parent, to_bottom) = if !worker.0.is_null() {
            (worker, false)
        } else {
            match FindWindowExW(progman, None, w!("WorkerW"), None) {
                Ok(wk) => (wk, true),
                Err(_) => (progman, true),
            }
        };
        let mut style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        style &= !(WS_POPUP.0 as isize);
        style |= WS_CHILD.0 as isize;
        SetWindowLongPtrW(hwnd, GWL_STYLE, style);
        if SetParent(hwnd, parent).is_err() {
            return false;
        }
        let mut pr = RECT::default();
        let _ = GetWindowRect(parent, &mut pr);
        let mut flags = SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED;
        if !to_bottom {
            flags |= SWP_NOZORDER;
        }
        SetWindowPos(
            hwnd,
            if to_bottom {
                HWND_BOTTOM
            } else {
                HWND::default()
            },
            r.0 - pr.left,
            r.1 - pr.top,
            r.2,
            r.3,
            flags,
        )
        .is_ok()
    }
}

fn ensure_wallpaper(app: &AppHandle, idx: usize, m: &Mon) {
    let label = format!("wallpaper-{idx}");
    if app.get_webview_window(&label).is_some() {
        return;
    }
    let rect = (m.x, m.y, m.w, m.h);
    let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("wallpaper.html".into()))
        .title("Winglass Wallpaper")
        .decorations(false)
        .transparent(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .inner_size(100.0, 100.0)
        .build();
    if let Ok(w) = built {
        style_overlay(&w, true);
        let _ = w.set_position(PhysicalPosition::new(rect.0, rect.1));
        let _ = w.set_size(PhysicalSize::new(rect.2 as u32, rect.3 as u32));
        let attached = hwnd_of_window(&w)
            .map(|h| attach_to_desktop(h, rect))
            .unwrap_or(false);
        if !attached {
            let _ = w.set_always_on_bottom(true);
            let _ = w.show();
        }
        let _ = w.set_ignore_cursor_events(true);
    }
}

// ----------------------------------------------------------------- sync

/// Everything that requires windows to be (re)created, moved or the shell to be touched.
pub fn layout_sig(s: &Value) -> String {
    let keys = [
        "general.enabled",
        "general.hideTaskbar",
        "general.reserveSpace",
        "general.monitors",
        "dock.position",
        "dock.autoHide",
        "dock.iconSize",
        "dock.scale",
        "dock.padding",
        "dock.margin",
        "topbar.enabled",
        "topbar.height",
        "widgets.enabled",
        "widgets.onTop",
        "wallpapers.mode",
        "gaming.hideDock",
        "gaming.hideTopbar",
        "gaming.hideWidgets",
    ];
    let mut sig = keys
        .iter()
        .map(|k| cfg::get(s, k).to_string())
        .collect::<Vec<_>>()
        .join("|");
    let has_widgets = s
        .pointer("/widgets/items")
        .and_then(|v| v.as_array())
        .map(|a| !a.is_empty())
        .unwrap_or(false);
    sig.push_str(if has_widgets { "|w1" } else { "|w0" });
    sig
}

pub fn sync_async(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || sync_windows(&app));
}

pub fn sync_windows(app: &AppHandle) {
    let st = app.state::<AppState>();
    let _lock = st.sync_lock.lock().unwrap_or_else(|e| e.into_inner());
    let s = st.settings.lock().unwrap().clone();
    let on = enabled(app, &s);
    let mons = monitors(app);
    let mut want: Vec<String> = Vec::new();

    if on && !mons.is_empty() {
        let pos = cfg::get_str(&s, "dock.position");
        let only_primary = cfg::get_str(&s, "general.monitors") == "primary";
        for (i, m) in mons.iter().enumerate() {
            if only_primary && i > 0 {
                break;
            }
            let label = format!("dock-{i}");
            want.push(label.clone());
            let rect = if i == 0 {
                (m.x, m.y, m.w, m.h)
            } else {
                dock_strip(m, &pos)
            };
            ensure_window(
                app,
                Spec {
                    label: &label,
                    url: "dock.html",
                    rect,
                    scale: m.scale,
                    noactivate: true,
                    hit: true,
                    topmost: true,
                },
            );
        }
        let m0 = mons[0];
        let has_widgets = s
            .pointer("/widgets/items")
            .and_then(|v| v.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false);
        if cfg::get_bool(&s, "widgets.enabled", true) && has_widgets {
            want.push("widgets".into());
            let on_top = cfg::get_bool(&s, "widgets.onTop", false);
            ensure_window(
                app,
                Spec {
                    label: "widgets",
                    url: "widgets.html",
                    rect: (m0.x, m0.y, m0.w, m0.h),
                    scale: m0.scale,
                    noactivate: false,
                    hit: true,
                    topmost: on_top,
                },
            );
        }
        if cfg::get_str(&s, "wallpapers.mode") == "live" {
            for (i, m) in mons.iter().enumerate() {
                want.push(format!("wallpaper-{i}"));
                ensure_wallpaper(app, i, m);
            }
        }
    }

    for (label, w) in app.webview_windows() {
        if is_overlay(&label) && !want.contains(&label) {
            st.hits.lock().unwrap().remove(&label);
            let _ = w.destroy();
        }
    }

    apply_visibility(app);
    apply_shell(app, &s, on, &mons);
}

pub fn apply_visibility(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let gaming = st.gaming.load(Ordering::Relaxed);
    let dock_user_hidden = st.dock_hidden.load(Ordering::Relaxed);
    let top_enabled = cfg::get_bool(&s, "topbar.enabled", true);
    for (label, w) in app.webview_windows() {
        let dock_off = dock_user_hidden || (gaming && cfg::get_bool(&s, "gaming.hideDock", true));
        let hide = if label == "dock-0" {
            let top_off = !top_enabled || (gaming && cfg::get_bool(&s, "gaming.hideTopbar", true));
            dock_off && top_off
        } else if label.starts_with("dock-") {
            dock_off
        } else if label == "widgets" {
            gaming && cfg::get_bool(&s, "gaming.hideWidgets", true)
        } else {
            continue;
        };
        if hide {
            let _ = w.hide();
        } else {
            let _ = w.show();
        }
    }
    let _ = app.emit("gaming", gaming);
    let _ = app.emit("dock-hidden", dock_user_hidden);
}

fn apply_shell(app: &AppHandle, s: &Value, on: bool, mons: &[Mon]) {
    let st = app.state::<AppState>();
    let hide_tb = on && cfg::get_bool(s, "general.hideTaskbar", true);
    if hide_tb {
        shell::hide_taskbar();
    } else if shell::is_session_active() {
        shell::show_taskbar();
    }
    let want_reserve =
        hide_tb && cfg::get_bool(s, "general.reserveSpace", false) && !mons.is_empty();
    if want_reserve {
        let sc = mons[0].scale;
        let scale_pct = cfg::get_f64(s, "dock.scale", 100.0) / 100.0;
        let icon = cfg::get_f64(s, "dock.iconSize", 56.0) * scale_pct;
        let pad = cfg::get_f64(s, "dock.padding", 10.0);
        let margin = cfg::get_f64(s, "dock.margin", 12.0);
        let dock_px = ((icon + pad * 2.0 + margin * 2.0) * sc) as i32;
        let top_bar = if cfg::get_bool(s, "topbar.enabled", true) {
            (cfg::get_f64(s, "topbar.height", 28.0) * sc) as i32
        } else {
            0
        };
        let (mut l, mut t, mut r, mut b) = (0, top_bar, 0, 0);
        if cfg::get_str(s, "dock.autoHide") == "off" {
            match cfg::get_str(s, "dock.position").as_str() {
                "top" => t += dock_px,
                "left" => l += dock_px,
                "right" => r += dock_px,
                _ => b += dock_px,
            }
        }
        shell::reserve_work_area(l, t, r, b);
        st.reserved.store(true, Ordering::Relaxed);
    } else if st.reserved.swap(false, Ordering::Relaxed) {
        shell::release_work_area();
    }
}

// ------------------------------------------------------------ app windows

pub fn open_settings(app: &AppHandle) {
    open_settings_page(app, None);
}

/// Opens (or focuses) the Settings window, optionally on a given page id such as "dock" or "about".
pub fn open_settings_page(app: &AppHandle, page: Option<&str>) {
    // Page ids are plain slugs from the Settings schema; anything else is ignored.
    let page = page
        .filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .map(str::to_string);
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        if let Some(p) = page {
            let _ = app.emit_to("settings", "open-page", p);
        }
        return;
    }
    let url = match &page {
        Some(p) => format!("settings.html#{p}"),
        None => "settings.html".to_string(),
    };
    let app2 = app.clone();
    std::thread::spawn(move || {
        let built = WebviewWindowBuilder::new(&app2, "settings", WebviewUrl::App(url.into()))
            .title(sys::SETTINGS_TITLE)
            .inner_size(1120.0, 780.0)
            .min_inner_size(900.0, 600.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .center()
            .build();
        // The Winglass icon on the (Windows) taskbar button and in Alt+Tab; the dock shows it too.
        if let (Ok(w), Some(icon)) = (built, app2.default_window_icon()) {
            let _ = w.set_icon(icon.clone());
        }
    });
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn monitor_geometry(app: &AppHandle, label: &str) -> Value {
    let st = app.state::<AppState>();
    let e = st
        .hits
        .lock()
        .unwrap()
        .get(label)
        .cloned()
        .unwrap_or_default();
    let mons = monitors(app);
    let m = mons
        .iter()
        .find(|m| e.pos.0 >= m.x && e.pos.0 < m.x + m.w && e.pos.1 >= m.y && e.pos.1 < m.y + m.h)
        .copied()
        .or_else(|| mons.first().copied());
    match m {
        Some(m) => json!({
            "scale": m.scale,
            "primary": label == "dock-0",
            "mon": { "x": m.x, "y": m.y, "w": m.w, "h": m.h },
            "win": { "x": e.pos.0, "y": e.pos.1, "w": e.size.0, "h": e.size.1 },
        }),
        None => json!({}),
    }
}

// ------------------------------------------------------------- shortcuts

pub fn register_shortcuts(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut map: HashMap<u32, String> = HashMap::new();
    let mut errors: Vec<String> = Vec::new();
    let mut try_register = |action: String, accel: String| {
        let accel = accel.trim().to_string();
        if accel.is_empty() {
            return;
        }
        match accel.parse::<Shortcut>() {
            Ok(sc) => {
                let id = sc.id();
                match gs.register(sc) {
                    Ok(_) => {
                        map.insert(id, action);
                    }
                    Err(e) => errors.push(format!("{accel}: {e}")),
                }
            }
            Err(e) => errors.push(format!("{accel}: {e}")),
        }
    };
    if let Some(obj) = s.get("shortcuts").and_then(|v| v.as_object()) {
        for (action, accel) in obj {
            try_register(action.clone(), accel.as_str().unwrap_or("").to_string());
        }
    }
    if let Some(arr) = s.get("customShortcuts").and_then(|v| v.as_array()) {
        for (i, it) in arr.iter().enumerate() {
            try_register(
                format!("custom:{i}"),
                it["accel"].as_str().unwrap_or("").to_string(),
            );
        }
    }
    *st.shortcut_map.lock().unwrap() = map;
    *st.shortcut_errors.lock().unwrap() = errors;
}

pub fn on_shortcut(app: &AppHandle, id: u32) {
    let action = app
        .state::<AppState>()
        .shortcut_map
        .lock()
        .unwrap()
        .get(&id)
        .cloned();
    if let Some(a) = action {
        run_action(app, &a);
    }
}

pub fn run_action(app: &AppHandle, action: &str) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    if let Some(idx) = action.strip_prefix("custom:") {
        let it = idx
            .parse::<usize>()
            .ok()
            .and_then(|i| s.pointer(&format!("/customShortcuts/{i}")).cloned());
        if let Some(it) = it {
            let target = it["target"].as_str().unwrap_or("").to_string();
            match it["action"].as_str().unwrap_or("launch") {
                "builtin" => run_action(app, &target),
                _ => {
                    let _ = sys::shell_open(&target, it["args"].as_str());
                }
            }
        }
        return;
    }
    match action {
        "toggleDock" => {
            let v = !st.dock_hidden.load(Ordering::Relaxed);
            st.dock_hidden.store(v, Ordering::Relaxed);
            apply_visibility(app);
        }
        "openSettings" => open_settings(app),
        "controlCenter" => {
            // The Control Center lives in the dock-0 overlay, which is hidden while gaming mode or
            // "hide dock" is on. The pages hide their own dock/menu bar in that state, so showing the
            // transparent window only makes the Control Center itself reachable.
            if let Some(w) = app.get_webview_window("dock-0") {
                if !w.is_visible().unwrap_or(true) {
                    let _ = w.show();
                }
            }
            let _ = app.emit_to("dock-0", "toggle-cc", ());
        }
        "toggleWidgets" => {
            let v = !cfg::get_bool(&s, "widgets.enabled", true);
            crate::update_setting(app, "widgets.enabled", json!(v));
        }
        "toggleGameMode" => {
            let active = st.gaming.load(Ordering::Relaxed);
            let mut m = st.gaming_manual.lock().unwrap();
            *m = if m.is_some() { None } else { Some(!active) };
        }
        "toggleTheme" => {
            let light = effective_light(&s);
            crate::update_setting(
                app,
                "appearance.mode",
                json!(if light { "dark" } else { "light" }),
            );
        }
        "toggleFocus" => {
            let v = !cfg::get_bool(&s, "notifications.focus", false);
            crate::update_setting(app, "notifications.focus", json!(v));
        }
        "toggleEnabled" => {
            let v = !cfg::get_bool(&s, "general.enabled", true);
            crate::update_setting(app, "general.enabled", json!(v));
        }
        "replayAnimation" => {
            let _ = app.emit("replay-anim", ());
        }
        "bounceTest" => {
            let _ = app.emit("bounce-test", ());
        }
        "cycleProfile" => crate::cycle_profile(app),
        "restore" => crate::restore_windows(app),
        _ => {}
    }
}

// ---------------------------------------------------------------- theme

fn minutes_of(hhmm: &str, default: i32) -> i32 {
    let mut it = hhmm.split(':');
    match (
        it.next().and_then(|h| h.parse::<i32>().ok()),
        it.next().and_then(|m| m.parse::<i32>().ok()),
    ) {
        (Some(h), Some(m)) => h * 60 + m,
        _ => default,
    }
}

fn local_minutes() -> i32 {
    unsafe {
        let t = GetLocalTime();
        t.wHour as i32 * 60 + t.wMinute as i32
    }
}

pub fn in_window(now: i32, from: i32, to: i32) -> bool {
    if from <= to {
        now >= from && now < to
    } else {
        now >= from || now < to
    }
}

pub fn effective_light(s: &Value) -> bool {
    match cfg::get_str(s, "appearance.mode").as_str() {
        "light" => true,
        "dark" => false,
        _ => {
            if cfg::get_str(s, "appearance.autoSource") == "system" {
                shell::windows_is_light()
            } else {
                let light_from = minutes_of(&cfg::get_str(s, "appearance.lightFrom"), 7 * 60);
                let dark_from = minutes_of(&cfg::get_str(s, "appearance.darkFrom"), 19 * 60);
                in_window(local_minutes(), light_from, dark_from)
            }
        }
    }
}

pub fn theme_tick(app: &AppHandle, force: bool) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let light = effective_light(&s);
    let name = if light { "light" } else { "dark" };
    {
        let mut last = st.last_mode.lock().unwrap();
        if force || *last != name {
            *last = name.to_string();
            let _ = app.emit("theme-mode", name);
        }
    }
    if cfg::get_bool(&s, "appearance.syncWindowsTheme", false)
        && enabled(app, &s)
        && shell::windows_is_light() != light
    {
        shell::set_windows_theme(light);
    }
}

// ----------------------------------------------------------------- toasts

pub fn toast(app: &AppHandle, title: &str, body: &str, force: bool) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    if !force {
        if !cfg::get_bool(&s, "notifications.toasts", true)
            || cfg::get_bool(&s, "notifications.focus", false)
        {
            return;
        }
        if cfg::get_bool(&s, "notifications.dndSchedule", false) {
            let from = minutes_of(&cfg::get_str(&s, "notifications.dndFrom"), 22 * 60);
            let to = minutes_of(&cfg::get_str(&s, "notifications.dndTo"), 7 * 60);
            if in_window(local_minutes(), from, to) {
                return;
            }
        }
    }
    let _ = app.emit("toast", json!({ "title": title, "body": body }));
}

// ----------------------------------------------------------------- ticker

fn base_name(p: &str) -> String {
    p.rsplit(['\\', '/']).next().unwrap_or(p).to_lowercase()
}

pub fn filter_windows(s: &Value, list: &[sys::WinInfo]) -> Vec<sys::WinInfo> {
    let hidden: Vec<String> = s
        .pointer("/privacy/hiddenApps")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(|x| x.to_lowercase())
                .collect()
        })
        .unwrap_or_default();
    let hide_titles = cfg::get_bool(s, "privacy.hideTitles", false);
    list.iter()
        .filter(|w| !hidden.contains(&base_name(&w.exe)))
        .map(|w| {
            let mut w = w.clone();
            if hide_titles {
                w.title = base_name(&w.exe).trim_end_matches(".exe").to_string();
            }
            w
        })
        .collect()
}

struct Ticker {
    n: u64,
    last_sig: String,
    last_overlap: String,
    last_stats: Instant,
    last_slide: Instant,
    last_save: Instant,
    low_batt_sent: bool,
    last_pause: bool,
    slide_idx: usize,
}

pub fn start_ticker(app: AppHandle) {
    std::thread::spawn(move || {
        let mut t = Ticker {
            n: 0,
            last_sig: String::new(),
            last_overlap: String::new(),
            last_stats: Instant::now(),
            last_slide: Instant::now(),
            last_save: Instant::now(),
            low_batt_sent: false,
            last_pause: false,
            slide_idx: 0,
        };
        loop {
            std::thread::sleep(Duration::from_millis(300));
            // A bug in one tick must never take the whole ticker (and with it the dock) down.
            let _ = catch_unwind(AssertUnwindSafe(|| t.step(&app)));
        }
    });
}

impl Ticker {
    fn step(&mut self, app: &AppHandle) {
        self.n += 1;
        let n = self.n;
        let st = app.state::<AppState>();
        let s = st.settings.lock().unwrap().clone();
        let on = enabled(app, &s);

        // 0. debounced settings save
        if st.dirty.load(Ordering::Relaxed) && self.last_save.elapsed() > Duration::from_millis(600)
        {
            st.dirty.store(false, Ordering::Relaxed);
            self.last_save = Instant::now();
            cfg::save(&s);
        }

        // 1. keep the original taskbar hidden (Explorer re-shows it now and then)
        if on && cfg::get_bool(&s, "general.hideTaskbar", true) && n % 2 == 0 {
            shell::keep_hidden();
        }

        // 2. window list for the dock / menu bar
        if on {
            let list = sys::list_windows();
            let sig = sys::windows_signature(&list);
            *st.windows_cache.lock().unwrap() = list.clone();
            if sig != self.last_sig {
                self.last_sig = sig;
                let _ = app.emit("apps-changed", filter_windows(&s, &list));
            }

            // overlap map for "smart" auto-hide
            if cfg::get_str(&s, "dock.autoHide") == "smart" {
                let mut map = serde_json::Map::new();
                {
                    let hits = st.hits.lock().unwrap();
                    for (label, e) in hits.iter() {
                        if !label.starts_with("dock-") {
                            continue;
                        }
                        let Some(p) = e.pill else { continue };
                        let (px, py) = (
                            e.pos.0 as f64 + p[0] * e.scale,
                            e.pos.1 as f64 + p[1] * e.scale,
                        );
                        let (pw, ph) = (p[2] * e.scale, p[3] * e.scale);
                        let hit = list.iter().any(|w| {
                            !w.minimized
                                && (w.rect[0] as f64) < px + pw
                                && (w.rect[2] as f64) > px
                                && (w.rect[1] as f64) < py + ph
                                && (w.rect[3] as f64) > py
                        });
                        map.insert(label.clone(), Value::Bool(hit));
                    }
                }
                let v = Value::Object(map);
                let sg = v.to_string();
                if sg != self.last_overlap {
                    self.last_overlap = sg;
                    let _ = app.emit("overlap", v);
                }
            }
        }

        // 3. gaming mode
        if n % 2 == 0 {
            let manual = *st.gaming_manual.lock().unwrap();
            let auto = on
                && cfg::get_bool(&s, "gaming.enabled", true)
                && ({
                    let listed = s
                        .pointer("/gaming/apps")
                        .and_then(|v| v.as_array())
                        .map(|a| {
                            let fg = sys::foreground_info()
                                .map(|(e, _)| base_name(&e))
                                .unwrap_or_default();
                            a.iter()
                                .filter_map(|x| x.as_str())
                                .any(|x| x.to_lowercase() == fg)
                        })
                        .unwrap_or(false);
                    let detect = cfg::get_bool(&s, "gaming.detectFullscreen", true)
                        && (sys::user_in_fullscreen_or_busy() || sys::foreground_is_fullscreen());
                    listed || detect
                });
            let active = manual.unwrap_or(auto);
            if active != st.gaming.load(Ordering::Relaxed) {
                st.gaming.store(active, Ordering::Relaxed);
                apply_visibility(app);
            }
        }

        // 4. widgets sit at desktop level: push them below normal windows unless being used
        if on && n % 3 == 0 && !cfg::get_bool(&s, "widgets.onTop", false) {
            if let Some(w) = app.get_webview_window("widgets") {
                if let Some(hw) = hwnd_of_window(&w) {
                    unsafe {
                        if GetForegroundWindow() != hw {
                            let _ = SetWindowPos(
                                hw,
                                HWND_BOTTOM,
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                            );
                        }
                    }
                }
            }
        }

        // 5. theme + power
        if n % 20 == 0 {
            theme_tick(app, false);
            let on_batt = sys::on_battery_power();
            let _ = app.emit("power-state", json!({ "onBattery": on_batt }));

            let bp = cfg::get_str(&s, "profiles.autoBatteryProfile");
            if !bp.is_empty() && on_batt {
                let cur = cfg::get_str(&s, "profiles.current");
                if cur != bp && s.pointer(&format!("/profiles/items/{bp}")).is_some() {
                    crate::apply_profile(app, &bp);
                }
            }

            let b = sys::battery();
            if cfg::get_bool(&s, "notifications.lowBattery", true)
                && b["has"].as_bool().unwrap_or(false)
            {
                let pct = b["percent"].as_u64().unwrap_or(100) as f64;
                let level = cfg::get_f64(&s, "notifications.lowBatteryLevel", 20.0);
                let plugged = b["plugged"].as_bool().unwrap_or(false);
                if pct <= level && !plugged && !self.low_batt_sent {
                    self.low_batt_sent = true;
                    toast(app, "Battery low", &format!("{pct}% remaining"), false);
                }
                if plugged || pct > level + 5.0 {
                    self.low_batt_sent = false;
                }
            }
        }

        // 6. live wallpaper pause state
        if n % 4 == 0 && cfg::get_str(&s, "wallpapers.mode") == "live" {
            let batt =
                cfg::get_bool(&s, "wallpapers.pauseOnBattery", true) && sys::on_battery_power();
            let game = cfg::get_bool(&s, "gaming.pauseWallpaper", true)
                && st.gaming.load(Ordering::Relaxed);
            let covered = cfg::get_bool(&s, "wallpapers.pauseWhenCovered", true)
                && sys::foreground_is_covering();
            let pause = batt || game || covered;
            if pause != self.last_pause {
                self.last_pause = pause;
                let _ = app.emit("wallpaper-pause", pause);
            }
        }

        // 7. wallpaper slideshow (static wallpapers)
        if on
            && cfg::get_bool(&s, "wallpapers.slideshow.enabled", false)
            && cfg::get_str(&s, "wallpapers.mode") == "image"
        {
            let every = cfg::get_f64(&s, "wallpapers.slideshow.everyMin", 30.0).max(1.0) * 60.0;
            if self.last_slide.elapsed().as_secs_f64() >= every {
                self.last_slide = Instant::now();
                let folder = cfg::get_str(&s, "wallpapers.slideshow.folder");
                if let Ok(rd) = std::fs::read_dir(&folder) {
                    let mut files: Vec<_> = rd
                        .flatten()
                        .map(|e| e.path())
                        .filter(|p| {
                            p.extension()
                                .map(|x| {
                                    matches!(
                                        x.to_string_lossy().to_lowercase().as_str(),
                                        "jpg" | "jpeg" | "png" | "bmp"
                                    )
                                })
                                .unwrap_or(false)
                        })
                        .collect();
                    files.sort();
                    if !files.is_empty() {
                        self.slide_idx = (self.slide_idx + 1) % files.len();
                        shell::set_wallpaper(&files[self.slide_idx].to_string_lossy());
                    }
                }
            }
        }

        // 8. system stats, only while a window is subscribed
        let has_clients = {
            let mut c = st.stats_clients.lock().unwrap();
            c.retain(|l| app.get_webview_window(l).is_some());
            !c.is_empty()
        };
        if has_clients {
            let interval = cfg::get_f64(&s, "performance.statsIntervalMs", 1500.0)
                * if cfg::get_bool(&s, "performance.lowPower", false) {
                    2.0
                } else {
                    1.0
                };
            if self.last_stats.elapsed().as_millis() as f64 >= interval {
                self.last_stats = Instant::now();
                let v = {
                    let mut g = st.stats.lock().unwrap();
                    g.get_or_insert_with(sys::Stats::new).sample()
                };
                let _ = app.emit("stats", v);
            }
        } else {
            *st.stats.lock().unwrap() = None;
        }

        // 9. guard watchdog: the emergency hotkey lives in the guard, so keep it alive
        if n % 17 == 0 && !guard::status()["alive"].as_bool().unwrap_or(false) {
            guard::spawn_guard();
        }
    }
}
