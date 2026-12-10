/* Browser smoke test for the Winglass UI using a mocked Tauri bridge.
   Usage: node scripts/ui-test.cjs [outDir]    (needs Playwright + Chromium; see README) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const out = process.argv[2] || path.join(root, 'test-out');
fs.mkdirSync(out, { recursive: true });
const defaults = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/src/defaults.json'), 'utf8'));
const presets = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/src/presets.json'), 'utf8'));
const mock = fs.readFileSync(path.join(__dirname, 'mock-tauri.js'), 'utf8');
const url = (f, q = '') => 'file://' + path.join(root, 'ui', f) + q;
let failures = 0;
const problems = [];
const ok = (cond, msg) => { if (!cond) { failures++; problems.push(msg); console.error('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

async function open(browser, file, label, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 760 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const cfg = JSON.parse(JSON.stringify(defaults));
  if (opts.patch) opts.patch(cfg);
  await page.addInitScript(`window.__MOCK__ = ${JSON.stringify({ label, defaults: cfg, presets })};`);
  await page.addInitScript(mock);
  await page.goto(url(file, opts.hash || ''));
  await page.waitForTimeout(opts.wait || 600);
  return { page, errors, ctx };
}

(async () => {
  const browser = await chromium.launch();

  // ------------------------------------------------------------- settings
  console.log('Settings app');
  {
    const { page, errors } = await open(browser, 'settings.html', 'settings', { viewport: { width: 1100, height: 760 } });
    const pages = await page.$$eval('#nav .ni', (n) => n.map((x) => x.dataset.id));
    ok(pages.length === 17, `17 sidebar categories (got ${pages.length})`);
    for (const id of pages) {
      await page.click(`#nav .ni[data-id="${id}"]`);
      await page.waitForTimeout(160);
      const rows = await page.$$eval('#page .row', (r) => r.length);
      const title = await page.textContent('#page h1');
      ok(rows > 0 && !!title, `page "${title}" renders ${rows} rows`);
      if (['general', 'appearance', 'dock', 'animations', 'widgets', 'shortcuts', 'performance', 'about', 'cc'].includes(id)) await page.screenshot({ path: path.join(out, `settings-${id}.png`) });
    }
    // controls really write settings
    await page.click('#nav .ni[data-id="dock"]');
    await page.waitForTimeout(150);
    const before = await page.evaluate(() => window.__settings.dock.magnification);
    await page.click('.row:has-text("Magnify icons under the pointer") .toggle');
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => window.__settings.dock.magnification);
    ok(before !== after, `toggle writes dock.magnification (${before} → ${after})`);
    const sl = page.locator('.row:has-text("Icon size") input[type=range]');
    await sl.evaluate((e) => { e.value = '70'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(150);
    ok((await page.evaluate(() => window.__settings.dock.iconSize)) === 70, 'range slider writes dock.iconSize = 70');
    await page.click('#nav .ni[data-id="appearance"]');
    await page.click('.row:has-text("Colour mode") button:has-text("Light")');
    await page.waitForTimeout(150);
    ok((await page.evaluate(() => window.__settings.appearance.mode)) === 'light' && (await page.evaluate(() => document.documentElement.dataset.mode)) === 'light', 'segmented control switches to light mode live');
    await page.screenshot({ path: path.join(out, 'settings-appearance-light.png') });
    await page.click('.row:has-text("Colour mode") button:has-text("Dark")');
    // search
    await page.fill('#q', 'magnif');
    await page.waitForTimeout(200);
    ok((await page.$$eval('#page .row', (r) => r.length)) >= 2, 'search "magnif" finds the magnification settings');
    await page.screenshot({ path: path.join(out, 'settings-search.png') });
    await page.fill('#q', 'zzzzqq');
    await page.waitForTimeout(150);
    ok((await page.textContent('#page')).includes('No settings match'), 'search with no hits shows empty state');
    await page.fill('#q', '');
    // every schema row builds a control
    const total = await page.evaluate(() => { let n = 0; for (const p of window.SCHEMA.pages) for (const s of p.sections) n += s.rows.length; return n; });
    ok(total > 120, `schema defines ${total} rows`);
    ok(errors.length === 0, 'no console errors in Settings' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    await page.close();
  }

  // ------------------------------------------------------------------ dock
  console.log('Dock overlay');
  {
    const { page, errors } = await open(browser, 'dock.html', 'dock-0', { wait: 1200 });
    const items = await page.$$eval('.item', (n) => n.length);
    ok(items >= 5, `dock renders ${items} items`);
    ok((await page.$$eval('.dot.on, .dot.act', (n) => n.length)) >= 1, 'running indicators are drawn');
    await page.screenshot({ path: path.join(out, 'dock-rest.png') });
    const box = await page.locator('.item').nth(2).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
    await page.waitForTimeout(500);
    const grown = await page.$$eval('.item', (n) => Math.max(...n.map((x) => x.getBoundingClientRect().width)));
    ok(grown > 60, `hover magnifies icons (largest ${Math.round(grown)}px)`);
    await page.screenshot({ path: path.join(out, 'dock-hover.png') });
    await page.mouse.move(640, 300, { steps: 4 });
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__emit('toggle-cc', null));
    await page.waitForTimeout(700);
    ok(await page.evaluate(() => document.querySelector('#cc').classList.contains('show')), 'Control Center opens on toggle-cc');
    await page.screenshot({ path: path.join(out, 'control-center.png') });
    const wifi = page.locator('#cc .row-btn:has-text("Wi-Fi")');
    ok((await wifi.count()) === 1, 'Control Center shows Wi-Fi');
    await page.click('#cc .row-btn:has-text("Bluetooth")');
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => window.__calls.some((c) => c[0] === 'radio_set' && c[1].kind === 'bluetooth' && c[1].on === true)), 'Bluetooth toggle calls radio_set');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.click('#tb-logo');
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'menubar-menu.png') });
    ok(await page.evaluate(() => document.querySelector('.tbm').classList.contains('show')), 'menu-bar logo menu opens');
    ok(errors.length === 0, 'no console errors in dock overlay' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    await page.close();
  }

  // dock positions & styles
  console.log('Dock layouts');
  for (const pos of ['left', 'top']) {
    const { page, errors } = await open(browser, 'dock.html', 'dock-0', { wait: 900, patch: (c) => { c.dock.position = pos; c.topbar.island.enabled = false; } });
    ok((await page.$$eval('.item', (n) => n.length)) >= 5, `dock at ${pos} renders`);
    await page.screenshot({ path: path.join(out, `dock-${pos}.png`) });
    ok(errors.length === 0, `no console errors with dock at ${pos}` + (errors.length ? ': ' + errors[0] : ''));
    await page.close();
  }

  // --------------------------------------------------------------- widgets
  console.log('Widgets layer');
  {
    const types = ['clock-digital', 'clock-analog', 'calendar', 'cpu', 'ram', 'gpu', 'network', 'system', 'battery', 'music', 'volume', 'notes', 'todo', 'countdown', 'custom-text', 'launcher'];
    const { page, errors } = await open(browser, 'widgets.html', 'widgets', {
      viewport: { width: 1400, height: 900 }, wait: 1400,
      patch: (c) => {
        const L = [[40, 70], [330, 70], [560, 70], [40, 340], [250, 340], [460, 340], [690, 340], [900, 70], [900, 260], [1130, 70], [1130, 200], [40, 600], [330, 600], [620, 600], [900, 460], [1130, 380]];
        const sizes = { 'clock-digital': [260, 120], 'clock-analog': [200, 200], calendar: [260, 260], cpu: [200, 150], ram: [200, 150], gpu: [200, 150], network: [240, 130], system: [260, 170], battery: [220, 110], music: [280, 120], volume: [240, 90], notes: [260, 200], todo: [260, 240], countdown: [240, 120], 'custom-text': [240, 110], launcher: [150, 110] };
        c.widgets.items = types.map((t, i) => ({ id: 'w' + i, type: t, x: L[i][0], y: L[i][1], w: sizes[t][0], h: sizes[t][1], opts: t === 'todo' ? { items: [{ t: 'Ship Winglass', done: false }, { t: 'Test on Windows', done: true }] } : t === 'launcher' ? { label: 'Notepad', target: 'C:\\Windows\\notepad.exe' } : t === 'custom-text' ? { text: 'Hello Winglass', size: 26 } : {} }));
      },
    });
    const n = await page.$$eval('.wd', (x) => x.length);
    ok(n === types.length, `all ${types.length} widget types mount (${n})`);
    await page.screenshot({ path: path.join(out, 'widgets.png') });
    await page.evaluate(() => window.__emit('widgets-edit', true));
    await page.waitForTimeout(400);
    ok(await page.evaluate(() => !document.querySelector('#bar').classList.contains('hidden')), 'edit mode shows the toolbar');
    const b = await page.locator('.wd').first().boundingBox();
    await page.mouse.move(b.x + 40, b.y + 40);
    await page.mouse.down();
    await page.mouse.move(b.x + 140, b.y + 90, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    ok(await page.evaluate(() => window.__settings.widgets.items[0].x > 40), 'dragging a widget persists its new position');
    await page.click('#b-add');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(out, 'widgets-edit.png') });
    await page.click('#pal .card >> nth=0');
    await page.waitForTimeout(250);
    ok((await page.evaluate(() => window.__settings.widgets.items.length)) === types.length + 1, 'adding a widget from the palette works');
    ok(errors.length === 0, 'no console errors in widgets layer' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    await page.close();
  }

  // ------------------------------------------------------------- wallpaper
  console.log('Live wallpaper');
  for (const kind of ['aurora', 'waves', 'particles', 'stars', 'gradient']) {
    const { page, errors } = await open(browser, 'wallpaper.html', 'wallpaper-0', { wait: 700, viewport: { width: 960, height: 540 }, patch: (c) => { c.wallpapers.mode = 'live'; c.wallpapers.live.kind = 'builtin'; c.wallpapers.live.builtin = kind; } });
    const lit = await page.evaluate(() => { const c = document.getElementById('c'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 40) s += d[i] + d[i + 1] + d[i + 2]; return s; });
    ok(lit > 0, `wallpaper "${kind}" draws pixels`);
    if (kind === 'aurora') await page.screenshot({ path: path.join(out, 'wallpaper-aurora.png') });
    ok(errors.length === 0, `no console errors in wallpaper ${kind}` + (errors.length ? ': ' + errors[0] : ''));
    await page.close();
  }

  await browser.close();
  console.log(failures ? `\nUI test: ${failures} failure(s)` : '\nUI test: all checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
