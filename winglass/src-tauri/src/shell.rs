//! Windows shell integration: taskbar hiding, work area, wallpaper, theme and
//! cursors. EVERYTHING that changes system state first records the original
//! value in a snapshot file (`session.json`) so it can be restored by the app,
//! by the guard process (crash / emergency hotkey) or by the uninstaller.

use crate::settings::data_dir;
use serde::{Deserialize, Serialize};
use std::{
    ffi::c_void,
    fs,
    mem::size_of,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{BOOL, HWND, LPARAM, RECT, WPARAM},
        UI::{
            Shell::{SHAppBarMessage, ABM_GETSTATE, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA},
            WindowsAndMessaging::*,
        },
    },
};
use winreg::{enums::*, RegKey};

const PERSONALIZE: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct Snapshot {
    pub active: bool,
    pub autohide: bool,
    pub work_area: Option<[i32; 4]>,
    pub wallpaper: String,
    pub wallpaper_style: Option<String>,
    pub tile_wallpaper: Option<String>,
    pub apps_light: Option<u32>,
    pub system_light: Option<u32>,
    pub taskbar_touched: bool,
    pub work_area_touched: bool,
    pub wallpaper_touched: bool,
    pub theme_touched: bool,
    pub cursors_touched: bool,
}

static SNAP: Mutex<Option<Snapshot>> = Mutex::new(None);

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn snap_path() -> PathBuf {
    data_dir().join("session.json")
}

pub fn read_snapshot() -> Option<Snapshot> {
    serde_json::from_str(&fs::read_to_string(snap_path()).ok()?).ok()
}

fn write_snapshot(s: &Snapshot) {
    if let Ok(t) = serde_json::to_string_pretty(s) {
        let tmp = snap_path().with_extension("tmp");
        if fs::write(&tmp, t).is_ok() {
            let _ = fs::rename(tmp, snap_path());
        }
    }
}

fn snap_lock() -> MutexGuard<'static, Option<Snapshot>> {
    SNAP.lock().unwrap_or_else(|e| e.into_inner())
}

fn with_snap<F: FnOnce(&mut Snapshot)>(f: F) {
    let mut g = snap_lock();
    // After a restore the stored snapshot is inactive: re-capture the (clean) state.
    let stale = g.as_ref().map(|s| !s.active).unwrap_or(true);
    if stale {
        *g = Some(capture());
    }
    if let Some(s) = g.as_mut() {
        s.active = true;
        f(s);
        write_snapshot(s);
    }
}

pub fn is_session_active() -> bool {
    read_snapshot().map(|s| s.active).unwrap_or(false)
}

// ------------------------------------------------------------------ capture

fn tray_window() -> Option<HWND> {
    unsafe { FindWindowW(w!("Shell_TrayWnd"), None).ok() }
}

unsafe extern "system" fn collect_secondary(h: HWND, lp: LPARAM) -> BOOL {
    let mut buf = [0u16; 64];
    let n = GetClassNameW(h, &mut buf);
    if n > 0 && String::from_utf16_lossy(&buf[..n as usize]) == "Shell_SecondaryTrayWnd" {
        (*(lp.0 as *mut Vec<HWND>)).push(h);
    }
    BOOL(1)
}

fn all_trays() -> Vec<HWND> {
    let mut v: Vec<HWND> = Vec::new();
    if let Some(h) = tray_window() {
        v.push(h);
    }
    unsafe {
        let _ = EnumWindows(Some(collect_secondary), LPARAM(&mut v as *mut _ as isize));
    }
    v
}

