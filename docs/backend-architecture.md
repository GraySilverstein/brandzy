# Brandzy Backend Architecture

Target: a **modular monolith** in the existing Express + TypeScript + SQLite codebase.
No microservices, broker, or vector database has been introduced, because the audit did not demonstrate a need for any of them.

Companion documents: [backend-audit.md](backend-audit.md) (what was found/fixed), [data-model.md](data-model.md) (entities and constraints).

---

## 1. Module boundaries

| Module | Owns | Entry points | Depends on |
| :--- | :--- | :--- | :--- |
| **Identity & tenancy** | `users`, `organizations`, `memberships`, `sessions` | `middleware/auth.ts`, `middleware/tenant.ts`, `services/auth.service.ts` | — |
| **Business registry** | profiles, facts, canonical context | `routes/bi.routes.ts`, `engine/canonical-context.service.ts` | Identity |
| **Integrations** | `integrations`, `products`, `product_variants`, `commerce_orders`, `webhook_events` | `routes/commerce.routes.ts`, `routes/integration.routes.ts`, `routes/webhook.routes.ts`, `services/shopify*.ts`, `adapters/commerce/*` | Identity, Entitlements, Evidence |
| **Evidence ledger** | `evidence_records` | `engine/evidence-ledger.service.ts` | Identity |
| **Intelligence** | `intelligence_traces`, `intelligence_task_results`, `opportunities`, `action_plans` | `routes/intelligence.routes.ts`, `engine/*` | Registry, Evidence, Entitlements |
| **Governed actions** | `opportunity_actions`, `outcome_evaluations` | `engine/governed-execution.service.ts`, `engine/action-executors.ts` | Intelligence, Evidence, Telemetry |
| **Campaign planning** | `campaigns`, `campaign_plan_versions` | `routes/campaign.routes.ts` (`/from-text`, `PUT /:id`), `services/campaign-planning.service.ts` | Identity, Registry |
| **Billing** | `billing_orders`, `payment_transactions`, `gateway_refunds`, `subscriptions`, `pricing_*`, `affiliate_referrals` | `routes/billing.routes.ts`, `routes/monetization.routes.ts`, `routes/webhook.routes.ts` (`/razorpay`), `services/billing.service.ts`, `services/monetization.service.ts`, `services/razorpay-webhook.service.ts`, `adapters/billing/razorpay-webhook.verifier.ts` | Identity, Entitlements |
| **Entitlements (cross-cutting)** | none (read-only) | `services/entitlements.service.ts` | Billing, Privacy |
| **Privacy & lifecycle** | `consent_records`, `data_subject_requests` (+ full export/erasure across campaigns, `campaign_plan_versions`, evidence, intelligence, mirrored orders; see §9) | `routes/privacy.routes.ts`, `services/privacy.service.ts`, `docs/privacy-retention.md` | Identity |
| **Observability** | `audit_logs`, `platform_events` | `services/audit.service.ts`, `services/telemetry.service.ts`, `middleware/correlation.ts` | Identity |
| **Jobs** | `background_jobs` | `services/queue.service.ts` | Identity |

**Dependency rules actually followed**
- Routes never touch SQL directly for business logic except narrow reads; services own invariants.
- Provider-specific code lives in `adapters/` behind a stable interface (`ShopifyAdminClient`, `AIProviderAdapter`, `PublishingAdapter`).
- Deterministic business rules (pricing, campaign transitions, ranking, entitlement evaluation) are plain functions with no AI involvement; specialist output is data, never authority.

---

## 2. Request lifecycle

```
HTTP
 ├─ correlationMiddleware        assigns/propagates X-Correlation-Id, structured access log
 ├─ express.json({verify})       captures req.rawBody (needed for HMAC)
 ├─ route
 │   ├─ authenticate()           Firebase RS256 **or** native HS256 + sessions row
 │   ├─ enforceTenantBoundary()  active membership for the named org (never trusts roles from client)
 │   ├─ requireRole([...])       where the operation is administrative
 │   ├─ requireOperationalAccess(feature)   payment + consent gate (see §3)
 │   ├─ validate({body,query})   Zod
 │   └─ service → SQLite (transaction) → provider
 ├─ auditService.log()           consequential operations
 └─ errorHandler                 { success:false, error:{ code, message, details, correlationId } }
```

