//! The guard: a tiny separate process (same exe, `--guard <pid>`) that does NOT
//! load any UI. It owns the emergency hotkey CTRL+SHIFT+ALT+R and watches the
//! main process. Because it is independent, the hotkey and crash recovery keep
//! working even if the main app is frozen or has crashed.

use crate::{settings, shell};
use serde_json::{json, Value};
use std::{
    fs,
    os::windows::process::CommandExt,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{CloseHandle, HANDLE, STILL_ACTIVE, WAIT_OBJECT_0},
        System::Threading::*,
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn guard_file() -> std::path::PathBuf {
    settings::data_dir().join("guard.json")
}

fn crash_file() -> std::path::PathBuf {
    settings::data_dir().join("crashes.json")
}

pub fn spawn_guard() -> bool {
    let exe = match std::env::current_exe() {
        Ok(e) => e,
        Err(_) => return false,
    };
    let pid = std::process::id().to_string();
    let first = Command::new(&exe)
        .args(["--guard", &pid])
        .creation_flags(CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB)
        .spawn();
    if first.is_ok() {
        return true;
    }
    Command::new(&exe)
        .args(["--guard", &pid])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .is_ok()
}

pub fn status() -> Value {
    let v: Value = fs::read_to_string(guard_file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(json!({}));
    let pid = v.get("pid").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
    json!({
        "alive": pid != 0 && process_alive(pid),
        "hotkeyRegistered": v.get("hotkey").and_then(|x| x.as_bool()).unwrap_or(false),
        "pid": pid,
    })
}

pub fn process_alive(pid: u32) -> bool {
    unsafe {
        match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            Ok(h) => {
                let mut code = 0u32;
                let ok = GetExitCodeProcess(h, &mut code).is_ok();
                let _ = CloseHandle(h);
                ok && code == STILL_ACTIVE.0 as u32
            }
            Err(_) => false,
        }
    }
}

/// Stops a running Winglass (guard first, so it does not restart the app, then the main process)
/// so that nothing re-hides the taskbar while `--restore` puts Windows back. Only processes
/// that really are this exe are touched, because PIDs can be reused.
pub fn stop_running_instances() {
    let v: Value = fs::read_to_string(guard_file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(json!({}));
    let me = std::process::id();
    let own_exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    for key in ["pid", "main"] {
        let pid = v.get(key).and_then(|x| x.as_u64()).unwrap_or(0) as u32;
        if pid == 0 || pid == me || own_exe.is_empty() {
            continue;
        }
        if crate::sys::exe_of_pid(pid).to_lowercase() != own_exe {
            continue;
        }
        unsafe {
            if let Ok(h) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                let _ = TerminateProcess(h, 0);
                let _ = CloseHandle(h);
            }
        }
    }
}

pub fn record_crash() {
    let mut v: Vec<u64> = fs::read_to_string(crash_file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    v.push(now_secs());
    let n = v.len();
    if n > 20 {
        v.drain(0..n - 20);
    }
    let _ = fs::write(crash_file(), serde_json::to_string(&v).unwrap_or_default());
}

pub fn recent_crashes(window_secs: u64) -> usize {
    let v: Vec<u64> = fs::read_to_string(crash_file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let now = now_secs();
    v.iter()
        .filter(|t| now.saturating_sub(**t) <= window_secs)
        .count()
}

pub fn clear_crashes() {
    let _ = fs::remove_file(crash_file());
}

fn disable_in_settings() {
    let (mut s, _) = settings::load();
    settings::set_path(&mut s, "general.enabled", json!(false));
    settings::save(&s);
}

fn message(title: &str, text: &str) {
    let t = shell::wide(title);
    let m = shell::wide(text);
    unsafe {
        MessageBoxW(
            None,
            PCWSTR(m.as_ptr()),
            PCWSTR(t.as_ptr()),
            MB_OK | MB_ICONINFORMATION | MB_TOPMOST | MB_SETFOREGROUND,
        );
    }
}

/// Entry point of the guard process. Never returns.
pub fn run(main_pid: u32) -> ! {
    unsafe {
        let hproc: Option<HANDLE> =
            OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, false, main_pid).ok();

        let hotkey_ok = RegisterHotKey(
            None,
            1,
            MOD_CONTROL | MOD_SHIFT | MOD_ALT | MOD_NOREPEAT,
            0x52, // 'R'
        )
        .is_ok();

        let _ = fs::write(
            guard_file(),
            json!({ "pid": std::process::id(), "hotkey": hotkey_ok, "main": main_pid }).to_string(),
        );

        let hproc = match hproc {
            Some(h) => h,
            None => {
                // Main already gone.
                on_main_exit();
                std::process::exit(0);
            }
        };

        loop {
            let handles = [hproc];
            let r = MsgWaitForMultipleObjects(Some(&handles), false, INFINITE, QS_ALLINPUT);
            if r == WAIT_OBJECT_0 {
                on_main_exit();
                std::process::exit(0);
            }
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                if msg.message == WM_HOTKEY {
                    emergency(hproc);
                    std::process::exit(0);
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

fn on_main_exit() {
    if !shell::is_session_active() {
        return; // graceful quit: main already restored everything
    }
    // Abnormal exit: restore the Windows shell, record the crash, maybe restart.
    shell::restore_all();
    record_crash();
    let (s, _) = settings::load();
    let auto = settings::get_bool(&s, "startup.autoRestart", true);
    let limit = settings::get_f64(&s, "startup.safeModeAfterCrashes", 3.0) as usize;
    if auto && settings::get_bool(&s, "general.enabled", true) && recent_crashes(600) < limit.max(1)
    {
        if let Ok(exe) = std::env::current_exe() {
            let _ = Command::new(exe)
                .arg("--recovered")
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
    }
}

/// CTRL+SHIFT+ALT+R: kill the app, restore Windows, leave Winglass disabled.
unsafe fn emergency(hproc: HANDLE) {
    let _ = TerminateProcess(hproc, 0);
    shell::restore_all();
    disable_in_settings();
    message(
        "Winglass",
        "Winglass was disabled and the original Windows desktop has been restored.\n\n\
         To use Winglass again, start it and press \"Enable Winglass\" in the tray menu or Settings.",
    );
}
