// Verifies that the Settings UI and the settings model agree:
//  1. every schema path exists in defaults.json
//  2. every key in defaults.json has a control (or is managed by a named custom panel)
//  3. every W.get/W.set('literal.path') used by the UI resolves to a real key
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const base = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaults = JSON.parse(readFileSync(join(base, 'src-tauri/src/defaults.json'), 'utf8'));

// keys whose value is a map/array edited by a custom panel (treated as leaves)
const LEAF_CONTAINERS = new Set(['profiles.items', 'userPresets', 'icons.overrides', 'customShortcuts', 'dock.pinned', 'widgets.items', 'animations.customPresets', 'gaming.apps', 'privacy.hiddenApps']);
// keys managed by custom panels rather than a plain schema row
const MANAGED = {
  'profiles.current': 'profiles panel', 'profiles.items': 'profiles panel', 'userPresets': 'themes panel',
  'icons.overrides': 'iconOverrides panel', 'customShortcuts': 'shortcuts panel', 'dock.pinned': 'pinned panel',
  'widgets.items': 'widgetsManager panel', 'widgets.weatherLocation': 'weatherLoc panel', 'widgets.weatherLat': 'weatherLoc panel',
  'widgets.weatherLon': 'weatherLoc panel', 'cursor.style': 'cursorPick panel', 'version': 'internal schema version', 'animations.preset': 'animEditor panel', 'animations.customPresets': 'animEditor panel',
};
const leaves = [];
(function walk(o, p) {
  for (const [k, v] of Object.entries(o)) {
    const q = p ? p + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && !LEAF_CONTAINERS.has(q)) walk(v, q); else leaves.push(q);
  }
})(defaults, '');
const has = (path) => { let o = defaults; for (const k of path.split('.')) { if (o == null || typeof o !== 'object' || !(k in o)) return false; o = o[k]; } return true; };

// load the schema with a stub environment
const sandbox = { window: {}, W: { get: () => undefined } };
vm.createContext(sandbox);
vm.runInContext(readFileSync(join(base, 'ui/settings-schema.js'), 'utf8').replace(/^window\.SCHEMA\s*=/, 'window.SCHEMA ='), sandbox);
const schema = sandbox.window.SCHEMA;
let bad = 0;
const fail = (m) => { bad++; console.error('✗ ' + m); };

const used = new Set();
for (const p of schema.pages) for (const s of p.sections) for (const r of s.rows) {
  if (r.path) { used.add(r.path); if (!has(r.path)) fail(`schema row "${r.label}" uses unknown setting ${r.path}`); }
  if (!r.label) fail(`schema row ${r.path || r.id} has no label`);
}
// shortcuts panel covers every key under "shortcuts"
const compText = readFileSync(join(base, 'ui/settings-comp2.js'), 'utf8');
for (const l of leaves) {
  if (used.has(l) || MANAGED[l]) continue;
  if (l.startsWith('shortcuts.')) { const key = l.split('.')[1]; if (new RegExp(`\\['${key}',`).test(compText)) continue; }
  fail(`default setting ${l} has no control in the Settings app`);
}
// literals used in UI code
const walkFiles = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walkFiles(p) : [p]; });
const SKIP = new Set(['settings-schema.js']);
for (const f of walkFiles(join(base, 'ui')).filter((x) => x.endsWith('.js'))) {
  if (SKIP.has(f.split('/').pop())) continue;
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(/W\.(?:get|set)\(\s*'([a-zA-Z][\w.]*)'\s*[,)]/g)) {
    const path = m[1];
    if (!path.includes('.')) continue;
    if (!has(path) && !path.startsWith('widgets.items') ) fail(`${f.replace(base + '/', '')}: unknown setting path '${path}'`);
  }
}
// presets only use real keys
const presets = JSON.parse(readFileSync(join(base, 'src-tauri/src/presets.json'), 'utf8'));
for (const [id, p] of Object.entries(presets)) {
  (function walk(o, pre) { for (const [k, v] of Object.entries(o)) { const q = pre ? pre + '.' + k : k; if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, q); else if (!has(q)) fail(`preset ${id} uses unknown setting ${q}`); } })(p.settings, '');
}
console.log(bad ? `check-settings: ${bad} problem(s)` : `check-settings: OK (${leaves.length} settings, ${used.size} bound controls, ${Object.keys(MANAGED).length} managed by panels)`);
process.exit(bad ? 1 : 0);