Public, unauthenticated endpoints are exactly four: `GET /api/health`, `POST /api/auth/*` (register/login/early-access), `POST /api/webhooks/shopify` and `POST /api/webhooks/razorpay` — the webhooks authenticated by HMAC instead of a session.

---

## 3. The operational gate (payment + consent)

`services/entitlements.service.ts` is the single authority for "may we process this business's data?".

`evaluate(orgId, feature)` returns `allowed` only when **all three** hold:

1. **Payment verified** — a `payment_transactions` row with `status='verified'` exists; test-mode payments are rejected when `NODE_ENV=production`.
2. **Subscription current** — a `subscriptions` row is `active`/`trialing` and `current_period_end` is in the future. A provisional descriptor is never enough.
3. **Consent granted** — for every purpose the feature requires, the **latest** consent record is granted and not withdrawn:

| Feature | Required consent |
| :--- | :--- |
| `intelligence_run` | `ai_strategy_generation`, `marketing_planning` |
| `integration_connect` | `commerce_integration` |
| `integration_sync` | `commerce_integration` |
| `product_import` | `commerce_integration` |
| `storefront_audit` | `marketing_planning` |

Failure returns **402** (`PAYMENT_REQUIRED` / `SUBSCRIPTION_INACTIVE`) or **403** (`CONSENT_REQUIRED`) with machine-readable `details.blockers`. There is no permissive fallback and no "dev bypass" flag.

Payment does **not** imply consent: an organization can be paid and still blocked until it grants the purpose.

---

## 4. Shopify webhook pipeline

```
Shopify
  │  POST /api/webhooks/shopify   (raw body)
  ▼
receive()                                   [synchronous, <5s]
  1. signing secret present?      no → 503 verification_unavailable   (fail CLOSED)
  2. HMAC-SHA256(rawBody) base64 == header?  no → record rejected, 401
  3. topic + X-Shopify-Shop-Domain present/valid?  no → 400
  4. org = integrations WHERE store_domain = header AND status='active'
        none → record rejected (org NULL), 200 ignored_unknown_shop
  5. INSERT webhook_events (UNIQUE provider+event_id)
        conflict → 200 duplicate
  6. enqueue background job 'shopify_webhook'
        enqueue fails → process inline as fallback
  7. 200 { status: 'accepted', webhookEventId }
  ▼
processEvent()                              [durable worker]
  8. already processed/ignored?  → skip
  9. operational gate (integration_sync) → ignored + reason (never applied)
 10. status=processing, attempts+1
 11. topic dispatcher:
        products/create|update   upsert product + variants, skip if provider_updated_at older
        products/delete          mark discontinued (records not_found honestly)
        inventory_levels/update  map inventory_item_id → variant → recompute product totals
        orders/*                 upsert commerce_orders (no PII), skip if stale
 12. evidence_records entry (source='shopify_webhook', freshness 24–72h)
 13. if price/availability/title changed → one new canonical context version
 14. status=processed, integration.last_webhook_at / verification_status
 15. on error → status=failed + last_error, job retries with exponential backoff
```

**Guarantees**
- Acknowledgement means **receipt recorded**, never "applied". Operator-visible status is separate (`GET /api/integrations/shopify/sync-status`).
- Tenant association comes from the verified shop domain → stored integration. A caller-supplied `X-Organization-Id` is ignored (test-covered).
- Deduplication is by provider delivery id; reprocessing is idempotent.
- Out-of-order deliveries are skipped rather than applied.
- A signature failure is never a partial success.

---

## 5. Razorpay gateway webhook pipeline

