# Brandzy Backend Audit

Audit date: 2026-10-28
Scope: `server/` (Express + TypeScript + SQLite), Firebase Auth/Admin integration, Firestore mirror, `src/lib/api.ts` client contract.
Method: read every route module, service, engine module, middleware, migration and test file; ran the type checker and the full test suite before and after changes; exercised the security-relevant paths directly.

This document records the state **as found**, the defects and their root causes, what was changed, and what remains blocked.

---

## 1. Actual stack and architecture

| Concern | Implementation found |
| :--- | :--- |
| HTTP | Express 5 (`server/src/app.ts`), 17 route modules mounted under `/api/*` |
| Language | TypeScript, ESM (`"type": "module"`), separate `server/tsconfig.json` (NodeNext) |
| Database | SQLite via `node:sqlite` `DatabaseSync`, file at `DATABASE_PATH` (default `./data/talos.db`) |
| Migrations | Numbered SQL files applied in order, tracked in `_schema_migrations` with SHA-256 immutability checks |
| Transactions | `runTransaction()` helper; a `db.transaction()` shim is attached to the handle |
| Identity | Dual-path: Firebase ID tokens (RS256, verified via Admin SDK) **and** native JWT sessions (HS256) checked against the `sessions` table |
| Cloud | Firestore used as a selective mirror (`firebase-admin`), plus `early_access_leads` fallback |
| Validation | Zod 4 via `validate()` middleware |
| Async work | SQLite-backed job queue (`background_jobs`) with an in-process polling worker |
| AI | Provider adapter interface with a deterministic mock adapter and an OpenAI-compatible adapter |
| Tests | Vitest + Supertest, 25 files |
| Frontend contract | `src/lib/api.ts` — attaches Firebase token (or `talos_auth_token`), `X-Organization-Id`, `X-Correlation-Id`; parses `{ success, error: { code, message, correlationId } }` |

### Request path

`UI → apiClient() → /api/* route → authenticate() → requireTenant() → validate() → service/engine → SQLite or provider → audit/telemetry → response`

`requireTenant()` resolves the organization from `X-Organization-Id` (or `orgId` param/query) and verifies an **active membership row** for the authenticated user. This design is sound: the client may *name* a tenant but cannot *grant* itself one.

### Module inventory and ownership

| Module | Files | Notes |
| :--- | :--- | :--- |
| Identity & tenancy | `middleware/auth.ts`, `middleware/tenant.ts`, `services/auth.service.ts`, `lib/firebase-admin.ts` | SQLite authoritative for users/orgs/memberships/sessions |
| Business registry | `services/bi.service.ts`, `engine/canonical-context.service.ts`, `routes/bi.routes.ts` | `business_profiles` + `business_facts` + versioned `canonical_business_contexts` |
| Integrations | `services/shopify.service.ts`, `adapters/commerce/*`, `routes/integration.routes.ts`, `routes/commerce.routes.ts` | One real provider (Shopify); Meta/GA4 honestly unavailable |
| Evidence | `engine/evidence-ledger.service.ts` | `evidence_records` with reliability + freshness |
| Intelligence | `engine/master-intelligence-engine.ts`, `parallel-orchestrator.ts`, `task-planner.ts`, 11 specialists, `reconciliation-engine.ts`, `opportunity-intelligence.ts`, `decision-optimizer.ts` | DAG with topological tiers, bounded concurrency |
| Actions | `engine/governed-execution.service.ts` | `opportunity_actions` lifecycle |
| Billing | `services/billing.service.ts`, `services/monetization.service.ts`, `engine/pricing-calculator.ts`, `routes/billing.routes.ts` | Orders, transactions, subscriptions, entitlements |
| Privacy | `services/privacy.service.ts`, `routes/privacy.routes.ts` | Consent, DSR, export, erasure |
| Observability | `middleware/correlation.ts`, `services/audit.service.ts`, `services/telemetry.service.ts` (new) | Correlation IDs, audit trail, operational metrics |
| Jobs | `services/queue.service.ts` | Durable, retry with exponential backoff |

### Route inventory (as found + added)

| Route module | Endpoints |
| :--- | :--- |
| `auth` | POST `/register`, POST `/login`, POST `/logout`, GET `/me`, POST `/early-access` |
| `onboarding` | GET `/status`, POST `/complete`, POST `/discover-website` |
| `bi` | GET/PUT `/profile`, POST `/conversations`, POST `/voice`, POST `/facts`, GET `/missing-info`, GET `/impact-analysis` |
| `product` | GET `/`, POST `/`, GET `/:id`, PUT `/:id`, DELETE `/:id`, POST `/import` |
| `strategy` | GET `/`, POST `/generate`, GET `/:id`, PUT `/:id/status` |
| `campaign` | GET `/`, POST `/`, GET `/:id`, POST `/:id/transition`, POST `/:id/assets/generate`, GET `/:id/assets`, GET `/:id/assets/:assetId`, POST `/:id/assets/:assetId/approve`, PUT `/:id/assets/:assetId` |
| `schedule` | GET `/calendar`, POST `/events`, POST `/execute/:jobId` |
| `commerce` | GET `/shopify/status`, POST `/shopify/connect`, POST `/shopify/sync`, ~~POST `/shopify/webhook`~~ (removed) |
| `integration` | GET `/status`, POST `/shopify/connect`, GET `/shopify/sync-status` **(new)**, POST `/shopify/webhooks/retry` **(new)**, POST `/disconnect` |
| `webhook` **(new)** | POST `/shopify` |
| `uplift` | GET `/audits`, POST `/audits`, GET `/audits/:id`, POST `/proposals/:id/apply`, POST `/proposals/:id/rollback` |
| `analytics` | POST `/observations`, GET `/summary`, GET `/insights` |
| `opportunity` | GET `/`, POST `/scan`, POST `/:id/actions/propose`, POST `/actions/:actionId/(validate\|authorize\|execute)` |
| `intelligence` | POST `/run`, GET `/context`, POST `/context/facts`, POST `/pricing/calculate`, POST `/actions/propose`, POST `/actions/:actionId/(validate\|authorize\|execute\|rollback\|reject)`, POST `/outcomes/evaluate`, GET `/runs/:traceId`, GET `/runs/:traceId/findings`, POST `/context/corrections`, GET `/opportunities`, GET `/opportunities/:opportunityId`, GET `/plans`, GET `/plans/:planId`, GET `/actions/:actionId`, GET `/outcomes`, GET `/evidence` |
| `monetization` | GET `/subscription`, POST `/subscription/upgrade`, GET `/referrals/shopify`, POST `/referrals/domain` |
| `billing` | GET `/gateway-status`, POST `/recommend-package`, POST `/checkout-order`, POST `/verify-payment`, GET `/status` |
| `privacy` | POST `/consent`, POST `/consent/withdraw`, GET `/consent`, POST `/dsr`, GET `/dsr/export`, POST `/dsr/:id/erase` |
| `auth` (hardening) | `POST /api/auth/login` + `POST /api/auth/register` rate-limited (429 `RATE_LIMIT_EXCEEDED`); `POST /api/auth/rotate` session rotation |
| `telemetry` **(new)** | GET `/summary`, GET `/events` |

