# Brandzy Canonical Data Model

Maps the logical model requested for Brandzy onto what actually exists in SQLite.
Source of truth: `server/src/db/migrations/*.sql`. Migration 008 is the latest.

**Conventions used throughout**
- Primary keys are application-generated strings with a typed prefix (`org_`, `prd_`, `act_`, `evi_`, `whk_`, …), not autoincrement integers. Entries marked **(uuid)** use `crypto.randomUUID()` without a prefix.
- Every tenant-owned table carries `organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE`. There is **no** table where tenant ownership is optional, except `webhook_events` / `platform_events`, where `organization_id` is nullable *by design* to record unassociated or rejected deliveries.
- Timestamps are `TEXT` in SQLite `datetime('now')` format (UTC), not ISO-8601 with `T`. Code compares them as strings.
- Status transitions are validated in the service layer; the DB CHECK constraint is the safety net, not the only guard.

---

## 1. Identity and tenancy

### `organizations` (uuid)
- **Purpose:** tenant boundary; the unit of billing, ownership and authorization.
- **Key:** `id`. **Tenant owner:** itself.
- **Constraints:** `slug` UNIQUE. `tier CHECK IN ('starter','professional','enterprise')` — **known drift**: `professional` is not a valid plan id anywhere else. `tier` is legacy and unused for entitlement decisions (see `subscriptions`). Nothing writes a non-`starter` value, so the constraint cannot currently fire; changing it would require a table rebuild referenced by 20+ FKs and was deliberately deferred.
- **Retention:** cascade-deleted only by explicit account deletion.

### `users` (uuid)
- **Purpose:** identity record. Firebase UIDs are stored directly as `id` when Firebase is the identity provider.
- **Constraints:** `email` UNIQUE. `password_hash` holds a bcrypt hash, `FIREBASE_AUTH_MANAGED` for federated users, or `REDACTED` after erasure.
- **Retention:** anonymized in place on DPDP erasure (email replaced with a pseudonym); the row is never hard-deleted because audit rows reference it.

### `memberships` (uuid)
- **Purpose:** user↔organization authorization.
- **Constraints:** `UNIQUE(organization_id, user_id)`; `role CHECK IN ('owner','admin','marketer','viewer')`; `status CHECK IN ('active','invited','suspended')`.
- **Invariant:** every request must resolve an `active` membership; the client may name a tenant but can never grant itself membership.

### `sessions` (uuid)
- **Purpose:** native JWT revocation list.
- **Constraints:** `token_hash` UNIQUE (SHA-256 of the token, never the token).
- **Lifecycle:** created at login; hard-deleted at logout, rotation and erasure; expired rows pruned on login/register. Verification requires `expires_at > now()` **and** row presence. Absolute lifetime capped by `SESSION_MAX_AGE_DAYS` (default 7d). Rotation (`POST /api/auth/rotate`) inserts the replacement row and deletes the presenting row in one transaction.

---

## 2. Business registry and canonical context

### `business_profiles` (uuid)
- **Purpose:** human-authored business identity: name, industry, mission, brand voice, positioning, audience, budget constraints, preferred channels.
- **Constraints:** `UNIQUE(organization_id, version)`; `updated_by REFERENCES users(id)`.
- **Lifecycle:** immutable versions; edits create a new version.

### `business_facts` (uuid)
- **Purpose:** the claim layer. Each row is a statement with provenance.
- **Constraints:** `category CHECK` (identity/product/audience/positioning/competitor/channel/constraint); `fact_type CHECK IN ('confirmed_fact','working_assumption')`; `source CHECK IN ('onboarding','text_chat','voice_transcription','csv_import','shopify_sync')`; `confidence REAL`.
- **Note:** the intelligence `FactType` union also allows `inferred_fact` and `unresolved_question`; those are produced in-memory and not persisted to this table. Documented mismatch, not a defect in practice.

### `profile_history` (uuid)
- Full snapshot per version + delta summary + `changed_by`. Append-only audit of context edits.

### `canonical_business_contexts` (uuid)
- **Purpose:** versioned, machine-read snapshot used by every intelligence run.
- **Constraints:** `UNIQUE(organization_id, version)`; currency CHECK; maturity CHECK.
- **Lifecycle:** a new row is created by `initializeContextSnapshot()`. `isContextStale(orgId, observedVersion)` compares against the latest.
- **Provenance:** `provenance_summary_json` records how the snapshot was produced.

### `user_context_corrections` (uuid)
- **Purpose:** user overrides of a prior statement, retaining both sides for audit.
- Not FK-bound to `business_facts` (`fact_id` is a plain column) because corrections must survive fact deletion.

---

## 3. Catalogue / provider mirror

