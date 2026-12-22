# Dependency advisory disposition — OpenTelemetry (November 2026)

Source: `npm audit --json` on this workspace (8 Nov 2026: 0 critical,
3 high, 27 moderate). 23 entries are the OpenTelemetry JS graph pulled in
by `@opentelemetry/sdk-node` for Langfuse tracing (3 high + 20 moderate);
the other 7 moderate are `gaxios` / `gcp-metadata` / `google-gax` (via
`firebase-admin` 14.5.0), `glob` / `minimatch` / `rimraf` (dev-tool chain)
and `vite` 6.4.4 (dev-only build tool, `server.fs.deny` bypass with crafted
query strings — not reachable in `vite build` output or production serving).

Counts drift over time as advisories are published/withdrawn (26 Moderate at
the previous count, 27 now — the delta is dev-chain duplication, not a new
reachable finding). The disposition below is re-verified against installed
versions in `package-lock.json`: `@opentelemetry/core` 2.2.0,
`sdk-node` 0.208.0, `exporter-trace-otlp-http` 0.208.0,
`otlp-exporter-base` 0.208.0, `sdk-trace-base` 2.2.0, `@langfuse/otel` 6.1.0,
`@opentelemetry/api` 1.9.1.

## Affected packages (pinned in root `package.json`)

- `@opentelemetry/api` 1.9.1, `@opentelemetry/core` 2.2.0,
  `@opentelemetry/sdk-trace-base` 2.2.0
- `@opentelemetry/exporter-trace-otlp-http` 0.208.0,
  `@opentelemetry/otlp-exporter-base` 0.208.0,
  `@opentelemetry/sdk-node` ^0.208.0

## Advisory identifiers (from `npm audit`)

| Severity | Package / range | Advisory |
|---|---|---|
| Moderate | `@opentelemetry/core` < 2.8.0 | [GHSA-8988-4f7v-96qf](https://github.com/advisories/GHSA-8988-4f7v-96qf) — unbounded memory allocation in W3C Baggage propagation |
| High | `@opentelemetry/exporter-prometheus` ≤ 0.218.0 (transitive via `sdk-node`) | [GHSA-q7rr-3cgh-j5r3](https://github.com/advisories/GHSA-q7rr-3cgh-j5r3) — Prometheus exporter process crash via malformed HTTP request |
| High | `@opentelemetry/propagator-jaeger` ≤ 2.8.0 (transitive) | [GHSA-45rx-2jwx-cxfr](https://github.com/advisories/GHSA-45rx-2jwx-cxfr) — DoS in `JaegerPropagator` via unhandled exception on malformed header |

(The remaining ~21 Moderate OTel entries are the same `core` baggage
lineage surfaced through each transitive exporter/SDK package.)

## Reachability analysis (why no emergency upgrade)

Brandzy wires exactly one OTel path: `server/src/observability/langfuse.ts`
constructs `NodeSDK({ spanProcessors: [LangfuseSpanProcessor], resourceDetectors: [] })`.
Verified by grep (Nov 2026):

- No `PrometheusExporter` import or HTTP scrape endpoint anywhere in
  `server/src` — the GHSA-q7rr crash path (an attacker HTTP request to a
  locally hosted `/metrics` server) does not exist in this process.
- No `JaegerPropagator` import or configuration — GHSA-45rx requires the
  app to parse an attacker-supplied `uber-trace-id` header through that
  propagator. Brandzy never does.
- No `@opentelemetry/instrumentation-http` auto-instrumentation and no
  manual `propagation.extract()` on inbound request headers, so the
  GHSA-8988 baggage allocation path (parsing a hostile `baggage` header
  into OTel context per request) is not exercised. Baggage API is never
  called in `server/src`.
- Export is OTLP/HTTP to the configured Langfuse collector only, in the
  background; export failures are swallowed and never affect requests.

Node's 16 KiB HTTP header cap bounds any single header, but the advisories
concern allocation during *parsing* of many entries — hence this analysis
does not rely on the header cap alone (per milestone instructions); it
relies on the code path being unwired.

## Decision

**Do not upgrade the observability stack now.** The only remediating
release is `@opentelemetry/sdk-node` **0.301.0**, an intentional SemVer
major (0.208 → 0.301) that also moves `core` 2.2.0 → ≥2.8.0. A blind
`npm audit fix` would cross that major boundary and risk breaking the
Langfuse span pipeline (`@langfuse/otel` peer range, `NodeSDK` options
shape, `resourceDetectors` semantics) with no reachable vulnerability to
gain.

Remediation plan instead:

1. Keep the current pins; `package-lock.json` stays the source of truth.
2. Re-evaluate when `@langfuse/otel` officially supports SDK 0.301+;
   then upgrade in a dedicated change with `npm run verify:tracing`
   plus a live trace assertion (existing telemetry-safety suite).
3. If a reachable OTel path is ever added (Prometheus endpoint,
   Jaeger propagator, HTTP auto-instrumentation, baggage use), this
   document must be revisited first.

## Standing controls (added in this milestone)

- `npm run audit` — human-readable audit summary.
- `npm run audit:ci` — fails CI on any **critical/high** finding outside a
  pinned allowlist of the two dispositioned OTel advisories above
  (GHSA-q7rr-3cgh-j5r3, GHSA-45rx-2jwx-cxfr), so a future *new* high cannot
  merge silently while the standing unreachable entries stay green;
  moderate OTel lineage above is documented here, not hidden.

## Non-OTel moderate advisories, prod audit (transitive, server-side only)

- `gaxios` / `gcp-metadata` / `google-gax` (via `firebase-admin` 14.5.0 →
  google-auth chain): credential-fetch HTTP helpers on the same path as
  Firebase Admin itself, which is inert without operator configuration.
  Accept: upgrade together with `firebase-admin`.
- `glob` (GHSA-3g3m-2fjr-6pw4, AbortSignal bypass), `minimatch`
  (GHSA-g3hv-75wg-m249, globparts DoS), `rimraf` — file-tooling chain used
  at build/install time, never request-serving. Accept: upgrade with dev
  dependencies; ownership: platform maintainer on next dependency pass.
- Lockfile consistency: CI should run `npm ci` (never `npm install`
  without committing the lockfile); unexpected lockfile diffs fail review.
- Secret scanning: `npm run scan:secrets` greps for committed key
  patterns (`FIREBASE_PRIVATE_KEY`, `RAZORPAY_KEY_SECRET`, `BEGIN PRIVATE
  KEY`, live `sk-`/`xoxb-` tokens); real credentials live in `.env`
  (untracked) only — `.env.example` carries placeholders.
