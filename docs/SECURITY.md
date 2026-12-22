# Brandzy Security Posture and Incident Response

Last reviewed: 2026-11-02 (hardening pass). This document describes what is
actually enforced in code, what is only configured, and what an operator must
still do. Claims here are limited to behaviour covered by the automated suite
(`npm test`) plus the manual checks noted in §8.

## 1. Trust boundaries

| Boundary | Authentication | Authorization |
|---|---|---|
| Browser → API | Session cookie or bearer JWT (`authenticateUser`) | `enforceTenantBoundary()` + `requireRole()` per route; organization id always resolved from the authenticated membership, never from a body field |
| Provider → API (webhooks) | HMAC over raw bytes (`X-Shopify-Hmac-Sha256`, Razorpay `X-Razorpay-Signature`), fail-closed when the secret is missing | Tenant is derived from the verified shop/gateway identifier stored in `integrations`, never from a header |
| API → provider | Sealed credentials opened per call in one place (`loadActiveCredential`, `secret-box`) | Provider responses are validated before they touch Brandzy state |
| AI → application | Brandzy builds prompts and executes tools | Tool gateway allowlist + Zod-validated arguments + per-tool timeouts; deterministic governance verdicts are computed by Brandzy and never written by a model |

Firebase Admin credentials exist server-side only. Firestore is **not** the
system of record: business data lives in SQLite. Firebase Admin bypasses
Firestore security rules by design, so any Firestore access must keep the
tenant check in backend code.

## 2. Request-abuse controls

| Control | Default | Where |
|---|---|---|
| Global per-IP API limit | 1200 / 15 min | `middleware/rate-limit.ts`, mounted in `app.ts` |
| Login (IP / account) | 20 / 10 per 15 min | `routes/auth.routes.ts`, separate buckets so a distributed attack cannot lock an account |
| Registration, password reset | 10 / h, 20 / 15 min | `routes/auth.routes.ts` |
| AI work (generation, tools, critic, onboarding) | 30 / min per IP + tenant | `middleware/limits.ts` |
| Commerce (connect, sync, OAuth) | 60 / 10 min per IP + tenant | `middleware/limits.ts` |
| Billing / checkout | 30 / 10 min per IP + tenant | `middleware/limits.ts` |
| Provider webhooks | 600 / min per IP | `middleware/limits.ts` |
| JSON body ceiling | 1 MB (`API_JSON_BODY_LIMIT`) | `app.ts` |
| Webhook body ceiling | 1 MB (`SHOPIFY_WEBHOOK_MAX_BYTES`) | raw parser + `shopify.webhook.service.receive()` |
| Concurrent requests | 200 (`MAX_CONCURRENT_REQUESTS`) → 503 + `Retry-After` | `app.ts` |
| Request time budget | 120 s (`API_REQUEST_TIMEOUT_MS`) → 504 | `app.ts` |
| Oversized / malformed / unsupported-encoding bodies | 413 / 400 / 415 with structured error | `middleware/errorHandler.ts` |
| Query/queue bounds | claim-attempt cap, exponential backoff, per-topic retry budget | `queue.service.ts`, `shopify-webhook-health.service.ts` |

Client IP comes from the socket (`req.ip`) and `trust proxy` is **not**
enabled, so a spoofed `X-Forwarded-For` cannot create fresh buckets. If you
deploy behind a load balancer you must enable exactly one trusted hop and
re-verify these limits, otherwise every request appears to come from the proxy.

**Known limitation:** buckets are per-process memory. A multi-replica
deployment needs a shared store (Redis or similar) for global enforcement; the
counters are still correct per process and the per-IP bucket still bounds each
replica. This is documented rather than silently assumed away.

## 3. Data and database

- SQLite with `foreign_keys=ON`, WAL, `busy_timeout=5000`
  (`db/connection.ts`). Migrations are additive and checksum-guarded; an applied
  migration is never edited (new ones only: `021`, `022` in this pass).
- All writes go through prepared statements; there is no string-built SQL.
- Every tenant-scoped statement is parameterised on the organization id taken
  from the verified membership.
- Sensitive mutations are audited (`audit.service.ts`): integration connect,
  disconnect, webhook registration/repair, uninstall, compliance requests,
  payment verification, role changes.
- Backups and restore drills: `docs/OPERATIONS.md` §1–2.

## 4. AI security

- Providers are configured independently (`AI_PROVIDER` for Gemini/mock, the
  Nemotron critic behind `NEMOTRON_ENABLED` + OpenRouter). Provider failures do
  not silently fail over to a different provider.
- Tools are allowlisted, arguments are Zod-validated, each tool has its own
  timeout, and a per-run iteration cap applies
  (`governance/critic/tool-gateway.ts`).
