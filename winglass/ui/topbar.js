/* Winglass menu bar: logo menu, active-app menu, window list, status items, clock. */
(async () => {
  'use strict';
  if (W.label !== 'dock-0') return;
  await W.dockReady;
  const { $, el, clamp } = W;
  const S = W.state;
  const bar = $('#topbar'), stage = $('#stage');
  const T = () => W.settings.topbar;
  const st = { wifi: null, vol: null, batt: null, openMenu: null, hidden: false, hideT: 0, inside: false };
  const reveal = new W.Spring(1, 300, 28, 1);
  let raf = 0;

  // ------------------------------------------------------------ small helpers
  const fgWindow = () => (W.windows || []).find((w) => w.foreground);
  const fmtTime = (d) => {
    const t = T();
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !t.clock24h });
  };
  const fmtDate = (d) => d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

  // -------------------------------------------------------------- menu bar DOM
  const mk = (cls, html, on) => el('div', { class: 'tb ' + cls, html, onclick: on });
  const logo = mk('', `<svg viewBox="0 0 24 24" width="17" height="17"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7a5cff"/><stop offset="1" stop-color="#2d9bff"/></linearGradient></defs><rect x="2" y="2" width="20" height="20" rx="6" fill="url(#lg)"/><rect x="6.5" y="13" width="11" height="4" rx="2" fill="#fff"/></svg>`, (e) => toggleMenu('logo', logo, logoMenu));
  logo.id = 'tb-logo';
  const appBtn = mk('bold', '', () => toggleMenu('app', appBtn, appMenu));
  const winBtn = mk('', 'Window', () => toggleMenu('win', winBtn, winMenu));
  const left = el('div', { class: 'grp' }, logo, appBtn, winBtn);
  const wifiBtn = mk('', '', () => W.emit('cc-toggle'));
  const volBtn = mk('', '', () => W.emit('cc-toggle'));
  const battBtn = mk('', '', () => W.emit('cc-toggle'));
  const clockBtn = mk('', '', () => W.emit('cc-toggle'));
  const ccBtn = mk('', W.icon('sliders', 16, 1.9), () => W.emit('cc-toggle'));
  const right = el('div', { class: 'grp' }, wifiBtn, volBtn, battBtn, clockBtn, ccBtn);
  bar.append(left, right);

  // ---------------------------------------------------------------- dropdowns
  const menuEl = el('div', { class: 'glass menu tbm' });
  stage.append(menuEl);
  function closeMenu() {
    if (!st.openMenu) return;
    menuEl.classList.remove('show');
    [logo, appBtn, winBtn].forEach((b) => b.classList.remove('open'));
    st.openMenu = null;
    W.hits.full('tbmenu', false); W.hits.set('tbmenu', []);
  }
  function toggleMenu(id, anchor, builder) {
    if (st.openMenu === id) { closeMenu(); return; }
    W.dock.hideMenu && W.dock.hideMenu();
    closeMenu();
    const entries = builder();
    menuEl.replaceChildren(...entries.map((e) => {
      if (e === '-') return el('div', { class: 'mi-sep' });
      if (e.hdr) return el('div', { class: 'mi hdr', text: e.hdr });
      return el('div', { class: 'mi' + (e.danger ? ' danger' : ''), onclick: () => { closeMenu(); e.run(); } },
        e.check != null ? el('span', { class: 'chk', text: e.check ? '✓' : '' }) : null, e.label);
    }));
    const b = anchor.getBoundingClientRect();
    menuEl.classList.add('show');
    const w = menuEl.offsetWidth, h = menuEl.offsetHeight;
    const x = clamp(b.left, 6, innerWidth - w - 6), y = bar.offsetHeight + 2;
    menuEl.style.left = x + 'px'; menuEl.style.top = y + 'px';
    anchor.classList.add('open');
    st.openMenu = id;
    W.hits.full('tbmenu', true); W.hits.set('tbmenu', [[x, y, w, h]]);
  }
  stage.addEventListener('pointerdown', (e) => { if (st.openMenu && !e.target.closest('.tbm') && !e.target.closest('#topbar')) { closeMenu(); } }, true);
  const logoMenu = () => {
    const s = W.settings;
    return [
      { label: 'About Winglass', run: () => W.invoke('open_settings', { page: 'about' }) },
      '-',
      { label: 'Winglass Settings…', run: () => W.invoke('open_settings') },
      { label: 'Control Center', run: () => W.emit('cc-toggle') },
      '-',
      { label: 'Gaming Mode', check: S.gaming, run: () => W.invoke('run_action', { action: 'toggleGameMode' }) },
      { label: 'Hide Dock', check: false, run: () => W.invoke('run_action', { action: 'toggleDock' }) },
      { label: 'Focus', check: s.notifications.focus, run: () => W.set('notifications.focus', !s.notifications.focus) },
      '-',
      { label: 'Restore Original Windows', danger: true, run: () => W.invoke('restore_windows_cmd') },
      { label: 'Quit Winglass', run: () => W.invoke('quit_app') },
    ];
  };
  const appMenu = () => {
    const w = fgWindow();
    if (!w) return [{ hdr: 'Desktop' }, { label: 'Open Winglass Settings…', run: () => W.invoke('open_settings') }];
    const name = W.prettyName(W.baseName(w.exe).toLowerCase());
    return [
      { hdr: name },
      { label: 'Minimize', run: () => W.invoke('minimize', { hwnd: w.hwnd }) },
      { label: 'Maximize / Restore', run: () => W.invoke('maximize', { hwnd: w.hwnd }) },
      { label: 'Show in Folder', run: () => W.invoke('reveal', { path: w.exe }) },
      '-',
      { label: 'Close Window', danger: true, run: () => W.invoke('close_win', { hwnd: w.hwnd }) },
    ];
  };
  const winMenu = () => {
    const list = W.windows || [];
    if (!list.length) return [{ hdr: 'No open windows' }];
    return [{ hdr: 'Windows' }, ...list.slice(0, 16).map((w) => ({
      label: (w.title || W.baseName(w.exe)).slice(0, 52), check: !!w.foreground, run: () => W.invoke('activate', { hwnd: w.hwnd }),
    }))];
  };

  // ----------------------------------------------------------------- status
  function renderStatus() {
    const t = T(), now = new Date();
    appBtn.style.display = t.showAppName ? '' : 'none';
    winBtn.style.display = t.showAppName ? '' : 'none';
    const w = fgWindow();
    appBtn.textContent = w ? W.prettyName(W.baseName(w.exe).toLowerCase()) : 'Desktop';
    wifiBtn.style.display = t.showWifi ? '' : 'none';
    wifiBtn.innerHTML = W.icon('wifi', 16, 1.9);
    wifiBtn.style.opacity = st.wifi === false ? 0.45 : 1;
    volBtn.style.display = t.showVolume ? '' : 'none';
    volBtn.innerHTML = W.icon(st.vol && (st.vol.muted || st.vol.level === 0) ? 'mute' : 'volume', 16, 1.9);
    battBtn.style.display = t.showBattery && st.batt && st.batt.has ? '' : 'none';
    if (st.batt && st.batt.has) {
      battBtn.innerHTML = `<span class="bt">${W.icon(st.batt.charging || st.batt.plugged ? 'bolt' : 'battery', 16, 1.9)}${st.batt.percent ?? ''}%</span>`;
    }
    clockBtn.style.display = t.showClock ? '' : 'none';
    clockBtn.textContent = (t.showDate ? fmtDate(now) + '  ' : '') + fmtTime(now);
    ccBtn.style.display = t.showControlCenter ? '' : 'none';
  }
  async function poll() {
    if (S.gaming) return;
    const t = T();
    try { st.batt = await W.invoke('battery_info'); } catch (e) { /* ignore */ }
    if (t.showVolume) { try { st.vol = await W.invoke('volume_get'); } catch (e) { st.vol = null; } }
    if (t.showWifi) { try { const r = await W.invoke('radios_get'); st.wifi = r.wifi; } catch (e) { st.wifi = null; } }
    renderStatus();
  }

  // ------------------------------------------------------ layout & animation
  function apply() {
    const t = T();
    const on = t.enabled;
    bar.classList.toggle('hidden', !on);
    if (!on) { W.hits.set('topbar', []); return; }
    bar.style.height = t.height + 'px';
    bar.classList.toggle('glassbar', !t.transparent);
    bar.classList.toggle('clear', !!t.transparent);
    renderStatus();
    report();
    place();
  }
  function place() {
    const A = W.anim();
    const hide = !T().enabled || (T().autoHide && st.hidden) || (S.gaming && W.get('gaming.hideTopbar'));
    reveal.t = hide ? 0 : 1;
    if (!A.on) reveal.snap(reveal.t);
    kick();
  }
  function kick() { if (!raf) raf = requestAnimationFrame(tick); }
  let lastT = 0;
  function tick(now) {
    raf = 0;
    const A = W.anim();
    const dt = Math.min(0.05, (now - (lastT || now)) / 1000) * A.speed; lastT = now;
    reveal.k = A.k; reveal.c = A.c; reveal.m = A.m;
    if (A.on) reveal.step(dt); else reveal.snap(reveal.t);
    const h = T().height;
    bar.style.transform = `translate3d(0,${(reveal.x - 1) * (h + 12)}px,0)`;
    bar.style.opacity = clamp(reveal.x * 2, 0, 1);
    if (!reveal.settled) raf = requestAnimationFrame(tick); else lastT = 0;
  }
  function report() {
    const t = T();
    if (!t.enabled) return;
    const hidden = (t.autoHide && st.hidden) || (S.gaming && W.get('gaming.hideTopbar'));
    if (S.gaming && W.get('gaming.hideTopbar')) W.hits.set('topbar', []);
    else if (hidden) W.hits.set('topbar', [[0, 0, innerWidth, 5]]);
    else W.hits.set('topbar', [[0, 0, innerWidth, t.height + 2]]);
  }
  // auto-hide: reveal when the pointer touches the top edge
  window.addEventListener('pointermove', (e) => {
    if (!T().enabled || !T().autoHide) return;
    const over = e.clientY <= (st.hidden ? 6 : T().height + 4) || !!st.openMenu;
    if (over) { clearTimeout(st.hideT); if (st.hidden) { st.hidden = false; report(); place(); } }
    else if (!st.hidden && !st.hideT) { st.hideT = setTimeout(() => { st.hideT = 0; st.hidden = true; closeMenu(); report(); place(); }, 600); }
  });
  W.listen('hit-leave', () => { if (T().autoHide && !st.hidden && !st.openMenu) { clearTimeout(st.hideT); st.hideT = setTimeout(() => { st.hideT = 0; st.hidden = true; report(); place(); }, 500); } closeMenu(); });
  W.on('gaming', () => { report(); place(); });
  W.on('windows', () => { renderStatus(); });
  W.onChange(() => apply());
  window.addEventListener('resize', () => { report(); });

  apply();
  poll();
  setInterval(renderStatus, 5000);
  setInterval(poll, 20000);
  W.topbar = { poll, closeMenu };
})();
