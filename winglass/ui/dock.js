/* Winglass dock: spring-driven magnification, gliding highlight, bounce, drag & drop, previews. */
(async () => {
  'use strict';
  await W.init();
  const { $, clamp, el } = W;
  const primary = W.label === 'dock-0';
  const stage = $('#stage'), layer = $('#layer'), pill = $('#pill'), itemsEl = $('#items'), glideEl = $('#glide'),
    tipEl = $('#tip'), prevEl = $('#prev'), ctxEl = $('#ctx'), pimg = $('#pill .pimg');
  const S = (W.state = {
    items: [], windows: [], cursor: null, inside: false, insideDock: false, hoverKey: null, drag: null, press: null,
    userHidden: false, gaming: false, overlapped: false, autoHidden: false, hideTimer: 0, softUntil: 0,
    onBattery: false, binFull: false, menu: false, prevTimer: 0, prevHideT: 0, prevHover: false, restLen: 0,
    justDragged: 0, ccOpen: false, A: W.anim(),
  });
  W.windows = [];
  W.dock = {};
  const cfg = () => W.settings.dock;
  const reveal = new W.Spring(0, 200, 20, 1);
  const shiftSp = new W.Spring(0, 320, 30, 1);
  const gC = new W.Spring(0, 420, 34, 1), gS = new W.Spring(0, 420, 34, 1), gA = new W.Spring(0, 380, 36, 1);
  let D = {};

  // ------------------------------------------------------------ dimensions
  function dims() {
    const d = cfg(), k = d.scale / 100, pos = d.position, horiz = pos === 'bottom' || pos === 'top';
    const bar = d.style === 'bar';
    const size = d.iconSize * k, sp = d.spacing * k, pad = d.padding * k, margin = bar ? 0 : d.margin;
    const topbarH = primary && W.get('topbar.enabled') ? W.get('topbar.height') : 0;
    const thick = size + pad * 2;
    const mw = innerWidth, mh = innerHeight;
    const winMain = horiz ? mw : mh;
    const center = horiz ? mw / 2 : topbarH + (mh - topbarH) / 2;
    let cross0;
    if (pos === 'bottom') cross0 = mh - margin - thick;
    else if (pos === 'top') cross0 = margin + topbarH;
    else if (pos === 'left') cross0 = margin;
    else cross0 = mw - margin - thick;
    return { d, k, bar, pos, horiz, size, sp, pad, margin, topbarH, thick, winMain, center, cross0, mag: d.magnification };
  }
  D = dims();
  const towardEdgeSign = () => (D.pos === 'bottom' || D.pos === 'right' ? 1 : -1); // + : edge is at larger coord

  // ----------------------------------------------------------------- model
  const PRETTY = {
    'msedge.exe': 'Microsoft Edge', 'chrome.exe': 'Google Chrome', 'firefox.exe': 'Firefox', 'code.exe': 'Visual Studio Code',
    'explorer.exe': 'File Explorer', 'windowsterminal.exe': 'Terminal', 'spotify.exe': 'Spotify', 'discord.exe': 'Discord',
    'slack.exe': 'Slack', 'teams.exe': 'Teams', 'ms-teams.exe': 'Teams', 'notepad.exe': 'Notepad', 'winword.exe': 'Word',
    'excel.exe': 'Excel', 'powerpnt.exe': 'PowerPoint', 'outlook.exe': 'Outlook', 'calc.exe': 'Calculator',
    'calculatorapp.exe': 'Calculator', 'steam.exe': 'Steam', 'vlc.exe': 'VLC', 'obs64.exe': 'OBS Studio', 'brave.exe': 'Brave',
    'taskmgr.exe': 'Task Manager', 'mspaint.exe': 'Paint', 'cmd.exe': 'Command Prompt', 'powershell.exe': 'PowerShell',
    'pwsh.exe': 'PowerShell', 'devenv.exe': 'Visual Studio', 'figma.exe': 'Figma', 'notion.exe': 'Notion', 'telegram.exe': 'Telegram',
    'whatsapp.exe': 'WhatsApp', 'zoom.exe': 'Zoom',
  };
  const prettyName = (exe) => PRETTY[exe] || exe.replace(/\.exe$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  W.prettyName = prettyName;
  const exeKeyOf = (p) => {
    if (p.exe) return p.exe.toLowerCase();
    const b = W.baseName(p.path || '').toLowerCase();
    return b.endsWith('.exe') ? b : '';
  };
  function groupWindows() {
    const m = new Map();
    for (const w of S.windows) {
      const k = W.baseName(w.exe).toLowerCase();
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(w);
    }
    return m;
  }
  function buildModel() {
    const d = cfg(), groups = groupWindows(), used = new Set(), model = [];
    for (const p of d.pinned || []) {
      if (p.type === 'special') { model.push({ key: p.id, kind: 'special', ref: p, name: p.name, action: p.action, pinned: true, wins: [] }); continue; }
      const key = exeKeyOf(p);
      if (key) used.add(key);
      model.push({ key: p.id, kind: 'app', pinned: true, ref: p, name: p.name, exe: key, path: p.path, wins: key ? groups.get(key) || [] : [] });
    }
    if (d.showRunning && d.showRunningNotPinned) {
      const extras = [...groups.entries()].filter(([k]) => !used.has(k));
      if (extras.length) {
        if (d.showSeparator) model.push({ key: 'sep-run', kind: 'sep' });
        for (const [k, ws] of extras) model.push({ key: 'run:' + k, kind: 'app', pinned: false, name: prettyName(k), exe: k, path: ws[0].exe, wins: ws });
      }
    }
    if (d.showRecycleBin) {
      if (d.showSeparator) model.push({ key: 'sep-bin', kind: 'sep' });
      model.push({ key: 'bin', kind: 'bin', name: 'Recycle Bin', wins: [] });
    }
    return model;
  }

  // ----------------------------------------------------------------- icons
  const iconCache = new Map();
  async function sysIcon(path, hwnd) {
    if (path && iconCache.has(path)) return iconCache.get(path);
    let url = null;
    if (path) { try { url = await W.invoke('get_icon', { path }); } catch (e) { /* fall through */ } }
    if (!url && hwnd) { try { url = await W.invoke('get_window_icon', { hwnd }); } catch (e) { /* none */ } }
    if (url && path) iconCache.set(path, url);
    return url;
  }
  const mkImg = (src, onerr) => { const i = new Image(); i.draggable = false; i.alt = ''; i.onerror = onerr; i.src = src; return i; };
  function setTint(it, url) {
    const t = !!W.get('icons.tintAccent');
    it.ico.classList.toggle('tint', t);
    it.ico.style.webkitMaskImage = t ? `url("${url}")` : '';
  }
  const iconSigOf = (it) => [it.kind, it.action, it.exe, it.path, it.binFull, (W.get('icons.overrides') || {})[it.exe || it.key] || '', W.get('icons.customFolder'), W.get('icons.tintAccent')].join('|');
  async function loadIcon(it) {
    const token = (it.iconToken = (it.iconToken || 0) + 1);
    if (it.kind === 'special') { it.ico.innerHTML = W.tileIcon(it.action === 'start' ? 'start' : it.action === 'controlcenter' ? 'controlcenter' : 'settings'); return; }
    if (it.kind === 'bin') { it.ico.innerHTML = W.tileIcon(S.binFull ? 'bin-full' : 'bin'); return; }
    const key = it.exe || it.key;
    const fallback = async () => {
      const url = await sysIcon(it.path, it.wins[0] && it.wins[0].hwnd);
      if (token !== it.iconToken) return;
      if (url) { it.ico.replaceChildren(mkImg(url, () => { it.ico.innerHTML = W.letterTile(it.name); })); setTint(it, url); }
      else it.ico.innerHTML = W.letterTile(it.name);
    };
    const ov = (W.get('icons.overrides') || {})[key];
    if (ov) { const src = W.fileSrc(ov); it.ico.replaceChildren(mkImg(src, fallback)); setTint(it, src); return; }
    const folder = W.get('icons.customFolder');
    if (folder) {
      const stem = W.stem(it.exe || it.path || it.name);
      const tries = [`${folder}\\${stem}.png`, `${folder}\\${stem}.ico`];
      let i = 0;
      const next = () => {
        if (token !== it.iconToken) return;
        if (i >= tries.length) return fallback();
        const src = W.fileSrc(tries[i++]);
        it.ico.replaceChildren(mkImg(src, next));
        setTint(it, src);
      };
      next();
      return;
    }
    await fallback();
  }

  // ----------------------------------------------------------------- items
  function createItem(m) {
    const it = {
      key: m.key, kind: m.kind, name: m.name || '', wins: [], pinned: !!m.pinned, ref: m.ref, exe: m.exe || '', path: m.path || '',
      action: m.action, pop: new W.Spring(0, 260, 24, 1), mag: new W.Spring(1, 260, 22, 1), rot: new W.Spring(0, 240, 20, 1),
      sx: null, tx: 0, svx: 0, w: 0, bw: 0, restW: 0, bounce: null, leaving: false, running: false, active: false, iconSig: '',
    };
    it.pop.t = 1;
    if (m.kind === 'sep') {
      it.el = el('div', { class: 'sep' });
    } else {
      it.ico = el('div', { class: 'ico' });
      it.wrap = el('div', { class: 'ico-wrap' }, it.ico);
      it.badge = el('div', { class: 'badge hidden' });
      it.el = el('div', { class: 'item', 'data-key': m.key }, it.wrap, it.badge);
      it.dot = el('div', { class: 'dot' });
      itemsEl.append(it.dot);
    }
    itemsEl.append(it.el);
    return it;
  }
  function applyModel(it, m) {
    it.name = m.name || it.name; it.pinned = !!m.pinned; it.ref = m.ref; it.kind = m.kind; it.action = m.action;
    if (m.exe != null) it.exe = m.exe;
    if (m.path) it.path = m.path;
    it.wins = m.wins || [];
    it.running = it.wins.length > 0;
    it.active = it.wins.some((w) => w.foreground);
    if (it.kind === 'sep') return;
    it.el.classList.toggle('running', it.running);
    const badges = W.get('dock.showBadges') && !W.get('notifications.focus');
    const n = badges ? it.wins.reduce((a, w) => a + (w.badge || 0), 0) : 0;
    it.badge.classList.toggle('hidden', n <= 0);
    if (n > 0) it.badge.textContent = n > 99 ? '99+' : String(n);
    it.binFull = S.binFull;
    const sig = iconSigOf(it);
    if (sig !== it.iconSig) { it.iconSig = sig; loadIcon(it); }
  }
  function reconcile(model) {
    const old = new Map(S.items.map((i) => [i.key, i]));
    const result = [];
    for (const m of model) {
      let it = old.get(m.key);
      if (it) { old.delete(m.key); it.leaving = false; it.pop.t = 1; } else it = createItem(m);
      applyModel(it, m);
      result.push(it);
    }
    // keep items that are animating out at their previous position
    const prevOrder = S.items;
    for (const gone of old.values()) {
      gone.leaving = true; gone.pop.t = 0;
      let at = 0;
      const gi = prevOrder.indexOf(gone);
      for (let i = gi - 1; i >= 0; i--) { const j = result.indexOf(prevOrder[i]); if (j >= 0) { at = j + 1; break; } }
      result.splice(at, 0, gone);
    }
    S.items = result;
    S.softUntil = performance.now() + 550;
  }
  function rebuild() { reconcile(buildModel()); reportHits(); wake(); }
  const byKey = (k) => S.items.find((i) => i.key === k);

  // ---------------------------------------------------------------- layout
  function layoutList() {
    const list = S.items.filter((i) => !(S.drag && i === S.drag.it));
    if (S.drag) list.splice(clamp(S.drag.gap, 0, list.length), 0, S.drag.gapItem);
    return list;
  }
  const crossOf = (w) => (D.pos === 'bottom' || D.pos === 'right' ? D.cross0 + D.pad + D.size - w : D.cross0 + D.pad);

  function nearDock(c) {
    if (!c) return false;
    const head = D.size * 1.25 + 10;
    let lo = -Infinity, hi = Infinity;
    if (D.pos === 'bottom' || D.pos === 'right') lo = D.cross0 - head; else hi = D.cross0 + D.thick + head;
    if (c.cross < lo || c.cross > hi) return false;
    return D.bar || Math.abs(c.main - D.center) <= S.restLen / 2 + 90;
  }

  // ------------------------------------------------------- the frame step
  const tune = (sp, A) => { sp.k = A.k; sp.c = A.c; sp.m = A.m; };
  const adv = (sp, dt, A) => { if (A.on) sp.step(dt); else sp.snap(sp.t); };

  function step(dt, now) {
    const A = (S.A = W.anim());
    D = dims();
    const d = D.d, horiz = D.horiz;
    const cur = S.cursor ? S.cursor.main : 0;
    S.insideDock = nearDock(S.cursor) && S.inside;

    // reveal (open / auto-hide)
    const hideForGame = S.gaming && W.get('gaming.hideDock');
    reveal.t = S.userHidden || hideForGame || S.autoHidden ? 0 : 1;
    tune(reveal, { k: A.k * 0.9, c: A.c, m: A.m }); adv(reveal, dt, A);

    const list = layoutList();
    let acc = 0;
    for (const it of list) {
      const bw = it.kind === 'sep' ? 2 : D.size;
      it.bw = bw; it.restW = bw * it.pop.x; it.restStart = acc; it.restCenter = acc + it.restW / 2;
      acc += it.restW + D.sp * it.pop.x;
    }
    const lastIt = list[list.length - 1];
    const restTotal = list.length ? acc - D.sp * lastIt.pop.x : 0;
    const restLen = restTotal + 2 * D.pad;
    S.restLen = restLen;
    const restLeft = D.center - restLen / 2 + D.pad;

    // magnification (cosine bell around the cursor)
    const magOn = D.mag && A.intensity > 0 && !S.drag && S.cursor && S.insideDock;
    const R = d.magnifyRadius, MS = 1 + (d.magnifyScale - 1) * A.intensity;
    for (const it of list) {
      if (it.gap) continue;
      let t = 1;
      if (magOn && it.kind !== 'sep' && !it.leaving) {
        const dd = Math.abs(cur - (restLeft + it.restCenter));
        if (dd < R) t = 1 + (MS - 1) * 0.5 * (1 + Math.cos((Math.PI * dd) / R));
      }
      it.mag.t = t; tune(it.mag, A); adv(it.mag, dt, A);
    }
    let x = 0;
    for (const it of list) { const m = it.gap ? 1 : it.mag.x; it.w = it.restW * m; it.relX = x; x += it.w + D.sp * it.pop.x; }
    const total = list.length ? x - D.sp * lastIt.pop.x : 0;
    const len = total + 2 * D.pad;
    let left = D.center - len / 2;

    // keep the magnified icon under the cursor (the dock grows, so the row shifts)
    let shiftT = 0;
    if (magOn) {
      let k = null, best = 1e9;
      for (const it of list) {
        if (it.kind === 'sep' || it.gap) continue;
        const dd = Math.abs(cur - (restLeft + it.restCenter));
        if (dd < best) { best = dd; k = it; }
      }
      if (k) {
        const u = clamp((cur - (restLeft + k.restStart)) / Math.max(k.restW, 1), 0, 1);
        const P = left + D.pad + k.relX + u * k.w;
        const lim = Math.abs(len - restLen) / 2 + 8;
        shiftT = clamp(cur - P, -lim, lim);
      }
    }
    shiftSp.t = shiftT; tune(shiftSp, { k: 300, c: 30, m: 1 }); adv(shiftSp, dt, A);
    left += shiftSp.x;
    left = clamp(left, 2, Math.max(2, D.winMain - len - 2));
    for (const it of list) it.tx = left + D.pad + it.relX;

    // soft (spring) positions while reordering / adding / removing
    const soft = !!S.drag || now < S.softUntil;
    let moving = false;
    for (const it of S.items) {
      if (S.drag && it === S.drag.it) continue;
      if (it.sx == null || !soft || !A.on) { it.sx = it.tx; it.svx = 0; }
      else {
        const a = (it.tx - it.sx) * 520 - it.svx * 34;
        it.svx += a * dt; it.sx += it.svx * dt;
        if (Math.abs(it.tx - it.sx) > 0.3 || Math.abs(it.svx) > 2) moving = true;
      }
    }

    // drag: compute the insertion gap from the pointer
    if (S.drag) {
      const dr = S.drag, pm = horiz ? dr.px : dr.py;
      const base = S.items.filter((i) => i !== dr.it);
      let gi = 0;
      base.forEach((it, i) => { if (it.kind !== 'sep' && !it.leaving && it.sx + it.w / 2 < pm) gi = i + 1; });
      const binIdx = base.findIndex((i) => i.kind === 'bin');
      if (binIdx >= 0) gi = Math.min(gi, binIdx);
      dr.gap = gi;
      const cc = horiz ? dr.py : dr.px;
      const mid = D.cross0 + D.thick / 2;
      dr.away = Math.abs(cc - mid);
      dr.removing = dr.away > D.thick * 1.5 + 36;
      dr.it.el.classList.toggle('remove-hint', dr.removing);
      if (dr.removing) showTip(dr.it, 'Remove', dr.px, dr.py - 30);
      else if (!S.hoverKey) hideTip();
    }

    // hover
    if (!S.drag) {
      const hk = hoverFromCursor();
      if (hk !== S.hoverKey) setHover(hk);
    }

    // ------------------------------------------------------------ render
    const idleFloat = A.on && d && W.get('animations.floatIdle') && !(S.onBattery && W.get('performance.pauseOnBattery'));
    for (const it of S.items) {
      if (S.drag && it === S.drag.it) continue;
      it.pop.t = it.leaving ? 0 : 1;
      tune(it.pop, { k: 240, c: 22, m: 1 }); adv(it.pop, dt, A);
      const hov = S.hoverKey === it.key;
      it.rot.t = hov && A.on ? W.get('animations.hoverRotate') * A.intensity * clamp((cur - (it.sx + it.w / 2)) / Math.max(it.w / 2, 1), -1, 1) : 0;
      tune(it.rot, A); adv(it.rot, dt, A);
      let lift = 0;
      if (it.bounce && A.on) {
        const T = 0.62 / Math.max(A.speed, 0.1);
        it.bounce.t += dt;
        const u = it.bounce.t / (0.62 / 1); // wall-time hop phase (dt already speed-scaled)
        const hop = Math.floor(u);
        if (hop > it.bounce.hops) {
          it.bounce.hops = hop;
          const done = (it.running && hop >= 1) || hop >= it.bounce.max || now > it.bounce.until;
          if (done) it.bounce = null;
        }
        if (it.bounce) { const f = u - Math.floor(u); lift = d.bounceHeight * A.intensity * 4 * f * (1 - f); }
        void T;
      } else if (it.bounce) it.bounce = null;
      renderItem(it, lift);
      if (it.leaving && it.pop.x < 0.02) { removeItem(it); }
    }
    if (S.drag) renderDragged();

    // pill
    const px = D.bar ? 0 : left, pl = D.bar ? D.winMain : len;
    const rad = D.d.style === 'bar' ? (W.get('appearance.cornerStyle') === 'square' ? 0 : W.get('appearance.cornerRadius')) : Math.min(W.get('appearance.cornerStyle') === 'square' ? 0 : W.get('appearance.cornerRadius'), D.thick / 2 + 6);
    let br = rad + 'px';
    if (D.bar) br = { bottom: `${rad}px ${rad}px 0 0`, top: `0 0 ${rad}px ${rad}px`, left: `0 ${rad}px ${rad}px 0`, right: `${rad}px 0 0 ${rad}px` }[D.pos];
    const ps = horiz ? { left: px, top: D.cross0, width: pl, height: D.thick } : { left: D.cross0, top: px, width: D.thick, height: pl };
    pill.style.transform = `translate3d(${ps.left}px,${ps.top}px,0)`;
    pill.style.width = ps.width + 'px'; pill.style.height = ps.height + 'px';
    if (pill._br !== br) { pill.style.borderRadius = br; pill._br = br; }
    S.pillRect = [ps.left, ps.top, ps.width, ps.height];

    // glide highlight
    const hv = !S.drag && S.hoverKey ? byKey(S.hoverKey) : null;
    if (hv && W.get('animations.glideHighlight') && A.on) {
      if (gA.x < 0.04) { gC.snap(hv.sx + hv.w / 2); gS.snap(hv.w + 12); }
      gC.t = hv.sx + hv.w / 2; gS.t = hv.w + 12; gA.t = 1;
    } else gA.t = 0;
    tune(gC, { k: A.k * 1.5, c: A.c * 1.35, m: A.m }); tune(gS, { k: A.k * 1.5, c: A.c * 1.35, m: A.m }); tune(gA, { k: 380, c: 36, m: 1 });
    adv(gC, dt, A); adv(gS, dt, A); adv(gA, dt, A);
    if (gA.x > 0.01) {
      const gcs = D.pad * 0.3, gt = D.thick - gcs * 2;
      const gs = horiz ? { l: gC.x - gS.x / 2, t: D.cross0 + gcs, w: gS.x, h: gt } : { l: D.cross0 + gcs, t: gC.x - gS.x / 2, w: gt, h: gS.x };
      glideEl.style.transform = `translate3d(${gs.l}px,${gs.t}px,0)`;
      glideEl.style.width = gs.w + 'px'; glideEl.style.height = gs.h + 'px';
      glideEl.style.opacity = clamp(gA.x, 0, 1);
    } else glideEl.style.opacity = 0;

    // reveal transform
    renderReveal(now, idleFloat);
    positionTip();

    return (
      !reveal.settled || !shiftSp.settled || !gA.settled || !gC.settled || !gS.settled || moving || !!S.drag ||
      S.items.some((i) => !i.pop.settled || !i.mag.settled || !i.rot.settled || i.bounce || i.leaving) || idleFloat
    );
  }

  function renderReveal(now, idleFloat) {
    const r = reveal.x, style = W.get('animations.openStyle');
    const edge = { bottom: [0, 1], top: [0, -1], left: [-1, 0], right: [1, 0] }[D.pos];
    const dist = D.thick + D.margin + 50;
    let tr = '', op = 1;
    const ox = D.horiz ? D.center : D.pos === 'left' ? 0 : innerWidth, oy = D.horiz ? (D.pos === 'top' ? 0 : innerHeight) : D.center;
    layer.style.transformOrigin = `${ox}px ${oy}px`;
    const A = S.A;
    if (!A.on || style === 'none') { op = r > 0.5 ? 1 : 0; }
    else if (style === 'slide') { const o = (1 - r) * dist; tr = `translate3d(${edge[0] * o}px,${edge[1] * o}px,0)`; op = clamp(r * 3, 0, 1); }
    else if (style === 'scale') { tr = `scale(${0.78 + 0.22 * r})`; op = clamp(r * 2.4, 0, 1); }
    else if (style === 'fade') { op = clamp(r, 0, 1); }
    else { // liquid: squash & stretch with overshoot
      const sm = 0.55 + 0.45 * r, sc = 1.45 - 0.45 * r;
      tr = D.horiz ? `scale(${sm},${sc})` : `scale(${sc},${sm})`; op = clamp(r * 2.5, 0, 1);
    }
    if (idleFloat) {
      const fl = Math.sin(now / 1000 * 1.3) * W.get('animations.floatAmount') * A.intensity;
      tr += D.horiz ? ` translate3d(0,${fl}px,0)` : ` translate3d(${fl}px,0,0)`;
    }
    if (layer._tr !== tr) { layer.style.transform = tr; layer._tr = tr; }
    const o = String(Math.round(op * 1000) / 1000);
    if (layer._op !== o) { layer.style.opacity = o; layer._op = o; }
    const hidden = reveal.x < 0.01 && reveal.t === 0;
    layer.style.visibility = hidden ? 'hidden' : 'visible';
    S.fullyHidden = hidden;
  }

  function renderItem(it, lift) {
    const s = it.w / it.bw, horiz = D.horiz;
    let x, y;
    const sign = D.pos === 'bottom' || D.pos === 'right' ? -1 : 1;
    if (it.kind === 'sep') {
      const sl = D.size * 0.62;
      const c = D.cross0 + D.pad + D.size / 2 - sl / 2;
      it.el.classList.toggle('v', !horiz);
      it.el.style.width = (horiz ? 2 : sl) + 'px'; it.el.style.height = (horiz ? sl : 2) + 'px';
      x = horiz ? it.sx : c; y = horiz ? c : it.sx;
      const tr = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${Math.max(s, 0.001).toFixed(3)})`;
      if (tr !== it.tr) { it.el.style.transform = tr; it.tr = tr; }
      return;
    }
    const c = crossOf(it.w) + sign * lift;
    x = horiz ? it.sx : c; y = horiz ? c : it.sx;
    const tr = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${Math.max(s, 0.001).toFixed(4)})`;
    if (tr !== it.tr) { it.el.style.width = D.size + 'px'; it.el.style.height = D.size + 'px'; it.el.style.transform = tr; it.tr = tr; }
    const rt = `rotate(${it.rot.x.toFixed(2)}deg)`;
    if (rt !== it.rt) { it.wrap.style.transform = rt; it.rt = rt; }
    const op = it.leaving ? clamp(it.pop.x, 0, 1) : 1;
    if (it.op !== op) { it.el.style.opacity = op; it.op = op; }
    // running indicator
    const showDot = D.d.showRunning && it.running && !it.leaving;
    const on = showDot ? (it.active ? 'dot act' : 'dot on') : 'dot';
    if (it.dotCls !== on) { it.dot.className = on; it.dotCls = on; }
    const edgeOff = Math.max(3, Math.min(D.pad * 0.5, 7));
    const dc = D.pos === 'bottom' ? D.cross0 + D.thick - edgeOff : D.pos === 'top' ? D.cross0 + edgeOff : D.pos === 'left' ? D.cross0 + edgeOff : D.cross0 + D.thick - edgeOff;
    const mc = it.sx + it.w / 2;
    const dx = (horiz ? mc : dc) - 2.5, dy = (horiz ? dc : mc) - 2.5;
    const dtr = `translate3d(${dx.toFixed(2)}px,${dy.toFixed(2)}px,0)`;
    if (dtr !== it.dtr) { it.dot.style.transform = dtr; it.dtr = dtr; }
  }

  function renderDragged() {
    const it = S.drag.it, sc = 1.18 * (it.w || D.size) / D.size || 1.18;
    const w = D.size * 1.18;
    const x = S.drag.px - w / 2, y = S.drag.py - w / 2;
    it.el.style.width = D.size + 'px'; it.el.style.height = D.size + 'px';
    it.el.style.transform = `translate3d(${x}px,${y}px,0) scale(1.18)`; it.tr = null;
    it.dot.className = 'dot';
    void sc;
  }

  function removeItem(it) {
    it.el.remove();
    if (it.dot) it.dot.remove();
    S.items = S.items.filter((i) => i !== it);
  }

  // ------------------------------------------------------- hover / tooltip
  function hoverFromCursor() {
    const c = S.cursor;
    if (!c || !S.insideDock) return null;
    for (const it of S.items) {
      if (it.kind === 'sep' || it.leaving || it.sx == null) continue;
      if (c.main >= it.sx - D.sp / 2 && c.main <= it.sx + it.w + D.sp / 2) return it.key;
    }
    return null;
  }
  function setHover(key) {
    if (S.hoverKey === key) return;
    S.hoverKey = key;
    clearTimeout(S.prevTimer);
    if (key == null) { hideTip(); schedulePrevHide(); return; }
    const it = byKey(key);
    if (!it) return;
    if (D.d.showLabels) showTip(it, it.name);
    clearTimeout(S.prevHideT);
    if (it.wins.length && D.d.showPreviews && !W.get('privacy.disablePreviews')) {
      S.prevTimer = setTimeout(() => showPreview(it), prevEl.classList.contains('show') ? 0 : D.d.previewDelay);
    } else schedulePrevHide();
  }
  let tipText = '', tipAnchor = null;
  function showTip(it, text, ax, ay) {
    if (tipText !== text) { tipEl.textContent = text; tipText = text; tipEl._w = 0; }
    tipAnchor = ax != null ? { x: ax, y: ay, free: true } : { key: it.key };
    tipEl.style.opacity = 1;
  }
  function hideTip() { tipEl.style.opacity = 0; tipAnchor = null; tipText = ''; }
  function positionTip() {
    if (!tipAnchor || tipEl.style.opacity === '0') return;
    if (!tipEl._w) { tipEl._w = tipEl.offsetWidth; tipEl._h = tipEl.offsetHeight; }
    const tw = tipEl._w, th = tipEl._h;
    let x, y;
    if (tipAnchor.free) { x = tipAnchor.x - tw / 2; y = tipAnchor.y - th; }
    else {
      const it = byKey(tipAnchor.key); if (!it || it.sx == null) return;
      const mc = it.sx + it.w / 2, c0 = crossOf(it.w), gap = 10;
      if (D.horiz) { x = mc - tw / 2; y = D.pos === 'bottom' ? c0 - th - gap : c0 + it.w + gap; }
      else { y = mc - th / 2; x = D.pos === 'right' ? c0 - tw - gap : c0 + it.w + gap; }
    }
    x = clamp(x, 4, innerWidth - tw - 4); y = clamp(y, 4, innerHeight - th - 4);
    tipEl.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
  }

  // -------------------------------------------------------------- previews
  async function showPreview(it) {
    if (S.drag || !it.wins.length) return;
    const wins = it.wins.slice(0, 4);
    prevEl.replaceChildren(...wins.map((w) => {
      const th = el('div', { class: 'th' });
      const card = el('div', { class: 'pv', onclick: () => { W.invoke('activate', { hwnd: w.hwnd }); hidePreview(); } },
        th, el('div', { class: 'tt', text: w.title || it.name }),
        el('div', { class: 'x', html: W.icon('x', 11, 2.4), onclick: (e) => { e.stopPropagation(); W.invoke('close_win', { hwnd: w.hwnd }); } }));
      W.invoke('get_preview', { hwnd: w.hwnd, maxW: 360 }).then((u) => { th.replaceChildren(mkImg(u, () => {})); }).catch(() => {
        th.replaceChildren(el('div', { class: 'ico', style: 'width:48px;height:48px', html: it.ico ? it.ico.innerHTML : '' }));
      });
      return card;
    }));
    const first = !prevEl.classList.contains('show');
    const pw = prevEl.offsetWidth, ph = prevEl.offsetHeight;
    const mc = it.sx + it.w / 2, c0 = crossOf(D.size);
    let x, y;
    if (D.horiz) { x = mc - pw / 2; y = D.pos === 'bottom' ? D.cross0 - ph - 18 - D.size * (D.d.magnifyScale - 1) * 0.3 : D.cross0 + D.thick + 14; }
    else { y = mc - ph / 2; x = D.pos === 'right' ? D.cross0 - pw - 18 : D.cross0 + D.thick + 14; }
    x = clamp(x, 6, innerWidth - pw - 6); y = clamp(y, 6, innerHeight - ph - 6);
    if (first) prevEl.style.transition = 'none'; // appear in place, do not fly in from the corner
    prevEl.style.setProperty('--px', x.toFixed(1) + 'px'); prevEl.style.setProperty('--py', y.toFixed(1) + 'px');
    if (first) { void prevEl.offsetWidth; prevEl.style.transition = ''; }
    prevEl.classList.add('show');
    W.hits.set('prev', [[x - 8, y - 8, pw + 16, ph + 16]]);
    void c0;
  }
  function hidePreview() {
    clearTimeout(S.prevTimer);
    prevEl.classList.remove('show');
    W.hits.set('prev', []);
    S.prevHover = false;
  }
  function schedulePrevHide() {
    clearTimeout(S.prevHideT);
    S.prevHideT = setTimeout(() => { if (!S.prevHover && !S.hoverKey) hidePreview(); evalAutoHide(); }, 260);
  }
  prevEl.addEventListener('pointerenter', () => { S.prevHover = true; clearTimeout(S.prevHideT); });
  prevEl.addEventListener('pointerleave', () => { S.prevHover = false; schedulePrevHide(); });

  // ------------------------------------------------------------ hit regions
  let lastHitSig = '';
  function reportHits(force) {
    D = dims();
    const { pos, cross0, thick, size, winMain, center, horiz } = D;
    const mf = D.mag ? Math.max(0, D.d.magnifyScale - 1) * S.A.intensity : 0;
    const head = size * mf + 28;
    const shown = !(S.userHidden || (S.gaming && W.get('gaming.hideDock')) || S.autoHidden);
    let rects = [];
    const len = D.bar ? winMain : Math.min(winMain, S.restLen + 2 * D.pad + 230);
    const m0 = D.bar ? 0 : clamp(center - len / 2, 0, Math.max(0, winMain - len));
    if (shown) {
      if (pos === 'bottom') rects.push([m0, cross0 - head, len, innerHeight - (cross0 - head)]);
      else if (pos === 'top') rects.push([m0, cross0 - D.margin, len, thick + head + D.margin]);
      else if (pos === 'left') rects.push([0, m0, cross0 + thick + head, len]);
      else rects.push([cross0 - head, m0, innerWidth - (cross0 - head), len]);
    } else if (!S.userHidden && !(S.gaming && W.get('gaming.hideDock')) && D.d.autoHide !== 'off') {
      const e = 5;
      if (pos === 'bottom') rects.push([m0, innerHeight - e, len, e]);
      else if (pos === 'top') rects.push([m0, 0, len, e]);
      else if (pos === 'left') rects.push([0, m0, e, len]);
      else rects.push([innerWidth - e, m0, e, len]);
    }
    const sig = JSON.stringify(rects);
    if (sig !== lastHitSig || force) { lastHitSig = sig; W.hits.set('dock', rects); }
    const rl = D.bar ? winMain : S.restLen, rs = D.bar ? 0 : center - S.restLen / 2;
    W.hits.pill(horiz ? [rs, cross0, rl, thick] : [cross0, rs, thick, rl]);
  }
  W.dock.reportHits = reportHits;

  // ----------------------------------------------------------- frame loop
  let raf = 0, last = 0, running = false;
  const fpsCap = () => {
    const p = W.settings.performance;
    if (p.lowPower || (p.pauseOnBattery && S.onBattery)) return 30;
    return p.fps || 60;
  };
  function wake() {
    if (running) return;
    running = true; last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    const minDt = (1000 / fpsCap()) * 0.9;
    if (now - last < minDt) { raf = requestAnimationFrame(frame); return; }
    const A = W.anim();
    const dt = Math.min(0.05, (now - last) / 1000) * A.speed;
    last = now;
    let busy = false;
    try { busy = step(dt, now); } catch (e) { console.error(e); }
    if (!(S.fullyHidden && !busy)) reportHitsThrottled();
    if (busy) raf = requestAnimationFrame(frame); else running = false;
  }
  let hitT = 0;
  function reportHitsThrottled() { const n = performance.now(); if (n - hitT > 120) { hitT = n; reportHits(); } }

  // --------------------------------------------------------------- actions
  const setPinned = (arr) => W.set('dock.pinned', arr);
  function startBounce(it) {
    if (!W.get('animations.bounceOnLaunch') || it.kind === 'sep') return;
    const n = W.get('animations.bounceCount');
    it.bounce = { t: 0, hops: 0, max: n > 0 ? n : 12, until: performance.now() + 9000 };
    wake();
  }
  W.dock.bounce = startBounce;
  async function launchItem(it) {
    try {
      const args = it.ref && it.ref.args;
      await W.invoke('launch', { path: it.path, args: args || null });
      startBounce(it);
    } catch (e) { W.emit('toast', { title: 'Could not open ' + it.name, body: String(e) }); }
  }
  function openCC() { W.emit('cc-toggle'); }
  function onItemClick(it) {
    if (it.kind === 'special') {
      if (it.action === 'settings') W.invoke('open_settings');
      else if (it.action === 'controlcenter') openCC();
      else if (it.action === 'start') W.invoke('windows_key');
      return;
    }
    if (it.kind === 'bin') { W.invoke('recycle_open'); return; }
    if (!it.wins.length) { launchItem(it); return; }
    const fgIdx = it.wins.findIndex((w) => w.foreground);
    if (it.wins.length === 1) {
      const w = it.wins[0];
      if (w.foreground && !w.minimized && D.d.clickToMinimize) W.invoke('minimize', { hwnd: w.hwnd });
      else W.invoke('activate', { hwnd: w.hwnd });
    } else {
      const next = fgIdx >= 0 ? it.wins[(fgIdx + 1) % it.wins.length] : it.wins[0];
      W.invoke('activate', { hwnd: next.hwnd });
    }
  }
  itemsEl.addEventListener('click', (e) => {
    if (performance.now() - S.justDragged < 250) return;
    const x = e.target.closest('.item');
    const it = x && S.items.find((i) => i.el === x);
    if (it) onItemClick(it);
  });

  // --------------------------------------------------------- context menus
  function hideMenu() {
    ctxEl.classList.remove('show'); S.menu = false;
    W.hits.full('menu', false); W.hits.set('menu', []);
    evalAutoHide();
  }
  function showMenu(x, y, entries) {
    ctxEl.replaceChildren(...entries.map((e) => {
      if (e === '-') return el('div', { class: 'mi-sep' });
      if (e.hdr) return el('div', { class: 'mi hdr', text: e.hdr });
      return el('div', { class: 'mi' + (e.danger ? ' danger' : ''), onclick: () => { hideMenu(); e.run(); } },
        e.check != null ? el('span', { class: 'chk', text: e.check ? '✓' : '' }) : null, e.label);
    }));
    ctxEl.classList.add('show');
    const w = ctxEl.offsetWidth, h = ctxEl.offsetHeight;
    x = clamp(x, 6, innerWidth - w - 6); y = clamp(y, 6, innerHeight - h - 6);
    ctxEl.style.transformOrigin = '0 0';
    ctxEl.style.left = x + 'px'; ctxEl.style.top = y + 'px';
    S.menu = true;
    W.hits.full('menu', true);
    W.hits.set('menu', [[x, y, w, h]]);
    hideTip(); hidePreview();
  }
  W.dock.showMenu = showMenu;
  W.dock.hideMenu = hideMenu;
  async function changeIcon(it) {
    try {
      const p = await W.dialog.open({ multiple: false, filters: [{ name: 'Images', extensions: ['png', 'ico', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }] });
      if (p) { W.set('icons.overrides', { [it.exe || it.key]: Array.isArray(p) ? p[0] : p }); }
    } catch (e) { console.warn(e); }
  }
  function pinItem(it) {
    const entry = { id: 'p-' + W.uid(), name: it.name, path: it.path, exe: it.exe };
    setPinned([...(cfg().pinned || []), entry]);
  }
  function itemMenu(it, x, y) {
    const e = [];
    if (it.kind === 'special') {
      e.push({ hdr: it.name });
      if (it.action === 'controlcenter') e.push({ label: 'Open Control Center', run: openCC });
      if (it.action === 'settings') e.push({ label: 'Open Winglass Settings', run: () => W.invoke('open_settings') });
      e.push('-', { label: 'Remove from Dock', danger: true, run: () => setPinned(cfg().pinned.filter((p) => p.id !== it.key)) });
    } else if (it.kind === 'bin') {
      e.push({ hdr: 'Recycle Bin' }, { label: 'Open', run: () => W.invoke('recycle_open') },
        { label: 'Empty Recycle Bin', danger: true, run: async () => { await W.invoke('recycle_empty').catch(() => {}); refreshBin(); } });
    } else {
      e.push({ hdr: it.name });
      e.push({ label: it.wins.length ? 'New Window' : 'Open', run: () => launchItem(it) });
      if (it.wins.length > 1) { e.push('-'); for (const w of it.wins.slice(0, 8)) e.push({ label: (w.title || it.name).slice(0, 44), run: () => W.invoke('activate', { hwnd: w.hwnd }) }); }
      e.push('-');
      if (it.pinned) e.push({ label: 'Remove from Dock', run: () => setPinned(cfg().pinned.filter((p) => p.id !== it.key)) });
      else e.push({ label: 'Keep in Dock', run: () => pinItem(it) });
      if (it.path && !it.path.startsWith('shell:')) e.push({ label: 'Show in Folder', run: () => W.invoke('reveal', { path: it.path }) });
      e.push({ label: 'Change Icon…', run: () => changeIcon(it) });
      if ((W.get('icons.overrides') || {})[it.exe || it.key]) e.push({ label: 'Reset Icon', run: () => W.set('icons.overrides', { [it.exe || it.key]: '' }) });
      if (it.wins.length) e.push('-', { label: it.wins.length > 1 ? 'Close All Windows' : 'Close Window', danger: true, run: () => it.wins.forEach((w) => W.invoke('close_win', { hwnd: w.hwnd })) });
    }
    showMenu(x, y, e);
  }
  function dockMenu(x, y) {
    const d = cfg();
    const setp = (p) => () => W.set('dock.position', p);
    showMenu(x, y, [
      { hdr: 'Dock' },
      { label: 'Magnification', check: d.magnification, run: () => W.set('dock.magnification', !d.magnification) },
      { label: 'Automatically Hide', check: d.autoHide !== 'off', run: () => W.set('dock.autoHide', d.autoHide === 'off' ? 'always' : 'off') },
      { label: 'Lock Dock', check: d.lock, run: () => W.set('dock.lock', !d.lock) },
      '-',
      { label: 'Position: Bottom', check: d.position === 'bottom', run: setp('bottom') },
      { label: 'Position: Left', check: d.position === 'left', run: setp('left') },
      { label: 'Position: Right', check: d.position === 'right', run: setp('right') },
      { label: 'Position: Top', check: d.position === 'top', run: setp('top') },
      '-',
      { label: 'Dock Settings…', run: () => W.invoke('open_settings', { page: 'dock' }) },
    ]);
  }
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (S.drag) return;
    const x = e.target.closest && e.target.closest('.item');
    const it = x && S.items.find((i) => i.el === x);
    if (it) { itemMenu(it, e.clientX, e.clientY); return; }
    if (e.target.closest('#ctx,#cc,#topbar,#island')) return;
    if (S.cursor && nearDock(S.cursor)) dockMenu(e.clientX, e.clientY);
  });
  stage.addEventListener('pointerdown', (e) => {
    if (S.menu && !e.target.closest('#ctx')) { hideMenu(); e.preventDefault(); }
  }, true);

  // -------------------------------------------------------- drag & reorder
  const mkCursor = (e) => ({ x: e.clientX, y: e.clientY, main: D.horiz ? e.clientX : e.clientY, cross: D.horiz ? e.clientY : e.clientX });
  itemsEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const x = e.target.closest('.item');
    const it = x && S.items.find((i) => i.el === x);
    if (it) S.press = { it, x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', (e) => {
    S.cursor = mkCursor(e);
    S.inside = true;
    const wasInside = S.insideDock;
    S.insideDock = nearDock(S.cursor);
    if (S.insideDock !== wasInside) evalAutoHide();
    if (S.press && !S.drag && !D.d.lock && Math.hypot(e.clientX - S.press.x, e.clientY - S.press.y) > 6) startDrag(e);
    if (S.drag) { S.drag.px = e.clientX; S.drag.py = e.clientY; }
    wake();
  });
  window.addEventListener('pointerup', () => { S.press = null; if (S.drag) endDrag(); });
  window.addEventListener('pointercancel', () => { S.press = null; if (S.drag) endDrag(true); });
  function startDrag(e) {
    const it = S.press.it;
    hideTip(); hidePreview(); setHover(null);
    S.drag = { it, px: e.clientX, py: e.clientY, gap: S.items.indexOf(it), gapItem: { gap: true, kind: 'gap', key: 'gap', pop: { x: 1 }, mag: { x: 1 } }, away: 0, removing: false };
    it.el.classList.add('dragging');
    W.hits.full('drag', true);
  }
  function poofAt(x, y) {
    const p = el('div', { class: 'poof', style: `left:${x}px;top:${y}px` });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2, r = 26 + Math.random() * 22;
      p.append(el('i', { style: `--dx:${Math.cos(a) * r}px;--dy:${Math.sin(a) * r}px` }));
    }
    stage.append(p);
    setTimeout(() => p.remove(), 700);
  }
  function endDrag(cancel) {
    const dr = S.drag;
    S.drag = null;
    dr.it.el.classList.remove('dragging', 'remove-hint');
    W.hits.full('drag', false);
    hideTip();
    S.softUntil = performance.now() + 650;
    S.justDragged = performance.now();
    if (cancel) { rebuild(); return; }
    const base = S.items.filter((i) => i !== dr.it);
    const order = base.slice();
    order.splice(clamp(dr.gap, 0, order.length), 0, dr.it);
    const pinnedNow = cfg().pinned || [];
    if (dr.removing) {
      if (dr.it.pinned) { poofAt(dr.px, dr.py); setPinned(pinnedNow.filter((p) => p.id !== dr.it.key)); }
      rebuild();
      return;
    }
    const byId = new Map(pinnedNow.map((p) => [p.id, p]));
    const dropIdx = order.indexOf(dr.it);
    const sepIdx = order.findIndex((i) => i.key === 'sep-run');
    const firstRun = order.findIndex((i) => i !== dr.it && i.kind === 'app' && !i.pinned && !i.leaving);
    const boundary = sepIdx >= 0 ? sepIdx : firstRun;
    const pinIt = boundary < 0 || dropIdx < boundary;
    const out = [];
    for (const it of order) {
      if (it.leaving || it.kind === 'sep' || it.kind === 'bin') continue;
      if (byId.has(it.key)) out.push(byId.get(it.key));
      else if (it === dr.it && !dr.it.pinned && pinIt) out.push({ id: 'p-' + W.uid(), name: it.name, path: it.path, exe: it.exe });
    }
    if (out.length !== pinnedNow.length || out.some((p, i) => p !== pinnedNow[i])) setPinned(out); else rebuild();
  }

  // -------------------------------------------------------------- file drop
  async function pinPaths(paths, atIdx) {
    const cur = [...(cfg().pinned || [])];
    for (const p of paths) {
      try {
        const r = await W.invoke('resolve_app', { path: p });
        const entry = { id: 'p-' + W.uid(), name: r.name || W.stem(p), path: r.path || p, exe: r.exe || '' };
        if (r.args) entry.args = r.args;
        if (atIdx != null) cur.splice(atIdx++, 0, entry); else cur.push(entry);
      } catch (e) { console.warn(e); }
    }
    setPinned(cur);
  }
  const toCss = (pos) => ({ x: pos.x / devicePixelRatio, y: pos.y / devicePixelRatio });
  const hitBin = (c) => { const b = S.items.find((i) => i.kind === 'bin'); return !!b && b.sx != null && (D.horiz ? c.x >= b.sx - 6 && c.x <= b.sx + b.w + 6 : c.y >= b.sx - 6 && c.y <= b.sx + b.w + 6) && nearDock(mkCursor({ clientX: c.x, clientY: c.y })); };
  W.listen('tauri://drag-over', (p) => { if (!p || !p.position) return; stage.classList.toggle('drop-bin', hitBin(toCss(p.position))); S.inside = true; });
  W.listen('tauri://drag-leave', () => stage.classList.remove('drop-bin'));
  W.listen('tauri://drag-drop', async (p) => {
    stage.classList.remove('drop-bin');
    if (!p || !p.paths || !p.paths.length) return;
    const c = toCss(p.position || { x: 0, y: 0 });
    if (hitBin(c)) {
      try { await W.invoke('trash_files', { paths: p.paths }); W.emit('toast', { title: 'Recycle Bin', body: `Moved ${p.paths.length} item(s) to the Recycle Bin` }); } catch (e) { W.emit('toast', { title: 'Recycle Bin', body: String(e) }); }
      refreshBin();
    } else if (nearDock(mkCursor({ clientX: c.x, clientY: c.y }))) {
      const main = D.horiz ? c.x : c.y;
      let idx = 0; const pinned = cfg().pinned || [];
      S.items.forEach((it) => { if (it.pinned && it.sx != null && it.sx + it.w / 2 < main) idx = Math.min(pinned.length, pinned.findIndex((q) => q.id === it.key) + 1); });
      await pinPaths(p.paths, idx);
    }
  });

  // ------------------------------------------------------------ recycle bin
  async function refreshBin() {
    if (!cfg().showRecycleBin) return;
    try {
      const r = await W.invoke('recycle_info');
      const full = (r.items || 0) > 0;
      if (full !== S.binFull) { S.binFull = full; const b = byKey('bin'); if (b) { b.binFull = full; b.iconSig = ''; applyModel(b, { kind: 'bin', key: 'bin', name: 'Recycle Bin', wins: [] }); } }
    } catch (e) { /* ignore */ }
  }

  // --------------------------------------------------------- auto-hide logic
  function evalAutoHide() {
    const mode = cfg().autoHide;
    clearTimeout(S.hideTimer);
    if (mode === 'off') { if (S.autoHidden) { S.autoHidden = false; reportHits(true); } wake(); return; }
    const wantHide = mode === 'always' ? true : S.overlapped;
    const hold = S.insideDock || S.drag || S.menu || S.prevHover || S.ccOpen || !!S.hoverKey;
    if (!wantHide || hold) { if (S.autoHidden) { S.autoHidden = false; reportHits(true); } wake(); return; }
    S.hideTimer = setTimeout(() => { S.autoHidden = true; reportHits(true); wake(); }, cfg().autoHideDelay);
  }

  // ----------------------------------------------------------------- config
  function applyConfig() {
    D = dims();
    const d = D.d;
    stage.dataset.pack = W.get('icons.pack');
    stage.classList.toggle('plate', !!W.get('icons.plate') && W.get('icons.pack') === 'system');
    stage.classList.toggle('gray-inactive', !!W.get('icons.grayscaleInactive'));
    stage.style.setProperty('--plate', W.get('icons.plateColor'));
    stage.style.setProperty('--ipad', (W.get('icons.iconPadding') || 0) + 'px');
    stage.dataset.ind = d.indicatorStyle;
    stage.classList.toggle('vert', !D.horiz);
    pill.className = 'glass bg-' + (d.background === 'transparent' ? 'none' : d.background);
    pill.style.setProperty('--dock-solid', d.backgroundColor);
    pill.style.setProperty('--dock-img-op', d.backgroundImageOpacity);
    pimg.style.backgroundImage = d.background === 'image' && d.backgroundImage ? `url("${W.fileSrc(d.backgroundImage)}")` : '';
    if (!d.showLabels) hideTip();
    rebuild();
    evalAutoHide();
    reportHits(true);
  }
  let lastCfgSig = '';
  W.onChange(() => {
    const s = W.settings, sig = JSON.stringify([s.dock, s.icons, s.topbar && s.topbar.enabled, s.topbar && s.topbar.height, s.notifications && s.notifications.focus]);
    if (sig === lastCfgSig) { wake(); return; }
    lastCfgSig = sig;
    applyConfig();
  });
  window.addEventListener('resize', () => { D = dims(); reportHits(true); wake(); });

  // ------------------------------------------------------------ Rust events
  W.listen('apps-changed', (list) => { S.windows = list; W.windows = list; W.emit('windows', list); rebuild(); });
  W.listen('hit-enter', () => { S.inside = true; wake(); });
  W.listen('hit-leave', () => {
    S.inside = false; S.cursor = null; S.insideDock = false;
    setHover(null); evalAutoHide(); wake();
  });
  W.listen('gaming', (g) => { S.gaming = !!g; W.emit('gaming', g); evalAutoHide(); reportHits(true); wake(); });
  W.listen('dock-hidden', (h) => { S.userHidden = !!h; reportHits(true); wake(); });
  W.listen('overlap', (m) => { S.overlapped = !!m[W.label]; evalAutoHide(); });
  W.listen('power-state', (p) => { S.onBattery = !!p.onBattery; W.emit('power', p); });
  W.listen('replay-anim', () => { reveal.snap(0); reveal.t = 1; wake(); });
  W.listen('bounce-test', () => { const it = S.items.find((i) => i.kind === 'app'); if (it) startBounce(it); });
  W.listen('toast', (t) => W.emit('toast', t));

  // ------------------------------------------------------------------- start
  try { S.windows = await W.invoke('list_windows'); W.windows = S.windows; } catch (e) { /* none yet */ }
  lastCfgSig = '';
  applyConfig();
  reveal.snap(0); reveal.t = 1;
  refreshBin();
  setInterval(refreshBin, 6000);
  wake();
  W._dockReady();
})();
