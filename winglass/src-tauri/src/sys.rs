//! System queries and actions: window list, icons, previews, audio, radios,
//! media session, battery, CPU/RAM/GPU/network stats, recycle bin, launching.

use crate::shell::wide;
use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::c_void,
    fs,
    mem::size_of,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::Instant,
};
use sysinfo::{Networks, Pid, System};
use windows::{
    core::{w, Interface, PCWSTR, PWSTR},
    Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState},
    Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as SessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlayStatus,
    },
    Storage::Streams::DataReader,
    Win32::{
        Foundation::{CloseHandle, BOOL, HWND, LPARAM, RECT, SIZE, WPARAM},
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
            Gdi::*,
        },
        Media::Audio::{
            eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator,
            MMDeviceEnumerator,
        },
        Storage::{
            FileSystem::WIN32_FIND_DATAW,
            Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
        },
        System::{
            Com::*,
            Performance::*,
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            Threading::*,
            WinRT::{RoInitialize, RO_INIT_MULTITHREADED},
        },
        UI::{Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::*},
    },
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Title of the Settings window. It is also how the dock recognises Winglass' own app window.
pub const SETTINGS_TITLE: &str = "Winglass Settings";

// ----------------------------------------------------------------- helpers

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn data_url_png(bytes: &[u8]) -> String {
    format!("data:image/png;base64,{}", b64(bytes))
}

fn encode_png(w: u32, h: u32, rgba: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        if let Ok(mut wr) = enc.write_header() {
            let _ = wr.write_image_data(rgba);
        }
    }
    out
}

fn init_com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn init_winrt() {
    unsafe {
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
    }
}

fn hwnd_of(v: isize) -> HWND {
    HWND(v as *mut c_void)
}

fn ps(script: &str) -> Option<String> {
    let out = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

// ----------------------------------------------------------------- bitmaps

unsafe fn hbitmap_to_rgba(hbm: HBITMAP) -> Result<(u32, u32, Vec<u8>), String> {
    let mut bm = BITMAP::default();
    if GetObjectW(
        hbm,
        size_of::<BITMAP>() as i32,
        Some(&mut bm as *mut _ as *mut c_void),
    ) == 0
    {
        return Err("GetObject failed".into());
    }
    let (w, h) = (bm.bmWidth, bm.bmHeight);
    if w <= 0 || h <= 0 {
        return Err("empty bitmap".into());
    }
    let mut bi = BITMAPINFO::default();
    bi.bmiHeader = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w,
        biHeight: -h,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };
    let mut buf = vec![0u8; (w * h * 4) as usize];
    let hdc = GetDC(None);
    let lines = GetDIBits(
        hdc,
        hbm,
        0,
        h as u32,
        Some(buf.as_mut_ptr() as *mut c_void),
        &mut bi,
        DIB_RGB_COLORS,
    );
    ReleaseDC(None, hdc);
    if lines == 0 {
        return Err("GetDIBits failed".into());
    }
    for px in buf.chunks_exact_mut(4) {
        px.swap(0, 2); // BGRA -> RGBA
    }
    Ok((w as u32, h as u32, buf))
}

fn fix_alpha(buf: &mut [u8], force_opaque: bool) {
    if force_opaque || buf.chunks_exact(4).all(|p| p[3] == 0) {
        for p in buf.chunks_exact_mut(4) {
            p[3] = 255;
        }
    }
}

fn box_downscale(w: u32, h: u32, src: &[u8], max_w: u32) -> (u32, u32, Vec<u8>) {
    if w <= max_w {
        return (w, h, src.to_vec());
    }
    let nw = max_w;
    let nh = ((h as f64) * (nw as f64) / (w as f64)).max(1.0) as u32;
    let mut out = vec![0u8; (nw * nh * 4) as usize];
    for y in 0..nh {
        let sy0 = (y as u64 * h as u64 / nh as u64) as u32;
        let sy1 = (((y + 1) as u64 * h as u64 / nh as u64) as u32)
            .max(sy0 + 1)
            .min(h);
        for x in 0..nw {
            let sx0 = (x as u64 * w as u64 / nw as u64) as u32;
            let sx1 = (((x + 1) as u64 * w as u64 / nw as u64) as u32)
                .max(sx0 + 1)
                .min(w);
            let mut acc = [0u32; 4];
            let mut n = 0u32;
            for sy in sy0..sy1 {
                for sx in sx0..sx1 {
                    let i = ((sy * w + sx) * 4) as usize;
                    for c in 0..4 {
                        acc[c] += src[i + c] as u32;
                    }
                    n += 1;
                }
            }
            let o = ((y * nw + x) * 4) as usize;
            for c in 0..4 {
                out[o + c] = (acc[c] / n.max(1)) as u8;
            }
        }
    }
    (nw, nh, out)
}

