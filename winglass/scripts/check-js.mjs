// Syntax-checks every UI script and verifies that every <script src> / <link href> in the HTML files exists.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(root);
let bad = 0;
for (const f of files.filter((x) => x.endsWith('.js'))) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { bad++; console.error('SYNTAX ERROR in', f, '\n' + r.stderr); }
}
for (const f of files.filter((x) => x.endsWith('.html'))) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    if (/^(https?:|data:|about:)/.test(m[1])) continue;
    if (!existsSync(join(dirname(f), m[1]))) { bad++; console.error(`MISSING ${m[1]} referenced by ${f}`); }
  }
}
console.log(bad ? `check-js: ${bad} problem(s)` : `check-js: ${files.filter((x) => x.endsWith('.js')).length} scripts OK`);
process.exit(bad ? 1 : 0);
