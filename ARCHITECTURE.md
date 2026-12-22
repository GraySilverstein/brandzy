# Brandzy — System Architecture & Handover

Brandzy is a multi-tenant AI marketing operator. An authenticated operator connects a store, gives
it business context, and asks it to do marketing work in natural language. Brandzy reads the
business (catalogue, orders, strategy, prior decisions), proposes actions, and — for anything that
changes the outside world — waits for a human owner to approve before executing, then verifies the
result against the provider.

This document describes the **committed state of this repository**. Where the code does less than a
roadmap might suggest, it says so (see [Known limits](#12-known-limits-and-non-goals)). Companion
documents: [`README.md`](README.md) (setup, client variables), [`docs/OPERATIONS.md`](docs/OPERATIONS.md)
(backups, restore drill, alerting, tracing), [`docs/SECURITY.md`](docs/SECURITY.md) (trust boundaries,
incident response), [`docs/data-model.md`](docs/data-model.md), [`docs/backend-architecture.md`](docs/backend-architecture.md).

---

## 1. System Overview

| Layer | What it actually is |
|---|---|
| Runtime | Node.js **v24.13.1**, ESM, TypeScript 5.7, executed via `tsx` in development |
| HTTP | **Express 5** (`server/src/app.ts`), JSON body parsing with raw-body capture for webhook verification |
| Database | **SQLite via Node's built-in `node:sqlite` (`DatabaseSync`)** — *not* `better-sqlite3`. WAL journal mode, `foreign_keys = ON`, `busy_timeout = 5000` |
| Migrations | 44 ordered `.sql` files in `server/src/db/migrations/`, applied on boot by `runMigrations()` and recorded in `_schema_migrations` |
| Frontend | **React 19 + Vite 6**, a single SPA whose screens are URL-driven (no react-router): `src/App.tsx` renders landing, auth and workspace surfaces; the workspace itself is `src/components/TalosProductExplorer.tsx` |
| Validation | **Zod 4** at every boundary (request bodies, AI structured output, provider payloads) |
| Primary AI | **Google Gemini** through `@google/genai` — model roles registered in `server/src/services/gemini-registry.ts` (primary, reasoning, transcription, TTS, live) |
| Secondary AI | **OpenRouter** for the Nemotron governance critic and for creative drafting (`OPENROUTER_CREATIVE_MODEL`, default `qwen/qwen3.8-27b`) |
| Speech | **Sarvam** for speech-to-text (`transcribeVoice`), Gemini for TTS/live |
| Email | **Brevo** — REST for transactional auth mail, `@getbrevo/brevo` SDK for marketing dispatch, webhook ingestion for delivery telemetry |
| Observability | **Langfuse** (AI tracing, optional), **Sentry** (errors, optional), **PostHog** (client analytics, optional), structured JSON logs |
| Payments | **Razorpay** and **Paddle** adapters with signature-verified webhooks (see §12 for the Stripe caveat) |

### Repository map

```
server/src/
  app.ts                 Express app: middleware order, route mounting, /healthz
  index.ts               Bootstrap: migrations, queue worker, backup scheduler, graceful shutdown
  config.ts              Zod-validated environment schema (159 keys) + production secret checks
  routes/                44 routers (one file per surface)
  services/              Business logic (intelligence, commerce, billing, email, backups…)
  adapters/              Provider clients + webhook verifiers (ai/, commerce/, billing/, email/, media/, publishing/)
  connectors/            Commerce/ad connectors with an explicit unavailable fallback (Shopify,
                         WooCommerce, Meta Ads, Meta Social, Google Ads, Klaviyo, manual)
  db/                    connection.ts (node:sqlite), migrations.ts, migrations/*.sql
  middleware/            auth, tenant, validation, rate limits, security headers, platform-admin
  intelligence/          Reasoning scans, business brain, evaluation harnesses
  platform/              System audit classification, MFA, platform telemetry
  scripts/               Operator CLIs (backup-db.ts and others)
server/tests/            110 Vitest files (hermetic; providers stubbed at fetch)
src/                     React SPA (components/, lib/, pages/)
docs/                    Operations, security, data model, architecture notes
```

---

## 2. Data Model

**120 `CREATE TABLE` statements** across the migrations. Two of those names are transient
(`affiliate_referrals_new`, `email_events_rebuild`) — rebuild artifacts from migrations that copied
data into a new table and renamed it over the old one.

### 2.1 Tenancy

Multi-tenancy is organization-scoped, not user-scoped.

| Table | Role |
|---|---|
| `users` | Identity (`email`, password hash, `full_name`, verification flags) |
| `organizations` | The tenant. Every business row carries `organization_id` |
| `memberships` | `(user_id, organization_id, role)` — role is one of `owner`, `admin`, `marketer`, `viewer` |
| `organization_settings` | Per-tenant preferences (currency preference, defaults) |
| `sessions` | Server-side session records for native cookie auth |
| `terms_acceptances`, `consent_records` | Legal + consent lineage, versioned by `TERMS_CURRENT_VERSION` |

**Enforcement** (`server/src/middleware/tenant.ts`): `authenticateUser` resolves the caller;
`enforceTenantBoundary()` requires an organization (from the session or an explicit
`X-Organization-Id`) and verifies the caller's membership, attaching `req.tenant.role`. `requireRole([...])`
narrows further: dispatching marketing email, and **every consequential action decision — `authorize`,
`execute`, `rollback` and `reject` on `/api/intelligence/actions/:id/*`, plus `authorize`/`execute` on
the legacy `/api/opportunities/actions/:id/*` — requires `owner` or `admin`.** A `viewer` or
`marketer` receives `403 INSUFFICIENT_PERMISSIONS` before any handler runs, and the action row is left
untouched. `validate` stays member-level because it only queues a proposal. Handlers read the org from
`req.organizationId`, **never** from a request body or query parameter.

### 2.2 Business intelligence

`business_profiles`, `business_facts`, `brain_facts`, `brain_turns`, `canonical_business_contexts`,
`user_context_corrections`, `user_language_preferences`, `merchant_memory`, `merchant_memory_events`
(episodic memory with provenance), `metric_observations`, `analytics_observations`,
`intelligence_recommendations`, `intelligence_traces`, `intelligence_task_results`,
`evidence_records`, `research_runs`, `store_audits`, `opportunities`, `opportunity_actions`,
`growth_briefs`, `action_plans`, `outcome_evaluations`.

### 2.3 Commerce and execution

`connector_accounts` (encrypted provider credentials), `connector_oauth_states`,
`connector_oauth_sessions`, `connector_sync_runs`, `connector_sync_state`, `products`,
`product_variants`, `product_import_jobs`, `product_price_history`, `provider_products`,
`provider_orders`, `commerce_orders`, `campaigns`, `campaign_plan_versions`, `creative_assets`,
`creative_asset_versions`, `publishing_jobs`, `calendar_events`, `social_accounts`,
`shopify_webhook_subscriptions`, `shopify_compliance_requests`, `webhook_events`,
`woocommerce_webhook_events`, `idempotency_keys`.

### 2.4 Governance

`governance_sources`, `governance_source_snapshots`, `governance_documents`,
`governance_document_versions`, `governance_provisions`, `governance_extracted_provisions`,
`governance_provision_snapshots`, `governance_checks`, `governance_check_sources`,
`governance_assessments`, `governance_reviews`, `governance_review_tasks`, `governance_alerts`,
`governance_evidence_events`, `governance_freshness_runs`, `governance_retrieval_attempts`,
`governance_critic_runs`, `governance_critic_items`, `governance_critic_reconciliations`,
`pricing_policies`, `pricing_assessments`, `pricing_quotes`, `regional_price_books`,
`plan_cost_budgets`, `ai_budgets`, `ai_generation_jobs`.

### 2.5 Money

`billing_orders`, `billing_provider_links`, `payment_transactions`, `gateway_refunds`,
`subscriptions`, `webhook_events` (durable provider receipts; `provider` is constrained to
`shopify`, `razorpay`, `stripe`), `paddle_webhook_events`, `woocommerce_webhook_events`,
`credit_ledger`, `affiliate_referrals`, `affiliate_suppressions`, `consent_records`.

`credit_ledger` is the spend record: `CreditService.grant()` and `CreditService.consume()` write
append-only rows (`ai_call`, `video_credit`); balances are derived, never stored as a mutable
counter. Entitlement gates (`intelligence_run`, …) additionally require a verified payment and the
necessary consents, and live in `server/src/services/entitlements.service.ts`.

### 2.6 Audit and telemetry

| Table | Purpose |
|---|---|
| `audit_logs` | Tenant-scoped trail. `organization_id`, actor, action, entity, correlation id, `details_json` |
| `system_audit_events` | Platform-scope trail for events with no resolvable tenant (classification, severity, source service) |
| `platform_events`, `platform_admin_audit` | Platform administration activity |
| `cost_telemetry` | Per-call AI usage and cost, attributed to provider, model and organization |
| `email_events` | Brevo delivery telemetry (see §7) |
| `rate_limit_counters` | Durable fixed-window counters when `RATE_LIMIT_STORE=sqlite` |

**PII policy:** audit `details_json` never carries a recipient address, a raw email body, or a
provider key. Email recipients are stored as SHA-256 hashes in `email_events.recipient_hash`;
marketing dispatch audit rows carry `recipientCount` and a truncated `subjectHash`, not the subject
or addresses.

---

## 3. The AI Business Brain

```
                        ┌──────────────────────────────────────────────┐
  voice ──POST /api/voice──► Sarvam STT (transcribeVoice)              │
  typed text ──────────────► conversation_messages ◄── chat.service     │
                        └───────────────┬──────────────────────────────┘
                                        ▼
                        command-intent.service (Gemini structured output, Zod)
                                        │
                     ┌──────────────────┼───────────────────┐
                     ▼                  ▼                   ▼
              answer / clarify    propose action      governed tool
                                  (action_plans,       (tool-gateway)
                                   status=proposed)
                                        │
                                        ▼
                             owner approval (human)
                                        │
                                        ▼
                              execution + verification
```

- **Speech** is transcribed server-side through Sarvam (`server/src/services/sarvam.service.ts`,
  upload bounds: 256 B – 15 MB, ≤ 600 s). The browser also supports native `SpeechRecognition`;
  when it does, audio never leaves the device and only the (editable) transcript is submitted.
- **Intent** is parsed by Gemini into a Zod schema (`command-intent.service.ts`), so a spoken or
  typed instruction becomes a typed object — never free-form SQL or free-form mutations. The Stage 10
  path auto-submits a corrected transcript and queues the parsed action for approval.
- **Gemini registry** (`gemini-registry.ts`) declares each model by role with its capabilities;
  an unavailable model id fails closed at call time rather than silently falling back.
  `GEMINI_MAX_TOOL_ROUNDS` bounds tool-call loops.
- **Per-tenant serialization:** `ai-orchestrator.service.ts` runs work inside `withOrgLock`, so two
  concurrent requests for one organization cannot interleave planning state.
- **Metering:** every model call goes through the metered executor, which writes `cost_telemetry`
  (`recordGenerationCost`). Cost rows are written **even when Langfuse tracing is disabled** — a
  `meteringOnlyScope` keeps spend attribution working in production without tracing keys.
- **Budgets:** `ai_budgets` / `plan_cost_budgets` cap daily spend; `AI_DAILY_CALL_LIMIT` caps metered
  calls per organization per UTC day.
- **Critic:** the Nemotron critic (OpenRouter) runs governance assessments with its own concurrency
  and timeout guards (`CRITIC_*`), and disables itself with a stated reason when unconfigured rather
  than blocking startup.
- **Research:** Tavily supplies web evidence for research runs; evidence is stored in
  `evidence_records` / `research_runs` with citations, and the route returns 503 with guidance when
  no key is configured.

---

## 4. Execution & Governance

### 4.1 Proposal → approval → execution

`action_plans.status` is a closed state machine:
`proposed → validated → awaiting_approval → authorized → executing → verified`, with `failed` and
`rolled_back` as terminal escapes. Campaign drafts have their own lifecycle
(`draft → awaiting_approval → approved → in_progress → completed`, plus `rejected`).

Nothing an AI proposes executes on its own. The tool gateway (`tool-gateway.service.ts`) exposes
attachment tools (draft campaign, request approval, schedule an *already approved* asset, propose a
price change); each tool validates its input, checks the approval state at execution time, and writes
an audit row. Scheduling revalidates approval inside the schedule service, so a draft cannot be
published by racing the approval.

### 4.2 Approval is a role-gated decision

Approval is a human decision, so the role check lives in the router, before the lifecycle method:
`POST /api/intelligence/actions/:actionId/{authorize,execute,rollback,reject}` and the legacy
`POST /api/opportunities/actions/:actionId/{authorize,execute}` are gated by
`requireRole(['owner', 'admin'])`. `viewer` and `marketer` are refused with
`403 INSUFFICIENT_PERMISSIONS`; tenancy is resolved first, so the role compared is always the
caller's role *in that organization*. Because the guard is on the route rather than inside one
service method, reaching the lifecycle through any other surface still passes it.

### 4.3 Compensating rollbacks (`RollbackExecutor`)

Rollback is a state change, not a status flip. `GovernedExecutionService.rollbackAction` looks up a
handler for the action type in a `RollbackExecutor` registry, reads the prior state **exclusively**
from the server-recorded `executionRecord` (never from the client-supplied `rollbackData`), performs
the compensating write, and requires a read-back that proves the prior state returned. Only then does
it set `status='rolled_back'` and audit `governed_action.rolled_back` with the operation, the
observation and the evidence-ledger reference.

Failure is explicit and leaves reality unchanged:

| Condition | Response | Resolution recorded |
|---|---|---|
| No handler for the action type | `422 ROLLBACK_HANDLER_UNAVAILABLE` | `unsupported_action` |
| No execution record to restore from | `422 ROLLBACK_EVIDENCE_MISSING` | `execution_error` |
| Handler throws (provider/network) | `502 ROLLBACK_FAILED` | `execution_error` |
| Read-back does not confirm the revert | `502 ROLLBACK_UNVERIFIED` | `verification_failed` |

In all four cases the action keeps `status='verified'` — the change really is still applied — and
`governed_action.rollback_failed` is written with `changeStillApplied: true`, so a failed revert can
never be mistaken for a successful one.

Registered handlers cover `product.price_update`, `product.availability_update`,
`product.description_update` (whose executor now records `previousDescription`, without which a
truthful revert is impossible) and `shopify.product_variant_price_update`. For a live Shopify
execution the handler re-sends `productVariantsBulkUpdate` under a
`${idempotencyKey}:rollback` key, verifies by reading the price back from Shopify, and only then
restores the local mirror. If the original ran live but `LIVE_EXECUTION_ENABLED` has since been
turned off, the handler **refuses**: it cannot send or verify the store change, so it will not
"revert" the local mirror while the store keeps the applied price. A simulated original never
touched Shopify, so only the mirror is restored and the observation states exactly that.

### 4.4 Shopify write path — simulation vs live

`server/src/services/shopify-execution.service.ts` returns an execution record with
`mode: 'live' | 'simulated'` and an explicit `isSimulated` boolean; callers must render that flag,
so a simulated result can never be presented as a real store change.

- **Two separate switches, both defaulting to off.**
  - `LIVE_EXECUTION_ENABLED` (default **false**) is the only way an approved price action reaches the
    Shopify Admin API; while false, `shopify-execution.service.ts` never touches the network and the
    caller keeps the simulated/local path.
  - `ENABLE_SIMULATED_PUBLISHING` (default **false**) gates the publishing pipeline itself. With it
    off, `schedule.service.ts` fails closed with a stated reason (“Publishing is disabled… no content
    was sent”); with it on, publishing uses the **mock** adapter, because no live publishing adapter
    exists yet. Approving a campaign never implies it was published.
  - Both parse strings explicitly so `"false"` cannot coerce to `true`.
- **Simulated actions are still audited** (`shopify.price_adjustment.simulated`), so the lineage of a
  rehearsal is as visible as a real mutation.
- **Live actions verify themselves:** the mutation is followed by a read-back, and the verified price
  is   compared against the intended one before the action is marked `verified`. Rollback is a
  compensating transaction executed against the original action (§4.3), not a second forward action
  and not a silent status change.
- **Idempotency** is scoped to the current price (an identical proposal against an unchanged price is
  not re-applied), recorded through `idempotency_keys`.
- **Currency comes from the store.** The mirrored catalogue uses the shop's own `currencyCode`
  (cached per client); if the store reports no currency, the sync throws rather than assuming USD.
  Display formatting honours the ISO code (`formatMinorUnits`).

### 4.5 Webhook trust

Every public webhook is verified before any write, and acknowledgements mean *receipt recorded*, not
*business logic applied*:

| Provider | Mechanism |
|---|---|
| Shopify | `X-Shopify-Hmac-Sha256` — HMAC-SHA256 over the **raw bytes**, base64, constant-time compare; dedupe on `X-Shopify-Webhook-Id` |
| Razorpay | `X-Razorpay-Signature` — HMAC-SHA256 over raw bytes, dedupe on event id |
| Paddle | `paddle-signature` / `X-Paddle-Signature` |
| WooCommerce | `X-WC-Webhook-Signature` — HMAC-SHA256 over raw bytes |
| Brevo | *(see §7 — Brevo signs nothing; shared secret / bearer / Basic credential, plus opt-in HMAC if a signing proxy presents `brevo-signature`)* |

Webhook bodies are parsed by `express.raw` for the HMAC providers so verification runs against the
exact bytes the provider signed; the general JSON parser still captures `req.rawBody` for everything
else. Deliveries are rate-limited (`webhookLimiter`) and bounded in size
(`SHOPIFY_WEBHOOK_MAX_BYTES`).

---

## 5. Platform Administration

Platform staff are **not** organization roles. Authority comes from `platform_admins` plus
`platform_admin_permissions`, verified on every request by `requirePlatformPermission()` in
`server/src/middleware/platform-admin.ts`; `requireSuperAdmin` is the named shorthand for the
`platform.security.read` permission. There is no "god mode" tenant bypass — a platform admin reads
platform surfaces, not a tenant's private data.

- **Step-up MFA** (`platform_admin_mfa`, `platform_admin_mfa_challenges`, `mfa.service.ts`) with a
  short platform session (`PLATFORM_ADMIN_SESSION_MAX_AGE_MINUTES`).
- **Audited access:** every grant check outcome — allowed *and* denied — writes
  `platform_admin_audit`, and denials also raise a security signal.
- **Tenant health:** `/api/platform`, `/api/platform/governance`, `/api/platform/operations` expose
  aggregated telemetry (usage, queue depth, audit volume, governance freshness) through
  `platformLimiter`, with export and retention bounds (`PLATFORM_AUDIT_PAGE_MAX`,
  `PLATFORM_AUDIT_EXPORT_MAX_ROWS`, `PLATFORM_AUDIT_RETENTION_DAYS`).
- **System audit** separates tenant events (`audit_logs`) from platform events
  (`system_audit_events`) so a failed tenant lookup still leaves a trail.

---

## 6. Frontend

One SPA, no client router: `src/App.tsx` switches surface (landing, auth, workspace, legal) and the
workspace destination is derived from the URL by `src/lib/workspace-routes.ts`
(`/workspace/creative` → `assets` view, etc.). Every API call goes through `src/lib/api.ts`, which
adds the `X-Organization-Id` and CSRF headers and normalises errors into `ApiError`.

Workspace surfaces of note for this sprint:

| Component | Route | Purpose |
|---|---|---|
| `MarketingComposer.tsx` | `/workspace/creative` | Brief → Gemini/OpenRouter draft → editable proof → Brevo send |
| `CampaignAnalytics.tsx` | `/workspace/creative` | Per-dispatch delivery metrics from `email_events` |
| `TalosCampaignComposer.tsx` | campaigns view | Natural-language / voice campaign draft |
| `TalosConversation.tsx`, `VoiceComposer.tsx` | brain/chat | Conversational operator with voice input |
| `TalosGovernanceView.tsx` | governance view | Governance documents, assessments, review tasks |

Design system: **"Quiet Institutional Luxury"** — obsidian grounds (`#100708` → `#050505`),
platinum type (`#F1F0CC` / `#E8E8E8`), Cormorant Garamond display headings, Inter/Manrope labels,
hairline rules. Tokens live in `src/index.css` and `src/App.css`; per-surface CSS files reuse them
(`MarketingComposer.css`, `CampaignAnalytics.css`) so no surface invents its own palette.

---

## 7. Marketing Dispatch & Delivery Telemetry

The Stage 12–14 feedback loop, end to end:

1. **Draft** — `POST /api/creative/draft` → OpenRouter creative gateway; returns text plus provider
   and model attribution, metered to the caller's organization.
2. **Send** — `POST /api/creative/send` (owner/admin + `intelligence_run` gate) →
   `brevo.service.ts` → `BrevoClient.transactionalEmails.sendTransacEmail(...)`.
   Fails closed with `503 BREVO_NOT_CONFIGURED` when `BREVO_API_KEY`/`BREVO_SENDER_EMAIL` are absent;
   maps provider failures to `BREVO_AUTH_FAILED` / `BREVO_RATE_LIMITED` / `BREVO_TIMEOUT` /
   `BREVO_REJECTED` / `BREVO_NO_MESSAGE_ID`; passes Brevo's own 401 wording through (an IP-allowlist
   block and a revoked key are both 401 and need different fixes). A `201` without a message id is
   treated as a failure — no fabricated delivery.
3. **Audit** — `email.dispatched` (entity id = Brevo message id) or `email.dispatch_failed`, with
   `recipientCount` and `subjectHash`; never an address.
4. **Telemetry** — `POST /api/webhooks/brevo` (Stage 13) verifies the credential, normalises Brevo's
   event names to Brandzy's vocabulary (`delivered`, `opened`, `clicked`, `bounced`, `complaint`,
   `unsubscribed`, `sent`), stores the raw name in `provider_event`, resolves the organization and
   `dispatch_id` through the `email.dispatched` audit row, and stores only a recipient hash.
   Accepts single objects and Brevo batches (≤ 200 events).