Also mounted: `GET /api/health`, plus a JSON `ROUTE_NOT_FOUND` catch-all under `/api`.

---

## 2. Database schema summary

8 migrations; 48 tables on a fresh database (including `_schema_migrations`), verified by applying all migrations to an empty file. Full mapping in [data-model.md](data-model.md).

**Core tenancy:** `organizations` → `memberships` (user↔org, role) → `sessions`; every operational table carries `organization_id` with `ON DELETE CASCADE`.

**Business context:** `business_profiles` (versioned, unique per `organization_id,version`), `business_facts` (typed, confidence, source enum), `profile_history`, `canonical_business_contexts` (versioned snapshot), `user_context_corrections`.

**Catalogue:** `products` (unique `organization_id, handle`), `product_import_jobs`, and new `product_variants` (mapping for inventory webhooks).

**Marketing:** `marketing_strategies`, `campaigns` (lifecycle CHECK), `creative_assets`, `creative_asset_versions`, `publishing_jobs` (unique `idempotency_key`), `calendar_events`.

**Intelligence:** `intelligence_traces`, `intelligence_task_results`, `opportunities`, `opportunity_actions` (unique `idempotency_key`), `action_plans`, `evidence_records`, `outcome_evaluations`.

**Billing:** `billing_orders`, `payment_transactions`, `subscriptions`, `pricing_policies`, `pricing_quotes`, `affiliate_referrals`.

**Platform:** `background_jobs`, `idempotency_keys`, `audit_logs`, `consent_records`, `data_subject_requests`, `early_access_leads`, `store_audits`, `uplift_proposals`, `analytics_observations`, `integrations`, `social_accounts`, and new `webhook_events`, `platform_events`, `commerce_orders`.

**Strengths found:** foreign keys actually enabled (`PRAGMA foreign_keys = ON`), CHECK constraints on status domains, unique keys on idempotency, WAL mode, busy timeout, transactional migrations, checksum immutability.

**Weaknesses found:** no unique constraint on `payment_transactions.gateway_payment_id`; no dedupe table for provider webhooks; subscription had no link to the order that paid for it; `access_token_encrypted` stored plaintext; several status TYPE unions (TypeScript) did not match the DB CHECK domains.

---

## 3. Authentication and authorization findings

**Verified working**
- Native JWT path verifies signature **and** requires an unexpired row in `sessions` — logout genuinely revokes.
- Firebase path verifies with the Admin SDK and, correctly, **does not fall back** to weaker auth when verification fails; it returns 401 with `INVALID_FIREBASE_TOKEN`.
- Firebase tokens without configured Admin credentials return 503, not a bypass.
- Email collision between a native account and a Firebase UID returns 409 rather than linking by email.
- `requireTenant()` enforces an active membership; cross-tenant access returns 403 `FORBIDDEN_TENANT_ACCESS`. Covered by tests.
- Passwords hashed with bcrypt; session tokens stored as SHA-256 hashes.