```
Razorpay
  │  POST /api/webhooks/razorpay   (raw body)
  ▼
receive()                                   [synchronous]
  1. RAZORPAY_WEBHOOK_SECRET present?  no → 503 verification_unavailable (fail CLOSED)
  2. HMAC-SHA256(rawBody) hex == X-Razorpay-Signature?  no → record rejected, 401
  3. body parses as JSON with an `event` name?  no → 400
  4. event supported?  no → record ignored, 200 ignored_unsupported
  5. associate org via verified gateway ids only:
        payment.*  → payload.payment.entity.order_id → billing_orders.gateway_order_id
        refund.*   → payload.refund.entity.payment_id → payment_transactions.gateway_payment_id
        subscription.* → subscriptions.gateway_subscription_id, else embedded payment order_id
        none → record rejected (org NULL), 200 ignored_unassociated
  6. INSERT webhook_events (UNIQUE provider+event_id, keyed by X-Razorpay-Event-Id)
        conflict → 200 duplicate
  7. enqueue background job 'razorpay_webhook'
        enqueue fails → process inline as fallback
  8. 200 { status: 'accepted', webhookEventId }
  ▼
processEvent()                              [durable worker]
  9. already processed/ignored?  → skip
 10. status=processing, attempts+1  (no entitlement gate: the webhook *is* the payment source)
 11. event dispatcher (all inside one transaction; mismatch/cross-org → throw, no partial writes):
        payment.captured / order.paid
            same payment id seen → idempotent no-op
            order unknown → ignored (real money, never fabricated into a local order)
            amount/currency mismatch → failed (order stays pending, nothing granted)
            pending/failed order → completed + verified txn + activate/extend subscription
              (extension starts from max(now, existing period end): never shortens paid time;
               a stale delivery never reactivates a cancelled subscription)
            completed order + new payment id → txn recorded, no second extension
        payment.failed            failure recorded (txn status failed); pending order → failed; never grants
        payment.authorized        recorded only — authorization is not capture
        refund.created|failed     ledger row pending|failed; no money-state change
        refund.processed          ledger row → processed exactly once; cumulative refunded_amount updated;
                                  full refund → txn refunded + subscription cancelled;
                                  partial → access unchanged
        subscription.* (linked only; unlinked → ignored, never fabricated)
            authenticated|activated|resumed → active (stale → skipped)
            charged → renewal extends period (stale → skipped)
            pending → recorded dunning, access continues for the paid period
            halted → past_due (gate blocks) | paused|completed|updated → recorded, no state change
            cancelled → cancelled (period clamped to now only when ended_at is set)
 12. status=processed (+ telemetry webhook.processed, audit entry); on error → failed + last_error, job retries
```

**Guarantees**
- Acknowledgement means **receipt recorded**, never "money applied". A failed renewal, an unmatched order, and an unlinked subscription all leave entitlements exactly as they were.
- Tenant association uses only server-side gateway identifiers. A caller-supplied `X-Organization-Id` is ignored (test-covered, including a forged cross-tenant payload).
- Deduplication is by `X-Razorpay-Event-Id`; reprocessing is idempotent (refund ledger transitions `pending → processed` exactly once; duplicate captures are no-ops).
- Out-of-order deliveries are ordered by gateway timestamps where they exist (event `created_at` vs `subscriptions.updated_at`); stale charges cannot resurrect cancelled subscriptions and delayed renewals cannot shorten paid periods.
- A signature failure is never a partial success; a missing secret is a 503, never a bypass.

---

## 6. Governed action lifecycle

```
proposed ──validate──▶ awaiting_approval ──authorize(owner)──▶ authorized
   │                         │                                    │
   │ no executor registered  │ reject                             │ execute (registered executor)
   ▼                         ▼                                    ▼
 422 UNSUPPORTED_ACTION   failed + resolution=                executing
                          rejected_by_owner                       │
                                                                  ├─ read-back verified → verified
                                                                  ├─ read-back mismatch → failed + verification_failed
                                                                  └─ error → failed + execution_error
```