5. **Analytics** — `GET /api/creative/analytics` (Stage 14) aggregates per dispatch in one pass over
   `email_events`, org-scoped, and reports event counts alongside unique-message counts.

**Idempotency:** `email_events` is unique on `(provider_message_id, provider_event)`. Migration 044
moved the key from the canonical `event` column to the provider's own name, because `opened` and
`unique_opened` both canonicalise to `opened` and the old key silently discarded the second event.

**Brevo webhook authentication is not HMAC.** Brevo documents no signature header; it supports
URL basic-auth, bearer tokens, custom headers and IP allowlisting. Brandzy verifies
`X-Brevo-Webhook-Secret`, `?secret=`, `Authorization: Bearer`, or `Authorization: Basic` in constant
time, fails closed with 503 when `BREVO_WEBHOOK_SECRET` is unset, and additionally accepts an
HMAC-SHA256 `brevo-signature` **only when** a signing proxy presents one.

---

## 8. Disaster Recovery

### 8.1 Health probes

| Endpoint | Meaning |
|---|---|
| `GET /api/health` | Liveness only — process is up, no dependencies touched |
| `GET /healthz` | Orchestrator probe: process **and** database readable (`SELECT 1` + `_schema_migrations` count). `200 {status:ok,database:ok,timestamp}` or `503`. Reveals no paths, versions or counts |
| `GET /api/ready` | Readiness: SQLite connectivity plus migration ledger |