### `products` (uuid, `prd_`)
- **Constraints:** `UNIQUE(organization_id, handle)`; `external_provider CHECK IN ('manual','shopify')`; `availability_status CHECK IN ('in_stock','out_of_stock','discontinued')`.
- **Provider columns:** `external_id`, `external_updated_at` (out-of-order protection for webhooks), and the newest `metadata_json`, `last_webhook_event_id`.
- **Index:** `(organization_id, external_provider, external_id)` and `(organization_id, external_provider, external_updated_at)`.
- **Retention:** retained on integration disconnect; rows keep `external_provider='shopify'` but the integration is no longer `verified`, so downstream must not present them as freshly verified.

### `product_variants` (uuid, `var_`) — **new**
- **Purpose:** maps `inventory_item_id` → product so `inventory_levels/update` can be applied honestly.
- **Constraints:** `UNIQUE(organization_id, external_provider, external_variant_id)`; `product_id` CASCADE.
- **Why it exists:** without it, inventory webhooks could only be guessed at.

### `product_import_jobs` (uuid)
- Tracks CSV import progress with per-row error JSON. `status CHECK` (pending/validating/importing/completed/failed).

### `commerce_orders` (uuid, `ord_`) — **new**
- **Purpose:** provider order mirror for operational truth (repeat purchase, AOV, cancellation).
- **Constraints:** `UNIQUE(organization_id, provider, external_id)`; `provider CHECK IN ('shopify')`.
- **Privacy:** stores **no customer PII**. `customer_ref` is `shopify_customer_<provider id>` only. `line_items_json` holds product/SKU/price/quantity, never names or addresses.
- **Out-of-order:** `provider_updated_at`; older deliveries are skipped.

---

## 4. Marketing execution (pre-existing, preserved)

- `marketing_strategies` — versioned, `status CHECK (draft/review/approved/active/archived)`, records `profile_version` for grounding.
- `campaigns` — `lifecycle_status CHECK (draft/review/approved/scheduled/publishing/published/rejected/cancelled/failed)`; transitions enforced in `campaign.service.ts` via `ALLOWED_TRANSITIONS`. Note the column is `lifecycle_status`, **not** `status` (a reader bug relied on the wrong name; see audit I4).
- **New (008):** `campaigns.source CHECK (manual/natural_language/strategy)`; `client_request_id` with partial unique index `(organization_id, client_request_id)` for retry idempotency; `approved_plan_version` (approval-to-plan binding, cleared on material edit); `last_material_change_at`.
- **New (008):** `campaign_plan_versions` (`cpv_`) — one row per plan version: `version`, `input_text`, `plan_json`, `assumptions_json`, `questions_json`, `evidence_refs_json`, `created_by`; `UNIQUE(campaign_id, version)`. Approval binds to a version; revision appends a version and clears the binding.
- `creative_assets` / `creative_asset_versions` — approval invalidates on new version (`approved_version` vs `current_version`).
- `publishing_jobs` — `idempotency_key` UNIQUE prevents double dispatch; `status CHECK (pending/executing/published/failed/cancelled)`.
- `calendar_events` — schedule projection.

---

## 5. Intelligence

### `intelligence_traces` (uuid)
- One row per run. Stores correlation id, parsed intent, selected specialists, dependency graph, context version, duration, estimated cost, `status CHECK (in_progress/completed/partially_failed/failed)`.
- **Index:** `(organization_id)`, `(correlation_id)`.

### `intelligence_task_results` (uuid)
- Per-specialist findings, evidence refs, assumptions, uncertainty notes, proposed actions, duration, error.
- `status CHECK (queued/running/completed/failed/skipped)`; `trace_id` CASCADE.

### `opportunities` (uuid)
- **Constraints:** `category CHECK` (6 categories); `status CHECK (discovered/prioritized/in_progress/completed/dismissed/conflicted)`.
- Ranking inputs are stored explicitly: `confidence`, `urgency`, `cost_effort`, `risk_factor`, derived `priority_score`.
- **Index:** `(organization_id, priority_score DESC)` for the ranked list.
- `evidence_json` is a snapshot for display; the authoritative link is `evidence_records.entity_id`.

### `evidence_records` (`evi_`)
- **Purpose:** the evidence ledger — one immutable observation.
- **Fields:** `entity_type` + `entity_id` (loosely typed on purpose so evidence can attach to products, orders, campaigns, actions), `source`, `observation_text`, `metrics_json`, `confidence`, `reliability CHECK (high/medium/low/unverified)`, `observed_at`, `freshness_expiry`, `context_version`.
- **Freshness is enforced on read:** queries filter `freshness_expiry IS NULL OR freshness_expiry > now()`.
- **Retention:** no automatic purge yet (see audit §7).