- Per-assessment concurrency is capped (409 on conflict) and each tenant has a
  daily critic budget (`CRITIC_DAILY_RUN_LIMIT`).
- The critic is advisory: criticisms are append-only, and the reconciled status
  is computed in `governance/critic/reconciliation.ts`, never copied from the
  model.
- Langfuse receives metadata only (task kind, model, tokens, cost, latency,
  redacted outcome). Prompts, completions and merchant records are masked
  before export.

## 5. Payments

- Paddle/Razorpay price and plan are resolved server-side from the catalogue;
  a client-supplied amount is never trusted.
- Gateway webhooks verify an HMAC over the raw body, deduplicate on the
  provider event id, and are idempotent; a receipt is persisted before money is
  applied so an acknowledged event cannot be lost.
- A provider webhook can only move an existing subscription whose ownership is
  already recorded. It cannot mint entitlements for an unknown tenant.

## 6. Shopify

- **Merchant OAuth**: 256-bit random state, persisted server-side with
  organization, user, shop and a 10-minute expiry, single-use
  (`consumed_at`), and rejected on mismatch. Callback HMAC is verified with a
  timing-safe comparison; the code is exchanged server-side; the token is sealed
  with AES-256-GCM (`lib/secret-box.ts`) and never appears in a redirect, log or
  response.
- **Scopes**: `read_products, read_inventory, read_orders`. No customer or write
  scopes are requested.
- **Webhooks**: HMAC verified over raw bytes, tenant derived from the stored
  shop domain, deduplicated on `X-Shopify-Webhook-Id`, persisted, then processed
  asynchronously with idempotent application and stale-update rejection.
- **Subscription health** (`shopify_webhook_subscriptions`, migration 022):
  every registration run records per-topic state; `GET
  /api/commerce/shopify/webhooks/health` reconciles recorded state against what
  Shopify reports and queues a bounded repair (`POST …/webhooks/retry`, max 3
  attempts per topic). Drift is therefore visible instead of silent.
- **Uninstall / revoke**: `app/uninstalled` revokes the sealed credential and
  clears subscription health; disconnect does the same. Catalogue rows are
  retained but no longer verified Shopify data.
- **Compliance webhooks** (migration 021): `customers/data_request`,
  `customers/redact`, `shop/redact`. Invalid HMAC → 401. Valid calls are
  acknowledged and recorded durably:
  - Brandzy stores no names, emails, phones or addresses. Orders keep the
    pseudonymous `shopify_customer_<id>` reference and the merchant's own
    monetary totals.
  - `customers/redact` clears that reference; financial totals are retained as
    the merchant's accounting records.
  - `shop/redact` deletes the integration credentials, pending OAuth state,
    subscription health, and overwrites stored webhook payload bodies (`{}`)
    while keeping the idempotency keys so a replay cannot re-apply them.

### Distribution model

Public App Store distribution requires the three compliance topics to be
declared in the app configuration (`compliance_topics`) — Shopify rejects them
in `webhookSubscriptionCreate`, which is why Brandzy never registers them over
the Admin API. Custom/private distribution does not require them, but Brandzy
implements them unconditionally: they are harmless for a private app and
mandatory the moment distribution changes. **Manual step:** add the three
topics under *App setup → Compliance webhooks* (or `compliance_topics` in
`shopify.app.toml`) in the Dev Dashboard.

## 7. Monitoring status

| System | Status | Notes |
|---|---|---|
| Structured logging | Connected | JSON request logs with correlation id, method, path, status, duration, tenant; bodies, headers and tokens are never logged |
| Sentry | **Implemented, not connected** | `services/error-reporter.service.ts` posts exception metadata only to the DSN. `SENTRY_DSN` is currently unset, so unhandled errors are logged only. Set the DSN to activate; do not claim live error reporting until then |
| Langfuse | Configured (keys present) | Enabling requires keys and a host; boot logs `Langfuse tracing enabled → <host>`. Offline verification: `npm run verify:tracing`. A live end-to-end check still needs one real AI action and a look at the trace |
| PostHog | Configured (frontend token present) | Consent-gated; analytics events fire only after consent. No server-side personal data is sent |
| Alert thresholds | Documented, not automated | See `docs/OPERATIONS.md` §6 |

## 8. Verification evidence (2026-11-02)

- `npx tsc --noEmit` — clean.
- `npm test` — 49 files / 516 tests passing, including the new
  `server/tests/shopify-compliance-and-abuse.test.ts` (compliance webhooks,
  invalid HMAC, 413/400 mapping, tenant scoping of the health surface).
