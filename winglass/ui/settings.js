/* Winglass Settings app: sidebar, search and schema-driven controls. Custom panels live in settings-comp.js. */
(async () => {
  'use strict';
  await W.init();
  const { $, el, clamp } = W;
  const SC = window.SCHEMA, COMP = window.COMP || {};
  const pageEl = $('#page'), main = $('#main'), nav = $('#nav'), q = $('#q'), statusEl = $('#status'), appEl = $('#app'), toastEl = $('#toast');
  const st = { page: 'general', refreshers: [], query: '', leave: [] };
  const runLeave = () => { const l = st.leave; st.leave = []; l.forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); };
  $('#s-ico').innerHTML = W.icon('search', 15, 2);

  // ---------------------------------------------------------------- helpers
  let toastT = 0;
  const toast = (m) => { toastEl.textContent = m; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), 2600); };
  const ask = async (m, title) => {
    try { return await W.dialog.ask(m, { title: title || 'Winglass', kind: 'warning' }); } catch (e) { return window.confirm(m); }
  };
  const fmtVal = (row, v) => (row.fmt ? row.fmt(v) : (row.step && row.step < 1 ? String(Number(v.toFixed(2))) : String(v)) + (row.unit || ''));
  const optsOf = (row) => (typeof row.options === 'function' ? row.options() : row.options || []);
  const IMG = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif', 'svg', 'ico'];
  const MEDIA = [...IMG, 'mp4', 'webm', 'mkv', 'mov', 'm4v'];
  const ctx = { toast, ask, rebuild: () => renderPage(st.page, true), onLeave: (f) => st.leave.push(f) };
  window.CTX = ctx;

  // ------------------------------------------------------------- row builder
  function buildRow(row, inSearch) {
    const host = el('div', { class: 'row' });
    host.dataset.row = row.id || row.path || '';
    const rc = el('div', { class: 'rc' });
    let refresh = () => {};
    const applyState = () => {
      const s = W.settings;
      host.classList.toggle('hidden', !inSearch && row.when ? !row.when(s) : false);
      host.classList.toggle('dis', row.dis ? !!row.dis(s) : false);
    };
    const val = () => W.get(row.path);
    const label = el('div', { class: 'rl' }, el('div', { class: 'rt', text: row.label }), row.desc ? el('div', { class: 'rd', text: row.desc }) : null);

    switch (row.type) {
      case 'toggle': {
        const t = el('div', { class: 'toggle', role: 'switch', onclick: () => W.set(row.path, !val()) });
        rc.append(t);
        refresh = () => t.classList.toggle('on', !!val());
        break;
      }
      case 'seg': {
        const seg = el('div', { class: 'seg' }, ...row.options.map(([v, l]) => el('button', { text: l, 'data-v': v, onclick: () => W.set(row.path, v) })));
        rc.append(seg);
        refresh = () => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(val())));
        break;
      }
      case 'select': {
        const sel = el('select', { onchange: (e) => W.set(row.path, row.num ? Number(e.target.value) : e.target.value) });
        let sig = '';
        rc.append(sel);
        refresh = () => {
          const o = optsOf(row), s2 = JSON.stringify(o);
          if (s2 !== sig) { sig = s2; sel.replaceChildren(...o.map(([v, l]) => el('option', { value: v, text: l }))); }
          sel.value = String(val() ?? '');
        };
        break;
      }
      case 'range': {
        const inp = el('input', { type: 'range', min: row.min, max: row.max, step: row.step || 1 });
        const lab = el('span', { class: 'rv' });
        inp.addEventListener('input', () => { const v = Number(inp.value); inp.style.setProperty('--p', ((v - row.min) / (row.max - row.min)) * 100 + '%'); lab.textContent = fmtVal(row, v); W.set(row.path, v); });
        rc.append(inp, lab);
        refresh = () => {
          const v = Number(val() ?? row.min);
          if (document.activeElement !== inp) inp.value = String(v);
          inp.style.setProperty('--p', ((v - row.min) / (row.max - row.min)) * 100 + '%');
          lab.textContent = fmtVal(row, v);
        };
        break;
      }
      case 'color': {
        const c = el('input', { type: 'color' }), hex = el('input', { type: 'text', class: 'hex', maxlength: 7, spellcheck: 'false' });
        c.addEventListener('input', () => W.set(row.path, c.value));
        hex.addEventListener('change', () => { let v = hex.value.trim(); if (/^[0-9a-f]{6}$/i.test(v)) v = '#' + v; if (/^#[0-9a-f]{6}$/i.test(v)) W.set(row.path, v.toLowerCase()); else hex.value = val(); });
        const sw = row.swatches ? el('div', { class: 'sw' }, ...row.swatches.map((col) => el('i', { style: `background:${col};color:${col}`, 'data-c': col, onclick: () => W.set(row.path, col) }))) : null;
        rc.append(...(sw ? [sw] : []), c, hex);
        refresh = () => {
          const v = String(val() || '#0a84ff');
          if (document.activeElement !== c) c.value = v;
          if (document.activeElement !== hex) hex.value = v;
          if (sw) sw.querySelectorAll('i').forEach((i) => i.classList.toggle('on', i.dataset.c.toLowerCase() === v.toLowerCase()));
        };
        break;
      }
      case 'text': {
        const inp = el('input', { type: 'text', placeholder: row.placeholder || '', spellcheck: 'false' });
        inp.addEventListener('input', W.debounce(() => W.set(row.path, inp.value.trim()), 300));
        rc.append(inp);
        refresh = () => { if (document.activeElement !== inp) inp.value = val() ?? ''; };
        break;
      }
      case 'time': {
        const inp = el('input', { type: 'time' });
        inp.addEventListener('change', () => { if (inp.value) W.set(row.path, inp.value); });
        rc.append(inp);
        refresh = () => { if (document.activeElement !== inp) inp.value = val() || '00:00'; };
        break;
      }
      case 'file': {
        const box = el('input', { type: 'text', class: 'pathbox', readonly: true, placeholder: row.mode === 'folder' ? 'No folder chosen' : 'No file chosen' });
        const pick = el('button', { class: 'btn', text: 'Choose…', onclick: async () => {
          try {
            const o = row.mode === 'folder' ? { directory: true } : { multiple: false, filters: [{ name: row.mode === 'media' ? 'Media' : 'Images', extensions: row.mode === 'media' ? MEDIA : IMG }] };
            const r = await W.dialog.open(o);
            const p = Array.isArray(r) ? r[0] : r;
            if (p) W.set(row.path, p);
          } catch (e) { /* cancelled */ }
        } });
        const clr = el('button', { class: 'btn ghost icon', title: 'Clear', html: W.icon('x', 15, 2), onclick: () => W.set(row.path, '') });
        rc.append(box, pick, clr);
        refresh = () => { box.value = val() || ''; clr.style.visibility = val() ? 'visible' : 'hidden'; };
        break;
      }
      case 'chips': {
        host.classList.add('col');
        const chips = el('div', { class: 'chips' });
        const inp = el('input', { type: 'text', placeholder: row.placeholder || '', spellcheck: 'false' });
        const add = () => { const v = inp.value.trim().toLowerCase(); if (!v) return; const cur = val() || []; if (!cur.includes(v)) W.set(row.path, [...cur, v]); inp.value = ''; };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
        rc.append(chips, el('div', { class: 'addrow' }, inp, el('button', { class: 'btn', text: 'Add', onclick: add })));
        refresh = () => chips.replaceChildren(...(val() || []).map((v) => el('span', { class: 'chip rm', title: 'Remove', onclick: () => W.set(row.path, (val() || []).filter((x) => x !== v)) }, v, el('span', { html: W.icon('x', 12, 2.4) }))));
        break;
      }
      case 'button': {
        const b = el('button', { class: 'btn' + (row.danger ? ' danger' : ''), text: row.btn || 'Run', onclick: () => row.run() });
        rc.append(b);
        break;
      }
      case 'custom': {
        host.classList.add('col');
        const fn = COMP[row.comp];
        if (!fn) { rc.textContent = 'Missing component ' + row.comp; break; }
        if (inSearch) {
          host.classList.remove('col');
          rc.append(el('button', { class: 'btn', text: 'Open ' + row.label + ' →', onclick: () => { q.value = ''; st.query = ''; go(row.pageId, row.id); } }));
          host.prepend(label);
          return { el: host, refresh: () => {} };
        }
        const api = fn(rc, row, ctx) || {};
        refresh = api.refresh || (() => {});
        host.append(rc);
        return { el: host, refresh: () => { applyState(); refresh(); }, node: host };
      }
      default: rc.textContent = '?';
    }
    if (row.type !== 'custom') host.append(label, rc);
    return { el: host, refresh: () => { applyState(); refresh(); } };
  }

  // -------------------------------------------------------------- pages
  function sectionCard(sec, inSearch, rows) {
    const refs = [];
    const card = el('div', { class: 'card' });
    for (const r of rows || sec.rows) { const b = buildRow(r, inSearch); card.append(b.el); refs.push(b.refresh); }
    return { card, refs };
  }
  function renderPage(id, keepScroll) {
    runLeave();
    const page = SC.pages.find((p) => p.id === id) || SC.pages[0];
    st.page = page.id;
    const prevScroll = main.scrollTop;
    st.refreshers = [];
    const kids = [el('h1', { text: page.title }), el('div', { class: 'sub', text: page.sub || '' })];
    for (const sec of page.sections) {
      for (const r of sec.rows) r.pageId = page.id;
      kids.push(el('h2', { class: 'sec', text: sec.title }));
      const { card, refs } = sectionCard(sec, false);
      kids.push(card); st.refreshers.push(...refs);
    }
    pageEl.replaceChildren(...kids);
    pageEl.classList.remove('enter');
    if (W.get('animations.pageTransitions') && W.get('animations.enabled')) { void pageEl.offsetWidth; pageEl.classList.add('enter'); }
    main.scrollTop = keepScroll ? prevScroll : 0;
    refreshAll();
    nav.querySelectorAll('.ni').forEach((n) => n.classList.toggle('on', n.dataset.id === page.id));
  }
  function go(id, rowId) {
    renderPage(id);
    if (rowId) {
      const target = pageEl.querySelector(`[data-row="${rowId}"]`);
      if (target) target.scrollIntoView({ block: 'center' });
    }
  }

  // ---------------------------------------------------------------- search
  const INDEX = [];
  for (const p of SC.pages) for (const sec of p.sections) for (const r of sec.rows) {
    r.pageId = p.id;
    INDEX.push({ page: p, sec, row: r, hay: [r.label, r.desc, r.kw, r.path, sec.title, p.title].filter(Boolean).join(' ').toLowerCase() });
  }
  function renderSearch(text) {
    runLeave();
    const toks = text.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = INDEX.filter((e) => toks.every((t) => e.hay.includes(t)));
    st.refreshers = [];
    const kids = [el('h1', { text: 'Search' }), el('div', { class: 'sub', text: hits.length ? `${hits.length} result${hits.length === 1 ? '' : 's'} for “${text}”` : '' })];
    if (!hits.length) kids.push(el('div', { class: 'empty', text: 'No settings match your search.' }));
    const byPage = new Map();
    for (const h of hits) { if (!byPage.has(h.page.id)) byPage.set(h.page.id, []); byPage.get(h.page.id).push(h); }
    for (const [pid, list] of byPage) {
      const p = list[0].page;
      kids.push(el('div', { class: 'res-h', onclick: () => { q.value = ''; st.query = ''; go(pid); } }, el('span', { html: W.icon(p.icon, 15, 2) }), p.title, el('span', { html: W.icon('right', 13, 2.4) })));
      const { card, refs } = sectionCard(null, true, list.map((h) => h.row));
      kids.push(card); st.refreshers.push(...refs);
    }
    pageEl.replaceChildren(...kids);
    pageEl.classList.remove('enter');
    main.scrollTop = 0;
    nav.querySelectorAll('.ni').forEach((n) => n.classList.remove('on'));
    refreshAll();
  }
  q.addEventListener('input', () => {
    st.query = q.value.trim();
    if (st.query) renderSearch(st.query); else renderPage(st.page);
  });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && document.activeElement === document.body)) { e.preventDefault(); q.focus(); q.select(); }
    if (e.key === 'Escape' && st.query) { q.value = ''; st.query = ''; renderPage(st.page); }
  });

  // ---------------------------------------------------------------- shell
  for (const p of SC.pages) {
    nav.append(el('div', { class: 'ni', 'data-id': p.id, onclick: () => { q.value = ''; st.query = ''; renderPage(p.id); } }, el('span', { html: W.icon(p.icon, 18, 1.9) }), p.title));
  }
  let rafR = 0;
  function refreshAll() {
    for (const f of st.refreshers) { try { f(); } catch (e) { console.error(e); } }
  }
  W.onChange(() => {
    if (rafR) return;
    rafR = requestAnimationFrame(() => { rafR = 0; refreshAll(); updateStatus(); });
  });
  async function updateStatus() {
    let safe = false;
    try { safe = (await W.invoke('get_runtime')).safeMode; } catch (e) { /* ignore */ }
    const on = W.get('general.enabled') && !safe;
    statusEl.className = on ? '' : 'off';
    statusEl.replaceChildren(el('i'), safe ? 'Safe mode — Winglass is off' : on ? 'Winglass is running' : 'Winglass is turned off');
  }
  const win = (() => { try { return W.win(); } catch (e) { return null; } })();
  if (win) {
    $('#wc-min').onclick = () => win.minimize();
    $('#wc-max').onclick = () => win.toggleMaximize();
    $('#wc-x').onclick = () => win.close();
    const syncMax = () => win.isMaximized().then((m) => appEl.classList.toggle('max', !!m)).catch(() => {});
    window.addEventListener('resize', syncMax); syncMax();
    $('#tb').addEventListener('dblclick', (e) => { if (!e.target.closest('.wc')) win.toggleMaximize(); });
  }
  const hash = (location.hash || '').replace('#', '');
  renderPage(SC.pages.some((p) => p.id === hash) ? hash : 'general');
  updateStatus();
  W.listen('open-page', (id) => { if (SC.pages.some((p) => p.id === id)) renderPage(id); });
})();
