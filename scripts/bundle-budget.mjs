/**
 * Bundle budget check (run after `npm run build`).
 *
 * Budget: the initial route (index chunk + vendor-react) must stay under
 * 700 KB gzip. This catches dependency regressions (e.g. a 3D library
 * leaking into the landing path). It measures; it does not claim UX gains.
 *
 * Usage: npm run build && node scripts/bundle-budget.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = path.resolve(process.cwd(), 'dist/assets');
const BUDGET_BYTES = 700 * 1024;

function gzipSize(file) {
  return gzipSync(fs.readFileSync(file)).length;
}

const files = fs.readdirSync(DIST).filter((f) => f.endsWith('.js'));
let initial = 0;
for (const f of files) {
  const size = gzipSize(path.join(DIST, f));
  const tag = /^(index|vendor-react)/.test(f) ? ' [initial]' : '';
  if (tag) initial += size;
  console.log(`${(size / 1024).toFixed(1).padStart(8)} KB gzip  ${f}${tag}`);
}
console.log(`\nInitial route: ${(initial / 1024).toFixed(1)} KB gzip (budget ${(BUDGET_BYTES / 1024).toFixed(0)} KB)`);
if (initial > BUDGET_BYTES) {
  console.error('BUNDLE BUDGET EXCEEDED');
  process.exit(1);
}
console.log('Bundle budget OK.');
