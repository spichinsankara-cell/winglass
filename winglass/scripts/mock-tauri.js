/* Test double for window.__TAURI__ so the Winglass UI can run (and be screenshot-tested) in a plain browser.
   Injected before any page script by scripts/ui-test.cjs. Configuration comes from window.__MOCK__. */
(() => {
  const M = window.__MOCK__;
  const D = M.defaults;
  const settings = JSON.parse(JSON.stringify(D));
  const listeners = {};
  const calls = (window.__calls = []);
  const emit = (ev, payload) => (listeners[ev] || []).slice().forEach((cb) => cb({ payload }));
  window.__emit = emit;
  window.__settings = settings;
  const merge = (a, b) => {
    for (const k of Object.keys(b)) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], b[k]);
      else a[k] = b[k];
    }
    return a;
  };
  const svg = (c, glyph) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="#222"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#g)"/><text x="32" y="43" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="700">${glyph}</text></svg>`);
  const wins = [
    { hwnd: 11, title: '(2) Inbox - Mail', exe: 'outlook.exe', path: 'C:\\Office\\outlook.exe', foreground: false, minimized: false, badge: 2 },
    { hwnd: 12, title: 'Docs - Microsoft Edge', exe: 'msedge.exe', path: 'C:\\Edge\\msedge.exe', foreground: true, minimized: false, badge: 0 },
    { hwnd: 13, title: 'notes.txt - Notepad', exe: 'notepad.exe', path: 'C:\\Windows\\notepad.exe', foreground: false, minimized: false, badge: 0 },
    { hwnd: 14, title: 'Spotify', exe: 'spotify.exe', path: 'C:\\Spotify\\spotify.exe', foreground: false, minimized: true, badge: 0 },
  ];
  const colors = { 'outlook.exe': '#2b7cd3', 'msedge.exe': '#16a085', 'notepad.exe': '#5aa0e6', 'spotify.exe': '#1db954', 'explorer.exe': '#f2b134' };
  const rt = { version: '0.1.0', safeMode: false, crashes: 0, guard: { alive: true, hotkeyRegistered: true, pid: 4242 }, shortcutErrors: [], dataDir: 'C:\\Users\\me\\AppData\\Roaming\\Winglass', exe: 'C:\\Program Files\\Winglass\\winglass.exe', gaming: false, dockHidden: false, taskbarVisible: false, sessionActive: true, autostartRegistered: true, uptimeMs: 3600000 };
  const handlers = {
    get_settings: () => settings,
    get_defaults: () => D,
    patch_settings: ({ patch }) => { merge(settings, patch); setTimeout(() => emit('settings-changed', JSON.parse(JSON.stringify(settings))), 5); },
    set_setting: ({ path, value }) => { const p = path.split('.'); let c = settings; for (let i = 0; i < p.length - 1; i++) c = c[p[i]]; c[p[p.length - 1]] = value; emit('settings-changed', settings); },
    reset_settings: ({ section }) => { if (section) settings[section] = JSON.parse(JSON.stringify(D[section])); else Object.assign(settings, JSON.parse(JSON.stringify(D))); emit('settings-changed', settings); },
    get_runtime: () => rt,
    list_presets: () => M.presets,
    apply_preset: ({ id }) => { merge(settings, JSON.parse(JSON.stringify(M.presets[id].settings))); emit('settings-changed', settings); },
    list_windows: () => wins,
    get_icon: ({ path }) => svg(colors[W.baseName(path).toLowerCase()] || '#6c63ff', (W.baseName(path)[0] || '?').toUpperCase()),
    get_window_icon: ({ hwnd }) => { const w = wins.find((x) => x.hwnd === hwnd); return svg(colors[w.exe] || '#6c63ff', w.exe[0].toUpperCase()); },
    get_preview: ({ hwnd }) => svg('#4a5568', 'W'),
    recycle_info: () => ({ items: 3, bytes: 123456 }),
    volume_get: () => ({ level: 0.42, muted: false }),
    brightness_get: () => 64,
    radios_get: () => ({ wifi: true, bluetooth: false }),
    wifi_info: () => ({ connected: true, ssid: 'Home-WiFi', signal: 80 }),
    media_info: () => ({ active: true, title: 'Midnight City', artist: 'M83', playing: true, art: '', app: 'Spotify.exe' }),
    battery_info: () => ({ has: true, percent: 72, plugged: false, charging: false, minutes: 190 }),
    self_usage: () => ({ memoryBytes: 182 * 1024 * 1024, cpuPercent: 0.7, processes: 4 }),
    list_start_apps: () => [{ name: 'Calculator', path: 'C:\\Start\\Calculator.lnk' }, { name: 'Paint', path: 'C:\\Start\\Paint.lnk' }, { name: 'Visual Studio Code', path: 'C:\\Start\\Code.lnk' }],
    resolve_app: ({ path }) => ({ name: W.stem(path), path: path.replace('.lnk', '.exe'), args: '', exe: W.stem(path).toLowerCase() + '.exe' }),
    geometry: () => ({ x: 0, y: 0, w: innerWidth, h: innerHeight }),
  };
  let statsTimer = 0;
  const startStats = () => {
    if (statsTimer) return;
    let t = 0;
    const tick = () => { t++; emit('stats', { cpu: 28 + 20 * Math.sin(t / 3), ramUsed: 9.2 * 2 ** 30, ramTotal: 16 * 2 ** 30, gpu: 14 + 8 * Math.sin(t / 5), netDown: 480000 + 300000 * Math.sin(t / 2), netUp: 90000, battery: { has: true, percent: 72, plugged: false, charging: false, minutes: 190 }, uptime: 90061 }); };
    tick(); statsTimer = setInterval(tick, 400);
  };
  handlers.stats_subscribe = () => startStats();
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        calls.push([cmd, args]);
        const h = handlers[cmd];
        return h ? h(args || {}) : null;
      },
      convertFileSrc: (p) => p,
    },
    event: {
      listen: async (ev, cb) => { (listeners[ev] = listeners[ev] || []).push(cb); return () => { listeners[ev] = (listeners[ev] || []).filter((x) => x !== cb); }; },
    },
    window: { getCurrentWindow: () => ({ label: M.label || 'settings', minimize() {}, toggleMaximize() {}, close() {}, isMaximized: async () => false }) },
    dialog: { open: async () => 'C:\\mock\\picked.png', save: async () => 'C:\\mock\\out.json', ask: async () => true, confirm: async () => true },
  };
})();
