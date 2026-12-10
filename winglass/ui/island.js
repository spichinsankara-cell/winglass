/* Winglass "Dynamic Island": a liquid pill that shows now-playing, charging, focus and toasts. */
(async () => {
  'use strict';
  if (W.label !== 'dock-0') return;
  await W.dockReady;
  const { $, el, clamp } = W;
  const S = W.state;
  const host = $('#island');
  const I = () => W.settings.topbar.island;
  const w = new W.Spring(0, 300, 26, 1), h = new W.Spring(0, 300, 26, 1), r = new W.Spring(16, 300, 26, 1), a = new W.Spring(0, 260, 28, 1);
  const isl = el('div', { class: 'isl' });
  host.append(isl);
  const SIZE = { compact: [172, 34, 17], big: [372, 128, 28], toast: [372, 74, 26], dot: [34, 34, 17] };
  let media = { active: false }, transient = null, expanded = false, mode = 'none', raf = 0, lastT = 0, mediaTimer = 0, hover = false, transientT = 0;
  let current = 'none', hideAt = 0;

  // ------------------------------------------------------------- content
  const mediaCompact = () => el('div', { class: 'c-compact' },
    el('div', { class: 'art', style: media.art ? `background-image:url("${media.art}")` : '' }),
    el('div', { class: 'eq' + (media.playing ? '' : ' paused') }, el('i'), el('i'), el('i'), el('i')));
  const mediaFull = () => el('div', { class: 'c-full' },
    el('div', { style: 'display:flex;gap:12px;align-items:center' },
      el('div', { class: 'art big', style: media.art ? `background-image:url("${media.art}")` : '' }),
      el('div', { style: 'min-width:0;flex:1' }, el('div', { class: 't1', text: media.title || 'Now Playing' }), el('div', { class: 't2', text: media.artist || '' }))),
    el('div', { class: 'ctl' },
      el('button', { html: W.icon('prev', 16), onclick: () => W.invoke('media_control', { action: 'prev' }).then(pollMedia) }),
      el('button', { html: W.icon(media.playing ? 'pause' : 'play', 18), onclick: () => W.invoke('media_control', { action: 'toggle' }).then(() => setTimeout(pollMedia, 250)) }),
      el('button', { html: W.icon('next', 16), onclick: () => W.invoke('media_control', { action: 'next' }).then(() => setTimeout(pollMedia, 250)) })));
  const toastView = (t) => el('div', { class: 'c-full', style: 'padding:12px 16px;display:flex;gap:12px;align-items:center;height:100%' },
    el('div', { html: W.icon(t.icon || 'bell', 22), style: 'color:var(--accent);flex:none' }),
    el('div', { style: 'min-width:0' }, el('div', { class: 't1', text: t.title }), el('div', { class: 't2', text: t.body || '' })));
  const smallView = (t) => el('div', { class: 'c-compact' }, el('div', { html: W.icon(t.icon || 'bell', 16), style: 'color:var(--accent)' }), el('div', { class: 't1', style: 'font-size:12.5px', text: t.title }));

  // -------------------------------------------------------------- state
  function wantedLayout() {
    if (transient) return transient.big ? 'toast' : 'compact';
    if (media.active && I().showNowPlaying) return expanded ? 'big' : 'compact';
    return 'none';
  }
  function render() {
    if (!I().enabled || (S.gaming && W.get('gaming.hideTopbar'))) { a.t = 0; w.t = h.t = SIZE.dot[0]; kick(); isl.replaceChildren(); current = 'none'; W.hits.set('island', []); return; }
    const want = wantedLayout();
    const key = want + (transient ? transient.id : '') + (want !== 'none' ? (media.title || '') + media.playing + (media.art ? 1 : 0) : '');
    if (key !== current) {
      current = key;
      let view = null;
      if (transient) view = transient.big ? toastView(transient) : smallView(transient);
      else if (want === 'big') view = mediaFull();
      else if (want === 'compact') view = mediaCompact();
      isl.replaceChildren(...(view ? [view] : []));
    }
    const sz = want === 'none' ? SIZE.dot : SIZE[want];
    w.t = sz[0]; h.t = sz[1]; r.t = sz[2];
    a.t = want === 'none' ? 0 : 1;
    const top = W.get('topbar.enabled') ? Math.max(2, (W.get('topbar.height') - 34) / 2 + 2) : 8;
    host.style.top = top + 'px';
    kick();
  }
  function kick() { if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(tick); } }
  function tick(now) {
    raf = 0;
    const A = W.anim();
    const dt = Math.min(0.05, (now - lastT) / 1000) * A.speed; lastT = now;
    for (const s of [w, h, r]) { s.k = A.k * 0.85; s.c = A.c * 0.95; s.m = A.m; if (A.on) s.step(dt); else s.snap(s.t); }
    a.k = 260; a.c = 28; if (A.on) a.step(dt); else a.snap(a.t);
    isl.style.width = Math.max(0, w.x) + 'px'; isl.style.height = Math.max(0, h.x) + 'px';
    isl.style.borderRadius = Math.max(0, r.x) + 'px';
    isl.style.opacity = clamp(a.x * 1.6, 0, 1);
    isl.style.transform = `scale(${0.6 + 0.4 * clamp(a.x, 0, 1.15)})`;
    isl.style.transformOrigin = '50% 0';
    isl.style.pointerEvents = a.x > 0.3 ? 'auto' : 'none';
    host.style.width = isl.style.width; host.style.height = isl.style.height;
    if (a.x > 0.3) W.hits.set('island', [W.rectOf(isl, 4)]); else W.hits.set('island', []);
    if (![w, h, r, a].every((s) => s.settled)) raf = requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------ transients
  function show(t, ms) {
    if (!I().enabled) return;
    clearTimeout(transientT);
    transient = { id: W.uid(), ...t };
    render();
    transientT = setTimeout(() => { transient = null; render(); }, ms);
  }
  W.on('toast', (t) => {
    if (!W.get('notifications.toasts') || W.get('notifications.focus') || !I().showToasts) { if (t.force !== false && !I().showToasts) return; }
    W.notifications = W.notifications || [];
    W.notifications.unshift({ ...t, at: Date.now() });
    W.notifications.length = Math.min(W.notifications.length, 12);
    W.emit('notifications');
    if (I().showToasts) show({ ...t, big: true, icon: t.icon || 'bell' }, W.get('notifications.toastSeconds') * 1000);
  });
  let lastPlugged = null, lastFocus = W.get('notifications.focus');
  W.on('power', () => {});
  async function powerWatch() {
    try {
      const b = await W.invoke('battery_info');
      if (b.has && lastPlugged !== null && b.plugged !== lastPlugged && I().showCharging) {
        show({ title: b.plugged ? `Charging ${b.percent ?? ''}%` : `On battery ${b.percent ?? ''}%`, icon: b.plugged ? 'bolt' : 'battery', big: false }, 3200);
      }
      lastPlugged = b.has ? b.plugged : null;
    } catch (e) { /* ignore */ }
  }
  W.onChange(() => {
    const f = W.get('notifications.focus');
    if (f !== lastFocus) { lastFocus = f; if (I().showFocus) show({ title: f ? 'Focus On' : 'Focus Off', icon: 'moon', big: false, force: true }, 2400); }
    render();
    scheduleMedia();
  });

  // ---------------------------------------------------------------- media
  async function pollMedia() {
    if (S.gaming || !I().enabled || !I().showNowPlaying) { media = { active: false }; render(); return; }
    try { media = await W.invoke('media_info'); } catch (e) { media = { active: false }; }
    render();
  }
  function scheduleMedia() {
    clearInterval(mediaTimer);
    if (I().enabled && I().showNowPlaying) { mediaTimer = setInterval(pollMedia, 3000); }
  }
  host.addEventListener('pointerenter', () => { hover = true; if (I().expandOnHover && media.active && !transient) { expanded = true; render(); } });
  host.addEventListener('pointerleave', () => { hover = false; setTimeout(() => { if (!hover && expanded) { expanded = false; render(); } }, 250); });

  // update check (optional)
  async function updateCheck() {
    const repo = W.get('updates.repo');
    if (!W.get('updates.checkOnStart') || !repo || W.get('privacy.offline')) return;
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`);
      if (!r.ok) return;
      const j = await r.json();
      const rt = await W.invoke('get_runtime');
      const nv = String(j.tag_name || '').replace(/^v/, '');
      if (nv && nv !== rt.version) W.emit('toast', { title: 'Winglass update available', body: `Version ${nv} is out (you have ${rt.version}).`, icon: 'download' });
    } catch (e) { /* offline */ }
  }

  render();
  scheduleMedia();
  pollMedia();
  setInterval(powerWatch, 6000);
  powerWatch();
  setTimeout(updateCheck, 8000);
  W.island = { show };
})();
