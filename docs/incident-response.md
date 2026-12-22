# Incident response & operational readiness (November 2026)

Scope: what to do when credentials leak, accounts are compromised,
tenants probe each other, providers fail, spending spikes, payments
break, or the database must be restored. Backups alone are not disaster
recovery — every procedure below names how it is tested.

## Severity & classification

Security events are emitted as structured `[SECURITY_ALERT]` lines
(`server/src/services/security-alert.service.ts`) with kind/severity and
an optional webhook sink (`SECURITY_ALERT_WEBHOOK_URL`). Current
classifications: `audit_write_failure` (critical), auth failures,
authorization failures, suspicious tenant access, provider failures,
spending anomalies, background-job failures, payment integrity alerts.

PII rule: alerts carry kind/severity/count/route only — never tokens,
keys, prompts, request bodies, headers, or cookies. The error-reporter
(`error-reporter.service.ts`) redacts the same classes before any
Sentry transmission.

## Procedures

### 1. Exposed credentials

1. Revoke at the provider first (Firebase service account, Razorpay key,
   Tavily key, OAuth app secret), then rotate in `.env` / host secrets.
2. `npm run scan:secrets` must pass; inspect `git log -S <key-fragment>`
   to find every commit that carried it.
3. If a Firebase Admin key leaked: revoke in IAM, issue a new service
   account, update `FIREBASE_PRIVATE_KEY`, restart, confirm
   `/api/health` auth diagnostics report configured with no placeholder
   markers.
4. Record the rotation in the audit log; never paste the new secret in
   chat, tickets, or logs.

### 2. Compromised account

1. Identify `user_id` + `organization_id` from audit logs.
2. Revoke sessions: Brandzy sessions are DB-backed — delete the user's
   rows in `sessions` (and `fb_sessions` for Firebase-linked rows) so
   revoked tokens fail closed on next `authenticateUser` check; revoked
   or expired sessions never regain access via cached state.
3. Force password reset via the reset flow; require re-authentication
   for destructive actions (account/workspace deletion already do).
4. Review `audit_logs` for that user/org in the window: tool executions,
   publishing, billing, integration connects.

### 3. Suspicious tenant access (cross-tenant probes)

1. Query `audit_logs` for `FORBIDDEN_TENANT_ACCESS` / 403 clusters by
   IP + user.
2. All tenant scoping is enforced server-side (`authenticateUser` +
   `enforceTenantBoundary` + `requireRole`); a 403 is the control
   working, not a bypass. Confirm no 200 for the probed resource.
3. Rate-limit the source IP at the edge; escalate to a block if the
   probe set widens across orgs.
4. Tests: `security-tenant-isolation`, `job-and-session-tenant-security`
   cover cross-tenant reads/writes and worker context.

### 4. Provider outage (Gemini / Tavily / Sarvam / Shopify / Meta)

1. Status signals: `AIOrchestratorService.status()`, connector health
   endpoints, `provider-failure` audit events, Langfuse error spans.
2. Degrade honestly: Tavily down → research returns 503 with setup
   guidance (never fabricated results); Sarvam unset/down → transcribe
   returns 501; screenshot provider unset → 501 with setup guidance.
3. Background jobs: bounded retries with terminal states; failed jobs
   stay inspectable via `GET /api/jobs` and never spin forever.
4. Verify recovery with the provider-specific suites
   (`provider-resilience`, `provider-integrations`,
   `shopify-webhook-pipeline`) before declaring all-clear.

### 5. Unexpected spending / quota breach

1. Check per-org AI budgets (`ai-orchestrator` metered calls: pre-call
   budget check, quota reservation, post-call reconciliation) and the
   emergency circuit breaker state.
2. Concurrent overspend is prevented by the per-org gateway lock +
   idempotency-key claim (see `gateway-concurrency` tests); duplicate
   deliveries never double-charge quota.
3. If a breach is confirmed: disable the offending feature flag /
   provider key, inspect `ai_generation_jobs` for duplicate `completed`
   rows on one idempotency key (must be exactly one), reconcile credit
   ledger (`credit-ledger` tests) before re-enabling.

### 6. Failed payment processing

1. Webhook receipts are persisted synchronously before application, so
   a crash cannot lose an acknowledged delivery; application is
   idempotent (`duplicate_payment_delivery` / `duplicate_refund_delivery`
   are no-ops — never duplicate credits).
2. Re-run `razorpay-webhook-lifecycle` + `billing-and-payment-verification`
   suites; inspect `webhook_deliveries` for repeated event IDs with a
   single applied effect.
3. Amount/currency mismatches are rejected, never partially applied.

### 7. Database backup & restore (tested, not assumed)

- SQLite file at `DATABASE_PATH` (`./data/talos.db` default). Backup =
  copy the file (or `sqlite3 .backup`) on a schedule external to the
  app; retain daily × 7 + weekly × 4 minimum.
- Restore test (quarterly, documented with date + operator):
  1. Stop the server. 2. Restore the backup to a scratch path.
  3. Boot with `DATABASE_PATH=<scratch>` and run
     `npx vitest run --dir server/tests dashboard honesty + auth-repair`
     against it. 4. Record row counts (`users`, `organizations`,
     `subscriptions`, `audit_logs`) before/after.
- A restore is only "verified" when the app boots on the restored file
  and the suites above pass. "Backups exist" without this is reported
  as *not ready*.
- Never restore production data into a shared dev database without
  wiping provider tokens first.

## Restore exercise log

- 2026-11-08, operator: automated exercise, isolated scratch copy via
  `VACUUM INTO` from live `./data/talos.db` (live file untouched, no
  production data involved). Scratch verified read-only: `PRAGMA
  integrity_check` = ok, 117 tables, users 31 / organizations 31 /
  subscriptions 9 / audit_logs 147 / sessions 1 / background_jobs 0,
  0 orphan sessions (every session references a known user). Snapshot
  ~2.3 MB, exercise completed in under a minute.
- Recovery-time limitation: restore itself is file-copy fast, but full
  confidence still requires booting the app on the restored file and
  passing the honesty + auth suites — budget ~15 minutes for that boot
  verification before declaring an incident resolved.

## Monitoring checklist (post-deploy)

- Structured JSON logs ship request correlation IDs; tenant audit
  events carry org/user/action/entity.
- Watch: auth-failure rate, 403 rate by route, provider error rate,
  job failure/terminal rate, webhook duplicate rate, daily AI spend
  vs budget, payment `failed` event rate.
- Langfuse traces carry only operational metadata (task kind, model,
  tokens, latency); prompts/completions/merchant records are never
  transmitted (see `observability-and-telemetry-safety` suite).
