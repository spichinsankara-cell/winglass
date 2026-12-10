/* Winglass shared runtime: Tauri bridge, settings store, theming, springs, icons, hit regions. */
(() => {
  const T = window.__TAURI__ || {};
  const core = T.core || {};
  const W = (window.W = {});

  // ---------------------------------------------------------------- bridge
  W.invoke = (cmd, args) => (core.invoke ? core.invoke(cmd, args || {}) : Promise.reject('no tauri'));
  W.listen = (ev, cb) => (T.event ? T.event.listen(ev, (e) => cb(e.payload, e)) : Promise.resolve(() => {}));
  W.label = T.window && T.window.getCurrentWindow ? T.window.getCurrentWindow().label : 'unknown';
  W.fileSrc = (p) => (core.convertFileSrc ? core.convertFileSrc(p) : p);
  W.dialog = T.dialog || {};
  W.win = () => T.window.getCurrentWindow();

  // ------------------------------------------------------------- event bus
  const bus = {};
  W.on = (e, cb) => (bus[e] = bus[e] || []).push(cb);
  W.emit = (e, d) => (bus[e] || []).forEach((f) => { try { f(d); } catch (err) { console.error(err); } });
  let dockReadyResolve;
  W.dockReady = new Promise((r) => (dockReadyResolve = r));
  W._dockReady = () => dockReadyResolve();

  // --------------------------------------------------------------- helpers
  W.clamp =(v, a, b) => Math.min(b, Math.max(a, v));
  W.lerp = (a, b, t) => a + (b - a) * t;
  W.$ = (sel, root) => (root || document).querySelector(sel);
  W.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  W.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  W.el = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  };
  W.fmtBytes = (n) => {
    if (n == null || isNaN(n)) return '–';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (n >= 100 || i === 0 ? n.toFixed(0) : n.toFixed(1)) + ' ' + u[i];
  };
  W.fmtSpeed = (bps) => W.fmtBytes(bps) + '/s';
  W.hexToRgb = (h) => {
    h = String(h || '#0a84ff').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const v = parseInt(h, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  W.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  W.uid = () => Math.random().toString(36).slice(2, 9);
  W.baseName = (p) => String(p || '').split(/[\\/]/).pop();
  W.stem = (p) => W.baseName(p).replace(/\.[^.]+$/, '');

  // -------------------------------------------------------------- settings
  W.settings = null;
  W.mode = 'dark';
  const listeners = [];
  W.onChange = (cb) => listeners.push(cb);
  const fire = () => listeners.forEach((f) => { try { f(W.settings); } catch (e) { console.error(e); } });

  W.get = (path, s) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), s || W.settings);
  const setPath = (obj, path, val) => {
    const p = path.split('.');
    let c = obj;
    for (let i = 0; i < p.length - 1; i++) { if (typeof c[p[i]] !== 'object' || c[p[i]] === null) c[p[i]] = {}; c = c[p[i]]; }
    c[p[p.length - 1]] = val;
  };
  const deepMerge = (a, b) => {
    for (const k of Object.keys(b)) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) deepMerge(a[k], b[k]);
      else a[k] = b[k];
    }
    return a;
  };
  let pending = null, flushTimer = 0, inflight = 0;
  const flush = () => {
    flushTimer = 0;
    if (!pending) return;
    const patch = pending;
    pending = null;
    inflight++;
    W.invoke('patch_settings', { patch }).catch(console.error).finally(() => { inflight--; });
  };
  /** Set a setting (dotted path). Applied locally at once, sent to Rust batched (~30 ms). */
  W.set = (path, value) => {
    setPath(W.settings, path, value);
    const patch = {};
    setPath(patch, path, value);
    pending = pending ? deepMerge(pending, patch) : patch;
    if (!flushTimer) flushTimer = setTimeout(flush, 30);
    if (path.startsWith('appearance.')) W.mode = effectiveMode();
    applyTheme();
    fire();
  };
  W.setMany = (obj) => { for (const [k, v] of Object.entries(obj)) W.set(k, v); };

  // ----------------------------------------------------------------- theme
  const effectiveMode = () => {
    const a = W.settings.appearance;
    if (a.mode === 'light' || a.mode === 'dark') return a.mode;
    if (a.autoSource === 'system') return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    const mins = (t, d) => { const m = String(t || '').split(':'); return m.length === 2 ? +m[0] * 60 + +m[1] : d; };
    const lf = mins(a.lightFrom, 420), df = mins(a.darkFrom, 1140);
    const n = new Date(), m = n.getHours() * 60 + n.getMinutes();
    const light = lf <= df ? m >= lf && m < df : m >= lf || m < df;
    return light ? 'light' : 'dark';
  };
  W.effectiveMode = effectiveMode;
  const FONTS = {
    system: '"Segoe UI Variable Display","Segoe UI Variable Text","SF Pro Display",-apple-system,"Segoe UI",system-ui,sans-serif',
    humanist: '"Segoe UI","Trebuchet MS",system-ui,sans-serif',
    serif: '"Iowan Old Style",Georgia,"Times New Roman",serif',
    mono: '"Cascadia Mono","SF Mono",Consolas,monospace',
  };
  function applyTheme() {
    const s = W.settings;
    if (!s) return;
    const a = s.appearance, r = document.documentElement, dark = W.mode === 'dark';
    r.dataset.mode = W.mode;
    r.style.setProperty('--accent', a.accent);
    r.style.setProperty('--accent-rgb', W.hexToRgb(a.accent).join(','));
    const rad = a.cornerStyle === 'square' ? 0 : a.cornerRadius;
    r.style.setProperty('--radius', rad + 'px');
    r.style.setProperty('--radius-s', Math.round(rad * 0.5) + 'px');
    r.style.setProperty('--font', FONTS[a.font] || FONTS.system);
    const op = a.glassOpacity, shine = a.glassShine ?? 0.7;
    let base, tint, hi, border, edge, surfaceDark = dark;
    switch (a.glass) {
      case 'frosted': base = dark ? [62, 62, 70] : [255, 255, 255]; tint = op * 1.25; hi = 0.1; border = 0.22; edge = 0.28; break;
      case 'dark': base = [14, 14, 18]; tint = op * 1.5; hi = 0.06; border = 0.14; edge = 0.2; surfaceDark = true; break;
      case 'light': base = [255, 255, 255]; tint = op * 1.5; hi = 0.5; border = 0.5; edge = 0.8; surfaceDark = false; break;
      case 'clear': base = [255, 255, 255]; tint = op * 0.22; hi = 0.12; border = 0.5; edge = 0.55; break;
      default: base = dark ? [44, 50, 66] : [255, 255, 255]; tint = op * 0.8; hi = 0.22; border = 0.36; edge = 0.46; // liquid
    }
    if (a.reduceTransparency) { tint = 0.94; hi = 0; }
    tint = W.clamp(tint, 0.04, 0.96);
    r.style.setProperty('--g-tint', `rgba(${base.join(',')},${tint})`);
    r.style.setProperty('--g-hi', `rgba(255,255,255,${hi})`);
    r.style.setProperty('--g-border', `rgba(255,255,255,${a.borderGlow ? border : border * 0.35})`);
    r.style.setProperty('--g-edge', `rgba(255,255,255,${a.borderGlow ? edge : 0.1})`);
    r.style.setProperty('--g-spec', `rgba(255,255,255,${0.1 + shine * 0.4})`);
    r.style.setProperty('--g-shine', a.reduceTransparency ? 0 : shine);
    r.style.setProperty('--gfg', surfaceDark ? '#f5f5f7' : '#1c1c1e');
    r.style.setProperty('--gfg2', surfaceDark ? 'rgba(245,245,247,.68)' : 'rgba(28,28,30,.64)');
    r.style.setProperty('--sh-a', a.shadow * 0.8);
    r.style.setProperty('--sh-blur', 20 + a.shadow * 40 + 'px');
    r.style.setProperty('--sh-y', 6 + a.shadow * 14 + 'px');
    const p = s.performance || {};
    r.classList.toggle('no-blur', !!p.disableBlur);
    r.classList.toggle('no-shadow', !!p.disableShadows);
  }
  W.applyTheme = applyTheme;

  let readyResolve;
  W.ready = new Promise((r) => (readyResolve = r));
  W.init = async () => {
    W.settings = await W.invoke('get_settings');
    W.mode = effectiveMode();
    applyTheme();
    await W.listen('settings-changed', (s) => {
      if (inflight > 0 || pending) return; // our own echo / newer local edits win
      W.settings = s;
      W.mode = effectiveMode();
      applyTheme();
      fire();
    });
    await W.listen('theme-mode', (m) => { W.mode = m; applyTheme(); fire(); });
    readyResolve();
    return W.settings;
  };

  // ---------------------------------------------------------------- springs
  class Spring {
    constructor(v = 0, k = 260, c = 22, m = 1) { this.x = v; this.v = 0; this.t = v; this.k = k; this.c = c; this.m = m; }
    step(dt) {
      const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
      for (let i = 0; i < n; i++) {
        const a = (-this.k * (this.x - this.t) - this.c * this.v) / this.m;
        this.v += a * h;
        this.x += this.v * h;
      }
      return this.x;
    }
    get settled() { return Math.abs(this.x - this.t) < 0.0008 && Math.abs(this.v) < 0.001; }
    snap(v) { this.x = this.t = v; this.v = 0; }
    tune(k, c, m) { this.k = k; this.c = c; this.m = m; }
  }
  W.Spring = Spring;
  /** Sample a spring step response (0→1) for graphing / previews. */
  W.springCurve = (k, c, m, dur = 1.6, n = 120) => {
    const s = new Spring(0, k, c, m); s.t = 1;
    const out = [];
    for (let i = 0; i <= n; i++) { out.push(s.x); s.step(dur / n); }
    return out;
  };

  // ------------------------------------------------------------------ icons
  const P = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    wifi: '<path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/>',
    bluetooth: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
    volume: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>',
    mute: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m23 9-6 6M17 9l6 6"/>',
    sun: '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    battery: '<rect x="1" y="6" width="18" height="12" rx="2"/><path d="M23 13v-2"/>',
    bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
    play: '<path d="M6 3.5v17l14-8.5z" fill="currentColor"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/>',
    next: '<path d="M5 4v16l10-8zM19 5v14" fill="currentColor"/>',
    prev: '<path d="M19 4v16L9 12zM5 5v14" fill="currentColor"/>',
    trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14zM10 11v6M14 11v6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
    home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    palette: '<circle cx="13.5" cy="6.5" r=".6"/><circle cx="17.5" cy="10.5" r=".6"/><circle cx="8.5" cy="7.5" r=".6"/><circle cx="6.5" cy="12.5" r=".6"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.5 1.5-1.5H16c3.3 0 6-2.7 6-6 0-4.9-4.5-9-10-9z"/>',
    dock: '<rect x="2" y="4" width="20" height="16" rx="3"/><rect x="6" y="15" width="12" height="3" rx="1.5"/>',
    sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
    widgets: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="10" width="8" height="11" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    shapes: '<rect x="3" y="3" width="8" height="8" rx="2"/><circle cx="17" cy="7" r="4"/><path d="M12 14l4.5 7h-9z"/>',
    cursor: '<path d="M5 3l14 7-6 2-2 6z"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    gauge: '<path d="M12 14l4-4"/><path d="M3.3 17a10 10 0 1 1 17.4 0"/>',
    power: '<path d="M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    refresh: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8M3 3v5h5M3 12a9 9 0 0 0 15 6.7L21 16M21 21v-5h-5"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    drag: '<path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01" stroke-width="3"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    gamepad: '<path d="M6 12h4M8 10v4M15 13h.01M18 11h.01"/><rect x="2" y="6" width="20" height="12" rx="6"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    cloud: '<path d="M18 10h-1.3A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
    cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    undo: '<path d="M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8"/>',
    screenshot: '<path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    todo: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
    thermo: '<path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/>',
    network: '<path d="M12 20V10M8 14l4-4 4 4M5 20h14"/>',
    code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1zM12 15l-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2z"/>',
    ring: '<circle cx="12" cy="12" r="9"/>',
  };
  W.icons = P;
  W.icon = (name, size = 18, sw = 1.8) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;

  /** Glass-tile icons for Winglass' own dock items. */
  W.tileIcon = (kind, full) => {
    // Winglass' own tile is the real app icon, the same artwork as the .exe / taskbar icon.
    if (kind === 'settings') return '<img src="assets/winglass.png" alt="" draggable="false" style="width:100%;height:100%;display:block;object-fit:contain;pointer-events:none">';
    const defs = {
      start: ['#7a5cff', '#2d9bff', `<g fill="#fff" opacity=".95"><rect x="34" y="34" width="26" height="26" rx="7"/><rect x="68" y="34" width="26" height="26" rx="7"/><rect x="34" y="68" width="26" height="26" rx="7"/><rect x="68" y="68" width="26" height="26" rx="7"/></g>`],
      controlcenter: ['#5b6270', '#2d3038', `<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"><path d="M34 46h60M34 82h60"/></g><circle cx="76" cy="46" r="11" fill="#fff"/><circle cx="52" cy="82" r="11" fill="#fff"/>`],
      bin: ['#b8c4d6', '#7f8da3', `<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M34 44h60M52 44v-8h24v8M42 44l4 50h36l4-50"/><path d="M56 58v26M72 58v26"/></g>`],
      'bin-full': ['#b8c4d6', '#7f8da3', `<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M34 46h60M52 46v-8h24v8M42 46l4 48h36l4-48"/></g><g fill="#fff" opacity=".9"><path d="M50 40l12-12 8 8 10-10 4 4-14 14z"/></g>`],
    };
    const d = defs[kind] || defs.start;
    const id = 'g' + W.uid();
    return `<svg viewBox="0 0 128 128" width="100%" height="100%"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${d[0]}"/><stop offset="1" stop-color="${d[1]}"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect x="4" y="4" width="120" height="120" rx="30" fill="url(#${id})"/><rect x="4" y="4" width="120" height="120" rx="30" fill="url(#${id}h)"/>${d[2]}<rect x="4.5" y="4.5" width="119" height="119" rx="29.5" fill="none" stroke="#fff" stroke-opacity=".28"/></svg>`;
  };
  /** Fallback tile for apps whose icon can't be read: coloured square with initial. */
  W.letterTile = (name) => {
    const hue = [...String(name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
    const ch = W.esc((String(name || '?').trim()[0] || '?').toUpperCase());
    return `<svg viewBox="0 0 128 128" width="100%" height="100%"><defs><linearGradient id="l${hue}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},75%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},70%,42%)"/></linearGradient></defs><rect x="4" y="4" width="120" height="120" rx="30" fill="url(#l${hue})"/><text x="64" y="84" font-size="64" font-weight="700" text-anchor="middle" fill="#fff" font-family="Segoe UI,sans-serif">${ch}</text></svg>`;
  };

  // ------------------------------------------------------------ hit regions
  // Overlay windows are click-through except where the page registers rectangles.
  W.hits = (() => {
    const src = {}, fullSrc = {};
    let pill = null, last = '', raf = 0;
    const send = () => {
      raf = 0;
      const rects = Object.values(src).flat();
      const full = Object.values(fullSrc).some(Boolean);
      const key = JSON.stringify([rects, full, pill]);
      if (key === last) return;
      last = key;
      W.invoke('hits_set', { label: W.label, rects, full, pill }).catch(() => {});
    };
    const schedule = () => { if (!raf) raf = setTimeout(send, 16); };
    return {
      set(key, rects) { src[key] = (rects || []).map((r) => r.map((v) => Math.round(v))); schedule(); },
      full(key, on) { fullSrc[key] = !!on; schedule(); },
      pill(r) { pill = r ? r.map((v) => Math.round(v)) : null; schedule(); },
    };
  })();

  /** Convert an element's bounding box to a hit rect. */
  W.rectOf = (el, pad = 0) => {
    const b = el.getBoundingClientRect();
    return [b.left - pad, b.top - pad, b.width + pad * 2, b.height + pad * 2];
  };

  // ---------------------------------------------------------- animation cfg
  /** Animation parameters derived from settings (spring constants scale with speed). */
  W.anim = () => {
    const a = W.settings.animations;
    const on = a.enabled;
    const sp = on ? a.speed : 50;
    return { on, speed: sp, k: a.stiffness, c: a.damping, m: a.mass, intensity: on ? a.intensity : 0 };
  };
})();