### `action_plans` (uuid)
- Ordered steps, dependencies, required integrations, budget constraints, approval requirements, risks, verification requirements. `status CHECK (draft/awaiting_approval/approved/in_progress/completed/rejected)`.

### `opportunity_actions` (`act_`)
- **Purpose:** the governed action lifecycle.
- **Constraints:** `idempotency_key UNIQUE`; `status CHECK (proposed/validated/awaiting_approval/authorized/executing/verified/failed/rolled_back)`.
- **New columns:** `resolution` (`rejected_by_owner` | `cancelled_by_owner` | `verification_failed` | `execution_error`), `verification_method`, `verification_evidence_refs_json`.
- **Why `resolution` exists:** the DB CHECK predates the `rejected`/`cancelled`/`verification_pending` states in the TypeScript union. Rather than rebuild a table referenced by `outcome_evaluations`, terminal *human decisions* are recorded as `status='failed'` + an explicit `resolution`, so a rejection is never indistinguishable from an execution error.
- **Lifecycle:** `proposed → validated → awaiting_approval → authorized → executing → verified | failed`. Validation requires a registered executor. Authorization binds to the exact payload (fingerprint logged). Verification requires a real read-back.
- **Indexes:** `(organization_id)`, `(opportunity_id)`, `(status)`.

### `outcome_evaluations` (uuid)
- Baseline vs observed metrics, attribution uncertainty, correlation-vs-causation notes, cost consumed, learning takeaways. `action_id` CASCADE.
- **Deliberate:** evaluation never mutates security, pricing, consent or execution policy.

---

## 6. Billing and entitlements

### `billing_orders` (uuid, `ord_`)
- Pre-checkout intent. `plan_id CHECK IN ('starter','premium','enterprise')`; `currency CHECK IN ('INR','USD')`; `gateway_provider CHECK IN ('razorpay','stripe','manual_test')`; `status CHECK (pending/completed/failed/cancelled)`.
- **New:** UNIQUE partial index on `gateway_order_id`.

### `payment_transactions` (`txn_`)
- Verified payment audit trail. `status CHECK (verified/failed/refunded)`; `is_test_mode`; `receipt_number`.
- **New:** UNIQUE index on `gateway_payment_id` — one gateway payment can no longer settle two orders.
- **New (007):** `refunded_amount_minor_units` (default 0) — cumulative sum of processed refunds, so partial vs full refunds are distinguished without scanning the ledger.
- **Note:** `gateway_signature` is stored for audit. For webhook-applied rows it holds a `razorpay_webhook:<event>:<created_at>` marker (authenticity comes from the delivery signature, not a per-payment HMAC). It is not a secret, but should be truncated in a future hardening pass.

