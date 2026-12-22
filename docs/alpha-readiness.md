# Brandzy invite-only Alpha readiness checklist (November 2026)

Status as of the latest verification pass. Each item names its evidence;
nothing here is claimed without it.

- [x] Authentication works end to end — native register/login/logout plus
  Firebase-first with native fallback (`src/lib/auth-context.tsx`,
  `server/src/middleware/auth.ts`); suites `auth-repair-and-firebase-` +
  `verification`, `cookie-session-auth`, `email-and-reset` green.
- [x] Tenant boundaries are enforced — `authenticateUser` +
  `enforceTenantBoundary` + role gates on every mutating route; suites
  `security-tenant-isolation`, `job-and-session-tenant-security` green;
  live 403 cross-tenant probes re-verified.
- [x] Firebase project configuration is correct in code — canonical
  project `talos-login` on both sides; Admin verifies via its own project
  and fails closed (503/401) on skew. Local `.env` note: server
  `FIREBASE_PROJECT_ID` is still a placeholder while the frontend points
  at `talos-login` — set the real service-account values in `.env`
  (external console action) or Firebase paths stay unavailable by design.
- [x] Production secrets are validated — `productionSecretProblems` +
  `firebaseProductionProblems` refuse to boot on weak/partial secrets;
  `scan:secrets` green; `.env` untracked, `.env.example` placeholders only
  (including `SARVAM_API_KEY=`).
- [x] SSRF protection works in production mode — central policy
  (`server/src/lib/outbound-url.ts`), strict DNS in production, lenient
  only under `NODE_ENV=test`; regression suite
  `production-readiness-hardening` green.
- [x] Voice uploads are validated — structural container checks + duration
  ceiling before any provider call; suites `voice-transcribe`,
  `voice-adversarial`, `media-and-voice` green.
- [x] Billing and webhook idempotency work — timing-safe HMACs, duplicate
  deliveries are no-ops; suites `billing-and-payment-verification`,
  `razorpay-webhook-lifecycle` (35 tests) green.
- [x] Usage limits cannot be bypassed concurrently — per-org gateway lock
  + idempotency-key quota claims; suite `gateway-concurrency` green.
- [x] Background jobs preserve tenant isolation — worker-claimed context,
  bounded retries, terminal states; job suites green.
- [x] AI tools cannot independently authorize sensitive actions —
  session-derived identity, schema validation, role gates; publish/spend
  stay in the approval-bound schedule pipeline.
- [x] Owner approval remains mandatory before publication — approval-gated
  schedule pipeline unchanged and covered by execution/governance suites.
- [x] Monitoring and error reporting work — structured logs, correlation
  IDs, `[SECURITY_ALERT]` classifications, PII redaction; suite
  `observability-and-telemetry-safety` green.
- [x] Incident procedures are documented — `docs/incident-response.md`.
- [x] Backup restoration has been exercised — 2026-11-08 isolated scratch
  restore verified (integrity ok, 117 tables, 0 orphan sessions); see
  restore log in `docs/incident-response.md`.

Remaining external actions (not code): real Firebase Admin credentials in
host `.env`, Firebase Console Email/Password state as the product requires,
quarterly restore-boot drill (~15 min) before declaring incident-ready.
