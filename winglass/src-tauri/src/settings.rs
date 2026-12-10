//! Settings persistence: defaults + user file, deep merge, dotted-path access,
//! theme import/export and built-in presets.

use serde_json::{json, Value};
use std::{fs, path::PathBuf};

pub const DEFAULTS: &str = include_str!("defaults.json");
pub const PRESETS: &str = include_str!("presets.json");

/// Keys that make up a shareable "theme" (never includes pinned apps or user data).
const THEME_KEYS: &[&str] = &[
    "appearance",
    "animations",
    "icons",
    "cursor",
    "topbar",
    "dock",
];

pub fn data_dir() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let d = base.join("Winglass");
    let _ = fs::create_dir_all(&d);
    d
}

pub fn settings_path() -> PathBuf {
    data_dir().join("settings.json")
}

pub fn defaults() -> Value {
    serde_json::from_str(DEFAULTS).expect("defaults.json is valid")
}

pub fn presets() -> Value {
    serde_json::from_str(PRESETS).expect("presets.json is valid")
}

pub fn deep_merge(base: &mut Value, over: &Value) {
    match (base, over) {
        (Value::Object(b), Value::Object(o)) => {
            for (k, v) in o {
                if let Some(bv) = b.get_mut(k) {
                    if bv.is_object() && v.is_object() {
                        deep_merge(bv, v);
                    } else {
                        *bv = v.clone();
                    }
                    continue;
                }
                b.insert(k.clone(), v.clone());
            }
        }
        (b, o) => *b = o.clone(),
    }
}

/// Returns (settings, existed_before).
pub fn load() -> (Value, bool) {
    let mut s = defaults();
    let mut existed = false;
    if let Ok(txt) = fs::read_to_string(settings_path()) {
        if let Ok(v) = serde_json::from_str::<Value>(&txt) {
            deep_merge(&mut s, &v);
            existed = true;
        }
    }
    (s, existed)
}

pub fn save(v: &Value) {
    let p = settings_path();
    let tmp = p.with_extension("json.tmp");
    if let Ok(txt) = serde_json::to_string_pretty(v) {
        if fs::write(&tmp, txt).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

fn pointer(path: &str) -> String {
    format!("/{}", path.replace('.', "/"))
}

pub fn get(v: &Value, path: &str) -> Value {
    v.pointer(&pointer(path)).cloned().unwrap_or(Value::Null)
}

pub fn get_bool(v: &Value, path: &str, default: bool) -> bool {
    v.pointer(&pointer(path))
        .and_then(|x| x.as_bool())
        .unwrap_or(default)
}

pub fn get_f64(v: &Value, path: &str, default: f64) -> f64 {
    v.pointer(&pointer(path))
        .and_then(|x| x.as_f64())
        .unwrap_or(default)
}

pub fn get_str(v: &Value, path: &str) -> String {
    v.pointer(&pointer(path))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

pub fn set_path(root: &mut Value, path: &str, val: Value) {
    let parts: Vec<&str> = path.split('.').collect();
    let mut cur = root;
    for p in &parts[..parts.len() - 1] {
        if !cur.get(*p).map(|v| v.is_object()).unwrap_or(false) {
            if let Value::Object(m) = cur {
                m.insert((*p).to_string(), json!({}));
            } else {
                return;
            }
        }
        cur = cur.get_mut(*p).unwrap();
    }
    if let Value::Object(m) = cur {
        m.insert(parts[parts.len() - 1].to_string(), val);
    }
}

/// Extract the shareable theme subset.
pub fn theme_of(s: &Value) -> Value {
    let mut out = json!({});
    for k in THEME_KEYS {
        if let Some(v) = s.get(*k) {
            let mut v = v.clone();
            if *k == "dock" {
                if let Value::Object(m) = &mut v {
                    m.remove("pinned");
                }
            }
            if *k == "icons" {
                if let Value::Object(m) = &mut v {
                    m.remove("overrides");
                    m.remove("customFolder");
                }
            }
            if *k == "cursor" || *k == "topbar" {
                // keep as-is
            }
            out[*k] = v;
        }
    }
    json!({ "winglassTheme": 1, "settings": out })
}

/// Merge a theme (or preset settings) into settings, restricted to theme keys.
pub fn apply_theme(s: &mut Value, theme: &Value) -> Result<(), String> {
    let t = theme.get("settings").unwrap_or(theme);
    let obj = t.as_object().ok_or("theme has no settings object")?;
    let mut touched = false;
    for k in THEME_KEYS {
        if let Some(v) = obj.get(*k) {
            let mut v = v.clone();
            if let Value::Object(m) = &mut v {
                m.remove("pinned");
                m.remove("overrides");
                m.remove("customFolder");
            }
            if let Some(dst) = s.get_mut(*k) {
                deep_merge(dst, &v);
            } else {
                s[*k] = v;
            }
            touched = true;
        }
    }
    if touched {
        Ok(())
    } else {
        Err("file does not look like a Winglass theme".into())
    }
}