- Authorization binds to the exact action: the audit entry records a payload fingerprint, so a materially different action cannot ride an earlier approval.
- **No executor means no execution.** `action.executors` is a registry; only `product.price_update`, `product.availability_update`, `product.description_update` are registered, each performing the write and then re-reading the row.
- Verification is evidence: an `evidence_records` entry is written with the observed value, and `verification_method='database_read_back'`.
- External actions (pushing copy to Shopify/Meta) are **not** registered, so they cannot be proposed into a false success.

---

## 6. Natural-language campaign pipeline

```
text (typed or corrected voice transcript)
  │  POST /api/campaigns/from-text   (auth + tenant + Zod; no payment gate: local drafting)
  ▼
parseIntent()                               [deterministic: keywords, regex, token overlap]
  objective kind · channels (supported vs unsupported) · budget (symmetric
  context window; bare numbers ignored) · duration · occasion · publish/revision
  signals · product matches against in-stock catalogue
  ▼
loadContext()                               [profile + products + facts + integrations]
  ▼
buildPlan() → CampaignPlanSchema.parse()   [unknowns become assumptions/questions]
  essentials missing? → 200 needs_clarification (nothing persisted)
  ▼
runTransaction: campaigns row (draft, source, client_request_id) + plan version 1
  duplicate clientRequestId? → return original draft (deduplicated: true)
  ▼
owner review → approve (owner/admin; binds approved_plan_version) → schedule
  (binding must be current) → publish (integration + consent + entitlement gates)
revision → new plan version; approved → draft (approval invalidated, audited)
publish demanded in text → draft + publish note; never auto-published
```

**Guarantees**
- One shared pipeline: typed input and voice transcripts are indistinguishable downstream. Voice transcription itself reports `provider`/`verified`/nullable `confidence`; the mock returns a labeled sample, never a confident transcript.
- Raw audio needs granted `voice_processing` consent, is validated (non-empty, audio MIME, ≤15 MB), and is never retained.
- No fabrication: "best-selling" without sales data, unnamed audiences, missing budgets/dates all surface as assumptions or questions with the evidence refs that *were* used.
- Approval binds to a plan version; a material edit after approval returns the campaign to draft and clears the binding, so scheduling requires re-approval of the current plan.

---

## 7. Telemetry and observability

Two independent streams, deliberately not merged:

| Stream | Table | Purpose | Retention posture |
| :--- | :--- | :--- | :--- |
| Business evidence | `evidence_records` | Claims, provenance, freshness | Long-lived, linked to decisions |
| Operational telemetry | `platform_events` | Performance, lifecycle, cost | Short-lived, no business payload |
| Audit trail | `audit_logs` | Who did what to which entity | Legal/operational audit |

`telemetryService` records `intelligence_run.started|completed|failed`, `approval.requested|approved|rejected|cancelled`, `action.executed|verified|failed`, `integration_sync.*`, `webhook.*`.
Correlation IDs flow from the client header → route → engine → action events, so a UI action can be traced end-to-end.

**Distinctions enforced:** approve ≠ authorize ≠ execute ≠ verify. The summary reports `approvals.{requested,approved,rejected,cancelled}` separately from `{executed,verified,failed}`.

**Privacy posture:** metadata keys matching prompt/token/secret/password/credential/authorization/email/customer/address/phone/name are dropped, objects are rejected, strings are truncated to 200 chars, at most 20 keys are kept. Writes are best-effort and never break a request.

**No fabricated metrics:** `aiCost.available` is `false` with an explicit reason when the active provider reports no usage; `estimatedCostMinorUnits` is `null` rather than guessed. Latency percentiles are computed only from rows that actually recorded a duration.

---

## 7. Reliability primitives

- **Transactions** — related state changes (payment verification → transaction → subscription) are atomic.
- **Idempotency** — `background_jobs` claims are transactional with stale-lock recovery; `publishing_jobs.idempotency_key`, `opportunity_actions.idempotency_key`, `webhook_events(provider,event_id)`, `payment_transactions.gateway_payment_id`, `gateway_refunds.gateway_refund_id`, `subscriptions.gateway_subscription_id` and `platform_events.dedupe_key` are all UNIQUE.
- **Retries** — queue backoff `2^attempts × 15s`; `maxAttempts` per job type (webhooks: 5).
- **Immutable migrations** — checksummed; a modified applied migration is a hard error, not a silent re-run.