### 8.2 Backups (Stage 15)

`server/src/services/backup.service.ts` uses SQLite's **native online backup API** through
`node:sqlite`'s `backup(sourceDb, path)` — the same engine primitive as `.backup` in the SQLite shell.
It reads a consistent snapshot of the live connection, cooperates with WAL/checkpointing, and copies
in restartable steps **without an exclusive lock**, so the API keeps serving while a dump is written.
Copying `data/talos.db` from the filesystem is explicitly not used: committed pages can still be in
`-wal`, and a mid-checkpoint copy can be torn.

After the copy the dump is:

1. **finalised** — checkpointed (`wal_checkpoint(TRUNCATE)`, `journal_mode = DELETE`) and stripped of
   empty `-wal`/`-shm` sidecars, so it is one self-contained file;
2. **verified** — reopened read-only; `PRAGMA integrity_check` must return `ok` **and**
   `_schema_migrations` must be non-empty (a readable-but-schema-less file is not a backup).

Failure returns `{ ok: false, path: null, error }`; the service never throws, so a scheduled night
cannot take the process down.

| Control | Behaviour |
|---|---|
| Scheduler | `startBackupScheduler()` in `index.ts`, `setInterval` + `unref()`, ticks never overlap (a still-running dump skips the next tick), stopped during graceful shutdown |
| Enable | `ENABLE_AUTO_BACKUP=true` (default off — writing dumps to whatever disk the app runs on is an operator decision) |
| Interval | `BACKUP_INTERVAL_HOURS` (1–168, default 24) |
| Location | `BACKUP_DIRECTORY` (default `server/backups/`), git-ignored via `backups/` and `*.sqlite` |
| Retention | `BACKUP_RETENTION_COUNT` (1–365, default 14) — after a dump verifies, older `talos-backup-*.sqlite` files beyond the count are deleted |
| Manual | `npx tsx server/src/scripts/backup-db.ts [--dir <path>]`, non-zero exit when a dump does not verify |

