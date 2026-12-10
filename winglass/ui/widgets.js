/* Winglass desktop widget layer: renders widgets.items, edit mode (drag / resize / remove / options / add). */
(async () => {
  'use strict';
  await W.init();
  const { $, el, clamp } = W;
  const L = W.widgetLib;
  const layer = $('#layer'), bar = $('#bar'), pal = $('#pal'), pop = $('#pop'), cm = $('#cm');
  const st = { edit: false, sel: null, map: new Map(), drag: null };
  const cfg = () => W.settings.widgets;
  const items = () => cfg().items || [];
  const grid = () => (cfg().snap ? Math.max(4, cfg().gridSize || 20) : 1);
  const snap = (v) => Math.round(v / grid()) * grid();
  const persist = () => W.set('widgets.items', items());
  const byId = (id) => items().find((x) => x.id === id);

  // -------------------------------------------------------------- rendering
  function place(node, it) {
    node.style.left = it.x + 'px'; node.style.top = it.y + 'px';
    node.style.width = it.w + 'px'; node.style.height = it.h + 'px';
  }
  function mountBody(e, it) {
    if (e.inst) { e.inst.destroy(); e.inst.el.remove(); }
    e.inst = L.create(it);
    e.node.prepend(e.inst.el);
    e.inst.setEdit(st.edit);
  }
  function mount(it) {
    const node = el('div', { class: 'wd' });
    node.dataset.id = it.id;
    const e = { node, inst: null, it };
    node.append(
      el('div', { class: 'hb g', title: 'Options', html: W.icon('sliders', 13, 2.2), onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => { ev.stopPropagation(); openOptions(e.it.id); } }),
      el('div', { class: 'hb x', title: 'Remove', html: W.icon('x', 13, 2.4), onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => { ev.stopPropagation(); remove(e.it.id); } }),
      el('div', { class: 'hb rs' }));
    node.addEventListener('pointerdown', (ev) => onDown(ev, e));
    node.addEventListener('contextmenu', (ev) => { ev.preventDefault(); showMenu(ev.clientX, ev.clientY, e.it.id); });
    mountBody(e, it);
    return e;
  }
  function render() {
    const list = items(), seen = new Set();
    for (const it of list) {
      seen.add(it.id);
      let e = st.map.get(it.id);
      if (!e) { e = mount(it); st.map.set(it.id, e); layer.append(e.node); }
      else if (e.inst.stale(it)) { e.it = it; mountBody(e, it); }
      e.it = it;
      place(e.node, it);
      L.frame(e.node, it);
      e.node.classList.toggle('editing', st.edit);
      e.node.classList.toggle('sel', st.edit && st.sel === it.id);
    }
    for (const [id, e] of [...st.map]) if (!seen.has(id)) { e.inst.destroy(); e.node.remove(); st.map.delete(id); }
    layer.style.opacity = String(cfg().opacity ?? 1);
    report();
  }
  function report() {
    const r = [...st.map.values()].map((e) => W.rectOf(e.node, st.edit ? 6 : 0));
    for (const n of [bar, pal, pop, cm]) if (!n.classList.contains('hidden')) r.push(W.rectOf(n, 4));
    W.hits.set('widgets', r);
  }

  // ------------------------------------------------------------ interactions
  function onDown(ev, e) {
    if (!st.edit || ev.button !== 0) return;
    if (ev.target.closest('.hb.x,.hb.g')) return;
    ev.preventDefault();
    closePop(); closeMenu();
    st.sel = e.it.id;
    const mode = ev.target.closest('.hb.rs') ? 'resize' : 'move';
    const d = L.types[e.it.type] || { min: [60, 40] };
    st.drag = { e, mode, sx: ev.clientX, sy: ev.clientY, ox: e.it.x, oy: e.it.y, ow: e.it.w, oh: e.it.h, min: d.min || [60, 40] };
    e.node.setPointerCapture(ev.pointerId);
    render();
  }
  window.addEventListener('pointermove', (ev) => {
    const d = st.drag;
    if (!d) return;
    const dx = ev.clientX - d.sx, dy = ev.clientY - d.sy, it = d.e.it;
    if (d.mode === 'move') {
      it.x = clamp(snap(d.ox + dx), 0, Math.max(0, innerWidth - it.w));
      it.y = clamp(snap(d.oy + dy), 0, Math.max(0, innerHeight - it.h));
    } else {
      it.w = clamp(snap(d.ow + dx), d.min[0], Math.max(d.min[0], innerWidth - it.x));
      it.h = clamp(snap(d.oh + dy), d.min[1], Math.max(d.min[1], innerHeight - it.y));
    }
    place(d.e.node, it);
    report();
  });
  const endDrag = () => { if (!st.drag) return; st.drag = null; persist(); render(); };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  function remove(id) {
    closePop();
    W.set('widgets.items', items().filter((x) => x.id !== id));
    render();
  }
  function freeSpot(w, h) {
    const g = Math.max(20, grid()), list = items();
    for (let y = 70; y < innerHeight - h; y += g * 2) {
      for (let x = 20; x < innerWidth - w; x += g * 2) {
        if (!list.some((o) => x < o.x + o.w + 10 && x + w + 10 > o.x && y < o.y + o.h + 10 && y + h + 10 > o.y)) return [x, y];
      }
    }
    return [40, 70];
  }
  function add(type) {
    const d = L.types[type];
    const [x, y] = freeSpot(d.size[0], d.size[1]);
    const it = L.newItem(type, x, y);
    W.set('widgets.items', [...items(), it]);
    st.sel = it.id;
    closePal();
    render();
  }

  // ------------------------------------------------------------------ popups
  function closePop() { pop.classList.add('hidden'); report(); }
  function closePal() { pal.classList.add('hidden'); report(); }
  function closeMenu() { cm.classList.add('hidden'); report(); }
  function openOptions(id) {
    const it = byId(id);
    if (!it) return;
    closePal(); closeMenu();
    const d = L.types[it.type];
    pop.replaceChildren(el('h4', { text: d ? d.name : it.type }), L.optionsForm(it, (patch) => {
      const cur = byId(id);
      if (!cur) return;
      cur.opts = { ...(cur.opts || {}), ...patch };
      persist();
      render();
    }));
    pop.classList.remove('hidden');
    const e = st.map.get(id);
    const b = e ? e.node.getBoundingClientRect() : { left: 100, top: 100, right: 400, bottom: 300 };
    const pw = 340, ph = Math.min(pop.offsetHeight || 360, innerHeight - 20);
    let x = b.right + 12;
    if (x + pw > innerWidth - 8) x = Math.max(8, b.left - pw - 12);
    pop.style.left = x + 'px';
    pop.style.top = clamp(b.top, 8, Math.max(8, innerHeight - ph - 8)) + 'px';
    report();
  }
  function openPalette() {
    closePop(); closeMenu();
    const groups = {};
    for (const c of L.catalog()) (groups[c.group] = groups[c.group] || []).push(c);
    const kids = [];
    for (const [g, list] of Object.entries(groups)) {
      kids.push(el('h5', { text: g }), el('div', { class: 'grid' }, ...list.map((c) =>
        el('div', { class: 'card', onclick: () => add(c.type) }, el('div', { html: W.icon(c.icon, 22, 1.8) }), el('span', { text: c.name })))));
    }
    pal.replaceChildren(...kids);
    pal.classList.remove('hidden');
    report();
  }
  function showMenu(x, y, id) {
    closePop(); closePal();
    cm.replaceChildren(
      el('button', { class: 'cmi', text: 'Edit layout', onclick: () => { closeMenu(); setEdit(true); } }),
      el('button', { class: 'cmi', text: 'Widget options…', onclick: () => { closeMenu(); setEdit(true); openOptions(id); } }),
      el('button', { class: 'cmi danger', text: 'Remove widget', onclick: () => { closeMenu(); remove(id); } }));
    cm.classList.remove('hidden');
    cm.style.left = clamp(x, 4, innerWidth - 200) + 'px';
    cm.style.top = clamp(y, 4, innerHeight - 130) + 'px';
    report();
  }
  function setEdit(on) {
    st.edit = !!on;
    if (!on) { st.sel = null; closePop(); closePal(); }
    closeMenu();
    bar.classList.toggle('hidden', !on);
    render();
  }

  $('#b-add').addEventListener('click', openPalette);
  $('#b-done').addEventListener('click', () => setEdit(false));
  const snapBtn = $('#b-snap');
  const syncSnap = () => snapBtn.classList.toggle('on', !!cfg().snap);
  snapBtn.addEventListener('click', () => { W.set('widgets.snap', !cfg().snap); syncSnap(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!cm.classList.contains('hidden')) closeMenu(); else if (st.edit) setEdit(false); } });
  W.listen('hit-leave', () => { closeMenu(); });
  W.listen('widgets-edit', (on) => setEdit(!!on));
  W.onChange(() => { syncSnap(); if (!st.drag) render(); });
  window.addEventListener('resize', render);
  syncSnap();
  render();
})();
