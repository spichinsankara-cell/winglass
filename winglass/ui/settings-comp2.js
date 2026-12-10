/* Winglass Settings: custom panels, part 2 (restore, shortcuts, performance, startup, backup, updates, about). */
(() => {
  'use strict';
  const { el } = W;
  const COMP = (window.COMP = window.COMP || {});
  const row = (...kids) => el('div', { class: 'row', style: 'border-top:1px solid var(--line);padding:10px 14px' }, ...kids);
  const EMERGENCY = 'Ctrl+Shift+Alt+R';

  const restoreAll = async (ctx) => {
    if (!(await ctx.ask('Disable Winglass and restore the Windows taskbar, wallpaper, cursors and theme?', 'Restore Original Windows'))) return;
    try { await W.invoke('restore_windows_cmd'); ctx.toast('Restoring original Windows…'); } catch (e) { ctx.toast(String(e)); }
  };

  // ------------------------------------------------------------- restore box
  COMP.restoreBox = (host, r, ctx) => {
    host.append(
      el('div', { class: 'note info', html: W.icon('shield', 18, 2) }, el('div', { html: `<b>Emergency shortcut:</b> press <span class="kbd">Ctrl</span> <span class="kbd">Shift</span> <span class="kbd">Alt</span> <span class="kbd">R</span> at any time to disable Winglass and bring back the normal Windows taskbar, wallpaper, cursors and theme. It works even if Winglass is frozen, because a separate guard process listens for it. If Winglass crashes, the guard restores Windows automatically.` })),
      el('div', { class: 'btnrow' }, el('button', { class: 'btn danger', html: W.icon('undo', 15, 2) + 'Restore Original Windows', onclick: () => restoreAll(ctx) }),
        el('button', { class: 'btn', text: 'Turn Winglass back on', onclick: () => W.set('general.enabled', true) })));
  };

  // --------------------------------------------------------------- shortcuts
  const ACTIONS = [
    ['toggleDock', 'Show / hide the dock'], ['openSettings', 'Open Settings'], ['controlCenter', 'Open Control Center'],
    ['toggleWidgets', 'Show / hide widgets'], ['toggleGameMode', 'Toggle gaming mode'], ['toggleTheme', 'Switch light / dark'],
    ['toggleFocus', 'Toggle Focus'], ['cycleProfile', 'Next profile'],
  ];
  const BUILTIN = [...ACTIONS, ['replayAnimation', 'Replay dock animation'], ['toggleEnabled', 'Enable / disable Winglass']];
  const keyName = (e) => {
    const c = e.code;
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit\d$/.test(c)) return c.slice(5);
    if (/^F\d{1,2}$/.test(c)) return c;
    if (/^Numpad\d$/.test(c)) return 'Numpad' + c.slice(6);
    const map = { Space: 'Space', Enter: 'Enter', Tab: 'Tab', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", Backquote: '`', BracketLeft: '[', BracketRight: ']', Backslash: '\\' };
    return map[c] || '';
  };
  COMP.shortcuts = (host, r, ctx) => {
    let errors = [], guard = null, rec = null;
    const table = el('div', { class: 'card', style: 'background:transparent' }), cust = el('div', { class: 'card', style: 'background:transparent' });
    const all = () => [...ACTIONS.map(([k]) => W.get('shortcuts.' + k)), ...(W.get('customShortcuts') || []).map((c) => c.accel)].filter(Boolean).map((x) => x.toLowerCase());
    const setCustom = (i, patch) => { const a = [...(W.get('customShortcuts') || [])]; a[i] = { ...a[i], ...patch }; W.set('customShortcuts', a); };
    const stop = () => { rec = null; window.removeEventListener('keydown', onKey, true); draw(); };
    function onKey(e) {
      if (!rec) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { stop(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { rec.set(''); stop(); return; }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const k = keyName(e);
      if (!k) return;
      const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
      if (!mods.length && !/^F\d+$/.test(k)) { ctx.toast('Hold Ctrl, Alt, Shift or Win together with a key'); return; }
      const accel = [...mods, k].join('+');
      if (accel.toLowerCase() === EMERGENCY.toLowerCase()) { ctx.toast(EMERGENCY + ' is reserved for the emergency restore'); return; }
      if (all().includes(accel.toLowerCase()) && accel.toLowerCase() !== (rec.cur || '').toLowerCase()) { ctx.toast(accel + ' is already used by another Winglass shortcut'); return; }
      rec.set(accel); stop();
    }
    const kb = (cur, set) => {
      const err = errors.find((x) => cur && x.toLowerCase().startsWith(cur.toLowerCase() + ':'));
      const b = el('button', { class: 'kb' + (err ? ' bad' : ''), title: err || 'Click, then press the new keys', text: cur || 'Not set' });
      b.addEventListener('click', () => { if (rec) stop(); rec = { cur, set }; b.classList.add('rec'); b.textContent = 'Press keys…'; window.addEventListener('keydown', onKey, true); });
      return el('div', { class: 'rc' }, err ? el('span', { class: 'chip bad', title: err, text: 'In use elsewhere' }) : null, b,
        el('button', { class: 'btn sm icon ghost', title: 'Clear', html: W.icon('x', 14, 2), onclick: () => set('') }));
    };
    function draw() {
      table.replaceChildren(...ACTIONS.map(([k, l]) => row(el('div', { class: 'rl' }, el('div', { class: 'rt', text: l })), kb(W.get('shortcuts.' + k), (v) => W.set('shortcuts.' + k, v)))));
      const cs = W.get('customShortcuts') || [];
      cust.replaceChildren(...(cs.length ? cs.map((c, i) => row(
        el('div', { class: 'rl', style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' },
          el('select', { onchange: (e) => setCustom(i, { action: e.target.value, target: e.target.value === 'builtin' ? 'toggleDock' : '' }) }, el('option', { value: 'launch', text: 'Open app / file / URL', selected: c.action !== 'builtin' ? true : null }), el('option', { value: 'builtin', text: 'Winglass action', selected: c.action === 'builtin' ? true : null })),
          c.action === 'builtin'
            ? el('select', { onchange: (e) => setCustom(i, { target: e.target.value }) }, ...BUILTIN.map(([k, l]) => el('option', { value: k, text: l, selected: c.target === k ? true : null })))
            : el('input', { type: 'text', value: c.target || '', placeholder: 'C:\\Path\\app.exe or https://…', style: 'width:250px', onchange: (e) => setCustom(i, { target: e.target.value.trim() }) })),
        kb(c.accel, (v) => setCustom(i, { accel: v })),
        el('button', { class: 'btn sm icon ghost', title: 'Delete', html: W.icon('trash', 14, 2), onclick: () => W.set('customShortcuts', cs.filter((_, k) => k !== i)) }))) : [row(el('div', { class: 'rd', text: 'No custom shortcuts. Add one to open an app, a website or a Winglass action with a key combination.' }))]));
    }
    const refreshRuntime = async () => { try { const rt = await W.invoke('get_runtime'); errors = rt.shortcutErrors || []; guard = rt.guard; } catch (e) { /* ignore */ } };
    const gchip = el('span', { class: 'chip' });
    host.append(
      el('div', { class: 'row', style: 'padding:0 0 12px' }, el('div', { class: 'rl' }, el('div', { class: 'rt', html: 'Emergency restore <span class="chip">Fixed</span>' }), el('div', { class: 'rd', text: 'Disables Winglass and restores the taskbar, wallpaper, cursors and theme. Handled by a separate guard process so it still works if Winglass hangs.' })),
        el('div', { class: 'rc' }, gchip, el('span', { class: 'kbd', text: EMERGENCY }))),
      el('div', { class: 'rd', style: 'font-weight:700;margin:6px 0' }, 'Winglass shortcuts'), table,
      el('div', { class: 'rd', style: 'font-weight:700;margin:14px 0 6px' }, 'Custom shortcuts'), cust,
      el('div', { class: 'btnrow' }, el('button', { class: 'btn', html: W.icon('plus', 15, 2.2) + 'Add custom shortcut', onclick: () => W.set('customShortcuts', [...(W.get('customShortcuts') || []), { accel: '', action: 'launch', target: '' }]) })));
    ctx.onLeave(() => { window.removeEventListener('keydown', onKey, true); });
    let t = 0;
    return {
      refresh() {
        if (rec) return;
        draw();
        clearTimeout(t); t = setTimeout(async () => { await refreshRuntime(); if (!rec) draw(); gchip.className = 'chip ' + (guard && guard.alive ? 'ok' : 'bad'); gchip.textContent = guard && guard.alive ? (guard.hotkeyRegistered ? 'Guard running' : 'Guard running, shortcut unavailable') : 'Guard not running'; }, 150);
      },
    };
  };

  // ----------------------------------------------------------- perf meter
  COMP.perfMeter = (host, r, ctx) => {
    const mem = el('b', { text: '…' }), cpu = el('b', { text: '…' }), proc = el('b', { text: '…' });
    host.append(el('div', { class: 'meter', style: 'padding:0' },
      el('div', { class: 'mbox' }, mem, el('span', { text: 'Memory (incl. web views)' })),
      el('div', { class: 'mbox' }, cpu, el('span', { text: 'CPU' })),
      el('div', { class: 'mbox' }, proc, el('span', { text: 'Processes' }))),
      el('div', { class: 'rd', text: 'Winglass keeps one overlay web view per monitor plus the widget layer. Turning off widgets, blur or the Settings window lowers memory.' }));
    let busy = false;
    const poll = async () => {
      if (busy) return; busy = true;
      try { const u = await W.invoke('self_usage'); mem.textContent = W.fmtBytes(u.memoryBytes); cpu.textContent = u.cpuPercent.toFixed(1) + '%'; proc.textContent = String(u.processes); } catch (e) { mem.textContent = 'n/a'; }
      busy = false;
    };
    poll(); const id = setInterval(poll, 3000); ctx.onLeave(() => clearInterval(id));
  };

  // ---------------------------------------------------------------- startup
  COMP.startupInfo = (host, r, ctx) => {
    const kv = el('div', { class: 'kv', style: 'padding:0' }), btns = el('div', { class: 'btnrow' });
    host.append(kv, btns);
    const yn = (v) => (v ? 'Yes' : 'No');
    const load = async () => {
      let rt; try { rt = await W.invoke('get_runtime'); } catch (e) { kv.textContent = 'Runtime information is unavailable.'; return; }
      kv.replaceChildren(...[
        ['Safe mode', rt.safeMode ? 'ON — Winglass started disabled after repeated crashes' : 'Off'],
        ['Crashes in the last 10 min', String(Array.isArray(rt.crashes) ? rt.crashes.length : rt.crashes || 0)],
        ['Guard process', rt.guard && rt.guard.alive ? 'Running (protects your taskbar)' : 'Not running'],
        ['Emergency shortcut registered', yn(rt.guard && rt.guard.hotkeyRegistered)],
        ['Autostart registered', yn(rt.autostartRegistered)],
        ['Windows taskbar visible', yn(rt.taskbarVisible)],
        ['Uptime', Math.floor(rt.uptimeMs / 60000) + ' min'],
      ].flatMap(([k, v]) => [el('span', { text: k }), el('b', { text: v })]));
      btns.replaceChildren(...(rt.safeMode ? [el('button', { class: 'btn primary', text: 'Leave safe mode', onclick: async () => { await W.invoke('exit_safe_mode'); ctx.toast('Safe mode cleared'); load(); } })] : []),
        el('button', { class: 'btn', text: 'Refresh', onclick: load }));
    };
    load();
  };

  // ----------------------------------------------------------------- backup
  COMP.backup = (host, r, ctx) => {
    const SECTIONS = ['appearance', 'dock', 'animations', 'widgets', 'wallpapers', 'icons', 'cursor', 'controlCenter', 'topbar', 'shortcuts', 'performance', 'gaming', 'startup', 'notifications', 'privacy'];
    const sel = el('select', {}, ...SECTIONS.map((s) => el('option', { value: s, text: s[0].toUpperCase() + s.slice(1) })));
    const exp = async () => { try { const p = await W.dialog.save({ defaultPath: 'winglass-backup.json', filters: [{ name: 'Winglass backup', extensions: ['json'] }] }); if (p) { await W.invoke('export_all', { path: p }); ctx.toast('Backup saved'); } } catch (e) { ctx.toast(String(e)); } };
    const imp = async () => {
      try {
        const p = await W.dialog.open({ multiple: false, filters: [{ name: 'Winglass backup', extensions: ['json'] }] }); const path = Array.isArray(p) ? p[0] : p; if (!path) return;
        if (!(await ctx.ask('Replace all current settings with this backup?'))) return;
        await W.invoke('import_all', { path }); ctx.toast('Backup restored');
      } catch (e) { ctx.toast(String(e)); }
    };
    host.append(
      el('div', { class: 'rd', text: 'Settings are saved automatically after every change. Use a backup to move your setup to another PC.' }),
      el('div', { class: 'btnrow' }, el('button', { class: 'btn primary', html: W.icon('download', 15, 2) + 'Export all settings…', onclick: exp }), el('button', { class: 'btn', html: W.icon('upload', 15, 2) + 'Import backup…', onclick: imp }),
        el('button', { class: 'btn', text: 'Open settings folder', onclick: async () => { try { const rt = await W.invoke('get_runtime'); await W.invoke('reveal', { path: rt.dataDir + '\\settings.json' }); } catch (e) { ctx.toast(String(e)); } } })),
      el('div', { class: 'rd', style: 'font-weight:700;margin-top:10px', text: 'Reset' }),
      el('div', { class: 'addrow' }, sel, el('button', { class: 'btn', text: 'Reset this category', onclick: async () => { if (await ctx.ask('Reset “' + sel.value + '” to its defaults?')) { await W.invoke('reset_settings', { section: sel.value }); ctx.toast('Reset'); } } })),
      el('div', { class: 'btnrow' }, el('button', { class: 'btn danger', text: 'Reset everything to defaults', onclick: async () => { if (await ctx.ask('Reset ALL Winglass settings to defaults? Pinned apps, widgets and profiles will be reset too.')) { await W.invoke('reset_settings', {}); ctx.toast('All settings reset'); } } })));
  };

  // ---------------------------------------------------------------- updates
  COMP.updates = (host, r, ctx) => {
    const out = el('div', { class: 'rd' }), btn = el('button', { class: 'btn primary', html: W.icon('refresh', 15, 2) + 'Check for updates' });
    let ver = '';
    W.invoke('get_runtime').then((rt) => { ver = rt.version; out.textContent = 'You have Winglass ' + ver + '.'; }).catch(() => {});
    btn.addEventListener('click', async () => {
      const repo = (W.get('updates.repo') || '').trim();
      if (W.get('privacy.offline')) { out.textContent = 'Offline mode is on (Privacy), so Winglass will not contact GitHub.'; return; }
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { out.textContent = 'Enter the GitHub repository as owner/name above first.'; return; }
      out.textContent = 'Checking…';
      try {
        const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`);
        if (res.status === 404) { out.textContent = 'No releases found for ' + repo + '.'; return; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json(), nv = String(j.tag_name || '').replace(/^v/, '');
        if (nv && nv !== ver) {
          out.replaceChildren(el('div', { text: `Version ${nv} is available (you have ${ver}).` }), el('button', { class: 'btn primary', style: 'margin-top:8px', text: 'Open download page', onclick: () => W.invoke('open_uri', { uri: j.html_url }) }));
        } else out.textContent = `You are up to date (${ver}).`;
      } catch (e) { out.textContent = 'Could not check for updates: ' + e.message; }
    });
    host.append(btn, out);
  };

  // ------------------------------------------------------------------ about
  COMP.about = (host, r, ctx) => {
    const kv = el('div', { class: 'kv', style: 'padding:0' });
    host.append(
      el('div', { class: 'hero' }, el('div', { html: W.tileIcon('settings'), style: 'width:64px;height:64px' }), el('div', {}, el('div', { class: 'big', text: 'Winglass' }), el('div', { class: 'rd', id: 'ver', text: 'macOS-inspired customization for Windows 10 / 11' }))),
      kv,
      el('div', { class: 'btnrow' }, el('button', { class: 'btn danger', html: W.icon('undo', 15, 2) + 'Restore Original Windows', onclick: () => restoreAll(ctx) }),
        el('button', { class: 'btn', text: 'Quit Winglass', onclick: () => W.invoke('quit_app') })),
      el('div', { class: 'note info', html: W.icon('info', 18, 2) }, el('div', { html: `<b>Good to know</b><br>• The glass look is drawn by Winglass itself; Windows does not let an app blur the desktop behind a transparent window, so surfaces are tinted glass rather than live-blurred.<br>• Winglass never edits system files. Everything it changes (taskbar, wallpaper, cursors, theme) is snapshotted first and restored on exit, crash, uninstall or with <b>${EMERGENCY}</b>.<br>• Badges come from unread counts in window titles, e.g. “(3) Inbox”.<br>• Brightness control only works on displays that support it (most laptops).` })));
    W.invoke('get_runtime').then((rt) => {
      kv.replaceChildren(...[['Version', rt.version], ['Settings & data', rt.dataDir], ['Program', rt.exe], ['Emergency shortcut', EMERGENCY]].flatMap(([k, v]) => [el('span', { text: k }), el('b', { text: v })]));
    }).catch(() => {});
  };
})();
