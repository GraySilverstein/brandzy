import { execSync, execFileSync } from 'node:child_process';

/** Lightweight committed-secret check for CI. Real keys live in .env (untracked) only. */
const patterns = [
  'FIREBASE_PRIVATE_KEY=-----BEGIN',
  'RAZORPAY_KEY_SECRET=rzp_live',
  'STRIPE_SECRET_KEY=sk_live',
  'BEGIN RSA PRIVATE KEY',
  'OPENROUTER_API_KEY=sk-or-v1-',
];

function toplevel() {
  try {
    return execSync('git rev-parse --show-toplevel', { encoding: 'utf8' }).trim();
  } catch {
    return process.cwd();
  }
}

const top = toplevel();
let found = false;
for (const p of patterns) {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-l', '-F', '-e', p, '--', '.'], { encoding: 'utf8', cwd: top });
  } catch (err) {
    // git grep exits 1 on no match; stdout may still carry results.
    out = err?.stdout || '';
  }
  // Exclude the lockfile and this script itself (it necessarily contains
  // the pattern strings it searches for).
  const hits = out
    .trim()
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s && s !== 'package-lock.json' && !s.endsWith('scripts/scan-secrets.mjs'));
  if (hits.length > 0) {
    console.error(`[scan:secrets] FAIL — pattern ${JSON.stringify(p)} found in: ${hits.join(', ')}`);
    found = true;
  }
}
if (found) process.exit(1);
console.log('[scan:secrets] PASS — no committed key material matched.');
