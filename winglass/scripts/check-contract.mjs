// Verifies the contract between the web UI and the Rust backend, because the UI test only runs
// against a mock backend:
//  - every W.invoke('cmd', {...}) call matches a #[tauri::command] fn that is registered in
//    generate_handler! (name, camelCase argument keys, required arguments);
//  - every Tauri event the UI listens for is emitted by Rust.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(p, 'utf8');
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');
const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;
const walk = (d, ext, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
};

// Index of the closer matching the opener at src[i]. js=true skips strings and comments.
function matchClose(src, i, js) {
  const open = src[i];
  const close = { '(': ')', '{': '}', '[': ']' }[open];
  let depth = 0;
  for (let k = i; k < src.length; k++) {
    const c = src[k];
    if (js) {
      if (c === '"' || c === "'" || c === '`') {
        k++;
        while (k < src.length && src[k] !== c) { if (src[k] === '\\') k++; k++; }
        continue;
      }
      if (c === '/' && src[k + 1] === '/') { while (k < src.length && src[k] !== '\n') k++; continue; }
      if (c === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k + 2); if (k < 0) return -1; k++; continue; }
    }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return k;
  }
  return -1;
}

// Split on commas that are not nested in brackets (and, for Rust types, not inside <...>).
function splitTop(s, js) {
  const out = [];
  let depth = 0, cur = '';
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (js && (c === '"' || c === "'" || c === '`')) {
      const st = k;
      k++;
      while (k < s.length && s[k] !== c) { if (s[k] === '\\') k++; k++; }
      cur += s.slice(st, k + 1);
      continue;
    }
    if ('([{'.includes(c) || (!js && c === '<')) depth++;
    else if (')]}'.includes(c) || (!js && c === '>' && s[k - 1] !== '-')) depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const errors = [];
const warns = [];

// ------------------------------------------------------------------ Rust commands
const rsFiles = walk(path.join(root, 'src-tauri/src'), '.rs');
const cmds = new Map();
for (const f of rsFiles) {
  const src = rd(f);
  const re = /#\[tauri::command(\([^\]]*\))?\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    const snake = /rename_all\s*=\s*"snake_case"/.test(m[1] || '');
    const open = re.lastIndex - 1;
    const end = matchClose(src, open, false);
    const params = [];
    for (const p of splitTop(src.slice(open + 1, end), false)) {
      const pm = p.match(/^(?:mut\s+)?(\w+)\s*:\s*([\s\S]+)$/);
      if (!pm) continue;
      const type = pm[2].trim();
      if (/^(?:tauri::)?(?:State|AppHandle|Window|WebviewWindow|Webview|ipc::Request|Request)\b/.test(type)) continue; // injected
      params.push({ key: snake ? pm[1] : camel(pm[1]), rust: pm[1], optional: /^Option\s*</.test(type) });
    }
    cmds.set(m[2], { params, where: `${rel(f)}:${lineOf(src, m.index)}` });
  }
}

const mainSrc = rd(path.join(root, 'src-tauri/src/main.rs'));
const hm = mainSrc.match(/generate_handler!\s*\[([\s\S]*?)\]/);
const registered = new Set(
  hm ? hm[1].split(',').map((x) => x.replace(/\/\/.*$/gm, '').trim().split('::').pop()).filter(Boolean) : []
);
if (!hm) errors.push('generate_handler![...] not found in main.rs');
for (const n of registered) if (!cmds.has(n)) errors.push(`generate_handler! lists "${n}" but no #[tauri::command] fn has that name`);
for (const n of cmds.keys()) if (!registered.has(n)) errors.push(`#[tauri::command] fn "${n}" (${cmds.get(n).where}) is not in generate_handler!`);