File names are `talos-backup-<ISO-8601>.sqlite`, e.g. `talos-backup-2026-11-12T16-13-07.938Z.sqlite`.

Pruning is ordered so the recovery set can only ever grow or hold: a new dump is written, reopened
and verified first, and only then are older dumps retired. A dump that fails `PRAGMA integrity_check`
returns `{ ok: false, prunedPaths: [] }` and deletes nothing, so a broken backup can never shrink the
set of usable ones. Only regular files matching `^talos-backup-.*\.sqlite$` inside
`BACKUP_DIRECTORY` are considered — anything else in that directory is left untouched, and a file
that cannot be unlinked is retried on the next run rather than failing an otherwise good backup.
Names carry ISO-8601 timestamps, so a descending name sort is newest-first without depending on
filesystem mtime. The result reports `prunedPaths` for both the scheduler log and the manual CLI.

### 8.3 Restore

A verified dump restores by stopping the API, moving the live `data/talos.db` (and its `-wal`/`-shm`)
aside, copying the dump into place, and starting the API — migrations run forward on boot, so a dump
from an older schema is upgraded automatically. The step-by-step drill, with the last verified run,
is in [`docs/OPERATIONS.md`](docs/OPERATIONS.md) §2.

---

## 9. API Surface

All routes are mounted under `/api` except `/healthz`. Every surface below is tenant-scoped unless
marked *public*.

