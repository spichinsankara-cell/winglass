#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cursor;
mod guard;
mod settings;
mod shell;
mod sys;
mod wm;

use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent,
};
use tauri_plugin_global_shortcut::ShortcutState;
use winreg::{enums::*, RegKey};

pub struct AppState {
    pub settings: Mutex<Value>,
    pub hits: Mutex<HashMap<String, wm::HitEntry>>,
    pub sync_lock: Mutex<()>,
    pub gaming: AtomicBool,
    pub gaming_manual: Mutex<Option<bool>>,
    pub dock_hidden: AtomicBool,
    pub reserved: AtomicBool,
    pub shortcut_map: Mutex<HashMap<u32, String>>,
    pub shortcut_errors: Mutex<Vec<String>>,
    pub last_mode: Mutex<String>,
    pub windows_cache: Mutex<Vec<sys::WinInfo>>,
    pub stats: Mutex<Option<sys::Stats>>,
    pub stats_clients: Mutex<HashSet<String>>,
    pub icon_cache: Mutex<HashMap<String, String>>,
    pub dirty: AtomicBool,
    pub safe_mode: AtomicBool,
    pub started_ms: AtomicU64,
    pub tray_toggle: Mutex<Option<MenuItem<tauri::Wry>>>,
}

fn st(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

fn current(app: &AppHandle) -> Value {
    st(app).settings.lock().unwrap().clone()
}

// ------------------------------------------------------------ settings core

pub fn commit(app: &AppHandle, old: Value, new: Value) {
    {
        let s = st(app);
        *s.settings.lock().unwrap() = new.clone();
        s.dirty.store(true, Ordering::Relaxed);
    }
    let _ = app.emit("settings-changed", &new);
    react(app, &old, &new);
}

pub fn update_setting(app: &AppHandle, path: &str, val: Value) {
    let old = current(app);
    let mut new = old.clone();
    settings::set_path(&mut new, path, val);
    commit(app, old, new);
}

fn patch_apply(app: &AppHandle, patch: &Value) {
    let old = current(app);
    let mut new = old.clone();
    settings::deep_merge(&mut new, patch);
    commit(app, old, new);
}

fn react(app: &AppHandle, old: &Value, new: &Value) {
    let ch = |p: &str| settings::get(old, p) != settings::get(new, p);
    let on_changed = ch("general.enabled");
    let on = wm::enabled(app, new);

    if on_changed || wm::layout_sig(old) != wm::layout_sig(new) {
        let app2 = app.clone();
        std::thread::spawn(move || {
            wm::sync_windows(&app2);
            if on_changed {
                if on {
                    apply_customizations(&app2);
                } else {
                    shell::restore_all();
                }
            }
        });
        update_tray_label(app, new);
    }
    if ch("general.trayIcon") {
        if let Some(t) = app.tray_by_id("winglass") {
            let _ = t.set_visible(settings::get_bool(new, "general.trayIcon", true));
        }
    }
    if ch("shortcuts") || ch("customShortcuts") {
        wm::register_shortcuts(app);
    }
    if ch("startup.launchAtLogin") {
        set_autostart(settings::get_bool(new, "startup.launchAtLogin", false));
    }
    if on && (ch("cursor") || on_changed) {
        apply_cursor(new);
    }
    if on && (ch("wallpapers.mode") || ch("wallpapers.image") || on_changed) {
        apply_wallpaper(new);
    }
    if ch("appearance") || ch("general.enabled") {
        wm::theme_tick(app, true);
    }
}

fn apply_customizations(app: &AppHandle) {
    let s = current(app);
    if !wm::enabled(app, &s) {
        return;
    }
    apply_wallpaper(&s);
    apply_cursor(&s);
    wm::theme_tick(app, true);
}

fn apply_wallpaper(s: &Value) {
    match settings::get_str(s, "wallpapers.mode").as_str() {
        "image" => {
            let p = settings::get_str(s, "wallpapers.image");
            if !p.is_empty() && Path::new(&p).exists() {
                shell::set_wallpaper(&p);
            }
        }
        _ => shell::restore_wallpaper(),
    }
}

fn apply_cursor(s: &Value) {
    if settings::get_bool(s, "cursor.enabled", false) {
        let size = settings::get_f64(s, "cursor.size", 32.0) as u32;
        let dir = shell::cursor_dir();
        let ok = cursor::generate(
            &dir,
            &settings::get_str(s, "cursor.style"),
            size,
            &settings::get_str(s, "cursor.accentColor"),
        );
        if ok {
            shell::apply_cursor_files(size as i32);
        }
    } else {
        shell::reset_cursors();
    }
}

fn set_autostart(on: bool) {
    if let Ok((k, _)) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
    {
        if on {
            if let Ok(exe) = std::env::current_exe() {
                let _ = k.set_value("Winglass", &format!("\"{}\" --autostart", exe.display()));
            }
        } else {
            let _ = k.delete_value("Winglass");
        }
    }
}

fn autostart_enabled() -> bool {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .and_then(|k| k.get_value::<String, _>("Winglass"))
        .is_ok()
}

fn update_tray_label(app: &AppHandle, s: &Value) {
    if let Some(item) = st(app).tray_toggle.lock().unwrap().as_ref() {
        let on = settings::get_bool(s, "general.enabled", true);
        let _ = item.set_text(if on {
            "Disable Winglass"
        } else {
            "Enable Winglass"
        });
    }
}

// ---------------------------------------------------------------- profiles

const PROFILE_KEYS: [&str; 9] = [
    "appearance",
    "dock",
    "animations",
    "widgets",
    "wallpapers",
    "icons",
    "cursor",
    "topbar",
    "controlCenter",
];

pub fn apply_profile(app: &AppHandle, name: &str) {
    let old = current(app);
    let Some(prof) = old.pointer(&format!("/profiles/items/{name}")).cloned() else {
        return;
    };
    let mut new = old.clone();
    for k in PROFILE_KEYS {
        if let (Some(src), Some(dst)) = (prof.get(k), new.get_mut(k)) {
            settings::deep_merge(dst, src);
        }
    }
    settings::set_path(&mut new, "profiles.current", json!(name));
    commit(app, old, new);
}

pub fn cycle_profile(app: &AppHandle) {
    let s = current(app);
    let mut names: Vec<String> = s
        .pointer("/profiles/items")
        .and_then(|v| v.as_object())
        .map(|o| o.keys().cloned().collect())
        .unwrap_or_default();
    if names.is_empty() {
        return;
    }
    names.sort();
    let cur = settings::get_str(&s, "profiles.current");
    let idx = names
        .iter()
        .position(|n| *n == cur)
        .map(|i| (i + 1) % names.len())
        .unwrap_or(0);
    let next = names[idx].clone();
    apply_profile(app, &next);
    wm::toast(app, "Profile", &format!("Switched to {next}"), false);
}

// ------------------------------------------------------ restore / safe mode

pub fn restore_windows(app: &AppHandle) {
    // 1. disable Winglass (destroys overlays, shows the taskbar)
    update_setting(app, "general.enabled", json!(false));
    // 2. make sure windows are gone before restoring the rest, then restore everything
    wm::sync_windows(app);
    shell::restore_all();
    wm::toast(
        app,
        "Winglass disabled",
        "Your original Windows desktop has been restored.",
        true,
    );
    let _ = app.emit("restored", ());
}

// ================================================================ commands

#[tauri::command]
fn get_settings(app: AppHandle) -> Value {
    current(&app)
}

#[tauri::command]
fn get_defaults() -> Value {
    settings::defaults()
}

#[tauri::command]
fn set_setting(app: AppHandle, path: String, value: Value) {
    update_setting(&app, &path, value);
}

#[tauri::command]
fn patch_settings(app: AppHandle, patch: Value) {
    patch_apply(&app, &patch);
}

#[tauri::command]
fn reset_settings(app: AppHandle, section: Option<String>) {
    let defaults = settings::defaults();
    let old = current(&app);
    let mut new = old.clone();
    match section {
        Some(sec) => {
            if let Some(v) = defaults.get(&sec) {
                new[sec.as_str()] = v.clone();
            }
        }
        None => {
            new = defaults;
        }
    }
    commit(&app, old, new);
}

#[tauri::command]
fn get_runtime(app: AppHandle) -> Value {
    let s = st(&app);
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "safeMode": s.safe_mode.load(Ordering::Relaxed),
        "crashes": guard::recent_crashes(600),
        "guard": guard::status(),
        "shortcutErrors": s.shortcut_errors.lock().unwrap().clone(),
        "dataDir": settings::data_dir().to_string_lossy(),
        "exe": std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        "gaming": s.gaming.load(Ordering::Relaxed),
        "dockHidden": s.dock_hidden.load(Ordering::Relaxed),
        "taskbarVisible": shell::taskbar_visible(),
        "sessionActive": shell::is_session_active(),
        "autostartRegistered": autostart_enabled(),
        "uptimeMs": wm::now_ms().saturating_sub(s.started_ms.load(Ordering::Relaxed)),
    })
}

