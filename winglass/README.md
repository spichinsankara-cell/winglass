# Winglass

macOS-inspired desktop customisation for Windows 10 / 11: a floating glass dock that replaces the
taskbar, a menu bar with a Dynamic Island, a Control Center, glass desktop widgets, live
wallpapers, themes, and a full Settings app. Built with **Tauri v2** (Rust backend + WebView2 UI).

> **Read this first.** The Rust backend was written in a Linux sandbox that has no Windows
> toolchain, so it has been syntax-checked (`rustfmt`) and reviewed, but **never compiled or run on
> Windows by its author**. The whole web UI (dock, menu bar, Island, Control Center, widgets,
> wallpapers, all 17 Settings pages) *was* exercised end to end in a headless browser against a
> mock backend (`scripts/ui-test.cjs`, 56 checks). Expect that the first Windows build may need a
> few small compiler fixes; if it does, send the build log and they are quick to fix.

## Get the installer

### Option A - GitHub Actions (nothing to install on your PC)

1. Create a GitHub repository and push (or upload) this folder to it.
2. The build starts by itself after every push (or start it by hand: **Actions → Build Winglass
   installer → Run workflow**). It takes 10-20 minutes.
3. When it finishes, open the repository's **Releases** page and download
   `Winglass_1.0.0_x64-setup.exe` (the same file is also the artifact **winglass-installer** of the
   run). Pushing a tag such as `v1.0.0` publishes the release under that tag name.
   A Dutch step-by-step version is in `LEES-MIJ.txt`.

### Option B - build on your own Windows PC

Requirements: Node.js 18+, Rust (stable, MSVC toolchain), Visual Studio Build Tools with the
"Desktop development with C++" workload, and the WebView2 runtime (already part of Windows 11 and
current Windows 10).

```powershell
npm install
npm run check      # verifies settings schema / defaults / UI bindings and JS syntax
npx tauri build    # -> src-tauri\target\release\bundle\nsis\Winglass_1.0.0_x64-setup.exe
```

`npm run dev` starts a debug build (`tauri dev`).

The installer is per-user (no administrator rights). It stops a running Winglass, repairs anything a
crashed session left behind, and asks whether Winglass should start when you sign in (changeable
later in *Settings → Startup*). The uninstaller first restores your Windows
desktop (taskbar, wallpaper, theme, cursors), then removes the app and its autostart entry.

## Using Winglass

* A tray icon gives you: Open Settings, Control Center, show/hide the dock, Toggle Gaming Mode,
  **Restore original Windows desktop**, Quit.
* Default global shortcuts (all rebindable under *Settings → Keyboard Shortcuts*, where you can also add
  your own): `Ctrl+Alt+D` dock, `Ctrl+Alt+S` Settings, `Ctrl+Alt+C` Control Center, `Ctrl+Alt+W`
  widgets, `Ctrl+Alt+G` gaming mode, `Ctrl+Alt+T` light/dark, `Ctrl+Alt+F` focus,
  `Ctrl+Alt+P` next desktop profile.
* Widgets: use *Settings → Widgets* (or the tray/menu-bar entry) to enter edit mode, then drag, resize,
  add and remove them.
* The Winglass app icon shows up in the dock (as a running app while Settings is open, and as the
  "Winglass Settings" tile), on the Windows taskbar button / Alt+Tab, and in the tray.
* Everything auto-saves. *Settings → Backup & Restore* exports / imports the whole configuration and
  *Appearance* exports / imports themes.

## Emergency restore - you can always get your normal desktop back

Winglass records the original state of everything it touches (taskbar visibility and auto-hide,
work area, wallpaper, Windows light/dark setting, cursors) **before** changing anything. Restore is
available four independent ways:

1. **`Ctrl+Shift+Alt+R`** anywhere. The key is registered by a separate *guard process*
   (`winglass.exe --guard <pid>`), so it works even when the main Winglass process is hung or dead.
   It is deliberately fixed and not rebindable.