// -------------------------------------------------------------- window list

#[derive(Serialize, Clone)]
pub struct WinInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub title: String,
    pub exe: String,
    pub minimized: bool,
    pub foreground: bool,
    pub badge: u32,
    pub rect: [i32; 4],
}

static EXE_CACHE: Mutex<Option<HashMap<u32, String>>> = Mutex::new(None);

pub fn exe_of_pid(pid: u32) -> String {
    {
        let mut g = EXE_CACHE.lock().unwrap();
        let m = g.get_or_insert_with(HashMap::new);
        if let Some(s) = m.get(&pid) {
            return s.clone();
        }
        if m.len() > 600 {
            m.clear();
        }
    }
    let mut out = String::new();
    unsafe {
        if let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut buf = [0u16; 520];
            let mut len = buf.len() as u32;
            if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
                .is_ok()
            {
                out = String::from_utf16_lossy(&buf[..len as usize]);
            }
            let _ = CloseHandle(h);
        }
    }
    if !out.is_empty() {
        let mut g = EXE_CACHE.lock().unwrap();
        g.get_or_insert_with(HashMap::new).insert(pid, out.clone());
    }
    out
}

unsafe extern "system" fn find_core_window(h: HWND, lp: LPARAM) -> BOOL {
    let mut buf = [0u16; 64];
    let n = GetClassNameW(h, &mut buf);
    if n > 0 && String::from_utf16_lossy(&buf[..n as usize]) == "Windows.UI.Core.CoreWindow" {
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        *(lp.0 as *mut u32) = pid;
        return BOOL(0);
    }
    BOOL(1)
}