### `subscriptions` (`sub_`)
- **Purpose:** authoritative plan + limits + period.
- `plan_id CHECK IN ('starter','premium','enterprise')` (note: `premium`, unlike `organizations.tier`'s `professional`); `status CHECK (active/past_due/cancelled/trialing)`; `interval CHECK`.
- **New:** `source_order_id REFERENCES billing_orders(id)`, `payment_verified_at`.
- **New (007):** `gateway_subscription_id` (nullable, partial UNIQUE index) — links a local subscription to a Razorpay `sub_*` id so `subscription.*` webhooks apply to the right tenant. The link is written server-side only (from an embedded provisioning payment's order, or operator setup); a webhook can never move it between organizations.
- **Invariant (fixed):** a row is created only by a verified payment path. Reading a subscription never creates one. Unpaid organizations receive a **provisional, non-persisted** descriptor (`is_paid: false`).
- Entitlement truth = `payment_transactions` (verified, non-test in production) **AND** subscription `active`/`trialing` **AND** in-period **AND** required consents.

### `gateway_refunds` (`rfd_`) — **new (007)**
- One row per Razorpay refund (`rfnd_*`): `UNIQUE(gateway_refund_id)` so duplicate/redelivered refunds apply exactly once; links to `payment_transactions` (`SET NULL` on delete) and `billing_orders`; `status CHECK (pending/processed/failed)` tracks the `refund.created → refund.processed|failed` lifecycle.
- A `processed` refund adds to the parent transaction's `refunded_amount_minor_units` once (guarded by the `pending → processed` transition). When the cumulative total reaches the payment amount, the transaction flips to `refunded` and the subscription that the payment provisioned is cancelled. Partial refunds leave access unchanged.
- **Retention:** financial audit rows; never auto-purged.

### `pricing_policies` / `pricing_quotes`
- Versioned policy rows seed ₹899 / ₹2,999 / ₹7,999 and cost inputs; quotes are derived per organization and snapshot the policy version.

### `affiliate_referrals`
- Disclosed referral separation. Suppressed when an active Shopify integration already exists (no commission-driven duplication). Never influences intelligence ranking.

---

## 7. Platform

### `webhook_events` (`whk_`) — **new**
- **Purpose:** durable provider delivery receipts.
- **Constraints:** `UNIQUE(provider, provider_event_id)`; `provider CHECK IN ('shopify','razorpay','stripe')`; `status CHECK (received/queued/processing/processed/failed/ignored/rejected)`; `organization_id` **nullable** (unassociated/rejected deliveries are recorded but never applied).
- **Fields:** raw `payload_json`, `payload_sha256`, `signature_verified`, `attempts`, `last_error`, `received_at`, `processed_at`, `correlation_id`.
- **Lifecycle:** `received → queued → processing → processed | failed | ignored`, with `rejected` for signature/association failures. Replay through `POST /api/integrations/shopify/webhooks/retry` (Shopify); Razorpay failures are retried by re-driving `processEvent` (failed status is retryable) or by gateway redelivery (same `X-Razorpay-Event-Id` dedupes).
- **Retention:** unbounded (operational audit). Should be pruned by age once volume matters.

### `platform_events` (`evt_`) — **new**
- **Purpose:** performance/operational telemetry, strictly separate from business evidence.
- `organization_id` nullable; `event_name` validated against an allowlist in code; `dedupe_key` UNIQUE.
- **Never contains:** raw prompts, customer records, credentials, or free-form AI output. Metadata is filtered/truncated before insert.

### `background_jobs` (uuid)
- Durable queue. `status CHECK (queued/processing/completed/failed/cancelled)`; `attempts`/`max_attempts`; `next_run_at`; `locked_at`/`locked_by`; exponential backoff in `queue.service.ts`.
- **Claiming is transactional** and re-claims stale locks older than 5 minutes.

### `idempotency_keys` (uuid)
- `UNIQUE(organization_id, key)`; stores request hash + cached response with 24 h expiry. **Gap:** the middleware exists but is not currently applied to any route.

### `audit_logs` (uuid)
- Append-only by convention. `entity_type`/`entity_id` are loosely typed; `details_json` is filtered of secrets at the service boundary; `user_id` is nulled (and the actor recorded in details) when the user no longer exists.

### `consent_records` (`cns_`)
- `purpose CHECK` (marketing_planning / ai_strategy_generation / voice_processing / analytics_tracking / commerce_integration); `is_granted`; `consent_notice_version`; `granted_at`; `withdrawn_at`.
- **Resolution rule:** the **latest** row per `(organization, purpose)` wins, so a newer withdrawal overrides an older grant.

### `data_subject_requests` (`dsr_`)
- `request_type CHECK (access/correction/erasure)`; `status CHECK (submitted/in_review/completed/rejected)`; `resolved_at`.
- **Coverage gap:** export and erasure do not yet reach evidence, intelligence results or mirrored orders.

### `social_accounts`
- Present with `is_simulated` and an `access_token_encrypted` column. **No provider flow implements it**; the token is not sealed by `secret-box`. Treat as unused/unverified.

### `early_access_leads`
- Landing-page leads with IP for rate limiting. Development fallback store; Firestore used when configured.

---

## 8. Tenant ownership matrix

| Owner check source | Tables |
| :--- | :--- |
| `organization_id` FK + membership (`requireTenant`) | everything except the four below |
| `user_id` only | `sessions`, `data_subject_requests`, `consent_records` (also org-scoped) |
| Org optional by design | `webhook_events`, `platform_events` |
| Global | `users`, `pricing_policies`, `_schema_migrations` |

Every route that touches a tenant-owned table stacks `authenticate` → `enforceTenantBoundary()`; services take `organizationId` as an explicit first parameter and scope every statement by it.

---

## 9. Known model gaps (honest list)

1. `organizations.tier` uses `professional`; `subscriptions.plan_id` uses `premium`. Legacy drift, deliberately not rebuilt.
2. `opportunity_actions.status` CHECK cannot represent `rejected`/`cancelled`/`verification_pending`; `resolution` compensates.
3. `business_facts.fact_type` CHECK omits `inferred_fact`/`unresolved_question`.
4. No `SourceRecord` table: raw provider observations are represented by `webhook_events.payload_json` + normalized `products`/`commerce_orders` + `evidence_records`. Introducing a separate table would duplicate the receipt ledger.
5. No `BusinessGoal` table: goals live in `canonical_business_contexts.revenue_objective_json` and `marketing_strategies.objectives_json`. A first-class table is only worth adding when goals need independent lifecycle/measurement.
6. `idempotency_keys` is unused by routes.
7. Retention schedules are not enforced anywhere (no scheduled purge).
