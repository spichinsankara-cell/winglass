/* Winglass Settings: custom panels, part 1 (profiles, themes, pinned apps, animation editor, widgets, wallpaper, icons, cursor). */
(() => {
  'use strict';
  const { el, clamp } = W;
  const COMP = (window.COMP = window.COMP || {});
  const SC = window.SCHEMA;
  const call = async (ctx, cmd, args, ok) => { try { await W.invoke(cmd, args); if (ok) ctx.toast(ok); return true; } catch (e) { ctx.toast(String(e)); return false; } };
  const row = (...kids) => el('div', { class: 'row', style: 'border-top:1px solid var(--line);padding:10px 14px' }, ...kids);

  // ---------------------------------------------------------------- profiles
  COMP.profiles = (host, r, ctx) => {
    const list = el('div'), name = el('input', { type: 'text', placeholder: 'Profile name, e.g. Work or Gaming', style: 'flex:1' });
    const save = async () => { const n = name.value.trim(); if (!n) { ctx.toast('Give the profile a name first'); return; } if (await call(ctx, 'profile_save', { name: n }, 'Profile “' + n + '” saved')) name.value = ''; };
    host.append(
      el('div', { class: 'rd', text: 'A profile stores appearance, dock, animations, widgets, wallpaper, icons, cursor, menu bar and Control Center. Cycle through profiles with Ctrl+Alt+P.' }),
      el('div', { class: 'card', style: 'background:transparent' }, list),
      el('div', { class: 'addrow' }, name, el('button', { class: 'btn primary', text: 'Save current look as profile', onclick: save })));
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    return {
      refresh() {
        const names = Object.keys(W.get('profiles.items') || {}), cur = W.get('profiles.current');
        list.replaceChildren(...(names.length ? names.map((n) => row(
          el('div', { class: 'rl' }, el('div', { class: 'rt', text: n })),
          n === cur ? el('span', { class: 'chip ok', text: 'Active' }) : null,
          el('button', { class: 'btn sm', text: 'Apply', onclick: () => call(ctx, 'profile_apply', { name: n }, 'Profile applied') }),
          el('button', { class: 'btn sm icon ghost', title: 'Delete', html: W.icon('trash', 14, 2), onclick: async () => { if (await ctx.ask('Delete profile “' + n + '”?')) call(ctx, 'profile_delete', { name: n }); } }))) : [row(el('div', { class: 'rd', text: 'No profiles yet. Set up your look, then save it here.' }))]));
      },
    };
  };

  // ------------------------------------------------------------------ themes
  COMP.themes = (host, r, ctx) => {
    let presets = {};
    const grid = el('div', { class: 'tgrid', style: 'padding:0' }), ugrid = el('div', { class: 'tgrid', style: 'padding:0' });
    const nm = el('input', { type: 'text', placeholder: 'Name for your theme', style: 'flex:1' });
    const preview = (s) => {
      const a = s.appearance || {}, d = s.dock || {};
      const g = a.glass || 'liquid', rad = a.cornerStyle === 'square' ? 2 : Math.min(12, (a.cornerRadius || 22) / 2.2);
      const bg = g === 'dark' ? 'rgba(18,18,24,.78)' : g === 'light' ? 'rgba(255,255,255,.78)' : g === 'clear' ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.32)';
      const acc = a.accent || '#0a84ff';
      const icons = [0, 1, 2, 3].map((i) => `<b style="background:${i === 1 ? acc : 'rgba(255,255,255,.85)'};border-radius:${a.cornerStyle === 'square' ? 1 : 3}px"></b>`).join('');
      return `<div class="pv" style="background:linear-gradient(135deg,${acc}66,#2b2f55 60%,#7a5cff88)"><i style="background:${bg};border-radius:${rad}px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.3)">${icons}</i></div>`;
    };
    const card = (title, desc, s, click, del) => el('div', { class: 'tcard', onclick: click, html: preview(s) },
      el('div', { class: 'tcn', text: title }), el('div', { class: 'tcd', text: desc || '' }),
      del ? el('button', { class: 'x', title: 'Delete', html: W.icon('x', 12, 2.6), onclick: (e) => { e.stopPropagation(); del(); } }) : null);
    const draw = () => {
      grid.replaceChildren(...Object.entries(presets).map(([id, p]) => card(p.label, p.desc, p.settings, () => call(ctx, 'apply_preset', { id }, p.label + ' applied'))));
      const us = Object.entries(W.get('userPresets') || {});
      ugrid.replaceChildren(...us.map(([n, t]) => card(n, 'Your theme', t, () => call(ctx, 'user_preset_apply', { name: n }, n + ' applied'), async () => { if (await ctx.ask('Delete theme “' + n + '”?')) call(ctx, 'user_preset_delete', { name: n }); })));
      ugrid.style.display = us.length ? '' : 'none';
    };
    W.invoke('list_presets').then((p) => { presets = p; draw(); }).catch(() => {});
    const exp = async () => { try { const p = await W.dialog.save({ defaultPath: 'winglass-theme.json', filters: [{ name: 'Winglass theme', extensions: ['json'] }] }); if (p) await call(ctx, 'export_theme', { path: p }, 'Theme exported'); } catch (e) { /* cancelled */ } };
    const imp = async () => { try { const p = await W.dialog.open({ multiple: false, filters: [{ name: 'Winglass theme', extensions: ['json'] }] }); if (p) await call(ctx, 'import_theme', { path: Array.isArray(p) ? p[0] : p }, 'Theme imported'); } catch (e) { /* cancelled */ } };
    const saveU = async () => { const n = nm.value.trim(); if (!n) { ctx.toast('Give your theme a name'); return; } if (await call(ctx, 'user_preset_save', { name: n }, 'Theme saved')) nm.value = ''; };
    host.append(
      el('div', { class: 'rd', text: 'Dock themes change colours, glass, shape, icon style and animation feel in one click.' }),
      grid, ugrid,
      el('div', { class: 'addrow' }, nm, el('button', { class: 'btn primary', text: 'Save current look as theme', onclick: saveU })),
      el('div', { class: 'btnrow' }, el('button', { class: 'btn', html: W.icon('download', 15, 2) + 'Export theme…', onclick: exp }), el('button', { class: 'btn', html: W.icon('upload', 15, 2) + 'Import theme…', onclick: imp })));
    return { refresh: draw };
  };

  // ------------------------------------------------------------ pinned apps
  COMP.pinned = (host, r, ctx) => {
    const list = el('div', { class: 'pl' }), pick = el('div');
    const pinned = () => [...(W.get('dock.pinned') || [])];
    const setP = (a) => W.set('dock.pinned', a);
    const SPECIAL = { start: ['s-start', 'Start'], controlcenter: ['s-cc', 'Control Center'], settings: ['s-settings', 'Winglass Settings'] };
    const iconOf = (p) => {
      const box = el('div', { class: 'ic' });
      if (p.type === 'special') box.innerHTML = W.tileIcon(p.action);
      else {
        box.innerHTML = W.letterTile(p.name);
        if (p.path) W.invoke('get_icon', { path: p.path }).then((u) => { if (u) box.innerHTML = `<img alt="" src="${u}">`; }).catch(() => {});
      }
      return box;
    };
    const startDrag = (ev, idx, node) => {
      ev.preventDefault();
      const rows = [...list.children], mids = rows.map((x) => { const b = x.getBoundingClientRect(); return b.top + b.height / 2; });
      const y0 = ev.clientY; let tgt = idx;
      node.classList.add('drag'); node.setPointerCapture(ev.pointerId);
      const mv = (e) => {
        const y = mids[idx] + (e.clientY - y0);
        node.style.transform = `translateY(${e.clientY - y0}px)`; node.style.position = 'relative'; node.style.zIndex = 3;
        tgt = mids.filter((m, i) => i !== idx && m < y).length;
        rows.forEach((x, i) => { x.style.boxShadow = i === (tgt >= idx ? tgt + 0 : tgt) && i !== idx ? 'inset 0 2px 0 var(--accent)' : ''; });
      };
      const up = () => {
        node.removeEventListener('pointermove', mv); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up);
        node.classList.remove('drag'); node.style.transform = '';
        if (tgt !== idx) { const a = pinned(), [m] = a.splice(idx, 1); a.splice(tgt, 0, m); setP(a); } else draw();
      };
      node.addEventListener('pointermove', mv); node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
    };
    const draw = () => {
      const a = pinned();
      list.replaceChildren(...a.map((p, i) => {
        const nameB = el('b', { text: p.name || '(unnamed)', title: 'Click to rename', style: 'cursor:text' });
        nameB.addEventListener('click', () => {
          const inp = el('input', { type: 'text', value: p.name || '', style: 'height:26px;width:100%' });
          nameB.replaceWith(inp); inp.focus(); inp.select();
          const done = () => { const v = inp.value.trim(); const arr = pinned(); if (v && v !== p.name) { arr[i] = { ...arr[i], name: v }; setP(arr); } else draw(); };
          inp.addEventListener('blur', done); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = p.name; inp.blur(); } });
        });
        const node = el('div', { class: 'pi' },
          el('div', { class: 'gr', title: 'Drag to reorder', html: W.icon('drag', 16, 2) }),
          iconOf(p),
          el('div', { class: 'nm' }, nameB, el('span', { text: p.type === 'special' ? 'Winglass item' : (p.path || '') })),
          el('div', { class: 'ac' },
            el('button', { title: 'Move up', html: W.icon('down', 15, 2.2), style: '', onclick: () => { if (i > 0) { const arr = pinned(); [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; setP(arr); } } }),
            el('button', { title: 'Move down', html: W.icon('down', 15, 2.2), onclick: () => { const arr = pinned(); if (i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; setP(arr); } } }),
            el('button', { class: 'dng', title: 'Remove', html: W.icon('trash', 15, 2), onclick: () => setP(pinned().filter((_, k) => k !== i)) })));
        node.querySelector('.ac button').firstChild.style.transform = 'rotate(180deg)';
        node.querySelector('.gr').addEventListener('pointerdown', (e) => startDrag(e, i, node));
        return node;
      }));
      if (!a.length) list.append(el('div', { class: 'rd', style: 'padding:14px', text: 'No pinned apps. Add some below, or drop files onto the dock.' }));
    };
    const addEntries = async (paths) => {
      const arr = pinned();
      for (const p of paths) {
        try { const x = await W.invoke('resolve_app', { path: p }); const e = { id: 'p-' + W.uid(), name: x.name || W.stem(p), path: x.path || p, exe: x.exe || '' }; if (x.args) e.args = x.args; arr.push(e); } catch (e) { ctx.toast(String(e)); }
      }
      setP(arr);
    };
    const startMenu = async () => {
      if (pick.firstChild) { pick.replaceChildren(); return; }
      const box = el('div', { class: 'card' }), filter = el('input', { type: 'search', placeholder: 'Filter apps…' }), lst = el('div', { class: 'picker' }, el('div', { class: 'rd', style: 'padding:12px', text: 'Loading Start menu…' }));
      box.append(filter, lst); pick.replaceChildren(box);
      let apps = [];
      try { apps = await W.invoke('list_start_apps'); } catch (e) { lst.textContent = String(e); return; }
      const show = () => {
        const t = filter.value.toLowerCase();
        lst.replaceChildren(...apps.filter((a) => !t || a.name.toLowerCase().includes(t)).slice(0, 300).map((a) => el('div', { class: 'pr', onclick: async () => { await addEntries([a.path]); ctx.toast(a.name + ' pinned'); } },
          el('span', { html: W.icon('plus', 15, 2.2), style: 'color:var(--accent)' }), el('span', { text: a.name }))));
      };
      filter.addEventListener('input', show); show(); filter.focus();
    };
    const browse = async () => { try { const r2 = await W.dialog.open({ multiple: true }); const a = Array.isArray(r2) ? r2 : r2 ? [r2] : []; if (a.length) addEntries(a); } catch (e) { /* cancelled */ } };
    const spBtns = el('div', { class: 'btnrow' });
    host.append(
      el('div', { class: 'card', style: 'background:transparent' }, list),
      el('div', { class: 'btnrow' },
        el('button', { class: 'btn primary', html: W.icon('plus', 15, 2.2) + 'Add from Start menu', onclick: startMenu }),
        el('button', { class: 'btn', html: W.icon('folder', 15, 2) + 'Add file or app…', onclick: browse }),
        el('button', { class: 'btn ghost', text: 'Reset to default', onclick: async () => { if (await ctx.ask('Reset pinned apps to the default set?')) { const d = await W.invoke('get_defaults'); setP(d.dock.pinned); } } })),
      spBtns, pick);
    return {
      refresh() {
        draw();
        const have = new Set(pinned().filter((p) => p.type === 'special').map((p) => p.action));
        spBtns.replaceChildren(...Object.entries(SPECIAL).filter(([k]) => !have.has(k)).map(([k, [id, n]]) => el('button', { class: 'btn sm', text: '+ ' + n, onclick: () => setP([...pinned(), { id, type: 'special', action: k, name: n }]) })));
      },
    };
  };

  // ------------------------------------------------------- animation editor
  COMP.animEditor = (host, r, ctx) => {
    const KEYS = ['stiffness', 'damping', 'mass', 'speed', 'intensity', 'openStyle', 'bounceCount', 'bounceHeight'];
    const svg = el('div', { html: '<svg class="curve" viewBox="0 0 300 120" preserveAspectRatio="none"><line x1="0" x2="300" y1="30" y2="30" class="one"/><line x1="0" x2="300" y1="100" y2="100"/><path class="a"/><path class="l"/></svg>' });
    const info = el('div', { class: 'rd' });
    const grid = el('div', { class: 'pgrid' }), nm = el('input', { type: 'text', placeholder: 'Name your animation', style: 'flex:1' });
    const apply = (key, p) => { const o = { 'animations.preset': key }; for (const k of KEYS) if (p[k] !== undefined) o['animations.' + k] = p[k]; W.setMany(o); };
    const same = (p) => KEYS.every((k) => p[k] === undefined || W.get('animations.' + k) === p[k]);
    const draw = () => {
      const a = W.settings.animations, y = (v) => 100 - clamp(v, 0, 1.5) * 70;
      const pts = W.springCurve(a.stiffness, a.damping, a.mass, 1.6 / Math.max(0.3, a.speed), 100);
      const d = pts.map((v, i) => (i ? 'L' : 'M') + ((i / 100) * 300).toFixed(1) + ',' + y(v).toFixed(1)).join(' ');
      svg.querySelector('.l').setAttribute('d', d); svg.querySelector('.a').setAttribute('d', d + ' L300,100 L0,100 Z');
      const peak = Math.max(...pts), settle = pts.findIndex((v, i) => pts.slice(i).every((x) => Math.abs(x - 1) < 0.02));
      const zeta = a.damping / (2 * Math.sqrt(a.stiffness * a.mass));
      info.textContent = `Overshoot ${Math.max(0, (peak - 1) * 100).toFixed(0)}% · settles in ${settle < 0 ? '>1.6' : ((settle / 100) * 1.6 / Math.max(0.3, a.speed)).toFixed(2)} s · ${zeta < 0.35 ? 'very bouncy' : zeta < 0.75 ? 'bouncy' : zeta < 1.05 ? 'smooth' : 'heavy'}`;
      const custom = a.customPresets || [];
      const mk = (key, label, p, del) => el('div', { class: 'pbtn' + (a.preset === key && same(p) ? ' on' : ''), onclick: () => apply(key, p), title: del ? 'Right-click to delete' : '', oncontextmenu: del ? (e) => { e.preventDefault(); del(); } : null, text: label });
      grid.replaceChildren(...Object.entries(SC.ANIM_PRESETS).map(([k, p]) => mk(k, p.label, p)),
        ...custom.map((p) => mk('custom:' + p.name, '★ ' + p.name, p, async () => { if (await ctx.ask('Delete animation “' + p.name + '”?')) W.set('animations.customPresets', custom.filter((x) => x.name !== p.name)); })));
    };
    const saveC = () => {
      const n = nm.value.trim(); if (!n) { ctx.toast('Name your animation first'); return; }
      const a = W.settings.animations, p = { name: n }; for (const k of KEYS) p[k] = a[k];
      W.set('animations.customPresets', [...(a.customPresets || []).filter((x) => x.name !== n), p]); W.set('animations.preset', 'custom:' + n); nm.value = ''; ctx.toast('Animation saved');
    };
    host.append(
      el('div', { class: 'rd', text: 'Pick a feel, then fine-tune it with the sliders below. The graph shows how a spring settles (dashed line = target).' }),
      grid, svg, info,
      el('div', { class: 'btnrow' },
        el('button', { class: 'btn primary', html: W.icon('play', 14) + 'Replay dock animation', onclick: () => W.invoke('run_action', { action: 'replayAnimation' }) }),
        el('button', { class: 'btn', text: 'Test bounce', onclick: () => W.invoke('run_action', { action: 'bounceTest' }) })),
      el('div', { class: 'addrow' }, nm, el('button', { class: 'btn', text: 'Save current as custom animation', onclick: saveC })));
    return { refresh: draw };
  };

  // ------------------------------------------------------------ weather city
  COMP.weatherLoc = (host, r, ctx) => {
    const cur = el('div', { class: 'rd' }), inp = el('input', { type: 'text', placeholder: 'Search for a city…', style: 'flex:1' }), res = el('div');
    const search = async () => {
      const t = inp.value.trim(); if (!t) return;
      if (W.get('privacy.offline')) { ctx.toast('Offline mode is on (Privacy)'); return; }
      res.replaceChildren(el('div', { class: 'rd', text: 'Searching…' }));
      try {
        const j = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=' + encodeURIComponent(t))).json();
        const list = j.results || [];
        res.replaceChildren(...(list.length ? list.map((c) => el('div', { class: 'pr', style: 'display:flex;gap:10px;padding:8px 12px;cursor:pointer;border-top:1px solid var(--line)', onclick: () => {
          W.setMany({ 'widgets.weatherLocation': c.name + (c.country ? ', ' + c.country : ''), 'widgets.weatherLat': c.latitude, 'widgets.weatherLon': c.longitude });
          res.replaceChildren(); inp.value = ''; ctx.toast('Location set to ' + c.name);
        } }, el('b', { text: c.name }), el('span', { class: 'rd', text: [c.admin1, c.country].filter(Boolean).join(', ') }))) : [el('div', { class: 'rd', text: 'No places found.' })]));
      } catch (e) { res.replaceChildren(el('div', { class: 'rd', text: 'Could not reach the weather service (offline?).' })); }
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
    host.append(cur, el('div', { class: 'addrow' }, inp, el('button', { class: 'btn', text: 'Search', onclick: search })), res);
    return { refresh() { cur.textContent = `Current: ${W.get('widgets.weatherLocation') || '—'} (${Number(W.get('widgets.weatherLat')).toFixed(2)}, ${Number(W.get('widgets.weatherLon')).toFixed(2)}) — weather data from Open-Meteo.`; } };
  };

  // --------------------------------------------------------- widgets manager
  COMP.widgetsManager = (host, r, ctx) => {
    const L = W.widgetLib;
    const list = el('div', { class: 'wlist' }), cat = el('div', { class: 'catgrid' });
    let open = null, sig = '', previews = [];
    const items = () => (W.get('widgets.items') || []).map((x) => ({ ...x, opts: { ...(x.opts || {}) } }));
    const save = (a) => W.set('widgets.items', a);
    const cleanup = () => { previews.forEach((p) => p.destroy()); previews = []; };
    ctx.onLeave(cleanup);
    const thumb = (it) => {
      const box = el('div', { class: 'wthumb' });
      const inst = L.create(it, { preview: true }); previews.push(inst);
      const node = el('div', { class: 'wd' }); node.style.width = it.w + 'px'; node.style.height = it.h + 'px';
      L.frame(node, it); node.append(inst.el);
      const sc = Math.min(120 / it.w, 68 / it.h); node.style.transform = `scale(${sc})`;
      node.style.left = (120 - it.w * sc) / 2 + 'px'; node.style.top = (68 - it.h * sc) / 2 + 'px';
      box.append(node); return box;
    };
    const num = (label, v, min, fn) => el('label', { style: 'display:flex;align-items:center;gap:6px;font-size:12px;color:var(--fg2)' }, label, el('input', { type: 'number', value: Math.round(v), min, style: 'width:78px', onchange: (e) => fn(Math.max(min, Math.round(+e.target.value || 0))) }));
    const draw = () => {
      cleanup();
      const a = items();
      list.replaceChildren(...(a.length ? a.map((it, i) => {
        const d = L.types[it.type];
        const body = el('div', { class: 'wb' });
        if (open === it.id) {
          const patch = (fn) => { const arr = items(); const k = arr.findIndex((x) => x.id === it.id); if (k >= 0) { fn(arr[k]); save(arr); } };
          body.append(
            L.optionsForm(it, (p) => patch((x) => { x.opts = { ...x.opts, ...p }; })),
            el('div', { class: 'btnrow', style: 'margin-top:10px' },
              num('X', it.x, 0, (v) => patch((x) => { x.x = v; })), num('Y', it.y, 0, (v) => patch((x) => { x.y = v; })),
              num('Width', it.w, d ? d.min[0] : 60, (v) => patch((x) => { x.w = v; })), num('Height', it.h, d ? d.min[1] : 40, (v) => patch((x) => { x.h = v; }))));
        }
        return el('div', { class: 'wi' },
          el('div', { class: 'wh', onclick: () => { open = open === it.id ? null : it.id; sig = ''; draw(); } },
            thumb(it),
            el('div', { class: 'rl' }, el('div', { class: 'rt', text: d ? d.name : it.type }), el('div', { class: 'rd', text: `${it.w} × ${it.h} px at ${it.x}, ${it.y}` })),
            el('button', { class: 'btn sm icon ghost', title: 'Remove', html: W.icon('trash', 14, 2), onclick: (e) => { e.stopPropagation(); if (open === it.id) open = null; save(items().filter((x) => x.id !== it.id)); } }),
            el('span', { html: W.icon('down', 16, 2), style: 'color:var(--fg3);transition:transform .25s;' + (open === it.id ? 'transform:rotate(180deg)' : '') })),
          body);
      }) : [el('div', { class: 'rd', style: 'padding:16px', text: 'No widgets yet — add one below.' })]));
    };
    const add = (type) => {
      const d = L.types[type], a = items(), n = a.length;
      const it = L.newItem(type, 40 + (n * 36) % 360, 70 + (n * 28) % 280);
      save([...a, it]); open = it.id; ctx.toast(d.name + ' added');
    };
    const groups = {};
    for (const c of L.catalog()) (groups[c.group] = groups[c.group] || []).push(c);
    cat.append(...L.catalog().map((c) => el('div', { class: 'cat', onclick: () => add(c.type) }, el('div', { html: W.icon(c.icon, 22, 1.8) }), el('span', { text: c.name }))));
    host.append(
      el('div', { class: 'btnrow' },
        el('button', { class: 'btn primary', html: W.icon('edit', 15, 2) + 'Edit layout on desktop', onclick: () => {
          if (!W.get('widgets.enabled') || !(W.get('widgets.items') || []).length) { ctx.toast('Turn on widgets and add at least one first'); return; }
          W.invoke('widgets_edit', { on: true }).catch(() => {}); ctx.toast('Drag, resize and configure widgets on your desktop');
        } })),
      el('div', { class: 'card', style: 'background:transparent' }, list),
      el('div', { class: 'rd', text: 'Add a widget' }), el('div', { class: 'card' }, cat));
    return { refresh() { const s2 = JSON.stringify([W.get('widgets.items'), open]); if (s2 !== sig) { sig = s2; draw(); } } };
  };

  // ------------------------------------------------------------ wallpaper bits
  COMP.wpPreview = (host) => {
    const img = el('img', { class: 'pvimg', alt: '' }); host.append(img);
    return { refresh() { const p = W.get('wallpapers.image'); img.style.display = p ? '' : 'none'; if (p) img.src = W.fileSrc(p); } };
  };

  // ------------------------------------------------------------- icon overrides
  COMP.iconOverrides = (host, r, ctx) => {
    const list = el('div', { class: 'card', style: 'background:transparent' });
    const sel = el('select'), custom = el('input', { type: 'text', placeholder: 'or type a program name, e.g. chrome.exe', style: 'width:230px' });
    const add = async () => {
      const key = (custom.value.trim() || sel.value).toLowerCase(); if (!key) { ctx.toast('Choose an app first'); return; }
      try {
        const p = await W.dialog.open({ multiple: false, filters: [{ name: 'Icon image', extensions: ['png', 'ico', 'svg', 'jpg', 'jpeg', 'webp'] }] });
        const path = Array.isArray(p) ? p[0] : p; if (path) { W.set('icons.overrides', { [key]: path }); custom.value = ''; }
      } catch (e) { /* cancelled */ }
    };
    host.append(el('div', { class: 'rd', text: 'Replace the icon of a single app with your own image.' }), list,
      el('div', { class: 'addrow' }, sel, custom, el('button', { class: 'btn', text: 'Choose icon…', onclick: add })));
    return {
      refresh() {
        const ov = Object.entries(W.get('icons.overrides') || {}).filter(([, v]) => v);
        list.replaceChildren(...(ov.length ? ov.map(([k, v]) => row(el('div', { class: 'rl' }, el('div', { class: 'rt', text: k }), el('div', { class: 'rd', text: v })),
          el('img', { src: W.fileSrc(v), alt: '', style: 'width:32px;height:32px;object-fit:contain' }),
          el('button', { class: 'btn sm icon ghost', title: 'Remove', html: W.icon('x', 14, 2), onclick: () => W.set('icons.overrides', { [k]: '' }) }))) : [row(el('div', { class: 'rd', text: 'No per-app icons yet. You can also right-click a dock icon → Change Icon.' }))]));
        const exes = [...new Set((W.get('dock.pinned') || []).map((p) => p.exe).filter(Boolean))];
        if (sel.dataset.sig !== exes.join()) { sel.dataset.sig = exes.join(); sel.replaceChildren(el('option', { value: '', text: 'Pinned apps…' }), ...exes.map((e) => el('option', { value: e, text: e }))); }
      },
    };
  };

  // ----------------------------------------------------------------- cursors
  COMP.cursorPick = (host) => {
    const STYLES = [['mac', 'Classic'], ['dark', 'Dark'], ['accent', 'Accent'], ['outline', 'Outline'], ['dot', 'Dot']];
    const arrow = (style, acc) => {
      const f = { mac: '#111', dark: '#2a2a2e', accent: acc, outline: 'none', dot: 'none' }[style], s = { mac: '#fff', dark: '#9a9aa2', accent: '#fff', outline: '#fff', dot: 'none' }[style];
      if (style === 'dot') return `<svg viewBox="0 0 24 24" width="30" height="30"><circle cx="12" cy="12" r="6" fill="${acc}" stroke="#fff" stroke-width="2"/></svg>`;
      return `<svg viewBox="0 0 24 24" width="30" height="30"><path d="M5 3v16l4.2-3.9 3 6.5 2.4-1.1-3-6.4H18z" fill="${f}" stroke="${s}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    };
    const ibeam = (style, acc) => `<svg viewBox="0 0 24 24" width="30" height="30"><path d="M9 4h6M12 4v16M9 20h6" fill="none" stroke="${style === 'accent' ? acc : style === 'mac' ? '#111' : '#fff'}" stroke-width="2" stroke-linecap="round"/></svg>`;
    const grid = el('div', { class: 'cur-row' });
    const note = el('div', { class: 'rd' });
    host.append(grid, note);
    return {
      refresh() {
        const cur = W.get('cursor.style'), acc = W.get('cursor.accentColor');
        grid.replaceChildren(...STYLES.map(([id, l]) => el('div', { class: 'cur-card' + (cur === id ? ' on' : ''), onclick: () => W.set('cursor.style', id) },
          el('div', { class: 'pvbox', style: 'background:' + (id === 'mac' || id === 'outline' ? '#7e8aa8' : '#3b4260') + ';border-radius:10px;padding:6px 12px', html: arrow(id, acc) + ibeam(id, acc) }), el('span', { text: l }))));
        note.textContent = W.get('cursor.enabled') ? 'Applied system-wide while Winglass runs.' : 'Turn on “Use Winglass cursors” above to apply the selected style.';
      },
    };
  };
})();
