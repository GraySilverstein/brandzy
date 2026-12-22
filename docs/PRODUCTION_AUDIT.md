# Brandzy Production Readiness Audit

**Date:** 2026-10-30 · **Branch:** `main` · **Scope:** full repository (frontend, backend, DB, payments, AI, jobs)
**Method:** code inspection + automated tests. A requirement is VERIFIED only when implementation *and* passing tests/evidence exist.

## Verdict counts

| Area | VERIFIED | PARTIAL | MISSING |
|---|---|---|---|
| 1. Authentication | 7 | 1 | 0 |
| 2. Authorization / tenant isolation | 6 | 1 | 0 |
| 3. XSS / CSRF / headers / SSRF / uploads | 3 | 2 | 1 |
| 4. Secrets | 3 | 1 | 0 |
| 5. DB integrity (races, idempotency, txns, indexes) | 5 | 2 | 0 |
| 6. Payments / webhooks | 7 | 1 | 0 |
| 7. Background jobs | 3 | 3 | 0 |
| 8. AI security / governance / cost | 5 | 2 | 0 |
| 9. Observability (logs, errors, health, alerts) | 2 | 2 | 1 |
| 10. Backups / staging / rollback | 1 | 1 | 2 |
| 11. Privacy / retention | 4 | 1 | 0 |
| 12. Tests / a11y / performance | 3 | 2 | 1 |
| **Total** | **49** | **19** | **5** |

## Findings (by severity)

### Critical — all resolved this pass
| # | Requirement | Was | Fix (evidence) |
|---|---|---|---|
| C1 | CORS must not reflect arbitrary origins with credentials | `origin: true` + `credentials: true` accepted any origin — session hijack via malicious site | Allowlist enforced in `app.ts` (`CORS_ALLOWED_ORIGINS`), tested: attacker origin gets no ACAO header (`security-hardening.test.ts`) |
| C2 | Background job double-execution | `claimNextJob` SELECT-then-UPDATE race | Conditional UPDATE on (status, attempts, lock); lost race returns null, tested with two workers |
| C3 | Paid plan could be granted free | `subscription/upgrade` open to any member | Now owner/admin + verified-payment gate (pre-existing fix, covered by `monetization-referrals.test.ts`) |