fn class_of(h: HWND) -> String {
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(h, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn badge_of(title: &str) -> u32 {
    let t = title.trim();
    // "(3) Inbox"
    if let Some(rest) = t.strip_prefix('(') {
        if let Some(end) = rest.find(')') {
            if let Ok(n) = rest[..end].trim().parse::<u32>() {
                return n.min(999);
            }
        }
    }
    // "Inbox (12)" / "Inbox - (12)"
    if t.ends_with(')') {
        if let Some(start) = t.rfind('(') {
            if let Ok(n) = t[start + 1..t.len() - 1].trim().parse::<u32>() {
                return n.min(999);
            }
        }
    }
    0
}

struct EnumCtx {
    list: Vec<WinInfo>,
    own_pid: u32,
    fg: HWND,
}

unsafe extern "system" fn enum_cb(h: HWND, lp: LPARAM) -> BOOL {
    let ctx = &mut *(lp.0 as *mut EnumCtx);
    if !IsWindowVisible(h).as_bool() {
        return BOOL(1);
    }
    let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
    if ex & WS_EX_TOOLWINDOW.0 != 0 && ex & WS_EX_APPWINDOW.0 == 0 {
        return BOOL(1);
    }
    let owner = GetWindow(h, GW_OWNER).unwrap_or_default();
    if !owner.0.is_null() && ex & WS_EX_APPWINDOW.0 == 0 {
        return BOOL(1);
    }
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(
        h,
        DWMWA_CLOAKED,
        &mut cloaked as *mut _ as *mut c_void,
        size_of::<u32>() as u32,
    );
    if cloaked != 0 {
        return BOOL(1);
    }
    let mut tbuf = [0u16; 512];
    let tn = GetWindowTextW(h, &mut tbuf);
    if tn <= 0 {
        return BOOL(1);
    }
    let title = String::from_utf16_lossy(&tbuf[..tn as usize]);
    let class = class_of(h);
    if matches!(
        class.as_str(),
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Windows.UI.Core.CoreWindow"
    ) {
        return BOOL(1);
    }
    let mut pid = 0u32;
    GetWindowThreadProcessId(h, Some(&mut pid));
    // Winglass' own overlay windows never belong in the dock, but the Settings window is a real
    // app window: it shows up like any other running app, with the Winglass icon.
    if pid == ctx.own_pid && title != SETTINGS_TITLE {
        return BOOL(1);
    }
    let mut exe = exe_of_pid(pid);
    if exe.to_lowercase().ends_with("applicationframehost.exe") {
        let mut real = 0u32;
        let _ = EnumChildWindows(
            h,
            Some(find_core_window),
            LPARAM(&mut real as *mut _ as isize),
        );
        if real != 0 && real != pid {
            let e = exe_of_pid(real);
            if !e.is_empty() {
                exe = e;
            }
        }
    }
    let mut r = RECT::default();
    let _ = GetWindowRect(h, &mut r);
    ctx.list.push(WinInfo {
        hwnd: h.0 as isize,
        pid,
        badge: badge_of(&title),
        title,
        exe,
        minimized: IsIconic(h).as_bool(),
        foreground: h == ctx.fg,
        rect: [r.left, r.top, r.right, r.bottom],
    });
    BOOL(1)
}

pub fn list_windows() -> Vec<WinInfo> {
    let mut ctx = EnumCtx {
        list: Vec::new(),
        own_pid: std::process::id(),
        fg: unsafe { GetForegroundWindow() },
    };
    unsafe {
        let _ = EnumWindows(Some(enum_cb), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.list
}

pub fn windows_signature(list: &[WinInfo]) -> String {
    let mut s = String::new();
    for w in list {
        s.push_str(&format!(
            "{}|{}|{}|{}|{};",
            w.hwnd, w.title, w.minimized, w.foreground, w.exe
        ));
    }
    s
}

pub fn foreground_info() -> Option<(String, String)> {
    unsafe {
        let h = GetForegroundWindow();
        if h.0.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        let mut t = [0u16; 256];
        let n = GetWindowTextW(h, &mut t);
        Some((
            exe_of_pid(pid),
            String::from_utf16_lossy(&t[..n.max(0) as usize]),
        ))
    }
}

/// True when the foreground window covers its whole monitor (games, fullscreen video).
pub fn foreground_is_fullscreen() -> bool {
    unsafe {
        let h = GetForegroundWindow();
        if h.0.is_null() {
            return false;
        }
        let class = class_of(h);
        if matches!(
            class.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == std::process::id() {
            return false;
        }
        let mut r = RECT::default();
        if GetWindowRect(h, &mut r).is_err() {
            return false;
        }
        let mon = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return false;
        }
        let m = mi.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }
}

pub fn user_in_fullscreen_or_busy() -> bool {
    unsafe {
        match SHQueryUserNotificationState() {
            Ok(s) => {
                s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE
            }
            Err(_) => false,
        }
    }
}

// ----------------------------------------------------------------- icons

unsafe fn icon_from_shell(path: &str, size: i32) -> Result<String, String> {
    init_com();
    let wp = wide(path);
    let factory: IShellItemImageFactory =
        SHCreateItemFromParsingName(PCWSTR(wp.as_ptr()), None).map_err(|e| e.to_string())?;
    let hbm = factory
        .GetImage(
            SIZE { cx: size, cy: size },
            SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
        )
        .map_err(|e| e.to_string())?;
    let r = hbitmap_to_rgba(hbm);
    let _ = DeleteObject(hbm);
    let (w, h, mut rgba) = r?;
    fix_alpha(&mut rgba, false);
    Ok(data_url_png(&encode_png(w, h, &rgba)))
}

pub fn icon_for_path(path: &str) -> Result<String, String> {
    if path.is_empty() {
        return Err("empty path".into());
    }
    unsafe { icon_from_shell(path, 128) }
}

pub fn icon_for_window(hwnd: isize) -> Result<String, String> {
    unsafe {
        let h = hwnd_of(hwnd);
        let mut res = 0usize;
        let _ = SendMessageTimeoutW(
            h,
            WM_GETICON,
            WPARAM(ICON_BIG as usize),
            LPARAM(0),
            SMTO_ABORTIFHUNG,
            120,
            Some(&mut res),
        );
        let mut hicon = HICON(res as *mut c_void);
        if hicon.0.is_null() {
            hicon = HICON(GetClassLongPtrW(h, GCLP_HICON) as *mut c_void);
        }
        if hicon.0.is_null() {
            return Err("no window icon".into());
        }
        let mut ii = ICONINFO::default();
        GetIconInfo(hicon, &mut ii).map_err(|e| e.to_string())?;
        let r = hbitmap_to_rgba(ii.hbmColor);
        let _ = DeleteObject(ii.hbmColor);
        let _ = DeleteObject(ii.hbmMask);
        let (w, hh, mut rgba) = r?;
        fix_alpha(&mut rgba, false);
        Ok(data_url_png(&encode_png(w, hh, &rgba)))
    }
}

// --------------------------------------------------------------- previews

pub fn window_preview(hwnd: isize, max_w: u32) -> Result<String, String> {
    unsafe {
        let h = hwnd_of(hwnd);
        if IsIconic(h).as_bool() {
            return Err("minimized".into());
        }
        let mut r = RECT::default();
        GetWindowRect(h, &mut r).map_err(|e| e.to_string())?;
        let (w, ht) = (r.right - r.left, r.bottom - r.top);
        if w <= 0 || ht <= 0 {
            return Err("empty window".into());
        }
        let hdc = GetDC(None);
        let mem = CreateCompatibleDC(hdc);
        let bmp = CreateCompatibleBitmap(hdc, w, ht);
        let old = SelectObject(mem, bmp);
        let ok = PrintWindow(h, mem, PRINT_WINDOW_FLAGS(2)).as_bool(); // PW_RENDERFULLCONTENT
        SelectObject(mem, old);
        let res = if ok {
            hbitmap_to_rgba(bmp)
        } else {
            Err("PrintWindow failed".into())
        };
        let _ = DeleteObject(bmp);
        let _ = DeleteDC(mem);
        ReleaseDC(None, hdc);
        let (bw, bh, mut rgba) = res?;
        fix_alpha(&mut rgba, true);
        let (nw, nh, small) = box_downscale(bw, bh, &rgba, max_w);
        Ok(data_url_png(&encode_png(nw, nh, &small)))
    }
}

// --------------------------------------------------------- window actions

pub fn activate_window(hwnd: isize) {
    unsafe {
        let h = hwnd_of(hwnd);
        if IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        let _ = AllowSetForegroundWindow(ASFW_ANY);
        let _ = BringWindowToTop(h);
        let _ = SetForegroundWindow(h);
    }
}

pub fn minimize_window(hwnd: isize) {
    unsafe {
        let _ = ShowWindow(hwnd_of(hwnd), SW_MINIMIZE);
    }
}

pub fn close_window(hwnd: isize) {
    unsafe {
        let _ = PostMessageW(hwnd_of(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
    }
}

pub fn shell_open(target: &str, args: Option<&str>) -> Result<(), String> {
    let t = wide(target);
    let a = args.map(wide);
    unsafe {
        let r = ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(t.as_ptr()),
            a.as_ref()
                .map(|v| PCWSTR(v.as_ptr()))
                .unwrap_or(PCWSTR::null()),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        if r.0 as isize > 32 {
            Ok(())
        } else {
            Err(format!("could not open {target} (code {})", r.0 as isize))
        }
    }
}

pub fn show_in_folder(path: &str) {
    let _ = Command::new("explorer.exe")
        .arg(format!("/select,{path}"))
        .spawn();
}

pub fn press_windows_key() {
    unsafe {
        keybd_event(VK_LWIN.0 as u8, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(VK_LWIN.0 as u8, 0, KEYEVENTF_KEYUP, 0);
    }
}

pub fn lock_workstation() {
    let _ = Command::new("rundll32.exe")
        .args(["user32.dll,LockWorkStation"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

// ----------------------------------------------------------- start menu

fn walk_lnk(dir: &Path, out: &mut Vec<(String, PathBuf)>, depth: u32) {
    if depth > 4 {
        return;
    }
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk_lnk(&p, out, depth + 1);
            } else if p
                .extension()
                .map(|x| x.eq_ignore_ascii_case("lnk"))
                .unwrap_or(false)
            {
                let name = p
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                let low = name.to_lowercase();
                if low.contains("uninstall") || low.contains("readme") || low.contains("help") {
                    continue;
                }
                out.push((name, p));
            }
        }
    }
}

pub fn list_start_apps() -> Vec<Value> {
    let mut found = Vec::new();
    if let Ok(pd) = std::env::var("ProgramData") {
        walk_lnk(
            Path::new(&pd)
                .join("Microsoft\\Windows\\Start Menu\\Programs")
                .as_path(),
            &mut found,
            0,
        );
    }
    if let Ok(ad) = std::env::var("APPDATA") {
        walk_lnk(
            Path::new(&ad)
                .join("Microsoft\\Windows\\Start Menu\\Programs")
                .as_path(),
            &mut found,
            0,
        );
    }
    if let Some(txt) = ps("Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress") {
        let v: Value = serde_json::from_str(&txt).unwrap_or(Value::Null);
        let arr = match v {
            Value::Array(a) => a,
            Value::Object(_) => vec![v],
            _ => vec![],
        };
        for it in arr {
            let name = it["Name"].as_str().unwrap_or("").to_string();
            let id = it["AppID"].as_str().unwrap_or("").to_string();
            if !name.is_empty() && id.contains('!') {
                found.push((name, PathBuf::from(format!("shell:AppsFolder\\{id}"))));
            }
        }
    }
    found.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    found.dedup_by(|a, b| a.0.eq_ignore_ascii_case(&b.0));
    found
        .into_iter()
        .map(|(n, p)| json!({ "name": n, "path": p.to_string_lossy() }))
        .collect()
}

/// Resolve a .lnk to (target exe, arguments). Non-.lnk paths pass through.
pub fn resolve_link(path: &str) -> (String, String) {
    if !path.to_lowercase().ends_with(".lnk") {
        return (path.to_string(), String::new());
    }
    init_com();
    unsafe {
        let link: Result<IShellLinkW, _> = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER);
        if let Ok(link) = link {
            if let Ok(pf) = link.cast::<IPersistFile>() {
                let wp = wide(path);
                if pf.Load(PCWSTR(wp.as_ptr()), STGM_READ).is_ok() {
                    let mut buf = [0u16; 520];
                    let mut fd = WIN32_FIND_DATAW::default();
                    let mut target = String::new();
                    if link.GetPath(&mut buf, &mut fd, 0).is_ok() {
                        let n = buf.iter().position(|&c| c == 0).unwrap_or(0);
                        target = String::from_utf16_lossy(&buf[..n]);
                    }
                    let mut abuf = [0u16; 1024];
                    let mut args = String::new();
                    if link.GetArguments(&mut abuf).is_ok() {
                        let n = abuf.iter().position(|&c| c == 0).unwrap_or(0);
                        args = String::from_utf16_lossy(&abuf[..n]);
                    }
                    if !target.is_empty() {
                        return (target, args);
                    }
                }
            }
        }
    }
    (path.to_string(), String::new())
}

// ------------------------------------------------------------ recycle bin

pub fn recycle_info() -> Value {
    unsafe {
        let mut info = SHQUERYRBINFO {
            cbSize: size_of::<SHQUERYRBINFO>() as u32,
            ..Default::default()
        };
        if SHQueryRecycleBinW(PCWSTR::null(), &mut info).is_ok() {
            return json!({ "items": info.i64NumItems, "bytes": info.i64Size });
        }
    }
    json!({ "items": 0, "bytes": 0 })
}

pub fn empty_recycle() -> Result<(), String> {
    unsafe {
        SHEmptyRecycleBinW(HWND::default(), PCWSTR::null(), SHERB_NOCONFIRMATION)
            .map_err(|e| e.to_string())
    }
}

// ---------------------------------------------------------------- audio

fn endpoint() -> Result<IAudioEndpointVolume, String> {
    init_com();
    unsafe {
        let en: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let dev = en
            .GetDefaultAudioEndpoint(eRender, eMultimedia)
            .map_err(|e| e.to_string())?;
        dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())
    }
}

pub fn get_volume() -> Result<Value, String> {
    let v = endpoint()?;
    unsafe {
        Ok(json!({
            "level": v.GetMasterVolumeLevelScalar().map_err(|e| e.to_string())?,
            "muted": v.GetMute().map_err(|e| e.to_string())?.as_bool(),
        }))
    }
}

pub fn set_volume(level: f32) -> Result<(), String> {
    let v = endpoint()?;
    unsafe {
        v.SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null())
            .map_err(|e| e.to_string())
    }
}

pub fn set_mute(m: bool) -> Result<(), String> {
    let v = endpoint()?;
    unsafe {
        v.SetMute(BOOL(m as i32), std::ptr::null())
            .map_err(|e| e.to_string())
    }
}

// ------------------------------------------------------------ brightness

pub fn get_brightness() -> Option<u32> {
    ps("(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1).CurrentBrightness")
        .and_then(|s| s.trim().parse().ok())
}

pub fn set_brightness(v: u32) {
    let v = v.min(100);
    let _ = ps(&format!(
        "(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods).WmiSetBrightness(1,{v})"
    ));
}

// ---------------------------------------------------------------- radios

pub fn radios() -> Result<Value, String> {
    init_winrt();
    let status = Radio::RequestAccessAsync()
        .and_then(|o| o.get())
        .map_err(|e| e.to_string())?;
    if status != RadioAccessStatus::Allowed {
        return Err("radio access denied".into());
    }
    let list = Radio::GetRadiosAsync()
        .and_then(|o| o.get())
        .map_err(|e| e.to_string())?;
    let (mut wifi, mut bt): (Option<bool>, Option<bool>) = (None, None);
    for r in list {
        let on = r.State().map(|s| s == RadioState::On).unwrap_or(false);
        match r.Kind() {
            Ok(RadioKind::WiFi) => wifi = Some(on),
            Ok(RadioKind::Bluetooth) => bt = Some(on),
            _ => {}
        }
    }
    Ok(json!({ "wifi": wifi, "bluetooth": bt }))
}

pub fn set_radio(kind: &str, on: bool) -> Result<(), String> {
    init_winrt();
    let want = if kind == "bluetooth" {
        RadioKind::Bluetooth
    } else {
        RadioKind::WiFi
    };
    let list = Radio::GetRadiosAsync()
        .and_then(|o| o.get())
        .map_err(|e| e.to_string())?;
    for r in list {
        if r.Kind().map(|k| k == want).unwrap_or(false) {
            let st = if on { RadioState::On } else { RadioState::Off };
            r.SetStateAsync(st)
                .and_then(|o| o.get())
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn wifi_info() -> Value {
    let out = Command::new("netsh")
        .args(["wlan", "show", "interfaces"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let mut ssid = String::new();
    let mut signal: Option<u32> = None;
    if let Ok(o) = out {
        let txt = String::from_utf8_lossy(&o.stdout).to_string();
        for line in txt.lines() {
            let l = line.trim();
            if let Some((k, v)) = l.split_once(':') {
                let k = k.trim();
                let v = v.trim();
                if k.eq_ignore_ascii_case("SSID") && ssid.is_empty() {
                    ssid = v.to_string();
                } else if signal.is_none() && v.ends_with('%') {
                    signal = v.trim_end_matches('%').trim().parse().ok();
                }
            }
        }
    }
    json!({ "ssid": ssid, "signal": signal, "connected": !ssid.is_empty() })
}

// ---------------------------------------------------------------- media

pub fn media_info() -> Value {
    init_winrt();
    let run = || -> windows::core::Result<Value> {
        let mgr = SessionManager::RequestAsync()?.get()?;
        let sess = match mgr.GetCurrentSession() {
            Ok(s) => s,
            Err(_) => return Ok(json!({ "active": false })),
        };
        let props = sess.TryGetMediaPropertiesAsync()?.get()?;
        let playing = sess.GetPlaybackInfo()?.PlaybackStatus()? == PlayStatus::Playing;
        let mut art = Value::Null;
        if let Ok(th) = props.Thumbnail() {
            if let Ok(stream) = th.OpenReadAsync().and_then(|o| o.get()) {
                let size = stream.Size().unwrap_or(0);
                if size > 0 && size < 3_000_000 {
                    if let Ok(reader) = DataReader::CreateDataReader(&stream) {
                        if reader.LoadAsync(size as u32).and_then(|o| o.get()).is_ok() {
                            let mut buf = vec![0u8; size as usize];
                            if reader.ReadBytes(&mut buf).is_ok() {
                                let mime = if buf.starts_with(&[0x89, b'P']) {
                                    "image/png"
                                } else {
                                    "image/jpeg"
                                };
                                art = Value::String(format!("data:{mime};base64,{}", b64(&buf)));
                            }
                        }
                    }
                }
            }
        }
        Ok(json!({
            "active": true,
            "title": props.Title()?.to_string(),
            "artist": props.Artist()?.to_string(),
            "album": props.AlbumTitle()?.to_string(),
            "playing": playing,
            "art": art,
            "app": sess.SourceAppUserModelId()?.to_string(),
        }))
    };
    run().unwrap_or(json!({ "active": false }))
}

pub fn media_control(action: &str) -> Result<(), String> {
    init_winrt();
    let mgr = SessionManager::RequestAsync()
        .and_then(|o| o.get())
        .map_err(|e| e.to_string())?;
    let sess = mgr.GetCurrentSession().map_err(|e| e.to_string())?;
    match action {
        "toggle" => sess
            .TryTogglePlayPauseAsync()
            .and_then(|o| o.get())
            .map(|_| ()),
        "next" => sess.TrySkipNextAsync().and_then(|o| o.get()).map(|_| ()),
        "prev" => sess
            .TrySkipPreviousAsync()
            .and_then(|o| o.get())
            .map(|_| ()),
        _ => Ok(()),
    }
    .map_err(|e| e.to_string())
}

// -------------------------------------------------------------- battery

pub fn battery() -> Value {
    unsafe {
        let mut s = SYSTEM_POWER_STATUS::default();
        if GetSystemPowerStatus(&mut s).is_ok() {
            let has = s.BatteryFlag != 128 && s.BatteryFlag != 255;
            let pct = if s.BatteryLifePercent == 255 {
                Value::Null
            } else {
                json!(s.BatteryLifePercent)
            };
            let mins = if s.BatteryLifeTime == u32::MAX {
                Value::Null
            } else {
                json!(s.BatteryLifeTime / 60)
            };
            return json!({
                "has": has,
                "percent": pct,
                "charging": s.BatteryFlag & 8 != 0,
                "plugged": s.ACLineStatus == 1,
                "minutes": mins,
            });
        }
    }
    json!({ "has": false, "percent": null, "charging": false, "plugged": true, "minutes": null })
}

pub fn on_battery_power() -> bool {
    let b = battery();
    b["has"].as_bool().unwrap_or(false) && !b["plugged"].as_bool().unwrap_or(true)
}

// ---------------------------------------------------------------- stats

struct Gpu {
    query: isize,
    counter: isize,
}

pub struct Stats {
    sys: System,
    nets: Networks,
    last_net: (u64, u64, Instant),
    gpu: Option<Gpu>,
}

fn open_gpu() -> Option<Gpu> {
    unsafe {
        let mut q: isize = 0;
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut q) != 0 {
            return None;
        }
        let mut c: isize = 0;
        let path = wide("\\GPU Engine(*)\\Utilization Percentage");
        if PdhAddEnglishCounterW(q, PCWSTR(path.as_ptr()), 0, &mut c) != 0 {
            let _ = PdhCloseQuery(q);
            return None;
        }
        let _ = PdhCollectQueryData(q);
        Some(Gpu {
            query: q,
            counter: c,
        })
    }
}

impl Gpu {
    fn read(&mut self) -> Option<f32> {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let mut size = 0u32;
            let mut count = 0u32;
            // First call reports the required buffer size (PDH_MORE_DATA).
            let _ = PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                None,
            );
            if size == 0 {
                return None;
            }
            let mut buf = vec![0u8; size as usize];
            let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            if PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                Some(items),
            ) != 0
            {
                return None;
            }
            // Sum utilization per engine type (3D, Copy, VideoDecode, ...) and take the max,
            // which is how Task Manager presents overall GPU load.
            let mut per: HashMap<String, f64> = HashMap::new();
            for i in 0..count as usize {
                let it = &*items.add(i);
                let name = it.szName.to_string().unwrap_or_default();
                let ty = name.split("engtype_").nth(1).unwrap_or("x").to_string();
                *per.entry(ty).or_insert(0.0) += it.FmtValue.Anonymous.doubleValue;
            }
            per.values()
                .cloned()
                .fold(None, |a: Option<f64>, v| Some(a.map_or(v, |x| x.max(v))))
                .map(|v| v.min(100.0) as f32)
        }
    }
}

impl Stats {
    pub fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let nets = Networks::new_with_refreshed_list();
        let (rx, tx) = net_totals(&nets);
        Stats {
            sys,
            nets,
            last_net: (rx, tx, Instant::now()),
            gpu: open_gpu(),
        }
    }

    pub fn sample(&mut self) -> Value {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        self.nets.refresh();
        let (rx, tx) = net_totals(&self.nets);
        let dt = self.last_net.2.elapsed().as_secs_f64().max(0.05);
        let down = rx.saturating_sub(self.last_net.0) as f64 / dt;
        let up = tx.saturating_sub(self.last_net.1) as f64 / dt;
        self.last_net = (rx, tx, Instant::now());
        let gpu = self.gpu.as_mut().and_then(|g| g.read());
        json!({
            "cpu": self.sys.global_cpu_usage(),
            "ramUsed": self.sys.used_memory(),
            "ramTotal": self.sys.total_memory(),
            "gpu": gpu,
            "netDown": down,
            "netUp": up,
            "battery": battery(),
            "uptime": System::uptime(),
        })
    }
}

fn net_totals(n: &Networks) -> (u64, u64) {
    let mut rx = 0;
    let mut tx = 0;
    for (_, d) in n.iter() {
        rx += d.total_received();
        tx += d.total_transmitted();
    }
    (rx, tx)
}

/// Memory/CPU of Winglass itself, including its WebView2 child processes.
pub fn self_usage() -> Value {
    let mut sys = System::new();
    // refresh_all() has the same signature in every sysinfo release, unlike refresh_processes().
    sys.refresh_all();
    std::thread::sleep(std::time::Duration::from_millis(250));
    sys.refresh_all();
    let me = Pid::from_u32(std::process::id());
    let mut family = vec![me];
    loop {
        let before = family.len();
        for (pid, p) in sys.processes() {
            if let Some(par) = p.parent() {
                if family.contains(&par) && !family.contains(pid) {
                    family.push(*pid);
                }
            }
        }
        if family.len() == before {
            break;
        }
    }
    let mut mem = 0u64;
    let mut cpu = 0f32;
    for pid in &family {
        if let Some(p) = sys.process(*pid) {
            mem += p.memory();
            cpu += p.cpu_usage();
        }
    }
    json!({ "memoryBytes": mem, "cpuPercent": cpu, "processes": family.len() })
}

// ------------------------------------------------------- extra window helpers

pub fn maximize_window(hwnd: isize) {
    unsafe {
        let h = hwnd_of(hwnd);
        let _ = ShowWindow(
            h,
            if IsZoomed(h).as_bool() {
                SW_RESTORE
            } else {
                SW_MAXIMIZE
            },
        );
    }
}

/// True when the foreground window is maximized / covers the work area of its monitor.
pub fn foreground_is_covering() -> bool {
    unsafe {
        let h = GetForegroundWindow();
        if h.0.is_null() || IsIconic(h).as_bool() {
            return false;
        }
        if matches!(
            class_of(h).as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == std::process::id() {
            return false;
        }
        let mut r = RECT::default();
        if GetWindowRect(h, &mut r).is_err() {
            return false;
        }
        let mon = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return false;
        }
        let m = mi.rcWork;
        r.left <= m.left + 8
            && r.top <= m.top + 8
            && r.right >= m.right - 8
            && r.bottom >= m.bottom - 8
    }
}

/// Send files/folders to the Recycle Bin (via the .NET FileSystem API, no custom FFI structs).
pub fn trash_paths(paths: &[String]) -> Result<(), String> {
    for p in paths {
        let esc = p.replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName Microsoft.VisualBasic; $p='{esc}'; \
             if (Test-Path -LiteralPath $p -PathType Container) {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p,'OnlyErrorDialogs','SendToRecycleBin') }} \
             else {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p,'OnlyErrorDialogs','SendToRecycleBin') }}"
        );
        if ps(&script).is_none() {
            return Err("could not run PowerShell".into());
        }
    }
    Ok(())
}