| Prefix | Router | Notes |
|---|---|---|
| `/api/auth` | `auth.routes.ts` | Register, login, logout, session, CSRF, password reset, verification; strict rate limits |
| `/api/bi`, `/api/products`, `/api/strategies`, `/api/campaigns`, `/api/schedule`, `/api/uplift`, `/api/analytics`, `/api/dashboard` | business intelligence and campaigns | |
| `/api/commerce` | `commerce.routes.ts` | Store connection, catalogue sync, governed Shopify actions (`commerceLimiter`) |
| `/api/integrations` | `integration.routes.ts` | Provider credentials (encrypted), OAuth |
| `/api/intelligence`, `/api/onboarding`, `/api/brain`, `/api/conversations`, `/api/voice` | AI surfaces | `aiWorkLimiter` |
| `/api/creative` | `creative.routes.ts` | `/status`, `/draft`, `/send`, `/analytics` |
| `/api/research`, `/api/setup`, `/api/intel/website`, `/api/sources`, `/api/memory`, `/api/decisions`, `/api/recommendations` | evidence, research, memory | |
| `/api/governance` | `governance.routes.ts` | Documents, assessments, reviews, critic |
| `/api/pricing`, `/api/monetization`, `/api/affiliate`, `/api/fx` | pricing and economics | |
| `/api/billing` | `billing.routes.ts` | Orders, payments, subscriptions (`billingLimiter`) |
| `/api/privacy`, `/api/telemetry`, `/api/jobs`, `/api/motion`, `/api/media`, `/api/settings`, `/api/organizations`, `/api/discovery`, `/api/brief` | operational | |
| `/api/platform`, `/api/platform/governance`, `/api/platform/operations` | platform admin | `platformLimiter` + platform permission guard |
| `/api/webhooks/*` | *public* | Shopify, Razorpay, Paddle, WooCommerce, Brevo — verified per provider (§4.3, §7) |
| `/healthz` | *public* | Orchestrator probe (§8.1) |

