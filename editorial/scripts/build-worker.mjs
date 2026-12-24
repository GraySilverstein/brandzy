import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outdir = path.join(root, 'worker-dist');
const outfile = path.join(outdir, 'worker.mjs');

await fs.rm(outdir, { recursive: true, force: true });
await build({
  entryPoints: [path.join(root, 'worker', 'index.mjs')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  outfile,
  minify: false,
  legalComments: 'none',
  sourcemap: false,
});

const stats = await fs.stat(outfile);
console.log(`Built Worker: ${path.relative(root, outfile)} (${(stats.size / 1024).toFixed(1)} kB)`);
