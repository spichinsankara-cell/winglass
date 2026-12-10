/* Winglass Control Center: Wi-Fi, Bluetooth, appearance, focus, sliders, now playing, battery, notifications, links. */
(async () => {
  'use strict';
  if (W.label !== 'dock-0') return;
  await W.dockReady;
  const { $, el, clamp } = W;
  const S = W.state;
  const root = $('#cc'), stage = $('#stage');
  const C = () => W.settings.controlCenter;
  const st = { open: false, radios: null, wifi: null, vol: null, bright: undefined, batt: null, media: { active: false }, timer: 0, busy: {} };
  W.notifications = W.notifications || [];

  const throttle = (fn, ms) => {
    let last = 0, t = 0, args;
    return (...a) => {
      args = a;
      const now = performance.now();
      if (now - last >= ms) { last = now; fn(...args); return; }
      clearTimeout(t);
      t = setTimeout(() => { last = performance.now(); fn(...args); }, ms - (now - last));
    };
  };
  const link = (uri) => () => { W.invoke('open_uri', { uri }).catch(() => {}); close(); };

  // ------------------------------------------------------------ components
  const rowBtn = (icon, title, sub, on, onclick, disabled) => {
    const b = el('div', { class: 'row-btn' + (on ? ' on' : ''), style: disabled ? 'opacity:.45;pointer-events:none' : '', onclick },
      el('div', { class: 'rb-ico', html: W.icon(icon, 17, 1.9) }),
      el('div', { style: 'min-width:0' }, el('div', { class: 'rb-t', text: title }), el('div', { class: 'rb-s', text: sub || '' })));
    return b;
  };
  const mini = (icon, label, on, onclick) =>
    el('div', { class: 'mini' + (on ? ' on' : ''), onclick, title: label },
      el('div', { class: 'rb-ico', html: W.icon(icon, 17, 1.9) }), el('span', { text: label }));
  const slider = (icon, value, oninput, onicon, onchange) => {
    const inp = el('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(value * 100) });
    inp.style.setProperty('--p', inp.value + '%');
    inp.addEventListener('input', () => { inp.style.setProperty('--p', inp.value + '%'); oninput(inp.value / 100); });
    if (onchange) inp.addEventListener('change', () => onchange(inp.value / 100));
    return el('div', { class: 'cc-slider' }, el('div', { class: 's-ico', html: icon, onclick: onicon }), inp);
  };
  const tile = (cls, ...kids) => el('div', { class: 'tile ' + cls }, ...kids);

  // ---------------------------------------------------------------- actions
  const toggleRadio = async (kind) => {
    const cur = st.radios && st.radios[kind === 'wifi' ? 'wifi' : 'bluetooth'];
    if (cur == null || st.busy[kind]) return;
    st.busy[kind] = true;
    st.radios = { ...st.radios, [kind === 'wifi' ? 'wifi' : 'bluetooth']: !cur };
    render();
    try { await W.invoke('radio_set', { kind, on: !cur }); } catch (e) { W.emit('toast', { title: 'Could not change ' + (kind === 'wifi' ? 'Wi-Fi' : 'Bluetooth'), body: String(e), icon: 'info' }); }
    st.busy[kind] = false;
    setTimeout(refresh, 700);
  };
  const cycleMode = () => {
    const order = ['light', 'dark', 'auto'];
    const cur = W.settings.appearance.mode;
    W.set('appearance.mode', order[(order.indexOf(cur) + 1) % 3]);
  };
  const setVol = throttle((v) => { W.invoke('volume_set', { level: v }).catch(() => {}); if (st.vol) st.vol.level = v; }, 60);
  const setBright = throttle((v) => { W.invoke('brightness_set', { value: Math.round(v * 100) }).catch(() => {}); st.bright = Math.round(v * 100); }, 350);
  const toggleMute = async () => {
    if (!st.vol) return;
    st.vol.muted = !st.vol.muted;
    try { await W.invoke('volume_mute', { muted: st.vol.muted }); } catch (e) { /* ignore */ }
    render();
  };

  // ----------------------------------------------------------------- render
  function render() {
    if (!st.open) return;
    const c = C(), s = W.settings;
    const kids = [];
    const hasWifi = st.radios && st.radios.wifi != null, hasBt = st.radios && st.radios.bluetooth != null;

    // connectivity + focus/appearance
    const grid = el('div', { class: 'cc-grid' });
    const left = [];
    if (c.showWifi) {
      const sub = !st.radios ? '…' : !hasWifi ? 'Unavailable' : !st.radios.wifi ? 'Off' : (st.wifi && st.wifi.connected ? st.wifi.ssid : 'On');
      left.push(rowBtn('wifi', 'Wi-Fi', sub, hasWifi && st.radios.wifi, () => toggleRadio('wifi'), !hasWifi));
    }
    if (c.showBluetooth) {
      const sub = !st.radios ? '…' : !hasBt ? 'Unavailable' : st.radios.bluetooth ? 'On' : 'Off';
      left.push(rowBtn('bluetooth', 'Bluetooth', sub, hasBt && st.radios.bluetooth, () => toggleRadio('bluetooth'), !hasBt));
    }
    if (left.length) grid.append(tile(left.length === 1 ? '' : '', el('div', { style: 'display:flex;flex-direction:column;gap:6px' }, ...left)));
    const right = [];
    if (c.showFocus) right.push(rowBtn('moon', 'Focus', s.notifications.focus ? 'On' : 'Off', s.notifications.focus, () => W.set('notifications.focus', !s.notifications.focus)));
    if (c.showAppearance) {
      const m = s.appearance.mode;
      right.push(rowBtn(W.effectiveMode && W.effectiveMode() === 'light' ? 'sun' : 'moon', 'Appearance', m === 'auto' ? 'Auto' : m === 'dark' ? 'Dark' : 'Light', m === 'dark', cycleMode));
    }
    if (right.length) grid.append(tile('', el('div', { style: 'display:flex;flex-direction:column;gap:6px' }, ...right)));
    if (grid.children.length) kids.push(grid);

    // winglass toggles
    if (c.showWinglassToggles) {
      kids.push(tile('span2 g', el('div', { class: 'mini-row' },
        mini('gamepad', 'Gaming', S.gaming, () => W.invoke('run_action', { action: 'toggleGameMode' }).then(() => setTimeout(render, 300))),
        mini('dock', 'Hide Dock', S.userHidden, () => W.invoke('run_action', { action: 'toggleDock' })),
        mini('widgets', 'Widgets', s.widgets.enabled, () => W.set('widgets.enabled', !s.widgets.enabled)),
        mini('bell', 'Toasts', s.notifications.toasts, () => W.set('notifications.toasts', !s.notifications.toasts)),
        mini('sparkles', 'Animations', s.animations.enabled, () => W.set('animations.enabled', !s.animations.enabled)))));
    }

    // sliders
    const sl = [];
    if (c.showBrightness && st.bright !== undefined) {
      if (st.bright === null) sl.push(el('div', { class: 'cc-note', text: 'Brightness: this display does not support software control.' }));
      else sl.push(el('div', {}, el('h4', { text: 'Display' }), slider(W.icon('sun', 16), st.bright / 100, setBright, null, (v) => { setBright(v); })));
    }
    if (c.showVolume) {
      if (st.vol) {
        const muted = st.vol.muted || st.vol.level === 0;
        sl.push(el('div', {}, el('h4', { text: 'Sound' }), slider(W.icon(muted ? 'mute' : 'volume', 16), st.vol.muted ? 0 : st.vol.level, (v) => { if (st.vol.muted && v > 0) { st.vol.muted = false; W.invoke('volume_mute', { muted: false }).catch(() => {}); } setVol(v); }, toggleMute)));
      } else sl.push(el('div', { class: 'cc-note', text: 'Sound: no audio output device found.' }));
    }
    if (sl.length) kids.push(tile('span2', el('div', { style: 'display:flex;flex-direction:column;gap:10px' }, ...sl)));

    // now playing
    if (st.media.active) {
      const m = st.media;
      kids.push(tile('span2', el('div', { class: 'np' },
        el('div', { class: 'art', style: m.art ? `background-image:url("${m.art}")` : '' }),
        el('div', { class: 'meta' }, el('div', { class: 't1', text: m.title || 'Now Playing' }), el('div', { class: 't2', text: m.artist || W.prettyName(String(m.app || '').split('!')[0].replace(/\.exe$/i, '')) })),
        el('div', { class: 'ctl' },
          el('button', { html: W.icon('prev', 15), onclick: () => W.invoke('media_control', { action: 'prev' }).then(() => setTimeout(refreshMedia, 300)) }),
          el('button', { html: W.icon(m.playing ? 'pause' : 'play', 17), onclick: () => W.invoke('media_control', { action: 'toggle' }).then(() => setTimeout(refreshMedia, 300)) }),
          el('button', { html: W.icon('next', 15), onclick: () => W.invoke('media_control', { action: 'next' }).then(() => setTimeout(refreshMedia, 300)) })))));
    }

    // battery
    if (c.showBattery && st.batt && st.batt.has) {
      const b = st.batt;
      const mins = b.minutes != null && !b.plugged ? ` · ${Math.floor(b.minutes / 60)}h ${b.minutes % 60}m left` : '';
      kids.push(tile('span2', el('div', { style: 'display:flex;align-items:center;gap:10px' },
        el('div', { class: 'rb-ico', html: W.icon(b.charging || b.plugged ? 'bolt' : 'battery', 17, 1.9) }),
        el('div', { style: 'flex:1' }, el('div', { class: 'rb-t', text: `Battery ${b.percent ?? '?'}%` }),
          el('div', { class: 'rb-s', style: 'max-width:none', text: (b.charging ? 'Charging' : b.plugged ? 'Plugged in' : 'On battery') + mins })),
        el('div', { style: 'width:90px;height:8px;border-radius:5px;background:rgba(255,255,255,.18);overflow:hidden' },
          el('div', { style: `width:${clamp(b.percent ?? 0, 0, 100)}%;height:100%;border-radius:5px;background:${(b.percent ?? 100) <= 20 && !b.plugged ? '#ff453a' : 'var(--accent)'}` })))));
    }

    // notifications
    const nl = W.notifications;
    kids.push(tile('span2', el('div', { style: 'display:flex;justify-content:space-between;align-items:center' },
      el('h4', { text: 'Notifications' }),
      nl.length ? el('div', { class: 'rb-s', style: 'cursor:pointer;max-width:none', text: 'Clear', onclick: () => { W.notifications.length = 0; render(); } }) : null),
      nl.length
        ? el('div', { class: 'notif' }, ...nl.map((n) => el('div', { class: 'n' }, el('b', { text: n.title }), n.body ? el('span', { text: n.body }) : null)))
        : el('div', { class: 'cc-note', text: s.notifications.focus ? 'Focus is on — notifications are paused.' : 'No new notifications.' })));

    // links
    if (c.showQuickLinks) {
      const L = (icon, label, fn) => el('div', { class: 'lk', onclick: fn }, el('div', { html: W.icon(icon, 19, 1.8) }), el('span', { text: label }));
      kids.push(tile('span2', el('div', { class: 'links' },
        L('wifi', 'Network', link('ms-settings:network-wifi')),
        L('bluetooth', 'Devices', link('ms-settings:bluetooth')),
        L('volume', 'Sound', link('ms-settings:sound')),
        L('monitor', 'Display', link('ms-settings:display')),
        L('battery', 'Power', link('ms-settings:powersleep')),
        L('screenshot', 'Capture', link('ms-screenclip:')),
        L('lock', 'Lock', () => { close(); W.invoke('lock_pc'); }),
        L('settings', 'Winglass', () => { close(); W.invoke('open_settings'); }))));
    }

    kids.push(el('div', { class: 'cc-foot' },
      el('button', { text: 'Winglass Settings', onclick: () => { close(); W.invoke('open_settings'); } }),
      el('button', { class: 'danger', text: 'Restore Windows', onclick: () => { close(); W.invoke('restore_windows_cmd'); } })));

    // keep scroll position across re-renders
    const sc = root.scrollTop;
    root.replaceChildren(...kids);
    root.scrollTop = sc;
    reportHit();
  }

  // ----------------------------------------------------------------- data
  async function refreshMedia() { try { st.media = await W.invoke('media_info'); } catch (e) { st.media = { active: false }; } if (st.open && !dragging()) render(); }
  const dragging = () => root.matches(':active') && document.activeElement && document.activeElement.type === 'range';
  async function refresh() {
    if (!st.open) return;
    const c = C();
    const jobs = [];
    if (c.showWifi || c.showBluetooth) jobs.push(W.invoke('radios_get').then((r) => (st.radios = r)).catch(() => (st.radios = { wifi: null, bluetooth: null })));
    if (c.showWifi) jobs.push(W.invoke('wifi_info').then((r) => (st.wifi = r)).catch(() => {}));
    if (c.showVolume) jobs.push(W.invoke('volume_get').then((r) => (st.vol = r)).catch(() => (st.vol = null)));
    if (c.showBrightness) jobs.push(W.invoke('brightness_get').then((r) => (st.bright = r)).catch(() => (st.bright = null)));
    if (c.showBattery) jobs.push(W.invoke('battery_info').then((r) => (st.batt = r)).catch(() => {}));
    jobs.push(W.invoke('media_info').then((r) => (st.media = r)).catch(() => (st.media = { active: false })));
    await Promise.all(jobs);
    if (st.open && !dragging()) render();
  }

  // ----------------------------------------------------------- open / close
  function reportHit() {
    if (!st.open) { W.hits.set('cc', []); W.hits.full('cc', false); return; }
    W.hits.set('cc', [W.rectOf(root, 6)]);
    W.hits.full('cc', !!C().closeOnBlur);
  }
  function open() {
    if (!C().enabled) { W.emit('toast', { title: 'Control Center is turned off', body: 'Enable it in Settings → Control Center.', icon: 'info', force: true }); return; }
    if (st.open) return;
    W.dock.hideMenu && W.dock.hideMenu();
    W.topbar && W.topbar.closeMenu();
    st.open = true; S.ccOpen = true;
    W.emit('cc-state', true);
    render();
    root.classList.add('show');
    reportHit();
    refresh();
    clearInterval(st.timer);
    st.timer = setInterval(refresh, 3000);
    // layout depends on content height: report again after the spring-in
    setTimeout(reportHit, 420);
  }
  function close() {
    if (!st.open) return;
    st.open = false; S.ccOpen = false;
    root.classList.remove('show');
    clearInterval(st.timer);
    W.hits.set('cc', []); W.hits.full('cc', false);
    W.emit('cc-state', false);
  }
  function toggle() { st.open ? close() : open(); }

  // position under the menu bar when it is enabled
  function place() {
    const t = W.settings.topbar;
    root.style.top = (t.enabled ? t.height + 10 : 14) + 'px';
    root.style.maxHeight = `calc(100vh - ${(t.enabled ? t.height : 0) + 40}px)`;
  }
  stage.addEventListener('pointerdown', (e) => {
    if (st.open && !e.target.closest('#cc') && !e.target.closest('#topbar') && C().closeOnBlur) close();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  W.listen('hit-leave', () => { /* with closeOnBlur the first outside click closes; otherwise stays open */ });
  W.on('cc-toggle', toggle);
  W.listen('toggle-cc', toggle);
  W.on('gaming', () => { if (S.gaming) close(); else if (st.open) render(); });
  W.on('notifications', () => { if (st.open) render(); });
  W.onChange(() => { place(); if (!C().enabled) close(); else if (st.open) render(); });
  window.addEventListener('resize', () => { place(); reportHit(); });
  place();
  W.cc = { open, close, toggle };
})();