**Not present (deliberately):** no external broker, no in-memory-critical path. The in-memory components are the process-local worker poller (safe: claiming is transactional in SQLite) and the auth fixed-window rate buckets (documented limitation: per-process only — a multi-replica deployment needs a shared store for global enforcement).

---

## 8. Configuration

All configuration is validated by Zod in `server/src/config.ts`. `.env.example` is the sanitized template.

| Variable | Purpose | Behaviour when missing |
| :--- | :--- | :--- |
| `DATABASE_PATH` | SQLite file | defaults to `./data/talos.db` |
| `JWT_SECRET` | native session signing | dev default (must be overridden in production) |
| `FIREBASE_PROJECT_ID` / `_CLIENT_EMAIL` / `_PRIVATE_KEY` | Firebase Admin | Firebase tokens get **503**, never a bypass |
| `SHOPIFY_API_KEY` / `_API_SECRET` | app credentials | Shopify connect/sync unavailable |
| `SHOPIFY_WEBHOOK_SECRET` | webhook HMAC (falls back to `SHOPIFY_API_SECRET`) | **503 fail closed** |
| `SHOPIFY_API_VERSION` | GraphQL version | `2026-10` |
| `INTEGRATION_ENCRYPTION_KEY` | AES-256-GCM for provider tokens | **production refuses credential writes**; dev uses a `plain:` prefix |
| `RAZORPAY_*` / `STRIPE_*` | gateway + webhook signing | checkout falls back to `manual_test` outside production; verification refuses live mode; missing `RAZORPAY_WEBHOOK_SECRET` makes `/api/webhooks/razorpay` return **503 fail closed** |
| `AI_PROVIDER` / `AI_API_KEY` | intelligence provider | deterministic mock adapter |
| `SESSION_MAX_AGE_DAYS` | absolute session lifetime | `7` |
| `AUTH_LOGIN_WINDOW_MS` / `_IP_MAX` / `_ACCOUNT_MAX` | login throttle (IP + per-account buckets) | `900000` / `20` / `10` |
| `AUTH_REGISTER_WINDOW_MS` / `_IP_MAX` | registration throttle | `3600000` / `10` |
| `ENABLE_SIMULATED_PUBLISHING` | publishing adapter | **false** by default |

Secrets are never logged, never returned by an endpoint, and never stored in `platform_events`.

---

## 9. Local development

```bash
cp .env.example .env            # fill only what you need; everything degrades explicitly
npm install
npm run server                  # API on :4000 (runs migrations on boot)
npm run dev                     # Vite on :3000, proxies /api → :4000
npm test                        # Vitest + Supertest (isolated DB)
cd server && npx tsc --noEmit   # server typecheck
npm run build                   # frontend production build
```

**Test isolation:** `vite.config.ts` sets `DATABASE_PATH=./data/talos.test.db` and `server/tests/global-setup.ts` deletes it before each run. Tests never touch `data/talos.db`.

**Migrations:** applied automatically on boot and in tests. To add one, create `NNN_name.sql`; never edit an applied migration (checksums are enforced). If you must reconcile a local dev database you broke, do it with an additive script (see `scratch/reconcile-006.sql`) and re-sync the recorded checksum — do not reset the database.

**Troubleshooting**
| Symptom | Cause |
| :--- | :--- |
| `Checksum mismatch for migration` | an applied migration file was edited; add a new migration instead |
| `FIREBASE_AUTH_UNAVAILABLE` (503) | Firebase Admin credentials missing while sending a Firebase token; use the native session flow locally |
| `SHOPIFY_NOT_CONFIGURED` / `SHOPIFY_AUTH_FAILED` | no integration, or the credential failed verification against Shopify |
| 402 `PAYMENT_REQUIRED` | the organization has no verified payment — complete checkout + verify-payment |
| 403 `CONSENT_REQUIRED` | grant the purpose at `POST /api/privacy/consent` |

---