Cross-cutting middleware, in order: correlation id → request timeout → raw body capture for webhook
providers → JSON/urlencoded parsing → security headers → body-parse error handling → global API rate
limit → surface limiters → routes → 404 JSON → error handler.

---

## 10. Authentication & Session Model

- **Native sessions are primary.** Login sets an HttpOnly `brandzy_session` cookie; state-changing
  requests must echo the readable `brandzy_csrf` cookie in `X-CSRF-Token` (double-submit). The client
  never stores a bearer token in `localStorage`; `apiClient` retries once by minting a fresh CSRF
  pair when the cookie is missing but the session is valid.
- **Firebase is additive**, not a second source of truth: an optional ID token may bootstrap
  `/api/auth/me` during migration. Partial Firebase credentials are a production boot error
  (`firebaseProductionProblems()`), never a silent half-configuration.
- **Sessions** expire absolutely (`SESSION_MAX_AGE_DAYS`) and idly (`SESSION_IDLE_TIMEOUT_MINUTES`);
  both are enforced server-side, and revoking a session kills its bearer immediately.
- **Password reset** stores only a SHA-256 of a single-use, 1-hour token. Forgot-password always
  answers 200 with an identical body for known and unknown addresses (no account enumeration).

---

## 11. Environment Configuration

`server/src/config.ts` validates **159** keys with Zod at boot; a malformed value fails startup
rather than surfacing as a runtime surprise. Production additionally refuses to boot with the public
development `JWT_SECRET` (must be operator-provided, ≥ 32 chars) or without
`INTEGRATION_ENCRYPTION_KEY` (`productionSecretProblems()`).

### Core

`NODE_ENV` · `PORT` · `HOST` · `DATABASE_PATH` · `JWT_SECRET` · `JWT_EXPIRES_IN` · `LOG_LEVEL` ·
`APP_ORIGIN` · `CORS_ALLOWED_ORIGINS` · `SESSION_MAX_AGE_DAYS` · `SESSION_IDLE_TIMEOUT_MINUTES` ·
`TERMS_CURRENT_VERSION` · `INTEGRATION_ENCRYPTION_KEY`

### AI providers