- `npm run build` — production build succeeds.
- Local run: backend booted, `/api/health` and `/api/ready` return 200 (see the
  task report for the exact run).

Everything above is fixture-driven. **No live Shopify merchant installation,
no live payment and no live compliance request has been exercised** — those
need a publicly reachable HTTPS deployment (§9).

## 9. Production blockers

1. `brandzy.business` still serves a parked page: there is no public HTTPS
   backend, so Shopify cannot reach the OAuth callback or webhook endpoints and
   no live install can be completed.
2. `SHOPIFY_WEBHOOK_CALLBACK_URL` and `SHOPIFY_OAUTH_REDIRECT_URL` are unset;
   registration and OAuth correctly report "not configured" instead of guessing
   a URL.
3. Sentry is not connected (no DSN).
4. Rate limits are per-process; a multi-replica deployment needs a shared store.
5. The Shopify affiliate programme remains disabled
   (`SHOPIFY_AFFILIATE_ENABLED=false`) and must stay disabled until an approved
   tracking URL exists.

## 10. Incident response

General first moves for every scenario: preserve evidence (logs, audit rows,
job rows) before changing anything, rotate the affected credential, and record
what was done in the incident channel. Never paste secrets into a ticket.

### 10.1 Suspected credential compromise

1. Rotate in order: `JWT_SECRET` (invalidates all sessions), provider keys
   (`SHOPIFY_API_SECRET`, `RAZORPAY_KEY_SECRET`, `OPENROUTER_API_KEY`,
   `INTEGRATION_ENCRYPTION_KEY`), then `SENTRY_DSN`/Langfuse keys if exposed.
2. `INTEGRATION_ENCRYPTION_KEY` rotation invalidates every sealed provider
   token: plan a reconnect window, then set the new key and have merchants
   reconnect (or re-run OAuth).
3. Forced logout: sessions are deleted, not flagged. For one user
   `DELETE FROM sessions WHERE user_id = '<id>'`; for every session
   `DELETE FROM sessions WHERE 1=1` (equivalently rotate `JWT_SECRET`, which
   invalidates tokens that reference deleted sessions).
4. Review `audit_logs` for the compromise window, filtering on
   `integration.*`, `auth.*`, `billing.*`.

### 10.2 Payment webhook abuse / forged events

1. A forged event fails HMAC and is recorded as rejected — confirm the 401s in
   request logs and `webhook_events` (`signature_verified = 0`).
2. If the secret itself leaked: rotate `RAZORPAY_WEBHOOK_SECRET`, then re-drive
   genuine events from the provider dashboard. Replays are safe: dedupe is on
   the provider event id and application is idempotent.
3. Reconcile entitlements from the provider's subscription list; never
   hand-grant from a suspect webhook.

### 10.3 Account takeover

1. Revoke the user's sessions, force a password reset, and review
   `audit_logs` for membership/role changes made from that session.
2. If a role was escalated, restore it from the audit trail and check
   organization data for unauthorized reads (correlation ids in logs).
3. Check `login_acct` rate-limit behaviour for credential-stuffing patterns;
   the per-account bucket throttles but deliberately never locks.

### 10.4 Database exhaustion / flooding

1. Confirm the cause: request volume (429 rate), oversized bodies (413) or a
   runaway loop (concurrency cap). The process cap answers 503 rather than
   queueing unbounded work.
2. Stop the writer: pause the queue worker, then inspect `background_jobs` for
   a single job type with a large backlog.
3. `PRAGMA wal_checkpoint(TRUNCATE)` after the flood, then verify
   `/api/ready`. Restore from backup only if integrity is compromised
   (`docs/OPERATIONS.md` §2).

### 10.5 AI provider abuse / runaway spend

1. Set `NEMOTRON_ENABLED=false` and remove `OPENROUTER_API_KEY` to stop critic
   spend; the critic then answers 503 with guidance instead of simulating.
2. Lower `AI_RATE_MAX` and `AI_DAILY_CALL_LIMIT`, restart, and inspect
   `ai_usage`/telemetry per organization to identify the tenant.
3. Langfuse shows which task kinds drove the spend; no prompts are stored
   there, so use the mutation/audit trail for the content.

### 10.6 Tenant isolation failure (suspected cross-tenant read)

1. Treat as a P0. Capture the request's correlation id and the response body
   hash before anything else.
2. Verify the route's middleware chain: `authenticateUser` →
   `enforceTenantBoundary()` → service call that filters on
   `req.organizationId`. The regression suite
   (`security-tenant-isolation.test.ts`, `shopify-compliance-and-abuse.test.ts`)
   covers the current route set; a new route must be added there.
3. Notify affected organizations per the retention policy
   (`docs/privacy-retention.md`) after the fix is deployed.