## 10. Verification status

| Area | Status |
| :--- | :--- |
| Auth (native JWT, revocation, tenancy isolation) | **Verified** by tests |
| Auth (Firebase Admin path) | **Implemented, unverified** — no service account |
| Operational gate | **Verified** by tests |
| Governed execution + read-back verification | **Verified** by tests |
| Shopify webhook pipeline (signature, dedupe, order, idempotency, staleness) | **Verified** with fixtures; real Shopify deliveries unverified |
| Shopify catalogue read | **Implemented, unverified** — no store/token |
| Billing sandbox verification | **Verified** by tests |
| Razorpay webhook lifecycle (signature, dedupe, refunds, renewals, cancellations, ordering, tenancy) | **Verified** with signed fixtures (27 tests); real Razorpay deliveries unverified |
| NL campaign planning (draft/version/revise/idempotency/approval binding/roles) | **Verified** by tests (15 cases); no AI provider needed (deterministic) |
| Voice transcription honesty (consent, limits, provider reporting, no retention) | **Verified** by tests; real speech provider unverified (mock returns labeled samples only) |
| Live gateway payment | **Blocked** — no credentials; mocked tests do not prove live integration |
| Telemetry | **Verified** by tests |
| Privacy export/erasure | **Verified** by tests (export covers campaigns, plan versions, evidence, intelligence, mirrored orders; erasure is sole/shared-member aware, idempotent) — see audit §15, `docs/privacy-retention.md` |

---

## 11. Authentication hardening

- `POST /api/auth/login` carries two fixed-window limiters: per-IP (`login_ip`) and per-account (`login_acct`, keyed by SHA-256 of the normalized email so usernames can't be rotated to bypass). Account buckets throttle but never lock (separate threshold), so a distributed attack can't deny service to a legitimate account.
- `POST /api/auth/register` carries a per-IP limiter. Both return 429 `RATE_LIMIT_EXCEEDED` with `Retry-After`/`retryAfterSeconds`; both success and failure look identical for unknown vs known accounts (`INVALID_CREDENTIALS`), so enumeration is impossible.
- Native sessions: `expires_at` checked on every request; `SESSION_MAX_AGE_DAYS` caps lifetime at issuance; expired rows pruned on login/register; `POST /api/auth/rotate` atomically swaps the presenting session for a fresh token (previous revoked). Logout deletes the session row. Firebase `fb_*` sessions can't rotate (`ROTATION_NOT_SUPPORTED`).

## 12. Privacy export/erasure

- `GET /api/privacy/dsr/export` returns the caller's user row (no `password_hash`), memberships, consents, DSRs, profile + facts, campaigns + `campaign_plan_versions`, strategies, evidence, intelligence traces + task results, opportunities + actions, org-scoped `commerce_orders` mirrors, billing metadata (no `gateway_signature`), redacted integrations, own audit logs — plus `metadata` (truncation flags, omitted categories, retention exceptions). 500 rows/collection cap.
- `POST /api/privacy/dsr/:id/erase` (subject or owner/admin only): anonymizes the user, revokes sessions, withdraws consents, deletes user corrections; when the subject is the last active member it also deletes org operational data in one transaction; otherwise shared data is retained and reported. Financial/audit/security rows are always retained minimized. Firestore handled best-effort (`deleteTenantData`); failure enqueues a retryable `privacy_external_erasure` job and leaves the DSR `in_review`. Retries are idempotent. Full schedule: `docs/privacy-retention.md`.

## 13. Deliberate non-goals in this pass

- No PostgreSQL migration: SQLite with FKs, WAL and transactions meets current load; nothing in the audit justified the move.
- No message broker: the SQLite-backed queue with transactional claiming is sufficient and keeps local development simple.
- No outbound Shopify writes, no Meta/GA4 connectors: adding connectors without verified credentials would only produce more "unavailable" states.
- No live gateway traffic: the webhook lifecycle is fully implemented and fixture-tested, but no real Razorpay delivery has ever been received, so production signing, dashboard configuration, and live money movement remain unverified.