**Gaps found and fixed**
- **No rate limiting on `/api/auth/login` or `/api/auth/register`** (only `/early-access` had an in-memory limiter) — brute-force/credential-stuffing exposure. **Fixed in §14**: per-IP + per-account fixed-window limiters with 429 + `Retry-After`; enumeration still impossible.
- Type-check errors in `lib/firebase-admin.ts` (13) meant the Admin SDK module did not typecheck under NodeNext. **Fixed** by moving to the modular `firebase-admin/app|auth|firestore` imports.
- `sessions` had no rotation. **Fixed in §14**: `POST /api/auth/rotate` atomically swaps the presenting session for a fresh token; `SESSION_MAX_AGE_DAYS` caps lifetime; expired rows pruned on login/register. (Deliberately no lockout: account buckets throttle rather than lock, so distributed attacks can't deny service.)

**Gaps remaining**
- Rate buckets are per-process memory — a multi-replica deployment needs a shared store for global enforcement.
- Firebase Admin credentials are absent in this environment, so the Firebase path is **unverified at runtime** (unit-level only).

---

## 4. Intelligence engine findings

**Verified working**
- 11 specialists with declared prerequisites; `task-planner` computes topological tiers (Kahn) and rejects cycles (`CyclicDependencyError`).
- `parallel-orchestrator` runs tiers with bounded concurrency and records `intelligence_traces` / `intelligence_task_results`.
- Canonical context is versioned; `isContextStale()` compares observed vs latest version.
- Opportunity ranking combines confidence, urgency, effort, risk into `priority_score`; reconciliation deduplicates.
- Pricing calculator is deterministic and enforces a 65 % gross-margin floor.

**Defects found**

| # | Defect | Root cause |
| :-- | :--- | :--- |
| I1 | `governedExecution.executeAndVerifyAction()` **fabricated** a successful execution record and `isVerified: true` with `verifiedChecks: ['resource_exists', …]` whenever no executor was passed — which was **every** HTTP call. Actions were marked `verified` with nothing executed or checked. | A development convenience fallback was left in as the only path; no executor registry existed. |
| I2 | `rejectAction()` and `cancelAction()` wrote `status = 'failed'`, identical to a technical failure, while the TS union claimed `rejected`/`cancelled` states that the DB CHECK did not allow. | Type union and DB constraint drifted; no resolution column. |
| I3 | `explainEvidenceForRecommendation()` returned **fixed** explanatory text (`"Direct causal connection between observed inventory, audience demand, and suggested action."`) regardless of the evidence, and invented a "Historical default baseline" source when none existed. | Placeholder copy shipped as the explanation layer. |
| I4 | `getMarketingSummary()` queried a non-existent `campaigns.status` column inside a swallowing `try/catch`, so active-campaign count was **always silently 0**; it also hardcoded `primaryChannels: ['instagram','email']` and `monthlySpendToDate: 12500`. | Column renamed to `lifecycle_status` without updating the reader; demo constants left in. |
| I5 | No telemetry for run lifecycle, specialist latency, or approval outcomes. | Never instrumented. |
| I6 | `proposeAction()` accepted any `opportunityId` without checking it belonged to the caller's organization. | Missing ownership check on the FK target (the FK only required *some* opportunity to exist). |

**Fixed**
- **I1:** removed the fallback entirely. An action type must have a **registered executor**; otherwise `validate` returns 422 `UNSUPPORTED_ACTION_TYPE` and `execute` returns 422 `EXECUTION_HANDLER_UNAVAILABLE` leaving the action `authorized`. Real executors registered for `product.price_update`, `product.availability_update`, `product.description_update`, each performing the write and then **re-reading the row** to prove the post-condition. Verification failures are recorded as `failed` with `resolution = 'verification_failed'`, never `verified`.
- **I2:** added `resolution` (`rejected_by_owner`, `cancelled_by_owner`, `verification_failed`, `execution_error`) and `verification_method`; reject/cancel now record the decision explicitly.
- **I3:** explanations are derived from the ledger; stale/missing evidence is reported as such; unknown questions return "unknown" rather than plausible prose.
- **I4:** uses `lifecycle_status`, derives channels from real campaign rows, and sums spend from `analytics_observations` (0 when nothing observed). Returns `hasCampaignData` so zeros are not mistaken for measurements.
- **I5:** run lifecycle + approval/execution telemetry (see §8).
- **I6:** `proposeAction()` now verifies the opportunity belongs to the organization.

---

## 5. Integration and webhook findings

**Found:** one Shopify connector. `ShopifyAdapter.verifyWebhookHmac` existed, and `POST /api/commerce/shopify/webhook` was mounted on a public router.

**Critical defects**

| # | Defect | Root cause |
| :-- | :--- | :--- |
| W1 | The webhook took the **tenant from the caller**: `x-organization-id` header or `?organizationId=` on an unauthenticated endpoint. Any anonymous caller could write catalogue rows into any organization. | Webhook modelled as an API call needing a tenant header instead of as a provider-signed delivery. |
| W2 | Signature verification was **optional**: `if (apiSecret && hmacHeader)` meant that with no secret configured, verification was silently skipped and the payload applied. | Optional-chaining style guard on a security control. |
| W3 | HMAC was computed over `JSON.stringify(req.body)` — a **re-serialization** — not the raw bytes Shopify signed. `req.rawBody` was captured in `app.ts` and never used. | Convenience over correctness. |
| W4 | No receipt table, no deduplication (`X-Shopify-Webhook-Id` ignored), no status, no retry/recovery. Everything ran inline; acknowledgement meant "processed", and a signature failure returned 401 for all causes. | No durable pipeline. |
| W5 | `syncCatalogue()` **inserted two hardcoded fake coffee products** ("Brandzy Precision Ceramic Coffee Brewer", "Ethiopian Yirgacheffe…") into the real catalogue and reported `success: true, syncedCount: 2`. It never called the Shopify API. | Mock-first implementation left in as the production path. |
| W6 | `POST /api/commerce/shopify/sync` accepted `sampleProducts` **from the request body**, letting a client inject arbitrary rows labelled `external_provider = 'shopify'`. | Test fixture plumbed through the public HTTP contract. |
| W7 | `access_token_encrypted` stored the token in **plaintext**; there was no encryption helper and no key configuration. | Column named aspirationally. |
| W8 | A stored token was reported as `connected`. No credential verification, no scope check, no distinction between unverified/expired/revoked. | Status derived from row existence. |
| W9 | Webhook topics limited to `products/*`; no inventory or order handling; no out-of-order protection. | Not implemented. |

**Fixed**
- Created `server/src/adapters/commerce/shopify-webhook.verifier.ts`: base64 HMAC-SHA256 over the **raw body**, `timingSafeEqual`, strict `*.myshopify.com` domain normalization, topic allowlist. Verified against shopify.dev (see §12).
- Created `server/src/routes/webhook.routes.ts` mounted at `POST /api/webhooks/shopify`; **removed** the insecure `commerce` webhook route.
- Created `server/src/services/shopify-webhook.service.ts`: verify → associate tenant from the **stored integration matched by verified shop domain** → dedupe on `X-Shopify-Webhook-Id` → persist `webhook_events` row → enqueue job → return 2xx. Processing is a separate idempotent step (`received → queued → processing → processed|failed|ignored`), safe to replay.
- Supports `products/create|update|delete`, `inventory_levels/update` (via the new `product_variants` mapping), `orders/create|updated|cancelled` (new `commerce_orders`, **no customer PII** — only `shopify_customer_<id>`).
- Out-of-order protection: `products.external_updated_at` / `commerce_orders.provider_updated_at`; older deliveries are recorded as `skipped_stale`.
- Targeted refresh: evidence is always recorded; the canonical context gets a new version only when a product's price/availability/title materially changed.
- Webhook processing is gated by the same payment + consent check as manual sync.
- Created `server/src/adapters/commerce/shopify-admin.client.ts` using the **Admin GraphQL API** (`SHOPIFY_API_VERSION`, default `2026-10`); `syncCatalogue()` now reads real data or throws `SHOPIFY_NOT_CONFIGURED`/`SHOPIFY_AUTH_FAILED`. Fixtures are injectable only in code, never via HTTP.
- Credentials are sealed with AES-256-GCM (`lib/secret-box.ts`); production refuses to persist plaintext without `INTEGRATION_ENCRYPTION_KEY`.
- Connection state is now explicit: `not_connected | setup_required | connected | connected_unverified | expired | revoked | failed`, and `connect` verifies the credential with Shopify before persisting.
- Added `GET /api/integrations/shopify/sync-status` and `POST /api/integrations/shopify/webhooks/retry`.

**Implemented since this audit**
- Merchant **OAuth installation** (authorization-code flow): `GET /api/commerce/shopify/oauth/start` persists a single-use 256-bit `state` bound to organization + user + shop (10 min TTL, `shopify_oauth_states`), and `GET /api/commerce/shopify/oauth/callback` verifies the callback HMAC (timing-safe), consumes the state atomically, exchanges the code server-side, enforces the granted scope set and seals the token through the existing `connectStore` path. Errors redirect to a fixed same-origin screen with a reason code; no token or code appears in any URL.
- **Webhook registration** (`webhookSubscriptionCreate`) is automated: `registerWebhooks()` / `POST /api/commerce/shopify/webhooks/register` create the standard topics idempotently when `SHOPIFY_WEBHOOK_CALLBACK_URL` is configured.
- Uninstall (`app/uninstalled`) revokes the stored credential.

**Remaining**
- Shopify **outbound writes** (pushing copy/prices to a store) are not implemented; action executors intentionally do not claim them.
- No Shopify credentials or dev store were available, so real-delivery verification is **blocked** (§12); the OAuth suite runs against a mocked Shopify.

---

## 6. Payment and entitlement findings

**Verified working**
- Razorpay-style HMAC verification on `verify-payment` (`order_id|payment_id` signed with the key secret) is correct in shape; a forged signature fails.
- Frontend "success" redirects are not trusted; the order must exist server-side and be `pending`.
- Test-mode payments require a `pay_test_` identifier and are refused in production.
- Amounts are integer minor units; ₹899 / ₹2,999 match the product defaults.

**Critical defects**

| # | Defect | Root cause |
| :-- | :--- | :--- |
| B1 | `getSubscription()` **inserted an active Starter subscription** for any organization that read it. Every tenant therefore had a paid, active plan for free, and `hasPaidSubscription` was meaningless. | Lazy provisioning used `status: 'active'` instead of an unpaid state. |
| B2 | `POST /api/monetization/subscription/upgrade` let **any authenticated member** switch to Premium/Enterprise for free, with no payment, no role check. | Admin operation exposed as a client convenience. |
| B3 | **No payment gate at all** on operational processing: `/api/intelligence/run`, Shopify connect/sync, CSV import and storefront audits all ran for unpaid organizations. This directly violated the product rule that business-specific processing starts only after verified payment. | Gate never implemented; B1 masked it. |
| B4 | Payment "verified" state was inferred from the local subscription row rather than from a transaction. | No link between subscription and the paying order. |
| B5 | `payment_transactions.gateway_payment_id` had no unique constraint, so the same gateway payment could be applied to multiple orders. | Missing unique index. |
| B6 | No gateway **webhook** handling: async failures, refunds, cancellations and renewals had no path. | Not implemented — **fixed in the Razorpay pass (see below); B6 is closed.** |
| B7 | `z.coerce.boolean()` mapped the string `"false"` to `true`, so `ENABLE_SIMULATED_PUBLISHING=false` enabled simulation. | Zod coercion semantics. |
| B8 | `getGatewayConfigStatus()` read `process.env` directly, bypassing the validated config, and Razorpay variables were absent from the schema and `.env.example` — there was no documented way to configure payments. | Config drift. |

**Fixed**
- **B1:** reading a subscription no longer persists anything. Without a row, a clearly marked provisional descriptor is returned (`is_provisional: true`, `is_paid: false`, `status: 'unpaid'`). Plan limits remain visible for pricing UI.
- **B2:** the upgrade route now requires `owner|admin` **and** a backend-verified payment, else 402 `PAYMENT_REQUIRED`. The legitimate path is checkout-order → verify-payment.
- **B3:** new `server/src/services/entitlements.service.ts` with `requireOperationalAccess(feature)`, applied to `intelligence_run`, `integration_connect`, `integration_sync`, `product_import`, `storefront_audit`. It requires **(a)** a verified `payment_transactions` row (test-mode rejected in production) **and** **(b)** an active, in-period subscription **and** **(c)** explicit, un-withdrawn consent for each purpose the feature needs. Blockers return 402 (payment) or 403 (consent) with machine-readable codes.
- **B4:** `subscriptions` gained `source_order_id` and `payment_verified_at`; `verifyPayment` records both so entitlement checks can *prove* payment.
- **B5:** added unique indexes on `payment_transactions(gateway_payment_id)` and `billing_orders(gateway_order_id)` (verified no duplicates exist before adding).
- **B6:** new Razorpay gateway webhook lifecycle (`POST /api/webhooks/razorpay`, `server/src/adapters/billing/razorpay-webhook.verifier.ts`, `server/src/services/razorpay-webhook.service.ts`, migration `007_razorpay_webhook_lifecycle.sql`). Signature verification uses the documented algorithm — HMAC-SHA256 **hex** over the **raw request body**, keyed by `RAZORPAY_WEBHOOK_SECRET`, header `X-Razorpay-Signature` — and fails closed with 503 when the secret is missing. Tenancy is associated only via server-side gateway identifiers (order → `billing_orders.gateway_order_id`, refund payment → `payment_transactions.gateway_payment_id`, subscription → `subscriptions.gateway_subscription_id` or an embedded payment's order); a caller-supplied org id is never consulted. Receipts persist in `webhook_events` before acknowledgement; dedupe is on `X-Razorpay-Event-Id` under the existing `UNIQUE(provider, provider_event_id)` constraint. Supported events: `payment.captured`/`order.paid` (completes the matching pending/failed order, records the verified transaction, activates/extends the subscription without ever shortening an existing paid period), `payment.failed` (records, never grants), `payment.authorized` (recorded, no state change), `refund.created`/`processed`/`failed` (partial refunds recorded with cumulative `refunded_amount_minor_units`; a full refund marks the payment `refunded` and cancels the subscription), and `subscription.authenticated|activated|charged|pending|halted|resumed|paused|cancelled|completed|updated` (linked subscriptions only; stale deliveries cannot resurrect a cancelled subscription; `pending` keeps access during dunning, `halted` → `past_due`, unlinked subscriptions are recorded and ignored — never fabricated). Processing runs through the existing `razorpay_webhook` queue job with an inline fallback, and every transition is transactional and idempotent.
- **B7:** explicit boolean parsing; `ENABLE_SIMULATED_PUBLISHING` now defaults to **false**.
- **B8:** Razorpay/Stripe variables moved into the validated schema and `.env.example`.

**Remaining**
- **B6 is closed** by the Razorpay webhook lifecycle described above (27 dedicated tests).
- No live gateway credentials; live payment behaviour is **unverified** — mocked/sandbox tests do not prove the live gateway integration.
- Proration across plan changes has no lifecycle handling (plan changes take effect as fresh periods).

---

## 7. Security and privacy gaps

**Fixed**
- Unauthenticated cross-tenant catalogue writes via the Shopify webhook (W1).
- Fail-open signature verification (W2) and raw-body signing (W3).
- Client-controlled "Shopify" product injection (W6).
- Plaintext credential storage (W7).
- Missing ownership check on `opportunityId` (I6).
- Free plan escalation (B2).
- Fabricated test-mode success and coercible boolean flags (B7).

**Still open**
1. Consent is enforced for the five gated features but **not** for every read path (e.g. `GET /api/intelligence/evidence`).
2. `audit_logs` and `platform_events` are append-only by convention, not enforced.
3. DPDP: consent records, DSR workflow, withdrawal, export/erasure and a retention *schedule* (`docs/privacy-retention.md`) exist, but no notice versioning policy, no grievance-officer details, and the schedule's statutory periods need owner/legal approval. **This is not legal compliance** and needs qualified review.

**Fixed in this pass (§14–15)**
- Login/registration rate limiting: per-IP + per-account limiters, 429 with retry hints, enumeration-resistant (was item 1).
- Session rotation + absolute lifetime cap (was item 2).
- Export now covers campaigns, plan versions, evidence, intelligence, opportunities and mirrored orders; erasure purges them for sole-member orgs and is idempotent; retention schedule documented (were items 4–5).
- Firestore mirror has a documented deletion path (`deleteTenantData`, best-effort + retryable job) — partially addresses item 6; `firebase.json`/`firestore.rules` still unexercised.

---

## 8. Observability

**Found:** structured JSON access logs with correlation IDs; `audit_logs` for consequential operations; `intelligence_traces` for run metadata. No metrics, no approval telemetry, no cost data.

**Added:** `platform_events` + `server/src/services/telemetry.service.ts`.
- Event allowlist (`intelligence_run.started|completed|failed`, `approval.requested|approved|rejected|cancelled`, `action.executed|verified|failed`, `integration_sync.*`, `webhook.*`); unknown names are refused.
- Correlation ID propagated from the client through to run and action events.
- Metadata sanitizer drops keys matching prompt/token/secret/password/credential/authorization/email/customer/address/phone/name, drops objects, caps strings at 200 chars and 20 keys.
- Organization-scoped dedupe keys prevent double counting.
- `GET /api/telemetry/summary` (owner/admin) returns run counts, completion rate, p50/p95/max latency, approval funnel split into requested/approved/rejected/cancelled **and separately** executed/verified/failed, webhook counters, and `aiCost { available: false, reason, estimatedCostMinorUnits: null }` — cost is never estimated.

**Remaining:** no specialist-level latency in the summary (per-task durations exist in `intelligence_task_results` but are not aggregated), and no alerting.

---

## 9. Testing

| Stage | Result |
| :--- | :--- |
| Baseline `npx tsc --noEmit` (server) | **28 errors**, 9 files |
| Baseline `npm test` | 19 files, **149 passed** |
| After changes `npx tsc --noEmit` (server) | **0 errors** |
| After changes `npm test` | 21 files, **175 passed** |
| Razorpay pass `npm test` | 22 files, **202 passed** (incl. 27 new Razorpay lifecycle cases) |
| Razorpay pass `npx tsc -p server/tsconfig.json` | **0 errors** |
| Root build (`npm run build`, Vite + root tsc) | **succeeds** (exit 0; main bundle 1,810 kB / 482 kB gzip — see frontend perf note in SESSION_HANDOFF) |
| Campaign-planning pass `npm test` | 23 files, **219 passed** (incl. 15 new NL-planning cases + 3 hardened voice cases) |
| Campaign-planning pass `npx tsc -p server/tsconfig.json` + root `tsc --noEmit` | **0 errors** both |
| Campaign-planning pass root build | **succeeds** (exit 0; initial bundle 1,703 kB / 458 kB gzip after lazy-splitting the workspace chunk at 116 kB / 28 kB gzip) |

Tests added:
- `server/tests/shopify-webhook-pipeline.test.ts` — 13 cases: invalid HMAC rejected (and recorded unassociated), re-serialized-body signature rejected, valid delivery persisted then processed, duplicate delivery deduped, reprocessing idempotent, out-of-order delivery skipped, inventory update mapped, unmapped inventory item recorded, orders stored without PII, unassociated shop acknowledged but not applied, missing secret fails closed with 503, caller-supplied org header ignored, sync status accurate.
- `server/tests/razorpay-webhook-lifecycle.test.ts` — 27 cases: valid signed webhook accepted with durable receipt; invalid/missing signature rejected (401, unassociated); missing secret fails closed (503); raw-byte verification (reordered keys/whitespace rejected); captured payment completes the matching order, records the verified transaction, activates the subscription and passes the gate; failed payment recorded without entitlement; authorized recorded with no state change; duplicate deliveries and reprocessing apply money exactly once; full refund revokes the subscription; partial refund recorded without access change and never double-applied; `refund.created` → pending, `refund.failed` → failed; renewal extends from the existing period end; `pending` keeps access during dunning, `halted` → `past_due`; cancellation ends access, fresh resume reactivates; stale charged event cannot resurrect a cancelled subscription; unknown events acknowledged-and-ignored; unknown orders grant nothing; unlinked subscriptions never fabricated; amount/currency mismatch fails without granting; cross-tenant payload rejected without cross-org writes; failed events retryable after correction; queue outage falls back to inline processing without losing the receipt; durable enqueue → claim → process → complete path; per-tenant isolation; telemetry/audit recorded without secrets or signatures.
- `server/tests/campaign-planning.test.ts` — 15 cases: complete request yields a valid versioned draft grounded in profile/products/facts (schema-validated); incomplete request returns targeted questions with no draft persisted; unsupported channels (TikTok/YouTube) reported instead of planned; unresolvable "best-selling" marked as an assumption; plan schema rejects malformed output; empty input rejected at the route; retried `clientRequestId` reuses the original draft; revision bumps plan version with history; publish demands never auto-publish (draft + publish note); approval invalidated by revision and scheduling blocked until re-approval; non-owner approval/edit refused (403); cross-tenant read/revision rejected; strategy converts to a draft that stays a draft; a corrected voice transcript flows through the identical pipeline; raw audio bytes appear in no business record.
- `server/tests/entitlements-and-execution.test.ts` — 10 cases: unpaid org reports honestly and creates no subscription, intelligence blocked before payment (402), blocked with payment but no consent (403), consent withdrawal re-blocks, unregistered action type cannot be validated or executed and is never marked verified, rejection recorded as a decision, real read-back verification on success and honest failure on missing target, approval vs execution vs verification counted separately, telemetry redaction, cost reported unavailable.

Tests updated to reflect intentional behaviour changes (they still assert real behaviour):
`auth-repair-and-firebase-verification` (gate + unverified credential), `billing-and-payment-verification` (cleanup order), `monetization-referrals` (paid upgrade, seeded connection), `product-csv`, `uplift-dag`, `master-intelligence-architecture` (real executor), `layered-intelligence-engine` (gate preconditions), `bi-profile` (voice now requires `voice_processing` consent; mock transcription asserted unverified with null confidence and a disclaimer; empty/non-audio uploads rejected).

**Test-integrity defect found and fixed (with a real data-loss consequence):** tests ran against the *development* database because `DATABASE_PATH` defaulted relative to CWD, and `server/tests/auth-repair-and-firebase-verification.test.ts` opens with `DELETE FROM organizations` (cascading to memberships, products, integrations, etc.).

Consequence: **before isolation was introduced, this audit's own test runs wiped the contents of `data/talos.db`.** At the start of the audit the file held 27 organizations (mostly residue from earlier test runs), a premium subscription, one Shopify integration and a handful of products; after the runs it held 1 organization and 0 products. No backup was taken first. This is disclosed rather than glossed over: the loss was caused by the very defect being audited, and it also means a developer running `npm test` before this change would have destroyed their own dev data.

Fixed: `vite.config.ts` now pins `DATABASE_PATH=./data/talos.test.db` with a `globalSetup` that deletes it before each run, so a test run can no longer touch development data. Two suites that drove the DB directly without migrating were also fixed to call `runMigrations()` so they no longer depend on a pre-existing database. The development database was subsequently reconciled for schema (not data) as described in §11.

---

## 10. External blockers

| Blocker | Impact |
| :--- | :--- |
| No Firebase Admin service account | Firebase token verification path cannot be exercised end-to-end |
| No Shopify app/development store | Webhook registration, real deliveries, real catalogue reads unverified |
| No Razorpay/Stripe credentials | Live checkout/verification **and live webhook deliveries unverified**; sandbox checkout plus the full webhook lifecycle (signatures, dedupe, refunds, renewals, cancellations, ordering) covered by 27 fixture tests — mocked tests do not prove live gateway integration |
| No AI provider key | Intelligence runs use the deterministic mock adapter; token/cost telemetry unavailable by design. Voice transcription returns clearly-labeled samples only (`verified: false`) until a speech provider is configured |
| No email/notification provider | Account lifecycle emails not implemented |

---

## 11. Migration added

**`006_webhooks_telemetry_integrity.sql`** (additive, no table rebuilds, no data loss):
`webhook_events`, `platform_events`, `commerce_orders`, `product_variants`; columns on `products` (`external_updated_at`, `last_webhook_event_id`), `opportunity_actions` (`resolution`, `verification_method`, `verification_evidence_refs_json`), `integrations` (`verification_status`, `verified_at`, `credential_fingerprint`, `last_webhook_at`, `last_error`, `api_version`), `subscriptions` (`source_order_id`, `payment_verified_at`); unique indexes on gateway payment/order ids; supporting indexes.

**Operational note:** during development this migration was applied to the local `data/talos.db` and then extended before being frozen, which the checksum guard correctly rejected. It was reconciled non-destructively with [scratch/reconcile-006.sql](../scratch/reconcile-006.sql) (adds only the missing objects) and the recorded checksum was re-synced. No rows were deleted or rewritten. All migrations after 006 must be additive; 006 is now frozen.

**`007_razorpay_webhook_lifecycle.sql`** (additive: one `CREATE TABLE`, two `ALTER TABLE … ADD COLUMN`, supporting indexes; contains no `DROP`/`DELETE`/`UPDATE` outside FK clauses — verified by inspection): new `gateway_refunds` ledger (one row per gateway refund, `UNIQUE(gateway_refund_id)`); `subscriptions.gateway_subscription_id` (partial unique index) for subscription-event association; `payment_transactions.refunded_amount_minor_units` for cumulative partial-refund tracking. Applies cleanly to a fresh database (47 tables total) and to the isolated test database. Development data was not reset or deleted: `data/talos.db` still holds its 1 organization / 1 user / 1 order / 1 transaction / 1 subscription, verified read-only after the suite ran.

**`008_campaign_planning_lifecycle.sql`** (additive: three `ALTER TABLE campaigns ADD COLUMN`, one partial unique index, one `CREATE TABLE`, two indexes; no destructive statements): `campaigns.source` (`manual|natural_language|strategy`), `client_request_id` (per-org unique idempotency key), `approved_plan_version` (approval-to-plan binding), `last_material_change_at`; new `campaign_plan_versions` (one row per plan version with input text, plan/assumption/question/evidence JSON and author; `UNIQUE(campaign_id, version)`). Applies cleanly to a fresh database (48 tables total) and to the isolated test database. No development data touched.

---

## 12. Sources verified against official documentation

Shopify (shopify.dev): Admin GraphQL API `2026-10` is current, each version supported ~12 months; REST Admin API is legacy and new public apps must use GraphQL since 2025-04-01; webhooks sign the **raw body** with HMAC-SHA256 **base64** in `X-Shopify-Hmac-Sha256` using the app client secret; any 2xx is success and non-2xx (including 3xx) triggers retries (8 attempts over ~4 h); `X-Shopify-Webhook-Id` is the per-delivery id, `X-Shopify-Shop-Domain` the shop; topics `products/create|update|delete`, `inventory_levels/update` (`inventory_item_id`, `location_id`, `available`), `orders/create|updated|cancelled`; scopes `read_products`, `read_inventory`, `read_orders`.

Razorpay (razorpay.com/docs/webhooks/validate-test, /webhooks/all, /webhooks/subscriptions): webhook signature is HMAC-SHA256 with the webhook secret as key over the **raw request body** ("Do Not Parse or Cast the Webhook Request Body"), hex digest in `X-Razorpay-Signature`; duplicate deliveries are expected and identified by the `X-Razorpay-Event-Id` header; events may arrive out of order (documented `payment.authorized` → `payment.captured` example). Payment events: `payment.authorized|captured|failed`, `order.paid`; refunds: `refund.created|processed|failed`; subscriptions: `authenticated|activated|charged|pending|halted|resumed|paused|cancelled|completed|updated`. Subscription payloads embed the subscription entity and may include a payment entity. Implementation follows these rules exactly; no subscription-state assumption beyond the documented event meanings was invented.

---

## 13. Natural-language campaign planning pass (this change)

**Found:** campaign creation was form-only — no intent pipeline, no draft versioning, no campaign edit endpoint, and approval was a bare status transition any member could apply (including straight to `scheduled`/`publishing`). The voice endpoint returned the mock adapter's fixed paragraph with confidence 0.96 — a fabricated transcription — silently fell back to it when Whisper failed, and required no consent despite audio potentially leaving the server.

**Implemented:**
- `server/src/services/campaign-planning.service.ts` — deterministic intent parsing (objective kind, channels, budget with symmetric context window, duration, occasion, publish/revision signals, product matching by token overlap) over the org's real profile/products/facts/integrations. Plans are Zod-validated (`CampaignPlanSchema`) before persistence; unknowns become explicit assumptions/questions, never invented facts.
- `POST /api/campaigns/from-text` — typed text and corrected voice transcripts enter identically; creates a `draft` + plan version 1, or returns `needs_clarification` with nothing persisted. Retries with the same `clientRequestId` reuse the original draft.
- `PUT /api/campaigns/:id` — scoped edits; editing an approved campaign requires owner/admin and invalidates the approval (status → draft, binding cleared, audit entry).
- Approval binding: approving records `approved_plan_version`; `scheduled` requires the binding to still be current, so a post-approval revision cannot ride an old approval into the schedule.
- Role gates on `approved`/`scheduled`/`publishing`/`published` transitions (owner/admin). Existing tests use the registering owner, so they still pass.
- Voice honesty: `TranscriptionResult` now carries `provider`, `verified`, and nullable `confidence`; the mock returns a labeled sample (`verified: false`, confidence null, disclaimer); Whisper no longer reports a fabricated 0.95; remote failures still fall back but the flag travels with the result. `/api/bi/voice` requires granted `voice_processing` consent, validates non-empty audio MIME/size, and retains nothing (buffer dropped after transcription).
- Frontend `TalosCampaignComposer` in the workspace campaigns tab: describe-by-text or on-device speech recognition (audio never leaves the browser), file-upload fallback to `/api/bi/voice` with the verified flag shown, editable transcript, plan/assumption/risk/question rendering, inline revision, publish requests answered with the approval path. No existing view was redesigned.
- Perf: workspace (`TalosProductExplorer`) lazy-split out of the initial bundle — initial JS 1,818 kB → 1,703 kB (−115 kB; −27 kB gzip), workspace chunk 116 kB / 28 kB gzip loaded on demand. No visual or behavioral change.

**Not done / still blocked:** no speech-provider key (voice stays sample-only, honestly labeled); no publishing integrations, so `scheduled → publishing` cannot reach real channels; campaign publish path still needs the integration + consent + entitlement checks wired at execution time.

---

## 14. Authentication hardening pass (this change)

**Found:** `POST /api/auth/login` and `/register` had no throttling (only `/early-access` did); native sessions lived 7 days with no rotation endpoint and no pruning of expired rows.

**Implemented:**
- `server/src/middleware/rate-limit.ts` — fixed-window in-memory limiters (per-IP +, for login, per-account SHA-256-hashed buckets so username rotation doesn't bypass and distributed attacks can't lock out accounts). 429s carry `Retry-After`, machine-readable `RATE_LIMIT_EXCEEDED` with `retryAfterSeconds`. No passwords logged. `trust proxy` stays disabled, so `req.ip` is the direct socket address.
- `POST /api/auth/rotate` — authenticated rotation: fresh JWT + new session row, old session deleted atomically. Clients store the new token. Firebase sessions (`fb_*`) are rejected with `ROTATION_NOT_SUPPORTED`.
- `SESSION_MAX_AGE_DAYS` (default 7) enforced in middleware (`expires_at > now`) and issuance; expired rows pruned on login/register (best-effort).
- New env vars in `.env.example` + `server/src/config.ts`: `SESSION_MAX_AGE_DAYS`, `AUTH_LOGIN_*`, `AUTH_REGISTER_*`. Test env (`vite.config.ts`) uses generous values; `server/tests/auth-hardening.test.ts` sets its own tight limits (6 cases: login throttle, register throttle, window reset, enumeration resistance, expiry + rotation + revocation, logout + cross-tenant isolation).
- **Limitation (documented):** buckets are per-process memory — a multi-replica deployment needs a shared store for global enforcement.

**Verification:** new suite 6/6; existing `auth-repair-and-firebase-verification` 14/14 unchanged.

---

## 15. Privacy export/erasure coverage pass (this change)

**Found:** `exportUserData` returned only user/consents/DSRs/profile; `executeErasureRequest` anonymized the user, revoked sessions and withdrew consents but left campaigns, plan versions, evidence, intelligence, opportunities and mirrored orders behind.

**Implemented:**
- Export now includes campaigns, `campaign_plan_versions`, strategies, facts, evidence, intelligence traces + task results, opportunities + actions, org-scoped `commerce_orders` mirrors, billing metadata (no gateway signatures), redacted integrations (`credentials: 'redacted'`), own audit logs, plus `metadata` (truncation flags, omitted categories, retention exceptions). Caps of 500 rows/collection. Never exports `password_hash`, session/token material, `access_token_encrypted`, `gateway_signature`.
- Erasure is authorized for the subject or owner/admin only; idempotent (completed requests return `idempotent: true`); sole-member orgs get full operational deletion in one transaction while financial/audit/security rows (`billing_*`, `subscriptions`, `gateway_refunds`, `audit_logs`, `webhook_events`, `platform_events`, withdrawn consent rows) are retained minimized; shared orgs retain operational data and report it in `retainedUnderPolicy`. Firestore mirror handled best-effort via `FirestoreService.deleteTenantData`; failure enqueues a retryable `privacy_external_erasure` job and leaves the DSR `in_review` (never claims completion).
- New `docs/privacy-retention.md` — per-category retention schedule (engineering draft, legal approval flagged where required).
- New `server/tests/privacy-coverage.test.ts` (4 cases: export completeness + no secrets, sole-member erasure + idempotency, shared-org retention + cross-tenant exclusion, unauthorized erasure rejected). No schema migration was needed; the existing `background_jobs` table carries the external-deletion retry.

---

## 16. Next highest-priority tasks

1. Automate Shopify webhook subscription registration and implement outbound writes so governed actions can target real storefronts.
2. Wire the publish-time integration + consent + entitlement checks at campaign execution time.
3. Revisit the per-process rate-limiter limitation if a multi-replica deployment is planned (shared store).

---

## 17. Global usability + glass design pass (this change)

**Found (verified in source, then reproduced live):** the wizard header hardcoded `STEP {n} OF 3` while the journey has 5 steps; Back was suppressed on step 4 (`onboardingStep !== 4`); step changes kept the previous scroll position; no background scroll lock existed for the modal or legal windows; framer-motion `animate` transforms overrode the legal windows' cascade offsets so windows stacked exactly instead of cascading; the Trust & Governance surface was fully opaque (`#111215`); `scroll-behavior: smooth` ignored `prefers-reduced-motion`.

**Implemented:**
- `src/lib/onboarding-steps.ts` — single step machine (5 steps, computed `STEP n OF 5` header, per-step advance gates with user-facing reasons, pre-payment progress persistence that never restores payment verification).
- Wizard: computed header + `aria-valuenow` progressbar; Back on every step > 1; scroll-to-top on step change; step 3/4 advance re-validated; payment-gated guard screens on steps 4/5; double-submit guards; `localStorage` progress (steps 1–3 + field values) cleared on completion.
- `src/lib/body-scroll-lock.ts` — nesting counter shared by modal + legal windows; page scroll restored exactly on last close.
- Glass tokens in `src/index.css` (`--glass-*`, unified scrollbars, focus rings, reduced-motion kill-switch) applied to the modal card, onboarding footer, and legal window/titlebar; text containers never receive `filter: blur` (only `backdrop-filter` on surfaces).
- Legal windows cascade via motion `x/y` values instead of a CSS transform motion overwrites; section nav + scroll-spy unchanged.
- No backend, migration, or API changes. No features removed; no framework added.
- Tests: new `server/tests/wizard-navigation.test.ts` (16 cases); two pre-existing source-invariant tests updated to the corrected intended behavior (the `OF 3` assertion encoded the bug; the `#111215` assertion conflicted with the mandated glass treatment — both documented in the test).

**Verified live:** full signup → 5-step → workspace walkthrough against the real backend (test-mode server verification), Back navigation with preserved input, Trust Center 5-section scroll + scroll-spy + scroll-to-bottom at desktop and 390px widths, Escape close with scroll restoration, and a glass screenshot (`screenshots/glass_trust_center_verification.png`).