2. **Settings → General → Safety** or **Backup & Restore → Restore Original Windows** (also in the
   menu-bar logo menu and the tray menu).
3. **`winglass.exe --restore`** from a terminal or the Run dialog. It stops a running Winglass (and its
   guard, so nothing hides the taskbar again) and restores Windows from the snapshot. The installer and
   uninstaller call it for you.
4. **Automatically after a crash**: the guard restores Windows, then relaunches Winglass. If it crashes
   `startup.safeModeAfterCrashes` times (default 3) within 10 minutes, it stays in *safe mode*: Winglass
   keeps itself disabled and Windows untouched until you switch it on again.

Nothing outside your user profile is modified: no system files, no admin rights, only
`%APPDATA%\Winglass\` and per-user (HKCU) registry values. Everything is reversible.

## Where things are stored

| File (in `%APPDATA%\Winglass\`) | What |
| --- | --- |
| `settings.json` | your settings (only differences from the built-in defaults) |
| `session.json` | snapshot of the original Windows state, used by every restore path |
| `guard.json`, `crashes.json` | guard-process state and recent-crash history for safe mode |

## Project layout

```
src-tauri/src/
  main.rs      app start-up, tray, plugins, all Tauri commands, single instance, quit path
  wm.rs        window manager: overlay windows, click-through hit-testing, monitors, wallpaper windows
  shell.rs     taskbar / work-area / wallpaper / theme snapshot, hide and restore
  guard.rs     guard process: emergency hotkey, crash watch, relaunch, safe mode
  sys.rs       running windows + icons + previews, volume, brightness, Wi-Fi/Bluetooth, media, battery,
               CPU/GPU/RAM/network stats, recycle bin
  settings.rs  settings store (defaults + user file, deep merge, atomic save)
  cursor.rs    procedural cursor generator
  defaults.json / presets.json   every setting with its default / the built-in dock themes
src-tauri/installer/hooks.nsh    NSIS hooks (restore on install / uninstall)
ui/
  dock.html + dock.js + topbar.js + island.js + cc.js   dock, menu bar, Dynamic Island, Control Center
  widgets.*  shared/widgetlib.js                        desktop widgets and edit mode
  wallpaper.*                                           live wallpaper windows
  settings.* settings-schema.js settings-comp*.js       the Settings app (schema driven)
  shared/common.js common.css                           settings client, spring engine, design tokens
scripts/
  check-settings.mjs   every setting has a default, a control and a consumer (no dead options)
  check-js.mjs         syntax check of every script
  ui-test.cjs          Playwright run of the whole UI against scripts/mock-tauri.js (needs `playwright`)
```

Design in one paragraph: one transparent, click-through WebView per monitor draws the dock, menu bar,
Island and Control Center; the page reports which rectangles are interactive and Rust makes only those
clickable. Widgets and live wallpapers are separate windows at desktop level. Settings is a normal
window with its own title bar. All animation is spring physics (`W.Spring`) with global speed and
intensity multipliers.

## Honest limitations

* **Not compiled by the author** (see the note at the top).
* **Glass is simulated.** Transparent WebView2 windows cannot use the Windows backdrop blur, so the
  "glass" is a tint, specular highlights, borders and shadows drawn in CSS. It looks best over
  wallpapers and does not blur the windows behind the dock.
* **Taskbar hiding** is done by switching the taskbar to auto-hide and hiding its window, re-applied
  periodically (e.g. after an Explorer restart). Your original auto-hide setting is restored on quit.
* **Notification badges** are derived from window titles such as `Inbox (3)`; Windows does not give
  third-party apps other apps' notification counts.
* **Brightness** only works on displays that expose it (laptop panels, some external monitors).
* **Pinned Store/UWP apps** are matched to running windows heuristically.
* **Custom HTML widgets** run without scripts; some websites refuse to be embedded in a web widget.
* Wi-Fi / Bluetooth switches use the Windows Radio API and can require *Settings → Privacy →
  Radios* access on some systems.
* Update checks (GitHub releases) and weather are the only network features and both respect
  *Privacy → Offline mode*.