`AI_PROVIDER` · `AI_API_KEY` · `AI_BASE_URL` · `AI_MODEL` · `AI_TIMEOUT_MS` · `AI_MAX_RETRIES` ·
`AI_FALLBACK_PROVIDER` · `AI_FALLBACK_API_KEY` · `AI_FALLBACK_BASE_URL` · `AI_FALLBACK_MODEL` ·
`GEMINI_API_KEY` · `GEMINI_PRIMARY_MODEL` · `GEMINI_REASONING_MODEL` ·
`GEMINI_TRANSCRIPTION_MODEL` · `GEMINI_TTS_MODEL` · `GEMINI_LIVE_MODEL` · `GEMINI_TIMEOUT_MS` ·
`GEMINI_MAX_TOOL_ROUNDS` · `GEMINI_MAX_OUTPUT_TOKENS` · `GEMINI_STORE_INTERACTIONS` ·
`AI_DAILY_CALL_LIMIT`

### OpenRouter / critic / creative

`OPENROUTER_API_KEY` · `OPENROUTER_BASE_URL` · `OPENROUTER_NEMOTRON_MODEL` ·
`OPENROUTER_CREATIVE_MODEL` · `OPENROUTER_APP_NAME` · `OPENROUTER_SITE_URL` · `NEMOTRON_ENABLED` ·
`NEMOTRON_MODEL` · `NEMOTRON_TIMEOUT_MS` · `NEMOTRON_MAX_RETRIES` · `NEMOTRON_MAX_OUTPUT_TOKENS` ·
`NEMOTRON_MAX_TOOL_ITERATIONS` · `NEMOTRON_TOOL_CALLING_ENABLED` · `CREATIVE_MAX_OUTPUT_TOKENS` ·
`CREATIVE_TIMEOUT_MS` · `CRITIC_MAX_TOOL_ITERATIONS` · `CRITIC_MAX_CRITICISM_ITEMS` ·
`CRITIC_MAX_EVIDENCE_RECORDS` · `CRITIC_TOOL_TIMEOUT_MS` · `CRITIC_TOTAL_TIMEOUT_MS` ·
`CRITIC_PROVIDER_RETRIES` · `CRITIC_MAX_CONCURRENT_PER_ASSESSMENT` · `CRITIC_DAILY_RUN_LIMIT`

### Speech, images, research

`SARVAM_API_KEY` · `SARVAM_MODEL` · `MOTION_PROVIDER` · `MOTION_API_KEY` · `HEYGEN_API_KEY` ·
`WAN_API_KEY` · `SCREENSHOT_PROVIDER` · `SCREENSHOT_API_KEY` · `TAVILY_API_KEY` ·
`TAVILY_TIMEOUT_MS` · `TAVILY_USD_PER_SEARCH` · `TAVILY_USD_PER_EXTRACT_PAGE`

### Email (Brevo)

`BREVO_API_KEY` · `BREVO_SENDER_EMAIL` · `BREVO_SENDER_NAME` · `BREVO_WEBHOOK_SECRET` — see §7 for
exact semantics (marketing dispatch fails closed without the first two; the webhook fails closed
without the last).

### Commerce and ads

`SHOPIFY_API_KEY` · `SHOPIFY_API_SECRET` · `SHOPIFY_CLIENT_ID` · `SHOPIFY_CLIENT_SECRET` ·
`SHOPIFY_WEBHOOK_SECRET` · `SHOPIFY_API_VERSION` · `SHOPIFY_OAUTH_REDIRECT_URL` ·
`SHOPIFY_WEBHOOK_CALLBACK_URL` · `SHOPIFY_WEBHOOK_STRICT` · `SHOPIFY_WEBHOOK_MAX_BYTES` ·
`SHOPIFY_AFFILIATE_ENABLED` · `SHOPIFY_AFFILIATE_PROGRAM_URL` · `SHOPIFY_AFFILIATE_DISCLOSURE` ·
`SHOPIFY_AFFILIATE_TRACKING_URL` · `WOOCOMMERCE_WEBHOOK_SECRET` · `WOOCOMMERCE_WEBHOOK_CALLBACK_URL` ·
`META_APP_ID` · `META_APP_SECRET` · `META_OAUTH_REDIRECT_URL` · `META_GRAPH_VERSION` ·
`GOOGLE_ADS_CLIENT_ID` · `GOOGLE_ADS_CLIENT_SECRET` · `GOOGLE_ADS_REDIRECT_URL` ·
`GOOGLE_ADS_DEVELOPER_TOKEN` · `GOOGLE_ADS_LOGIN_CUSTOMER_ID` · `GOOGLE_ADS_API_VERSION` ·
`KLAVIYO_API_REVISION`

### Payments

`RAZORPAY_KEY_ID` · `RAZORPAY_KEY_SECRET` · `RAZORPAY_WEBHOOK_SECRET` · `STRIPE_SECRET_KEY` ·
`STRIPE_WEBHOOK_SECRET`

### Execution safety

`ENABLE_SIMULATED_PUBLISHING` (default false; mock publishing adapter only) ·
`LIVE_EXECUTION_ENABLED` (default false; gates real Shopify Admin API writes)

### Disaster recovery

`ENABLE_AUTO_BACKUP` (default false) · `BACKUP_DIRECTORY` · `BACKUP_INTERVAL_HOURS` (default 24) ·
`BACKUP_RETENTION_COUNT` (default 14)

### Rate limits, budgets, resource guards

