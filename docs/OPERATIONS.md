# Brandzy Operations Runbook

## 1. Backups

- **Tool:** `node scripts/backup-sqlite.mjs [--verify] [source] [backup-dir]`
  (Node-only, no sqlite3 CLI needed). Uses `VACUUM INTO` for a
  transactionally-consistent copy of the live WAL database, then
  `PRAGMA integrity_check`. `--verify` also reports row counts and the
  migration count.
- **Schedule (single host):** daily cron/systemd timer, e.g.
  `0 2 * * * cd /srv/brandzy && DATABASE_PATH=./data/talos.db BACKUP_DIR=./backups RETENTION_DAYS=30 node scripts/backup-sqlite.mjs --verify >> ./backups/backup.log 2>&1`
- **Retention:** 30 days (env `RETENTION_DAYS`). `backups/` is git-ignored and
  must have host-level access restrictions; encrypt at rest if the volume is shared.
- **Failure notification:** the script exits non-zero and prints
  `backup: ... FAILED`. Wire cron `MAILTO` or your scheduler's failure alert
  to the on-call channel — an unwatched backup is not a backup.
- Legacy `scripts/backup-sqlite.sh` (sqlite3 CLI) is kept as a fallback where
  the CLI exists.

## 2. Restore drill — VERIFIED 2026-10-30

Performed against a disposable copy; the live database was never touched.

1. `node scripts/backup-sqlite.mjs --verify ./data/talos.db ./backups`
   → `integrity: ok`, 9/9 migrations present
   (users 4, orgs 4, memberships 4, subscriptions 3, campaigns 0, jobs 0).
2. Copied the backup to a temp path (outside the repo).
3. Started the backend with `DATABASE_PATH=<copy> PORT=4100` →
   `/api/ready` 200, migrations applied cleanly, no checksum errors.
4. Full journey on the copy: register (201) → login → `/api/auth/me` →
   campaign creation (201) → `/api/monetization/plans` shows the current
   pricing framework including Studio `pending-validation`.
5. Stopped the drill server, deleted the copy and its WAL/SHM.

**RTO:** < 15 min (stop server, copy last verified backup over `DATABASE_PATH`, restart, check `/api/ready`).
**RPO:** ≤ 24 h on a daily schedule. Never restore over live data without a
fresh pre-restore backup of the live file.

## 3. Health checks

- Liveness: `GET /api/health` (process only — load-balancer liveness).
- Readiness: `GET /api/ready` (SQLite + migrations table; 503 when down —
  gate traffic on this, not liveness).

## 4. Staging

Staging is config, not code: separate host (or separate paths on one host) with
its own `.env` (`NODE_ENV=development`, separate `DATABASE_PATH`, sandbox
`ENABLE_SIMULATED_PUBLISHING=true`, no live gateway keys, no production
Firebase project). Webhook endpoints must be provider sandbox URLs. Do not
promote a staging database to production.

## 5. TLS / HSTS

The app intentionally does not emit HSTS (it cannot know it is behind
TLS). Terminate TLS at the proxy/host and enable there:
`Strict-Transport-Security: max-age=31536000; includeSubDomains` (add
`preload` only after a 30-day soak). Redirect HTTP→HTTPS at the edge.

## 6. Alerting thresholds (telemetry-backed)

Feed these into the on-call channel (log alerts until a provider lands):

| Signal | Threshold | Source |
|---|---|---|
| Payment verification failures | ≥ 5 / 10 min | `billing.payment_verification_failed` audit events |
| Webhook verification failures | ≥ 10 / 10 min | `webhook.*` 401s in request logs |
| Background job backlog | ≥ 50 queued older than 15 min | `background_jobs` query |
| Worker crash loop | process restarts ≥ 3 / 10 min | host supervisor |
| AI spend anomaly | org daily calls > 2× trailing 7-day avg | `ai_call.completed` telemetry |
| API 5xx rate | ≥ 1% over 5 min | request logs (`level: ERROR`) |
| Rate-limit rejections (429) | ≥ 25 / 5 min from one IP | request logs (`error.code: RATE_LIMIT_EXCEEDED`) |
| Oversized bodies (413) | ≥ 10 / 10 min | request logs (`error.code: PAYLOAD_TOO_LARGE`) |
| Concurrency rejections (503 `SERVER_BUSY`) | ≥ 5 / 5 min | request logs |
| Repeated auth failures | ≥ 20 / 10 min from one IP | `auth.login_failed` audit events |
| Shopify webhook health drift | any `missing`/`failed` topic for > 1 h | `GET /api/commerce/shopify/webhooks/health`, `shopify_webhook_subscriptions` |
| Shopify compliance requests | any row with `status = 'received'` older than 7 days | `shopify_compliance_requests` (must be completed or escalated within 30 days) |

