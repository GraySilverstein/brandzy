import { execSync } from 'node:child_process';

/**
 * CI dependency gate. Fails on any critical/high advisory EXCEPT the
 * standing, evidence-dispositioned OTel entries in
 * docs/dependency-advisories.md (unreachable code paths; upgrade deferred
 * to the @langfuse/otel 0.301-compatible release). Any NEW high/critical,
 * or any finding outside the allowlist, fails the build.
 */
const ALLOWLISTED_ADVISORY_URLS = new Set([
  // Prometheus exporter crash via malformed HTTP request — no exporter runs here.
  'https://github.com/advisories/GHSA-q7rr-3cgh-j5r3',
  // JaegerPropagator DoS on malformed header — propagator never configured.
  'https://github.com/advisories/GHSA-45rx-2jwx-cxfr',
]);

let stdout = '';
try {
  stdout = execSync('npm audit --json --omit=dev', {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (err) {
  stdout = err?.stdout || '';
}
let audit;
try {
  audit = JSON.parse(stdout || '{}');
} catch {
  console.error('[audit:ci] could not parse `npm audit --json` output.');
  process.exit(2);
}
const vulns = audit.vulnerabilities || {};
const blocking = [];
for (const [name, v] of Object.entries(vulns)) {
  if (v.severity !== 'critical' && v.severity !== 'high') continue;
  const urls = (v.via || []).filter((x) => typeof x !== 'string').map((x) => x.url);
  const allAllowlisted = urls.length > 0 && urls.every((u) => ALLOWLISTED_ADVISORY_URLS.has(u));
  if (!allAllowlisted) blocking.push([name, v]);
}
if (blocking.length > 0) {
  console.error(`[audit:ci] FAIL — ${blocking.length} new critical/high package(s) outside the standing disposition:`);
  for (const [name, v] of blocking) console.error(`  - ${v.severity} ${name} ${v.range}`);
  process.exit(1);
}
console.log(
  `[audit:ci] PASS — no new critical/high advisories (${Object.keys(vulns).length} packages with documented notes).`
);