`RATE_LIMIT_STORE` · `AUTH_LOGIN_WINDOW_MS` · `AUTH_LOGIN_IP_MAX` · `AUTH_LOGIN_ACCOUNT_MAX` ·
`AUTH_REGISTER_WINDOW_MS` · `AUTH_REGISTER_IP_MAX` · `API_RATE_WINDOW_MS` · `API_RATE_IP_MAX` ·
`MAX_CONCURRENT_REQUESTS` · `API_REQUEST_TIMEOUT_MS` · `API_JSON_BODY_LIMIT` · `AI_RATE_WINDOW_MS` ·
`AI_RATE_MAX` · `COMMERCE_RATE_WINDOW_MS` · `COMMERCE_RATE_MAX` · `BILLING_RATE_WINDOW_MS` ·
`BILLING_RATE_MAX` · `WEBHOOK_RATE_WINDOW_MS` · `WEBHOOK_RATE_MAX`

### Discovery

`DISCOVERY_RATE_WINDOW_MS` · `DISCOVERY_RATE_MAX` · `DISCOVERY_ANON_DAILY_MAX` ·
`DISCOVERY_USER_DAILY_MAX` · `DISCOVERY_ORG_DAILY_MAX` · `DISCOVERY_ANONYMOUS_RETENTION_DAYS` ·
`DISCOVERY_MAX_INPUT_CHARS` · `DISCOVERY_MAX_CONCURRENT` · `DISCOVERY_DUPLICATE_WINDOW_SECONDS` ·
`DISCOVERY_AI_ENABLED` · `DISCOVERY_ANON_AI`

### Platform, observability, alerts

`PLATFORM_ADMIN_SESSION_MAX_AGE_MINUTES` · `PLATFORM_AUDIT_PAGE_MAX` ·
`PLATFORM_AUDIT_EXPORT_MAX_ROWS` · `PLATFORM_AUDIT_RETENTION_DAYS` ·
`PLATFORM_AUDIT_MIN_RETENTION_DAYS` · `LANGFUSE_PUBLIC_KEY` · `LANGFUSE_SECRET_KEY` ·
`LANGFUSE_BASE_URL` · `LANGFUSE_HOST` · `SENTRY_DSN` · `SENTRY_ENVIRONMENT` ·
`SECURITY_ALERT_WEBHOOK_URL` · `SECURITY_ALERT_TIMEOUT_MS`

### Firebase (optional, additive)

`FIREBASE_PROJECT_ID` · `FIREBASE_CLIENT_EMAIL` · `FIREBASE_PRIVATE_KEY` ·
`FIREBASE_STORAGE_BUCKET` · `GOOGLE_APPLICATION_CREDENTIALS`

---

## 12. Known Limits and Non-Goals

Documenting these is part of the handover — every item below is a real, current property of the code,
not a plan.

- **No Stripe implementation.** `billing.service.ts` treats `STRIPE_SECRET_KEY` as a
  credential-presence signal when labelling the configured provider, but there is no Stripe adapter,
  webhook route or charge path. Razorpay and Paddle are the implemented gateways.
- **Publishing has only a mock adapter.** `server/src/adapters/publishing/` contains
  `mock-publishing-adapter.ts` and nothing else, so even with simulated publishing enabled no social
  platform is actually posted to. Commerce/ads *connectors* (`server/src/connectors/`) exist for
  Shopify, WooCommerce, Meta Ads, Meta Social, Google Ads and Klaviyo, with an explicit
  `unavailable.connector.ts` fallback for anything unconfigured.
- **Backups are local-only.** No S3/GCS upload (explicit non-goal of Stage 15). Retention is
  bounded locally by `BACKUP_RETENTION_COUNT` (default 14 dumps), enforced only after a new dump
  verifies. The scheduler is per-process, so multiple replicas would each write their own dumps.
- **Rate limiting and audit counters are per-process** unless `RATE_LIMIT_STORE=sqlite`; a
  multi-replica deployment needs shared state for global enforcement.
- **Brevo does not sign webhooks.** Authentication is a shared credential (header, query, bearer or
  Basic), plus HMAC only if a proxy signs. Anyone holding the secret can post events; the IP-allowlist
  in Brevo's dashboard is the complementary control.
- **Delivery analytics are only as complete as the webhook.** No pixel tracking, no synthetic
  metrics; a dispatch with no events has no row.
- **The composer edits text, not markup.** No WYSIWYG builder; the body is escaped plain text turned
  into paragraphs at send time.
- **SQLite is single-writer.** WAL plus `busy_timeout` handles normal concurrency; it is not a
  high-write horizontal-scaling database.
- **`node:sqlite` is still marked experimental** by Node (a warning is printed at boot). The API used
  here (`DatabaseSync`, `backup`) is stable in practice but pinned to the Node version in use.
- **Firebase is migration scaffolding**, not a second identity system.

---

## 13. Where to Look Next

| Question | File |
|---|---|
| How do I add an API route? | `server/src/routes/` + mount in `server/src/app.ts` |
| How do I add a table? | new `.sql` in `server/src/db/migrations/` (next number, additive) |
| How does a request become an approved action? | `server/src/services/tool-gateway.service.ts`, `action_plans` |
| How is spend attributed? | `server/src/services/ai-observability.service.ts`, `cost_telemetry` |
| How do I back up / restore? | `server/src/services/backup.service.ts`, `docs/OPERATIONS.md` |
| What are the security boundaries? | `docs/SECURITY.md`, `server/src/middleware/` |
| Why is an endpoint returning 402/503? | `server/src/services/entitlements.service.ts`, provider `configStatus()` |
