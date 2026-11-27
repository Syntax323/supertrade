// Quick safety checks: no API keys in tracked source, and .env is ignored.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

let bad = 0;
const fail = (m) => { bad++; console.error('FAIL', m); };
const ign = readFileSync('.gitignore', 'utf8').split(/\r?\n/);
if (!ign.includes('.env')) fail('.env is not in .gitignore');
if (!ign.includes('node_modules/')) fail('node_modules/ is not in .gitignore');

const walk = (d) => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const f of ['index.html', ...['src', 'public', 'electron'].flatMap(walk)]) {
  const t = readFileSync(f, 'utf8');
  if (/\bPK[A-Z0-9]{16,}\b/.test(t)) fail('API key found in ' + f);
}
console.log(bad ? bad + ' problem(s)' : 'ok: no keys in source, .env ignored');
process.exit(bad ? 1 : 0);
