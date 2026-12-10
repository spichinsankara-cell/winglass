/* Winglass widget library: widget types, option schemas, renderers, live stats feed.
   Shared by the desktop widget layer (widgets.html) and the Settings previews. */
(() => {
  'use strict';
  const { el, clamp, esc } = W;

  // ------------------------------------------------------------- stats feed
  const feed = (() => {
    const subs = new Set();
    const H = { cpu: [], ram: [], gpu: [], down: [], up: [] };
    let last = null, on = false, unlP = null;
    const push = (k, v) => { const a = H[k]; a.push(v == null ? 0 : v); if (a.length > 60) a.shift(); };
    const onStats = (s) => {
      last = s;
      push('cpu', s.cpu); push('ram', s.ramTotal ? (s.ramUsed / s.ramTotal) * 100 : 0); push('gpu', s.gpu);
      push('down', s.netDown); push('up', s.netUp);
      subs.forEach((f) => { try { f(s, H); } catch (e) { console.error(e); } });
    };
    const start = () => {
      if (on) return;
      on = true;
      unlP = W.listen('stats', onStats);
      W.invoke('stats_subscribe', { label: W.label }).catch(() => {});
    };
    const stop = () => {
      if (!on) return;
      on = false;
      W.invoke('stats_unsubscribe', { label: W.label }).catch(() => {});
      if (unlP) unlP.then((f) => f && f()).catch(() => {});
      unlP = null;
    };
    return {
      H,
      sub(cb) {
        subs.add(cb);
        if (subs.size === 1) start();
        if (last) { try { cb(last, H); } catch (e) { console.error(e); } }
        return () => { subs.delete(cb); if (!subs.size) stop(); };
      },
    };
  })();

  // ------------------------------------------------------------ small pieces
  const SVGNS = 'http://www.w3.org/2000/svg';
  const spark = (data, max, w = 100, h = 30) => {
    const n = data.length;
    if (n < 2) return { line: '', area: '' };
    const m = max || Math.max(1, ...data);
    const pts = data.map((v, i) => [(i / (60 - 1)) * w + (w - ((n - 1) / (60 - 1)) * w), h - 1 - clamp(v / m, 0, 1) * (h - 3)]);
    const line = 'M' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L');
    return { line, area: line + ` L${pts[n - 1][0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z` };
  };
  const sparkEl = () => {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 100 30'); s.setAttribute('preserveAspectRatio', 'none'); s.classList.add('spark');
    const a = document.createElementNS(SVGNS, 'path'); a.setAttribute('class', 'sa');
    const l = document.createElementNS(SVGNS, 'path'); l.setAttribute('class', 'sl');
    s.append(a, l);
    s.set = (data, max) => { const p = spark(data, max); l.setAttribute('d', p.line); a.setAttribute('d', p.area); };
    return s;
  };
  const ringEl = () => {
    const wrap = el('div', { class: 'ringw', html: '<svg viewBox="0 0 100 100"><circle class="trk" cx="50" cy="50" r="42"/><circle class="val" cx="50" cy="50" r="42" transform="rotate(-90 50 50)"/></svg><div class="rv"></div>' });
    const val = wrap.querySelector('.val'), rv = wrap.querySelector('.rv');
    wrap.set = (pct, text) => { val.style.strokeDasharray = `${(clamp(pct, 0, 100) / 100) * 263.9} 264`; rv.textContent = text; };
    return wrap;
  };
  const pad2 = (n) => String(n).padStart(2, '0');
  const WMO = (c, day = true) => {
    if (c === 0) return day ? ['☀️', 'Clear'] : ['🌙', 'Clear'];
    if (c === 1) return day ? ['🌤️', 'Mostly clear'] : ['🌙', 'Mostly clear'];
    if (c === 2) return ['⛅', 'Partly cloudy'];
    if (c === 3) return ['☁️', 'Overcast'];
    if (c === 45 || c === 48) return ['🌫️', 'Fog'];
    if (c >= 51 && c <= 57) return ['🌦️', 'Drizzle'];
    if (c >= 61 && c <= 67) return ['🌧️', 'Rain'];
    if (c >= 71 && c <= 77) return ['❄️', 'Snow'];
    if (c >= 80 && c <= 82) return ['🌦️', 'Showers'];
    if (c === 85 || c === 86) return ['🌨️', 'Snow showers'];
    if (c >= 95) return ['⛈️', 'Thunderstorm'];
    return ['🌡️', 'Weather'];
  };
  const wopt = (k, d) => { const v = W.settings && W.settings.widgets ? W.settings.widgets[k] : undefined; return v === undefined ? d : v; };

  // ----------------------------------------------------------------- registry
  const T = {};
  const def = (type, d) => { T[type] = { type, ...d }; };

  const COMMON = [
    { k: 'style', label: 'Style', type: 'select', def: 'glass', options: [['glass', 'Glass'], ['solid', 'Solid'], ['clear', 'Clear'], ['plain', 'No background']] },
    { k: 'accent', label: 'Accent colour', type: 'color', def: '', allowEmpty: true },
  ];

  // ------------------------------------------------------------------ clocks
  def('clock-digital', {
    name: 'Digital clock', icon: 'clock', group: 'Time', size: [260, 120], min: [140, 70],
    opts: [
      { k: 'seconds', label: 'Show seconds', type: 'bool', def: true },
      { k: 'h24', label: 'Format', type: 'select', def: 'auto', options: [['auto', 'Follow widget setting'], ['24', '24-hour'], ['12', '12-hour']] },
      { k: 'showDate', label: 'Show date', type: 'bool', def: true },
      { k: 'align', label: 'Alignment', type: 'select', def: 'center', options: [['left', 'Left'], ['center', 'Centre']] },
    ],
    build(ctx) {
      const t = el('div', { class: 'ck-time' }), d = el('div', { class: 'ck-date' });
      ctx.root.append(el('div', { class: 'ck' }, t, d));
      const tick = () => {
        const o = ctx.opts, now = new Date();
        const h24 = o.h24 === '24' || ((o.h24 || 'auto') === 'auto' && wopt('clock24h', true));
        let h = now.getHours(), suffix = '';
        if (!h24) { suffix = h >= 12 ? ' PM' : ' AM'; h = h % 12 || 12; }
        const txt = (h24 ? pad2(h) : String(h)) + ':' + pad2(now.getMinutes()) + (o.seconds !== false ? ':' + pad2(now.getSeconds()) : '');
        t.textContent = txt + suffix;
        t.style.setProperty('--n', String(txt.length + suffix.length * 0.6));
        d.style.display = o.showDate === false ? 'none' : '';
        d.textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
        ctx.root.firstChild.style.textAlign = o.align === 'left' ? 'left' : 'center';
        ctx.root.firstChild.style.alignItems = o.align === 'left' ? 'flex-start' : 'center';
      };
      tick();
      ctx.interval(tick, 1000);
    },
  });

  def('clock-analog', {
    name: 'Analog clock', icon: 'clock', group: 'Time', size: [200, 200], min: [110, 110],
    opts: [
      { k: 'seconds', label: 'Second hand', type: 'bool', def: true },
      { k: 'numerals', label: 'Numerals', type: 'bool', def: true },
      { k: 'ticks', label: 'Minute ticks', type: 'bool', def: true },
      { k: 'showDate', label: 'Date window', type: 'bool', def: false },
    ],
    build(ctx) {
      const o = ctx.opts;
      let marks = '';
      for (let i = 0; i < 60; i++) {
        const a = (i * 6 * Math.PI) / 180, big = i % 5 === 0;
        if (!big && o.ticks === false) continue;
        const r1 = big ? 80 : 86, r2 = 92;
        marks += `<line x1="${(100 + Math.sin(a) * r1).toFixed(2)}" y1="${(100 - Math.cos(a) * r1).toFixed(2)}" x2="${(100 + Math.sin(a) * r2).toFixed(2)}" y2="${(100 - Math.cos(a) * r2).toFixed(2)}" class="${big ? 'tk big' : 'tk'}"/>`;
      }
      let nums = '';
      if (o.numerals !== false) for (let i = 1; i <= 12; i++) { const a = (i * 30 * Math.PI) / 180; nums += `<text x="${(100 + Math.sin(a) * 66).toFixed(2)}" y="${(100 - Math.cos(a) * 66 + 6).toFixed(2)}" class="nm">${i}</text>`; }
      const svg = el('div', { class: 'ca', html: `<svg viewBox="0 0 200 200">${marks}${nums}<text class="dw" x="100" y="136" style="display:none"></text><line class="hh" x1="100" y1="104" x2="100" y2="56"/><line class="mh" x1="100" y1="106" x2="100" y2="38"/><line class="sh" x1="100" y1="114" x2="100" y2="26"/><circle class="cn" cx="100" cy="100" r="5"/></svg>` });
      ctx.root.append(svg);
      const hh = svg.querySelector('.hh'), mh = svg.querySelector('.mh'), sh = svg.querySelector('.sh'), dw = svg.querySelector('.dw');
      sh.style.display = o.seconds === false ? 'none' : '';
      const tick = () => {
        const n = new Date(), s = n.getSeconds(), m = n.getMinutes() + s / 60, h = (n.getHours() % 12) + m / 60;
        hh.setAttribute('transform', `rotate(${h * 30} 100 100)`);
        mh.setAttribute('transform', `rotate(${m * 6} 100 100)`);
        sh.setAttribute('transform', `rotate(${s * 6} 100 100)`);
        if (o.showDate) { dw.style.display = ''; dw.textContent = n.toLocaleDateString([], { weekday: 'short', day: 'numeric' }); }
      };
      tick();
      ctx.interval(tick, 1000);
    },
  });

  // ---------------------------------------------------------------- calendar
  def('calendar', {
    name: 'Calendar', icon: 'calendar', group: 'Time', size: [260, 260], min: [180, 190],
    opts: [
      { k: 'weekStart', label: 'Week starts on', type: 'select', def: 'mon', options: [['mon', 'Monday'], ['sun', 'Sunday']] },
      { k: 'weekend', label: 'Dim weekends', type: 'bool', def: true },
    ],
    build(ctx) {
      const now = new Date();
      const view = { y: now.getFullYear(), m: now.getMonth() };
      const title = el('div', { class: 'cal-t' });
      const arrow = (tt, dir) => el('button', { class: 'cal-b', title: tt, html: W.icon('right', 14, 2.2), onclick: (e) => { e.stopPropagation(); step(dir); } });
      const prevB = arrow('Previous month', -1), nextB = arrow('Next month', 1);
      prevB.firstChild.style.transform = 'rotate(180deg)';
      const todayB = el('button', { class: 'cal-b dot', title: 'Today', onclick: (e) => { e.stopPropagation(); const n = new Date(); view.y = n.getFullYear(); view.m = n.getMonth(); draw(); } });
      const head = el('div', { class: 'cal-h' }, title, el('div', { class: 'cal-nav' }, prevB, todayB, nextB));
      const grid = el('div', { class: 'cal-g' });
      ctx.root.append(el('div', { class: 'cal' }, head, grid));
      const step = (d) => { view.m += d; if (view.m < 0) { view.m = 11; view.y--; } if (view.m > 11) { view.m = 0; view.y++; } draw(); };
      function draw() {
        const o = ctx.opts, mon = o.weekStart !== 'sun';
        const first = new Date(view.y, view.m, 1);
        title.textContent = first.toLocaleDateString([], { month: 'long', year: 'numeric' });
        const lead = mon ? (first.getDay() + 6) % 7 : first.getDay();
        const start = new Date(view.y, view.m, 1 - lead);
        const cells = [];
        const base = new Date(2024, 0, mon ? 1 : 7);
        for (let i = 0; i < 7; i++) { const d = new Date(base); d.setDate(base.getDate() + i); cells.push(el('div', { class: 'cal-w', text: d.toLocaleDateString([], { weekday: 'narrow' }) })); }
        const today = new Date();
        for (let i = 0; i < 42; i++) {
          const d = new Date(start); d.setDate(start.getDate() + i);
          const cls = ['cal-d'];
          if (d.getMonth() !== view.m) cls.push('out');
          if (o.weekend !== false && (d.getDay() === 0 || d.getDay() === 6)) cls.push('we');
          if (d.toDateString() === today.toDateString()) cls.push('today');
          cells.push(el('div', { class: cls.join(' '), text: String(d.getDate()) }));
        }
        grid.replaceChildren(...cells);
      }
      draw();
      ctx.interval(() => { const n = new Date(); if (n.getHours() === 0 && n.getMinutes() === 0) draw(); }, 60000);
    },
  });

  // ----------------------------------------------------------------- weather
  def('weather', {
    name: 'Weather', icon: 'cloud', group: 'Info', size: [280, 190], min: [190, 120],
    opts: [{ k: 'forecast', label: 'Show forecast', type: 'bool', def: true }],
    build(ctx) {
      const box = el('div', { class: 'wx' });
      ctx.root.append(box);
      const unit = () => (wopt('temperatureUnit', 'c') === 'f' ? 'f' : 'c');
      const msg = (t) => box.replaceChildren(el('div', { class: 'wx-msg', text: t }));
      const draw = (j) => {
        const c = j.current, d = j.daily, u = unit() === 'f' ? '°F' : '°C';
        const [ico, txt] = WMO(c.weather_code, c.is_day !== 0);
        const days = [];
        for (let i = 1; i < Math.min(5, d.time.length); i++) {
          const dt = new Date(d.time[i] + 'T12:00:00');
          days.push(el('div', { class: 'wx-day' }, el('span', { text: dt.toLocaleDateString([], { weekday: 'short' }) }), el('i', { text: WMO(d.weather_code[i])[0] }),
            el('b', { text: Math.round(d.temperature_2m_max[i]) + '°' }), el('em', { text: Math.round(d.temperature_2m_min[i]) + '°' })));
        }
        box.replaceChildren(
          el('div', { class: 'wx-top' },
            el('div', { class: 'wx-ico', text: ico }),
            el('div', { class: 'wx-main' }, el('div', { class: 'wx-temp', text: Math.round(c.temperature_2m) + '°', title: u }), el('div', { class: 'wx-txt', text: txt })),
            el('div', { class: 'wx-side' }, el('div', { class: 'wx-loc', text: wopt('weatherLocation', '') }),
              el('div', { class: 'wx-sub', text: `Feels ${Math.round(c.apparent_temperature)}° · ${Math.round(c.relative_humidity_2m)}%` }),
              el('div', { class: 'wx-sub', text: `Wind ${Math.round(c.wind_speed_10m)} km/h` }),
              el('div', { class: 'wx-sub', text: `H ${Math.round(d.temperature_2m_max[0])}° L ${Math.round(d.temperature_2m_min[0])}°` }))),
          ctx.opts.forecast === false ? null : el('div', { class: 'wx-days' }, ...days));
      };
      const key = () => `wg-wx:${wopt('weatherLat', 0)},${wopt('weatherLon', 0)},${unit()}`;
      const load = async () => {
        if (W.get('privacy.offline')) { msg('Offline mode is on (Settings → Privacy).'); return; }
        const k = key();
        try {
          const cached = JSON.parse(localStorage.getItem(k) || 'null');
          if (cached && Date.now() - cached.at < 10 * 60 * 1000) { draw(cached.j); return; }
          if (cached) draw(cached.j);
        } catch (e) { /* ignore */ }
        if (!box.firstChild) msg('Loading weather…');
        try {
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${wopt('weatherLat', 52.37)}&longitude=${wopt('weatherLon', 4.9)}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=5&timezone=auto&temperature_unit=${unit() === 'f' ? 'fahrenheit' : 'celsius'}&wind_speed_unit=kmh`;
          const r = await fetch(url);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const j = await r.json();
          try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), j })); } catch (e) { /* ignore */ }
          draw(j);
        } catch (e) { if (!box.querySelector('.wx-top')) msg('Weather unavailable (offline?)'); }
      };
      load();
      ctx.interval(load, 15 * 60 * 1000);
    },
  });

  // ------------------------------------------------------------ stat widgets
  const gauge = (key, label, icon, pick) => ({
    name: label, icon, group: 'System', size: [200, 150], min: [120, 100],
    opts: [{ k: 'graph', label: 'Show graph', type: 'bool', def: true }],
    build(ctx) {
      const ring = ringEl(), sp = sparkEl();
      const t1 = el('div', { class: 'gw-v' }), t2 = el('div', { class: 'gw-s' });
      const head = el('div', { class: 'gw-h', html: W.icon(icon, 14, 2) + '<span>' + esc(label) + '</span>' });
      const info = el('div', { class: 'gw-i' }, t1, t2);
      const graph = el('div', { class: 'gw-g' }, sp);
      ctx.root.append(el('div', { class: 'gw' }, head, el('div', { class: 'gw-m' }, ring, info), graph));
      ctx.stats((s, H) => {
        const r = pick(s, H);
        graph.style.display = ctx.opts.graph === false ? 'none' : '';
        if (r.na) { ring.set(0, '–'); t1.textContent = 'N/A'; t2.textContent = r.na; sp.set([], 100); return; }
        ring.set(r.pct, Math.round(r.pct) + '%');
        t1.textContent = r.main; t2.textContent = r.sub || '';
        sp.set(r.hist, 100);
      });
    },
  });
  def('cpu', gauge('cpu', 'CPU', 'cpu', (s, H) => ({ pct: s.cpu, main: Math.round(s.cpu) + '%', sub: 'Processor load', hist: H.cpu })));
  def('ram', gauge('ram', 'Memory', 'archive', (s, H) => {
    const pct = s.ramTotal ? (s.ramUsed / s.ramTotal) * 100 : 0;
    return { pct, main: W.fmtBytes(s.ramUsed), sub: 'of ' + W.fmtBytes(s.ramTotal), hist: H.ram };
  }));
  def('gpu', gauge('gpu', 'GPU', 'monitor', (s, H) => (s.gpu == null ? { na: 'No GPU counter on this PC' } : { pct: s.gpu, main: Math.round(s.gpu) + '%', sub: 'Graphics load', hist: H.gpu })));

  def('network', {
    name: 'Network speed', icon: 'network', group: 'System', size: [240, 130], min: [150, 90],
    opts: [{ k: 'graph', label: 'Show graph', type: 'bool', def: true }],
    build(ctx) {
      const dn = el('b'), up = el('b'), sp = sparkEl();
      ctx.root.append(el('div', { class: 'nw' },
        el('div', { class: 'gw-h', html: W.icon('network', 14, 2) + '<span>Network</span>' }),
        el('div', { class: 'nw-r' }, el('div', { class: 'nw-c' }, el('span', { text: '↓ Download' }), dn), el('div', { class: 'nw-c' }, el('span', { text: '↑ Upload' }), up)),
        el('div', { class: 'gw-g' }, sp)));
      ctx.stats((s, H) => {
        dn.textContent = W.fmtSpeed(s.netDown); up.textContent = W.fmtSpeed(s.netUp);
        sp.parentNode.style.display = ctx.opts.graph === false ? 'none' : '';
        sp.set(H.down, Math.max(50 * 1024, ...H.down));
      });
    },
  });

  def('system', {
    name: 'System performance', icon: 'gauge', group: 'System', size: [260, 170], min: [180, 120],
    opts: [{ k: 'showUptime', label: 'Show uptime', type: 'bool', def: true }],
    build(ctx) {
      const rows = {};
      const mk = (id, label) => { const f = el('i'), v = el('b'); rows[id] = { f, v }; return el('div', { class: 'sy-r' }, el('span', { text: label }), el('div', { class: 'sy-bar' }, f), v); };
      const up = el('div', { class: 'sy-up' });
      ctx.root.append(el('div', { class: 'sy' }, el('div', { class: 'gw-h', html: W.icon('gauge', 14, 2) + '<span>System</span>' }), mk('cpu', 'CPU'), mk('ram', 'RAM'), mk('gpu', 'GPU'), mk('net', 'NET'), up));
      ctx.stats((s) => {
        const set = (id, pct, txt) => { rows[id].f.style.width = clamp(pct, 0, 100) + '%'; rows[id].v.textContent = txt; };
        set('cpu', s.cpu, Math.round(s.cpu) + '%');
        const rp = s.ramTotal ? (s.ramUsed / s.ramTotal) * 100 : 0;
        set('ram', rp, Math.round(rp) + '%');
        if (s.gpu == null) set('gpu', 0, 'n/a'); else set('gpu', s.gpu, Math.round(s.gpu) + '%');
        set('net', clamp(((s.netDown + s.netUp) / (12.5 * 1024 * 1024)) * 100, 0, 100), '↓' + W.fmtBytes(s.netDown));
        const h = Math.floor(s.uptime / 3600), m = Math.floor((s.uptime % 3600) / 60);
        up.textContent = ctx.opts.showUptime === false ? '' : `Uptime ${h >= 24 ? Math.floor(h / 24) + 'd ' + (h % 24) : h}h ${m}m`;
      });
    },
  });

  def('battery', {
    name: 'Battery', icon: 'battery', group: 'System', size: [220, 110], min: [140, 80],
    opts: [{ k: 'showTime', label: 'Show time remaining', type: 'bool', def: true }],
    build(ctx) {
      const pct = el('div', { class: 'bt-p' }), st = el('div', { class: 'bt-s' }), fill = el('i');
      ctx.root.append(el('div', { class: 'bt' }, el('div', { class: 'gw-h', html: W.icon('battery', 14, 2) + '<span>Battery</span>' }), pct, el('div', { class: 'bt-bar' }, fill), st));
      const draw = (b) => {
        if (!b || !b.has) { pct.textContent = '—'; st.textContent = 'No battery detected (desktop PC)'; fill.style.width = '0'; return; }
        const p = b.percent == null ? 0 : b.percent;
        pct.textContent = (b.percent == null ? '?' : p) + '%';
        fill.style.width = p + '%';
        fill.style.background = p <= 20 && !b.plugged ? '#ff453a' : p <= 40 && !b.plugged ? '#ff9f0a' : '';
        const mins = ctx.opts.showTime !== false && b.minutes != null && !b.plugged ? ` · ${Math.floor(b.minutes / 60)}h ${b.minutes % 60}m left` : '';
        st.textContent = (b.charging ? 'Charging' : b.plugged ? 'Plugged in' : 'On battery') + mins;
      };
      ctx.stats((s) => draw(s.battery));
    },
  });

  // ------------------------------------------------------------- media/volume
  def('music', {
    name: 'Music', icon: 'music', group: 'Media', size: [280, 120], min: [200, 90],
    opts: [{ k: 'showArt', label: 'Album art', type: 'bool', def: true }],
    build(ctx) {
      const art = el('div', { class: 'mu-art' }), t1 = el('div', { class: 'mu-t' }), t2 = el('div', { class: 'mu-a' });
      const btn = (ic, act, sz) => el('button', { class: 'mu-b', html: W.icon(ic, sz || 16), onclick: (e) => { e.stopPropagation(); W.invoke('media_control', { action: act }).then(() => setTimeout(poll, 300)).catch(() => {}); } });
      const play = btn('play', 'toggle', 20);
      ctx.root.append(el('div', { class: 'mu' }, art, el('div', { class: 'mu-m' }, t1, t2, el('div', { class: 'mu-c' }, btn('prev', 'prev'), play, btn('next', 'next')))));
      async function poll() {
        let m;
        try { m = await W.invoke('media_info'); } catch (e) { m = { active: false }; }
        art.style.display = ctx.opts.showArt === false ? 'none' : '';
        if (!m.active) { t1.textContent = 'Nothing playing'; t2.textContent = 'Start music in any app'; art.style.backgroundImage = ''; play.innerHTML = W.icon('play', 20); return; }
        t1.textContent = m.title || 'Unknown'; t2.textContent = m.artist || '';
        art.style.backgroundImage = m.art ? `url("${m.art}")` : '';
        play.innerHTML = W.icon(m.playing ? 'pause' : 'play', 20);
      }
      poll();
      ctx.interval(poll, 2500);
    },
  });

  def('volume', {
    name: 'Volume', icon: 'volume', group: 'Media', size: [240, 90], min: [150, 70],
    opts: [{ k: 'showPercent', label: 'Show percentage', type: 'bool', def: true }],
    build(ctx) {
      let vol = { level: 0.5, muted: false };
      const ico = el('button', { class: 'vo-i' }), pc = el('b', { class: 'vo-p' });
      const inp = el('input', { type: 'range', min: 0, max: 100, step: 1, value: 50 });
      ctx.root.append(el('div', { class: 'vo' }, ico, inp, pc));
      const draw = () => {
        const v = vol.muted ? 0 : vol.level;
        ico.innerHTML = W.icon(v === 0 ? 'mute' : 'volume', 18, 2);
        if (document.activeElement !== inp) inp.value = Math.round(v * 100);
        inp.style.setProperty('--p', inp.value + '%');
        pc.textContent = ctx.opts.showPercent === false ? '' : Math.round(v * 100) + '%';
      };
      let lastSet = 0;
      inp.addEventListener('input', () => {
        inp.style.setProperty('--p', inp.value + '%');
        vol.level = inp.value / 100;
        if (vol.muted && vol.level > 0) { vol.muted = false; W.invoke('volume_mute', { muted: false }).catch(() => {}); }
        pc.textContent = ctx.opts.showPercent === false ? '' : inp.value + '%';
        const n = performance.now();
        if (n - lastSet > 60) { lastSet = n; W.invoke('volume_set', { level: vol.level }).catch(() => {}); }
      });
      inp.addEventListener('change', () => W.invoke('volume_set', { level: inp.value / 100 }).catch(() => {}));
      ico.addEventListener('click', () => { vol.muted = !vol.muted; W.invoke('volume_mute', { muted: vol.muted }).catch(() => {}); draw(); });
      const poll = async () => { try { vol = await W.invoke('volume_get'); draw(); } catch (e) { pc.textContent = 'n/a'; } };
      poll();
      ctx.interval(poll, 3000);
    },
  });

  // ---------------------------------------------------------------- notes/todo
  def('notes', {
    name: 'Notes', icon: 'note', group: 'Productivity', size: [260, 200], min: [150, 110],
    opts: [
      { k: 'fontSize', label: 'Text size', type: 'range', def: 14, min: 11, max: 24, step: 1 },
      { k: 'text', type: 'hidden', def: '' },
    ],
    build(ctx) {
      const ta = el('textarea', { class: 'nt', placeholder: 'Write a note…', spellcheck: 'false' });
      ta.value = ctx.opts.text || '';
      ta.style.fontSize = (ctx.opts.fontSize || 14) + 'px';
      const save = W.debounce(() => ctx.save({ text: ta.value }), 400);
      ta.addEventListener('input', save);
      ta.addEventListener('blur', () => ctx.save({ text: ta.value }));
      ctx.root.append(el('div', { class: 'ntw' }, ta));
    },
  });

  def('todo', {
    name: 'To-do list', icon: 'todo', group: 'Productivity', size: [260, 240], min: [170, 130],
    opts: [
      { k: 'hideDone', label: 'Hide completed', type: 'bool', def: false },
      { k: 'items', type: 'hidden', def: [] },
    ],
    build(ctx) {
      let items = Array.isArray(ctx.opts.items) ? ctx.opts.items.map((x) => ({ ...x })) : [];
      const list = el('div', { class: 'td-l' });
      const inp = el('input', { type: 'text', class: 'td-i', placeholder: 'Add a task…' });
      const persist = () => ctx.save({ items });
      const draw = () => {
        list.replaceChildren(...items.map((it, i) => {
          if (it.done && ctx.opts.hideDone) return null;
          return el('div', { class: 'td-r' + (it.done ? ' done' : '') },
            el('div', { class: 'td-c', html: it.done ? W.icon('check', 12, 3) : '', onclick: () => { it.done = !it.done; persist(); draw(); } }),
            el('span', { text: it.t }),
            el('button', { class: 'td-x', html: W.icon('x', 12, 2.2), onclick: () => { items.splice(i, 1); persist(); draw(); } }));
        }));
        const left = items.filter((x) => !x.done).length;
        cnt.textContent = items.length ? `${left} left` : '';
      };
      const cnt = el('span', { class: 'td-n' });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && inp.value.trim()) { items.push({ t: inp.value.trim(), done: false }); inp.value = ''; persist(); draw(); } });
      ctx.root.append(el('div', { class: 'td' }, el('div', { class: 'gw-h', html: W.icon('todo', 14, 2) + '<span>To-do</span>' }, cnt), list, inp));
      draw();
    },
  });

  // ------------------------------------------------------------------ custom
  def('countdown', {
    name: 'Countdown', icon: 'timer', group: 'Custom', size: [240, 120], min: [150, 80],
    opts: [
      { k: 'label', label: 'Label', type: 'text', def: 'New Year', placeholder: 'Event name' },
      { k: 'target', label: 'Date & time', type: 'datetime', def: '' },
    ],
    build(ctx) {
      const lab = el('div', { class: 'cd-l' }), val = el('div', { class: 'cd-v' }), sub = el('div', { class: 'cd-s' });
      ctx.root.append(el('div', { class: 'cd' }, lab, val, sub));
      const tick = () => {
        lab.textContent = ctx.opts.label || 'Countdown';
        const t = new Date(ctx.opts.target || (new Date().getFullYear() + 1) + '-01-01T00:00').getTime();
        let ms = t - Date.now();
        if (isNaN(t)) { val.textContent = '—'; sub.textContent = 'Pick a date in the widget options'; return; }
        if (ms <= 0) { val.textContent = '🎉'; sub.textContent = 'It is time!'; return; }
        const d = Math.floor(ms / 864e5); ms -= d * 864e5;
        const h = Math.floor(ms / 36e5); ms -= h * 36e5;
        const m = Math.floor(ms / 6e4);
        val.textContent = d > 0 ? `${d}d ${h}h` : `${h}h ${m}m`;
        sub.textContent = d > 0 ? `${m} min` : 'remaining';
      };
      tick();
      ctx.interval(tick, 15000);
    },
  });

  def('custom-text', {
    name: 'Text', icon: 'edit', group: 'Custom', size: [240, 110], min: [80, 40],
    opts: [
      { k: 'text', label: 'Text', type: 'textarea', def: 'Hello Winglass' },
      { k: 'size', label: 'Font size', type: 'range', def: 22, min: 10, max: 80, step: 1 },
      { k: 'align', label: 'Alignment', type: 'select', def: 'center', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
      { k: 'bold', label: 'Bold', type: 'bool', def: true },
    ],
    build(ctx) {
      const o = ctx.opts;
      const d = el('div', { class: 'ctx', text: o.text ?? 'Hello Winglass' });
      d.style.fontSize = (o.size || 22) + 'px'; d.style.textAlign = o.align || 'center'; d.style.fontWeight = o.bold === false ? 400 : 700;
      ctx.root.append(d);
    },
  });

  def('custom-image', {
    name: 'Image', icon: 'image', group: 'Custom', size: [240, 160], min: [60, 60],
    opts: [
      { k: 'src', label: 'Image file or URL', type: 'file', def: '', filters: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] },
      { k: 'fit', label: 'Fit', type: 'select', def: 'cover', options: [['cover', 'Fill'], ['contain', 'Fit inside']] },
    ],
    build(ctx) {
      const s = ctx.opts.src;
      const box = el('div', { class: 'cim' });
      if (!s) box.append(el('div', { class: 'wx-msg', text: 'Choose an image in the widget options' }));
      else { box.style.backgroundImage = `url("${/^https?:|^data:/i.test(s) ? s : W.fileSrc(s)}")`; box.style.backgroundSize = ctx.opts.fit || 'cover'; }
      ctx.root.append(box);
    },
  });

  def('custom-web', {
    name: 'Web page', icon: 'globe', group: 'Custom', size: [360, 260], min: [120, 90],
    opts: [
      { k: 'url', label: 'Address (https://…)', type: 'text', def: '', placeholder: 'https://example.com' },
      { k: 'refreshMin', label: 'Reload every (minutes, 0 = never)', type: 'number', def: 0, min: 0, max: 1440, step: 1 },
      { k: 'interactive', label: 'Interactive', type: 'bool', def: true },
    ],
    build(ctx) {
      const u = String(ctx.opts.url || '').trim();
      if (!/^https?:\/\//i.test(u)) { ctx.root.append(el('div', { class: 'wx-msg', text: 'Enter a web address in the widget options.' })); return; }
      if (W.get('privacy.offline')) { ctx.root.append(el('div', { class: 'wx-msg', text: 'Offline mode is on (Settings → Privacy).' })); return; }
      const f = el('iframe', { class: 'cwb', src: u, referrerpolicy: 'no-referrer', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups' });
      if (ctx.opts.interactive === false) f.style.pointerEvents = 'none';
      ctx.root.append(f, el('div', { class: 'cwb-note', text: 'Some sites refuse to be embedded.' }));
      if (ctx.opts.refreshMin > 0) ctx.interval(() => { f.src = u; }, ctx.opts.refreshMin * 60000);
    },
  });

  def('custom-html', {
    name: 'HTML / CSS', icon: 'code', group: 'Custom', size: [260, 160], min: [80, 60],
    opts: [{ k: 'html', label: 'HTML & CSS (scripts are disabled)', type: 'textarea', def: '<div style="display:grid;place-items:center;height:100%;font:700 22px system-ui;color:#fff">Custom</div>' }],
    build(ctx) {
      const f = el('iframe', { class: 'cwb', sandbox: '' });
      f.srcdoc = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:transparent;font-family:system-ui,sans-serif;color:#fff}</style>${ctx.opts.html || ''}`;
      ctx.root.append(f);
    },
  });

  def('launcher', {
    name: 'Launcher', icon: 'rocket', group: 'Custom', size: [150, 110], min: [80, 70],
    opts: [
      { k: 'label', label: 'Label', type: 'text', def: 'Launch', placeholder: 'Name' },
      { k: 'target', label: 'App, file, folder or URL', type: 'file', def: '', filters: ['exe', 'lnk', 'bat', 'url'] },
    ],
    build(ctx) {
      const ic = el('div', { class: 'lc-i', html: W.letterTile(ctx.opts.label || 'L') });
      const b = el('button', { class: 'lc', title: ctx.opts.target || '' }, ic, el('span', { text: ctx.opts.label || 'Launch' }));
      const tg = String(ctx.opts.target || '');
      if (tg && !/^https?:/i.test(tg)) W.invoke('get_icon', { path: tg }).then((u) => { if (u) ic.innerHTML = `<img alt="" src="${u}">`; }).catch(() => {});
      b.addEventListener('click', () => {
        if (ctx.edit) return;
        if (!tg) return;
        if (/^https?:/i.test(tg)) W.invoke('open_uri', { uri: tg }).catch(() => {});
        else W.invoke('launch', { path: tg }).catch(() => {});
      });
      ctx.root.append(b);
    },
  });

  // ------------------------------------------------------------------- public
  const sigOf = (it) => it.type + '|' + JSON.stringify(it.opts || {});
  function create(item, env = {}) {
    const d = T[item.type] || T['custom-text'];
    const root = el('div', { class: 'wd-body wt-' + item.type });
    const cleanups = [];
    const inst = { el: root, def: d, sig: sigOf(item), item };
    const ctx = {
      item, opts: item.opts || {}, root, preview: !!env.preview, edit: false,
      interval(fn, ms) { const id = setInterval(fn, ms); cleanups.push(() => clearInterval(id)); return id; },
      stats(cb) { cleanups.push(feed.sub(cb)); },
      save(patch) {
        if (env.preview) return;
        const items = (W.get('widgets.items') || []).map((x) => (x.id === item.id ? { ...x, opts: { ...(x.opts || {}), ...patch } } : x));
        const cur = items.find((x) => x.id === item.id);
        if (cur) inst.sig = sigOf(cur);
        ctx.opts = { ...ctx.opts, ...patch };
        W.set('widgets.items', items);
      },
    };
    try { (d.build(ctx) || {}); } catch (e) { root.textContent = 'Widget error: ' + e.message; console.error(e); }
    inst.setEdit = (on) => { ctx.edit = on; root.classList.toggle('editing', on); };
    inst.destroy = () => { cleanups.forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); cleanups.length = 0; };
    inst.stale = (it) => sigOf(it) !== inst.sig;
    return inst;
  }

  /** Apply the per-widget frame style (glass / solid / clear / plain + accent) to a .wd element. */
  function frame(node, item) {
    const o = item.opts || {};
    node.className = 'wd glass sm style-' + (o.style || 'glass') + (node.classList.contains('editing') ? ' editing' : '') + (node.classList.contains('sel') ? ' sel' : '');
    if (o.accent) { node.style.setProperty('--accent', o.accent); node.style.setProperty('--accent-rgb', W.hexToRgb(o.accent).join(',')); }
    else { node.style.removeProperty('--accent'); node.style.removeProperty('--accent-rgb'); }
  }

  /** Build an options editor for a widget item. onChange(optsPatch). */
  function optionsForm(item, onChange) {
    const d = T[item.type];
    const wrap = el('div', { class: 'of' });
    if (!d) return wrap;
    const o = item.opts || {};
    const fields = [...COMMON, ...d.opts.filter((f) => f.type !== 'hidden')];
    for (const f of fields) {
      const cur = o[f.k] === undefined ? f.def : o[f.k];
      let ctl;
      if (f.type === 'bool') {
        ctl = el('div', { class: 'toggle' + (cur ? ' on' : ''), onclick: (e) => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); onChange({ [f.k]: on }); } });
      } else if (f.type === 'select') {
        ctl = el('select', { onchange: (e) => onChange({ [f.k]: e.target.value }) }, ...f.options.map(([v, l]) => el('option', { value: v, selected: v === cur ? true : null, text: l })));
      } else if (f.type === 'range' || f.type === 'number') {
        const inp = el('input', { type: f.type === 'range' ? 'range' : 'number', min: f.min, max: f.max, step: f.step || 1, value: cur });
        const lab = el('span', { class: 'of-v', text: f.type === 'range' ? String(cur) : '' });
        if (f.type === 'range') inp.style.setProperty('--p', ((cur - f.min) / (f.max - f.min)) * 100 + '%');
        inp.addEventListener('input', () => {
          const v = +inp.value;
          if (f.type === 'range') { inp.style.setProperty('--p', ((v - f.min) / (f.max - f.min)) * 100 + '%'); lab.textContent = String(v); }
          if (!isNaN(v)) onChange({ [f.k]: v });
        });
        ctl = el('div', { class: 'of-rg' }, inp, f.type === 'range' ? lab : null);
      } else if (f.type === 'color') {
        const inp = el('input', { type: 'color', value: cur || '#0a84ff' });
        inp.addEventListener('input', () => onChange({ [f.k]: inp.value }));
        ctl = el('div', { class: 'of-rg' }, inp, f.allowEmpty ? el('button', { class: 'btn sm', text: 'Default', onclick: () => onChange({ [f.k]: '' }) }) : null);
      } else if (f.type === 'textarea') {
        ctl = el('textarea', { rows: 4, spellcheck: 'false' });
        ctl.value = cur || '';
        ctl.addEventListener('input', W.debounce(() => onChange({ [f.k]: ctl.value }), 300));
      } else if (f.type === 'datetime') {
        ctl = el('input', { type: 'datetime-local', value: cur || '' });
        ctl.addEventListener('change', () => onChange({ [f.k]: ctl.value }));
      } else if (f.type === 'file') {
        const inp = el('input', { type: 'text', value: cur || '', placeholder: 'Path or URL' });
        inp.addEventListener('change', () => onChange({ [f.k]: inp.value.trim() }));
        const pick = el('button', { class: 'btn sm', text: 'Browse…', onclick: async () => {
          try {
            const r = await W.dialog.open({ multiple: false, filters: f.filters && f.k === 'src' ? [{ name: 'Images', extensions: f.filters }] : undefined });
            const p = Array.isArray(r) ? r[0] : r;
            if (p) { inp.value = p; onChange({ [f.k]: p }); }
          } catch (e) { /* cancelled */ }
        } });
        ctl = el('div', { class: 'of-rg' }, inp, pick);
      } else {
        ctl = el('input', { type: 'text', value: cur ?? '', placeholder: f.placeholder || '' });
        ctl.addEventListener('input', W.debounce(() => onChange({ [f.k]: ctl.value }), 300));
      }
      wrap.append(el('div', { class: 'of-r' + (f.type === 'textarea' ? ' col' : '') }, el('label', { text: f.label }), ctl));
    }
    return wrap;
  }

  W.widgetLib = {
    types: T,
    create, frame, optionsForm, sigOf,
    catalog: () => Object.values(T).map((d) => ({ type: d.type, name: d.name, icon: d.icon, group: d.group, size: d.size, min: d.min })),
    newItem(type, x = 40, y = 70) {
      const d = T[type];
      const opts = {};
      for (const f of d.opts) if (f.def !== undefined && f.def !== '' && !(Array.isArray(f.def) && !f.def.length)) opts[f.k] = f.def;
      return { id: 'w-' + W.uid(), type, x, y, w: d.size[0], h: d.size[1], opts };
    },
    feed,
  };
})();