// ------------------------------------------------------------------ JS call sites
const jsFiles = walk(path.join(root, 'ui'), '.js');
const called = new Set();
let calls = 0;
const dynamicNames = [];
for (const f of jsFiles) {
  const src = rd(f);
  const re = /\b(?:W\.invoke|call\(\s*ctx\s*)\(?\s*(?:,\s*)?(['"`])([A-Za-z_]\w*)\1\s*(,|\))/g;
  // two shapes: W.invoke('x', {...}) and the settings helper call(ctx, 'x', {...})
  const shapes = [
    /\bW\.invoke\(\s*(['"`])([A-Za-z_]\w*)\1\s*(,|\))/g,
    /\bcall\(\s*ctx\s*,\s*(['"`])([A-Za-z_]\w*)\1\s*(,|\))/g,
  ];
  void re;
  for (const sh of shapes) {
    let m;
    while ((m = sh.exec(src))) {
      calls++;
      const name = m[2];
      const at = `${rel(f)}:${lineOf(src, m.index)}`;
      called.add(name);
      const cmd = cmds.get(name);
      if (!cmd) { errors.push(`${at}: calls "${name}" which is not a #[tauri::command]`); continue; }
      if (!registered.has(name)) errors.push(`${at}: "${name}" exists but is not in generate_handler!`);
      const keys = new Set();
      let dynamic = false;
      if (m[3] === ',') {
        let k = sh.lastIndex;
        while (/\s/.test(src[k])) k++;
        if (src[k] === '{') {
          const end = matchClose(src, k, true);
          for (const part of splitTop(src.slice(k + 1, end), true)) {
            let pm;
            if (part.startsWith('...')) dynamic = true;
            else if ((pm = part.match(/^(['"])(.+?)\1\s*:/))) keys.add(pm[2]);
            else if ((pm = part.match(/^([A-Za-z_$][\w$]*)\s*:/))) keys.add(pm[1]);
            else if ((pm = part.match(/^([A-Za-z_$][\w$]*)$/))) keys.add(pm[1]);
            else dynamic = true;
          }
        } else if (src[k] !== ')') dynamic = true; // args passed as a variable
      }
      const want = new Map(cmd.params.map((p) => [p.key, p]));
      for (const key of keys) {
        if (!want.has(key)) {
          const snake = [...want.values()].find((p) => p.rust === key);
          errors.push(
            `${at}: "${name}" is given key "${key}" which Rust does not read` +
              (snake ? ` (Tauri expects camelCase: "${snake.key}")` : ` (Rust params: ${[...want.keys()].join(', ') || 'none'})`)
          );
        }
      }
      if (!dynamic) {
        for (const p of want.values()) {
          if (!p.optional && !keys.has(p.key)) errors.push(`${at}: "${name}" is missing required argument "${p.key}" (${cmd.where})`);
        }
      }
    }
  }
  for (const m of src.matchAll(/\bW\.invoke\(\s*(?!['"`])([^,)]+)/g)) {
    if (!/^\(?cmd\b/.test(m[1]) || !src.includes('W.invoke = ')) dynamicNames.push(`${rel(f)}:${lineOf(src, m.index)} W.invoke(${m[1].trim()}, ...)`);
  }
}
for (const n of cmds.keys()) if (!called.has(n)) warns.push(`command "${n}" is never called with a literal name from the UI`);

// ------------------------------------------------------------------ events
const emitted = new Set();
for (const f of rsFiles) {
  const src = rd(f);
  for (const re of [/\.emit\(\s*"([^"]+)"/g, /\.emit_filter\(\s*"([^"]+)"/g]) {
    for (const m of src.matchAll(re)) emitted.add(m[1]);
  }
  // emit_to(target, event, payload): the event may be a conditional like `if x { "a" } else { "b" }`
  for (const m of src.matchAll(/\.emit_to\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = matchClose(src, open, true);
    const args = splitTop(src.slice(open + 1, end), true);
    for (const lit of (args[1] || '').matchAll(/"([^"]+)"/g)) emitted.add(lit[1]);
  }
}
const listened = new Map();
for (const f of jsFiles) {
  const src = rd(f);
  for (const m of src.matchAll(/\bW\.listen\(\s*(['"`])([^'"`]+)\1/g)) {
    if (!listened.has(m[2])) listened.set(m[2], `${rel(f)}:${lineOf(src, m.index)}`);
  }
}
for (const [ev, at] of listened) {
  if (ev.startsWith('tauri://')) continue; // built-in
  if (!emitted.has(ev)) errors.push(`${at}: listens for "${ev}" but Rust never emits it`);
}
for (const ev of emitted) if (!listened.has(ev)) warns.push(`Rust emits "${ev}" but no UI script listens for it`);

// ------------------------------------------------------------------ report
console.log(`check-contract: ${cmds.size} commands (${registered.size} registered), ${calls} UI call sites, ${listened.size} listened events, ${emitted.size} emitted events`);
for (const d of dynamicNames) console.log(`  note: dynamic call ${d}`);
for (const w of warns) console.log(`  warn: ${w}`);
for (const e of errors) console.log(`  ERROR: ${e}`);
if (errors.length) { console.log(`check-contract: ${errors.length} problem(s)`); process.exit(1); }
console.log('check-contract: OK');