// ---- themes / presets / import-export

#[tauri::command]
fn list_presets() -> Value {
    settings::presets()
}

#[tauri::command]
fn apply_preset(app: AppHandle, id: String) -> Result<(), String> {
    let presets = settings::presets();
    let p = presets.get(&id).ok_or("unknown preset")?;
    let old = current(&app);
    let mut new = old.clone();
    settings::apply_theme(&mut new, p)?;
    commit(&app, old, new);
    Ok(())
}

#[tauri::command]
fn user_preset_save(app: AppHandle, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("name is empty".into());
    }
    let old = current(&app);
    let mut new = old.clone();
    new["userPresets"][name.as_str()] = settings::theme_of(&old);
    commit(&app, old, new);
    Ok(())
}

#[tauri::command]
fn user_preset_apply(app: AppHandle, name: String) -> Result<(), String> {
    let old = current(&app);
    let t = old
        .pointer(&format!("/userPresets/{name}"))
        .cloned()
        .ok_or("unknown preset")?;
    let mut new = old.clone();
    settings::apply_theme(&mut new, &t)?;
    commit(&app, old, new);
    Ok(())
}

#[tauri::command]
fn user_preset_delete(app: AppHandle, name: String) {
    let old = current(&app);
    let mut new = old.clone();
    if let Some(o) = new.get_mut("userPresets").and_then(|v| v.as_object_mut()) {
        o.remove(&name);
    }
    commit(&app, old, new);
}