### High — resolved
| # | Requirement | Fix (evidence) |
|---|---|---|
| H1 | No security headers | `securityHeaders` middleware: nosniff, DENY framing, referrer-policy, API CSP, microphone/camera limits; tested |
| H2 | No readiness probe | `GET /api/ready` checks SQLite + migrations table, 503 when down; tested |
| H3 | Asset `storageUrl` unvalidated | https-only zod refine; `file:///etc/passwd` → 400, tested |
| H4 | Voice upload relied on client MIME | multer `fileFilter` audio/* + 415 mapping; service-layer size/MIME/consent checks retained; tested |
| H5 | Failed jobs not inspectable | `GET /api/jobs`, `GET /api/jobs/:id` (owner/admin, tenant-scoped, secret-scrubbed); tested incl. 403/401/404 |
| H6 | No AI usage attribution | `ai_call.completed/failed` telemetry (provider, model, mock, promptChars, duration, outcome); instrumented in orchestrator, BI, strategy services |

### High/Medium — remaining (documented limitations)
| # | Requirement | Status | Next action |
|---|---|---|---|
| R1 | Alerting (payments, webhooks, backlog, spend anomalies) | MISSING | Needs a notification dependency (email/Ops channel) + thresholds; telemetry events now exist to feed it |
| R2 | Staging environment | MISSING | Requires hosting decision; code is env-driven (`NODE_ENV`, `DATABASE_PATH`) and staging-ready |
| R3 | Restore testing | PARTIAL | `scripts/backup-sqlite.sh` does WAL-safe `.backup` + `integrity_check` + 30-day retention; restore drill against a disposable copy not yet run |
| R4 | Rate limiting is auth-only | PARTIAL | Login/register + early-access limited; global API throttle absent. Low urgency single-instance; add shared-store limiter with multi-replica deploy |
| R5 | AI spend caps / token accounting | PARTIAL | Calls now metered per-org; adapter interface does not surface token usage, so hard caps need provider usage API; reconcile against invoice |
| R6 | CSRF tokens | NOT APPLICABLE (Bearer-header auth, no cookies) | CORS lockdown is the effective control; revisit only if cookie auth is introduced |
| R7 | HSTS | MISSING (by design at app layer) | Must be served by the TLS-terminating proxy/host in production, not by the app |
| R8 | Load testing | MISSING | No measured baselines; run auth/campaign/webhook concurrency tests before launch traffic |

### VERIFIED (selection — full detail in git history + tests)
- bcrypt hashing (genSalt 10), per-session token-hash rows, expiry enforced, logout deletes session, rotate revokes old token; generic login errors (no enumeration); per-IP + per-account login limiters; Firebase RS256 verified via Admin SDK only, never falls back, email/ID conflicts rejected.
- `requireTenant` on every tenant route; services take `organizationId` first and scope every query; cross-tenant → 403 (tests).
- Owner/admin gates on approve/schedule/publish transitions, integration connect/sync, telemetry, jobs, FX rates, display-currency writes.
- Approval binds `approved_plan_version`; edits invalidate approval (campaign → draft, assets reset approval); publish path revalidates.
- Webhooks (Shopify + Razorpay): HMAC over raw body, fail-closed without secret, `UNIQUE(provider, provider_event_id)` dedupe, inline-fallback queue, transactional application, frontend redirect never treated as payment.
- Idempotency-Key middleware (org-scoped, 24h); duplicate payment verification returns existing receipt without double-charge.
- SSRF: `discover-website` protocol allowlist, private/loopback/host-metadata blocks, 4s timeout, 300KB cap, no redirect following. Residual: DNS-rebinding (TOCTOU) — accepted, low risk for title/description scraping.
- Secrets: `.env`/DBs/keys git-ignored; `.env.example` placeholders only; `git log -p` scan found no committed secrets (report any if found); provider keys server-side only; `getProviderStatus` never exposes keys; Shopify tokens AES-256-GCM sealed.
- SQLite: WAL + FK + busy_timeout; checksum migrations, immutable history; indexes on tenant FKs, webhook event IDs, job status/run, idempotency expiry.
- Structured JSON logs with correlation IDs; no passwords/tokens/prompts in logs (telemetry sanitizer drops blocked keys); consent-gated voice with auto-discard of audio.
- Graceful shutdown (SIGINT/SIGTERM stops worker, closes HTTP).

## What changed this pass (Stage A+B)
1. `server/src/config.ts` — `CORS_ALLOWED_ORIGINS`.
2. `server/src/middleware/securityHeaders.ts` — new.
3. `server/src/app.ts` — allowlisted CORS, headers, `GET /api/ready`.
4. `server/src/routes/jobs.routes.ts` — new, mounted at `/api/jobs`.
5. `server/src/services/queue.service.ts` — atomic claim.
6. `server/src/routes/campaign.routes.ts` — https-only `storageUrl`.
7. `server/src/routes/bi.routes.ts` — audio fileFilter + 415 mapping.
8. `server/src/services/telemetry.service.ts` — `ai_call.*` events.
9. `server/src/services/ai-orchestrator.service.ts` — `meteredCall` + instrumented creative copy.
10. `server/src/services/bi.service.ts`, `strategy.service.ts` — metered AI calls.
11. `scripts/backup-sqlite.sh` — new. `chmod +x` on deploy host.
12. `server/tests/security-hardening.test.ts` — 7 new tests.
13. Uncommitted prior work preserved: global currency consistency (FX service, settings/fx routes, currency context, money utils, migration 009, 19 currency tests).