Security controls, the incident-response runbooks and the current monitoring
status are in `docs/SECURITY.md`.

## 7. AI tracing (Langfuse)

Every metered AI call is traced with the official Langfuse JS/TS SDK v6
(`@langfuse/tracing` + `@langfuse/otel`). One trace per AI task:

```
ai-generateStructured        span        root, tagged `brandzy` + `ai-<kind>`
  └─ generateStructured      generation  model, tokens, cost, latency, provider
```

A provider fallback shows up as a second generation, so retries are visible
instead of being folded into one anonymous call. `userId` is the organization
id — the tenant is the cost unit, so the Users view answers "what does this
merchant's AI cost, and is it working?".

**Enabling.** Set `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and
`LANGFUSE_HOST` (`https://cloud.langfuse.com` for EU, `us.cloud.langfuse.com`
for US, or the self-hosted URL) in `.env` — never in the repo. Keys come from
the project's *Settings → API Keys*. Restart the API; boot logs
`Langfuse tracing enabled → <host>`. Unset keys leave tracing off with no
behavioural change, and tracing is always off under `NODE_ENV=test` so fixtures
never reach an external project.

**What is sent.** Task kind, provider, model, prompt size, token counts,
estimated cost, duration, success/failure and redacted error text, plus
organization and correlation ids. **Never** sent: prompts, completions,
merchant records, customer data. As defence in depth the span processor masks
input/output/metadata, and provider error text is redacted before it becomes a
span status, because the OTel status field bypasses the mask.

**Verifying without credentials.** `npm run verify:tracing` starts a loopback
OTLP collector, exercises the success and failure paths and asserts the
span names, model, usage, tags, tenant id and redaction. It exits non-zero on
any regression and never talks to Langfuse. A real end-to-end check still
requires project keys: run one AI action, then open the trace in Langfuse and
confirm the generation shows tokens/cost rather than `0`.

## 8. Governance critic (Nemotron via OpenRouter)

The independent critic reviews a stored deterministic assessment through eight
constrained tools (`search_official_law`, `fetch_legal_document`,
`extract_legal_sections`, `compare_amendments`, `retrieve_business_evidence`,
`inspect_rule_assessment`, `submit_criticism`, `check_source_status`). It is
advisory only: criticism is stored append-only beside the assessment, the
original finding is never rewritten, and the reconciled status is calculated by
Brandzy (`server/src/governance/critic/reconciliation.ts`), never copied from
the model's recommendation.

**Enabling.** Set `NEMOTRON_ENABLED=true` plus `OPENROUTER_API_KEY` (and
optionally `OPENROUTER_NEMOTRON_MODEL`, default
`nvidia/nemotron-3-super-120b-a12b`) in `.env` — never in the repo. Any of
three states answers 503 with guidance instead of simulating a review: flag
off (`critic_disabled`), key missing (`critic_unavailable`), or tool calling
off (`critic_tool_calling_disabled`). Boot logs a warning when the flag is on
without a key. Guardrails: one concurrent run per assessment (409 on
conflict), a per-tenant daily cap (`CRITIC_DAILY_RUN_LIMIT`, default 60),
tool-iteration and evidence caps, and a total deadline after which the run is
recorded `incomplete` and escalated to human review.

**Tracing.** Critic calls run through the existing metered path
(`AIOrchestratorService.meteredCall` kind `generateWithTools`), so the same
Langfuse trace covers them — no second instrumentation. Only task kind,
model, token counts, cost, latency and redacted outcomes are exported; legal
text and business evidence stay in the database.

**Verifying without credentials.** With `OPENROUTER_API_KEY` unset, the suite
(`server/tests/nemotron-governance-critic.test.ts`, 25 tests) drives the full
workflow through a scripted tool-calling adapter: tool auth, reconciliation,
quota, concurrency and the 503 path. A live review still requires a key: run
one critic review, then confirm the Langfuse trace shows the generation with
model, tokens and cost.

## 9. Rollback

Application rollback = redeploy the previous commit (`main` history is linear
and additive). Database migrations are checksum-guarded and additive-only
(009 adds tables; nothing is rebuilt), so code rollback never requires a
schema rollback. If a migration itself is bad: restore the pre-deploy backup
per §2, then fix forward.