fn capture() -> Snapshot {
    let mut s = Snapshot {
        active: true,
        ..Default::default()
    };
    unsafe {
        if let Some(h) = tray_window() {
            let mut abd = APPBARDATA {
                cbSize: size_of::<APPBARDATA>() as u32,
                hWnd: h,
                ..Default::default()
            };
            let st = SHAppBarMessage(ABM_GETSTATE, &mut abd);
            s.autohide = (st as u32 & ABS_AUTOHIDE) != 0;
        }
        let mut r = RECT::default();
        if SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some(&mut r as *mut _ as *mut c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
        {
            s.work_area = Some([r.left, r.top, r.right, r.bottom]);
        }
        let mut buf = [0u16; 520];
        if SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            520,
            Some(buf.as_mut_ptr() as *mut c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
        {
            let n = buf.iter().position(|&c| c == 0).unwrap_or(0);
            s.wallpaper = String::from_utf16_lossy(&buf[..n]);
        }
    }
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(k) = hkcu.open_subkey("Control Panel\\Desktop") {
        s.wallpaper_style = k.get_value("WallpaperStyle").ok();
        s.tile_wallpaper = k.get_value("TileWallpaper").ok();
    }
    if let Ok(k) = hkcu.open_subkey(PERSONALIZE) {
        s.apps_light = k.get_value("AppsUseLightTheme").ok();
        s.system_light = k.get_value("SystemUsesLightTheme").ok();
    }
    s
}

/// Called once at app start. If the previous session ended abnormally (still
/// flagged active) it is restored first, THEN a fresh snapshot of the clean
/// state is taken, so we never snapshot our own modifications.
pub fn begin_session() {
    if let Some(old) = read_snapshot() {
        if old.active {
            restore_with(&old);
        }
    }
    let snap = capture();
    write_snapshot(&snap);
    *snap_lock() = Some(snap);
}

// ------------------------------------------------------------------ taskbar

fn set_autohide(on: bool) {
    unsafe {
        if let Some(h) = tray_window() {
            let mut abd = APPBARDATA {
                cbSize: size_of::<APPBARDATA>() as u32,
                hWnd: h,
                ..Default::default()
            };
            // ABS_ALWAYSONTOP (2) is the normal state; setting 0 would clear that bit too.
            abd.lParam = LPARAM(if on { ABS_AUTOHIDE as isize } else { 2 });
            SHAppBarMessage(ABM_SETSTATE, &mut abd);
        }
    }
}

pub fn hide_taskbar() {
    with_snap(|s| s.taskbar_touched = true);
    set_autohide(true);
    keep_hidden();
}

/// Called periodically: Explorer re-shows the taskbar on Start menu, restarts etc.
pub fn keep_hidden() {
    for h in all_trays() {
        unsafe {
            if IsWindowVisible(h).as_bool() {
                let _ = ShowWindow(h, SW_HIDE);
            }
        }
    }
}

pub fn show_taskbar() {
    let original = snap_lock()
        .clone()
        .or_else(read_snapshot)
        .map(|s| s.autohide)
        .unwrap_or(false);
    set_autohide(original);
    for h in all_trays() {
        unsafe {
            let _ = ShowWindow(h, SW_SHOWNA);
        }
    }
}

pub fn taskbar_visible() -> bool {
    tray_window()
        .map(|h| unsafe { IsWindowVisible(h).as_bool() })
        .unwrap_or(true)
}

// -------------------------------------------------------------- work area

/// Reserve screen space (physical px insets) on the primary monitor.
/// Not persisted to the user profile (no SPIF_UPDATEINIFILE).
pub fn reserve_work_area(left: i32, top: i32, right: i32, bottom: i32) {
    with_snap(|s| s.work_area_touched = true);
    unsafe {
        let mut r = RECT {
            left,
            top,
            right: GetSystemMetrics(SM_CXSCREEN) - right,
            bottom: GetSystemMetrics(SM_CYSCREEN) - bottom,
        };
        let _ = SystemParametersInfoW(
            SPI_SETWORKAREA,
            0,
            Some(&mut r as *mut _ as *mut c_void),
            SPIF_SENDCHANGE,
        );
    }
}

pub fn release_work_area() {
    unsafe {
        let mut r = RECT {
            left: 0,
            top: 0,
            right: GetSystemMetrics(SM_CXSCREEN),
            bottom: GetSystemMetrics(SM_CYSCREEN),
        };
        let _ = SystemParametersInfoW(
            SPI_SETWORKAREA,
            0,
            Some(&mut r as *mut _ as *mut c_void),
            SPIF_SENDCHANGE,
        );
    }
}

// ------------------------------------------------------------------ theme

pub fn windows_is_light() -> bool {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(PERSONALIZE)
        .and_then(|k| k.get_value::<u32, _>("AppsUseLightTheme"))
        .map(|v| v != 0)
        .unwrap_or(false)
}

fn write_theme_values(apps: u32, system: u32) {
    if let Ok((k, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(PERSONALIZE) {
        let _ = k.set_value("AppsUseLightTheme", &apps);
        let _ = k.set_value("SystemUsesLightTheme", &system);
    }
    unsafe {
        let _ = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            WPARAM(0),
            LPARAM(w!("ImmersiveColorSet").as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            150,
            None,
        );
    }
}

pub fn set_windows_theme(light: bool) {
    with_snap(|s| s.theme_touched = true);
    let v = if light { 1 } else { 0 };
    write_theme_values(v, v);
}

// -------------------------------------------------------------- wallpaper

fn apply_wallpaper_path(path: &str) {
    let p = wide(path);
    unsafe {
        let _ = SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            Some(p.as_ptr() as *mut c_void),
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        );
    }
}

pub fn set_wallpaper(path: &str) {
    with_snap(|s| s.wallpaper_touched = true);
    if let Ok((k, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey("Control Panel\\Desktop") {
        let _ = k.set_value("WallpaperStyle", &"10"); // Fill
        let _ = k.set_value("TileWallpaper", &"0");
    }
    apply_wallpaper_path(path);
}

pub fn restore_wallpaper() {
    // Bind first: a guard created inside the `if let` scrutinee would still be held in the
    // body, and with_snap() locks the same mutex again (deadlock).
    let snap = snap_lock().clone().or_else(read_snapshot);
    if let Some(s) = snap {
        restore_wallpaper_from(&s);
        with_snap(|x| x.wallpaper_touched = false);
    }
}

fn restore_wallpaper_from(s: &Snapshot) {
    if let Ok((k, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey("Control Panel\\Desktop") {
        if let Some(v) = &s.wallpaper_style {
            let _ = k.set_value("WallpaperStyle", v);
        }
        if let Some(v) = &s.tile_wallpaper {
            let _ = k.set_value("TileWallpaper", v);
        }
    }
    apply_wallpaper_path(&s.wallpaper);
}

pub fn current_wallpaper() -> String {
    capture().wallpaper
}

pub fn original_wallpaper() -> String {
    let snap = snap_lock().clone().or_else(read_snapshot);
    snap.map(|s| s.wallpaper).unwrap_or_default()
}

// ---------------------------------------------------------------- cursors

pub fn cursor_dir() -> PathBuf {
    let d = data_dir().join("cursors");
    let _ = fs::create_dir_all(&d);
    d
}

const CURSOR_IDS: &[(&str, u32)] = &[
    ("arrow", 32512),
    ("ibeam", 32513),
    ("wait", 32514),
    ("cross", 32515),
    ("hand", 32649),
    ("appstarting", 32650),
];

pub fn apply_cursor_files(size: i32) {
    let dir = cursor_dir();
    let mut any = false;
    for (name, id) in CURSOR_IDS {
        let p = dir.join(format!("{name}.cur"));
        if !p.exists() {
            continue;
        }
        let wp = wide(&p.to_string_lossy());
        unsafe {
            if let Ok(h) = LoadImageW(
                None,
                PCWSTR(wp.as_ptr()),
                IMAGE_CURSOR,
                size,
                size,
                LR_LOADFROMFILE,
            ) {
                if SetSystemCursor(HCURSOR(h.0), SYSTEM_CURSOR_ID(*id)).is_ok() {
                    any = true;
                }
            }
        }
    }
    if any {
        with_snap(|s| s.cursors_touched = true);
    }
}

pub fn reset_cursors() {
    unsafe {
        let _ = SystemParametersInfoW(SPI_SETCURSORS, 0, None, SPIF_SENDCHANGE);
    }
}

// ---------------------------------------------------------------- restore

fn restore_with(s: &Snapshot) {
    if s.work_area_touched {
        release_work_area();
    }
    // Always show the taskbar, whatever the flags say: safest possible default.
    set_autohide(s.autohide);
    for h in all_trays() {
        unsafe {
            let _ = ShowWindow(h, SW_SHOWNA);
        }
    }
    if s.theme_touched {
        if let (Some(a), Some(sy)) = (s.apps_light, s.system_light) {
            write_theme_values(a, sy);
        }
    }
    if s.wallpaper_touched {
        restore_wallpaper_from(s);
    }
    if s.cursors_touched {
        reset_cursors();
    }
    let mut done = s.clone();
    done.active = false;
    done.taskbar_touched = false;
    done.work_area_touched = false;
    done.wallpaper_touched = false;
    done.theme_touched = false;
    done.cursors_touched = false;
    write_snapshot(&done);
}

/// Full restore of everything Winglass has changed. Idempotent.
pub fn restore_all() {
    let snap = snap_lock().clone().or_else(read_snapshot);
    match snap {
        Some(s) => restore_with(&s),
        None => {
            for h in all_trays() {
                unsafe {
                    let _ = ShowWindow(h, SW_SHOWNA);
                }
            }
            reset_cursors();
        }
    }
    *snap_lock() = None;
}