#[tauri::command]
fn export_theme(app: AppHandle, path: String) -> Result<(), String> {
    let t = settings::theme_of(&current(&app));
    fs::write(
        &path,
        serde_json::to_string_pretty(&t).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_theme(app: AppHandle, path: String) -> Result<(), String> {
    let txt = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_str(&txt).map_err(|e| format!("not valid JSON: {e}"))?;
    let old = current(&app);
    let mut new = old.clone();
    settings::apply_theme(&mut new, &v)?;
    commit(&app, old, new);
    Ok(())
}

#[tauri::command]
fn export_all(app: AppHandle, path: String) -> Result<(), String> {
    let s = current(&app);
    fs::write(
        &path,
        serde_json::to_string_pretty(&s).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_all(app: AppHandle, path: String) -> Result<(), String> {
    let txt = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_str(&txt).map_err(|e| format!("not valid JSON: {e}"))?;
    if !v.is_object() || v.get("dock").is_none() {
        return Err("file does not look like a Winglass backup".into());
    }
    let old = current(&app);
    let mut new = settings::defaults();
    settings::deep_merge(&mut new, &v);
    commit(&app, old, new);
    Ok(())
}

// ---- profiles

#[tauri::command]
fn profile_save(app: AppHandle, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("name is empty".into());
    }
    let old = current(&app);
    let mut new = old.clone();
    let mut snap = serde_json::Map::new();
    for k in PROFILE_KEYS {
        if let Some(v) = old.get(k) {
            snap.insert(k.to_string(), v.clone());
        }
    }
    new["profiles"]["items"][name.as_str()] = Value::Object(snap);
    new["profiles"]["current"] = json!(name);
    commit(&app, old, new);
    Ok(())
}

#[tauri::command]
fn profile_apply(app: AppHandle, name: String) {
    apply_profile(&app, &name);
}

#[tauri::command]
fn profile_delete(app: AppHandle, name: String) {
    let old = current(&app);
    let mut new = old.clone();
    if let Some(o) = new
        .pointer_mut("/profiles/items")
        .and_then(|v| v.as_object_mut())
    {
        o.remove(&name);
    }
    if settings::get_str(&new, "profiles.current") == name {
        new["profiles"]["current"] = json!("Default");
    }
    commit(&app, old, new);
}

// ---- dock / windows

#[tauri::command]
async fn list_windows(app: AppHandle) -> Vec<sys::WinInfo> {
    let s = current(&app);
    let list = sys::list_windows();
    *st(&app).windows_cache.lock().unwrap() = list.clone();
    wm::filter_windows(&s, &list)
}

#[tauri::command]
async fn get_icon(app: AppHandle, path: String) -> Result<String, String> {
    if let Some(v) = st(&app).icon_cache.lock().unwrap().get(&path) {
        return Ok(v.clone());
    }
    let icon = sys::icon_for_path(&path)?;
    let state = st(&app);
    let mut c = state.icon_cache.lock().unwrap();
    if c.len() > 200 {
        c.clear();
    }
    c.insert(path, icon.clone());
    Ok(icon)
}

#[tauri::command]
async fn get_window_icon(hwnd: isize) -> Result<String, String> {
    sys::icon_for_window(hwnd)
}

#[tauri::command]
async fn get_preview(hwnd: isize, max_w: u32) -> Result<String, String> {
    sys::window_preview(hwnd, max_w.clamp(80, 640))
}

#[tauri::command]
async fn launch(path: String, args: Option<String>) -> Result<(), String> {
    sys::shell_open(&path, args.as_deref().filter(|a| !a.is_empty()))
}

#[tauri::command]
fn activate(hwnd: isize) {
    sys::activate_window(hwnd);
}

#[tauri::command]
fn minimize(hwnd: isize) {
    sys::minimize_window(hwnd);
}

#[tauri::command]
fn maximize(hwnd: isize) {
    sys::maximize_window(hwnd);
}

#[tauri::command]
fn close_win(hwnd: isize) {
    sys::close_window(hwnd);
}

#[tauri::command]
fn reveal(path: String) {
    sys::show_in_folder(&path);
}

#[tauri::command]
async fn list_start_apps() -> Vec<Value> {
    sys::list_start_apps()
}

#[tauri::command]
async fn resolve_app(path: String) -> Value {
    let (target, args) = sys::resolve_link(&path);
    let stem = Path::new(&path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let exe = if target.to_lowercase().ends_with(".exe") {
        Path::new(&target)
            .file_name()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default()
    } else {
        String::new()
    };
    json!({ "name": stem, "path": target, "args": args, "exe": exe })
}

#[tauri::command]
fn recycle_info() -> Value {
    sys::recycle_info()
}

#[tauri::command]
fn recycle_open() -> Result<(), String> {
    sys::shell_open("shell:RecycleBinFolder", None)
}

#[tauri::command]
async fn recycle_empty() -> Result<(), String> {
    sys::empty_recycle()
}

#[tauri::command]
async fn trash_files(paths: Vec<String>) -> Result<(), String> {
    sys::trash_paths(&paths)
}

// ---- system controls

#[tauri::command]
async fn volume_get() -> Result<Value, String> {
    sys::get_volume()
}

#[tauri::command]
async fn volume_set(level: f32) -> Result<(), String> {
    sys::set_volume(level)
}

#[tauri::command]
async fn volume_mute(muted: bool) -> Result<(), String> {
    sys::set_mute(muted)
}

#[tauri::command]
async fn brightness_get() -> Option<u32> {
    sys::get_brightness()
}

#[tauri::command]
async fn brightness_set(value: u32) {
    sys::set_brightness(value)
}

#[tauri::command]
async fn radios_get() -> Result<Value, String> {
    sys::radios()
}

#[tauri::command]
async fn radio_set(kind: String, on: bool) -> Result<(), String> {
    sys::set_radio(&kind, on)
}

#[tauri::command]
async fn wifi_info() -> Value {
    sys::wifi_info()
}

#[tauri::command]
async fn media_info() -> Value {
    sys::media_info()
}

#[tauri::command]
async fn media_control(action: String) -> Result<(), String> {
    sys::media_control(&action)
}

#[tauri::command]
fn battery_info() -> Value {
    sys::battery()
}

#[tauri::command]
fn stats_subscribe(app: AppHandle, label: String) {
    st(&app).stats_clients.lock().unwrap().insert(label);
}

#[tauri::command]
fn stats_unsubscribe(app: AppHandle, label: String) {
    st(&app).stats_clients.lock().unwrap().remove(&label);
}

#[tauri::command]
async fn self_usage() -> Value {
    sys::self_usage()
}

#[tauri::command]
fn open_uri(uri: String) -> Result<(), String> {
    let ok = [
        "ms-settings:",
        "ms-screenclip:",
        "shell:",
        "https://",
        "http://",
    ]
    .iter()
    .any(|p| uri.starts_with(p));
    if !ok {
        return Err("uri scheme not allowed".into());
    }
    sys::shell_open(&uri, None)
}

#[tauri::command]
fn lock_pc() {
    sys::lock_workstation();
}

#[tauri::command]
fn windows_key() {
    sys::press_windows_key();
}

// ---- window plumbing

#[tauri::command]
fn hits_set(
    app: AppHandle,
    label: String,
    rects: Vec<[f64; 4]>,
    full: bool,
    pill: Option<[f64; 4]>,
) {
    wm::set_hits(&app, &label, rects, full, pill);
}

#[tauri::command]
fn geometry(app: AppHandle, label: String) -> Value {
    wm::monitor_geometry(&app, &label)
}

#[tauri::command]
fn open_settings(app: AppHandle, page: Option<String>) {
    wm::open_settings_page(&app, page.as_deref());
}

#[tauri::command]
fn run_action(app: AppHandle, action: String) {
    wm::run_action(&app, &action);
}

#[tauri::command]
fn widgets_edit(app: AppHandle, on: bool) {
    let _ = app.emit_to("widgets", "widgets-edit", on);
}

#[tauri::command]
fn test_toast(app: AppHandle, title: String, body: String) {
    wm::toast(&app, &title, &body, true);
}

#[tauri::command]
fn restore_windows_cmd(app: AppHandle) {
    std::thread::spawn(move || restore_windows(&app));
}

#[tauri::command]
fn exit_safe_mode(app: AppHandle) {
    guard::clear_crashes();
    st(&app).safe_mode.store(false, Ordering::Relaxed);
    let app2 = app.clone();
    std::thread::spawn(move || {
        wm::sync_windows(&app2);
        apply_customizations(&app2);
    });
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

// ================================================================ startup

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "settings", "Open Settings", true, None::<&str>)?;
    let cc = MenuItem::with_id(app, "cc", "Control Center", true, None::<&str>)?;
    let on = settings::get_bool(&current(app), "general.enabled", true);
    let toggle = MenuItem::with_id(
        app,
        "toggle",
        if on {
            "Disable Winglass"
        } else {
            "Enable Winglass"
        },
        true,
        None::<&str>,
    )?;
    let game = MenuItem::with_id(app, "game", "Toggle Gaming Mode", true, None::<&str>)?;
    let restore = MenuItem::with_id(
        app,
        "restore",
        "Restore original Windows desktop",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Winglass", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&open, &cc, &toggle, &game, &sep1, &restore, &sep2, &quit],
    )?;
    *st(app).tray_toggle.lock().unwrap() = Some(toggle);

    let mut b = TrayIconBuilder::with_id("winglass")
        .tooltip("Winglass")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "settings" => wm::open_settings(app),
            "cc" => wm::run_action(app, "controlCenter"),
            "toggle" => wm::run_action(app, "toggleEnabled"),
            "game" => wm::run_action(app, "toggleGameMode"),
            "restore" => {
                let a = app.clone();
                std::thread::spawn(move || restore_windows(&a));
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                wm::open_settings(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
}

fn run_app(args: Vec<String>) {
    let autostart = args.iter().any(|a| a == "--autostart");
    let recovered = args.iter().any(|a| a == "--recovered");

    // Log panics for diagnostics. Recovery is done by the guard process, which
    // is a separate process and therefore survives anything that happens here.
    std::panic::set_hook(Box::new(|info| {
        let _ = fs::write(
            settings::data_dir().join("last-panic.txt"),
            info.to_string(),
        );
    }));

    let (loaded, existed) = settings::load();

    let app = tauri::Builder::default()
        // Must be first: a second instance exits here, before touching the shell.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            wm::open_settings(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        wm::on_shortcut(app, shortcut.id());
                    }
                })
                .build(),
        )
        .manage(AppState {
            settings: Mutex::new(loaded),
            hits: Mutex::new(HashMap::new()),
            sync_lock: Mutex::new(()),
            gaming: AtomicBool::new(false),
            gaming_manual: Mutex::new(None),
            dock_hidden: AtomicBool::new(false),
            reserved: AtomicBool::new(false),
            shortcut_map: Mutex::new(HashMap::new()),
            shortcut_errors: Mutex::new(Vec::new()),
            last_mode: Mutex::new(String::new()),
            windows_cache: Mutex::new(Vec::new()),
            stats: Mutex::new(None),
            stats_clients: Mutex::new(HashSet::new()),
            icon_cache: Mutex::new(HashMap::new()),
            dirty: AtomicBool::new(false),
            safe_mode: AtomicBool::new(false),
            started_ms: AtomicU64::new(wm::now_ms()),
            tray_toggle: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            get_defaults,
            set_setting,
            patch_settings,
            reset_settings,
            get_runtime,
            list_presets,
            apply_preset,
            user_preset_save,
            user_preset_apply,
            user_preset_delete,
            export_theme,
            import_theme,
            export_all,
            import_all,
            profile_save,
            profile_apply,
            profile_delete,
            list_windows,
            get_icon,
            get_window_icon,
            get_preview,
            launch,
            activate,
            minimize,
            maximize,
            close_win,
            reveal,
            list_start_apps,
            resolve_app,
            recycle_info,
            recycle_open,
            recycle_empty,
            trash_files,
            volume_get,
            volume_set,
            volume_mute,
            brightness_get,
            brightness_set,
            radios_get,
            radio_set,
            wifi_info,
            media_info,
            media_control,
            battery_info,
            stats_subscribe,
            stats_unsubscribe,
            self_usage,
            open_uri,
            lock_pc,
            windows_key,
            hits_set,
            geometry,
            open_settings,
            run_action,
            widgets_edit,
            test_toast,
            restore_windows_cmd,
            exit_safe_mode,
            quit_app,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            // 1. Repair anything a previous crashed session left behind, THEN snapshot
            //    the clean state. Then start the independent guard process.
            shell::begin_session();
            guard::spawn_guard();

            // 2. Safe mode: too many recent crashes -> start without touching the shell.
            let s = current(&handle);
            let limit = settings::get_f64(&s, "startup.safeModeAfterCrashes", 3.0) as usize;
            if guard::recent_crashes(600) >= limit.max(1) {
                st(&handle).safe_mode.store(true, Ordering::Relaxed);
            }

            // "Start with Windows" lives in the registry (the installer's question and Settings both
            // use it), so the registry is the truth that the Settings switch has to show.
            let registered = autostart_enabled();
            if registered != settings::get_bool(&s, "startup.launchAtLogin", false) {
                update_setting(&handle, "startup.launchAtLogin", json!(registered));
            }
            let s = current(&handle);

            let _ = build_tray(&handle);
            wm::register_shortcuts(&handle);
            wm::start_hit_thread(handle.clone());
            wm::start_ticker(handle.clone());

            // 3. Start the overlays (optionally delayed after Windows login).
            let h2 = handle.clone();
            std::thread::spawn(move || {
                let delay = settings::get_f64(&current(&h2), "startup.delaySec", 0.0);
                if autostart && delay > 0.0 {
                    std::thread::sleep(std::time::Duration::from_secs_f64(delay.min(120.0)));
                }
                wm::sync_windows(&h2);
                apply_customizations(&h2);
            });

            // 4. Open Settings on manual start, first run, disabled state or safe mode.
            let disabled = !settings::get_bool(&s, "general.enabled", true);
            let safe = st(&handle).safe_mode.load(Ordering::Relaxed);
            if (!autostart && !recovered)
                || !existed
                || disabled
                || safe
                || settings::get_bool(&s, "general.openSettingsOnLaunch", false)
            {
                wm::open_settings(&handle);
            }
            if !existed {
                settings::save(&s);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Winglass");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            // Tray-resident app: closing the last window must not quit.
            if code.is_none() {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => {
            // Graceful quit: restore the Windows shell and flush settings.
            settings::save(&current(app));
            shell::restore_all();
        }
        _ => {}
    });
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--guard") {
        let pid = args
            .get(i + 1)
            .and_then(|p| p.parse::<u32>().ok())
            .unwrap_or(0);
        guard::run(pid);
    }
    if args.iter().any(|a| a == "--restore") {
        // Installer / uninstaller and manual emergency exit: stop a running Winglass first (else it
        // would hide the taskbar again within a second), then restore from the saved snapshot.
        guard::stop_running_instances();
        shell::restore_all();
        return;
    }
    run_app(args);
}
