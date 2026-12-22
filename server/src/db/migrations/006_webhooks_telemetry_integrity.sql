-- Migration: 006_webhooks_telemetry_integrity.sql
-- Durable provider webhook receipts, privacy-conscious telemetry, execution honesty
-- columns, provenance fields, and missing integrity constraints.
--
-- Additive and non-destructive. No existing table is rebuilt or dropped.

-- ---------------------------------------------------------------------------
-- 1. Durable provider webhook receipts
--    Receipt is recorded BEFORE downstream processing so that provider retries
--    are deduplicated and processing failures remain visible and replayable.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  -- Nullable: an unverified delivery (unknown shop/account) is still recorded
  -- for operator visibility, but it can never update tenant data.
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('shopify', 'razorpay', 'stripe')),
  provider_event_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  external_account TEXT,
  payload_json TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  signature_verified INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK(status IN ('received', 'queued', 'processing', 'processed', 'failed', 'ignored', 'rejected')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT,
  correlation_id TEXT,
  UNIQUE(provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_org ON webhook_events(organization_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_events_status ON webhook_events(status, received_at);
CREATE INDEX IF NOT EXISTS idx_webhook_events_topic ON webhook_events(provider, topic, received_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Workspace telemetry (performance/operations only, never business evidence)
--    Deliberately excludes raw prompts, customer records, and credentials.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  event_name TEXT NOT NULL,
  correlation_id TEXT,
  run_id TEXT,
  subject_type TEXT,
  subject_id TEXT,
  outcome TEXT,
  duration_ms INTEGER,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Idempotency for events that must not be double counted (e.g. one approval
  -- outcome per action transition). NULL is allowed for high-volume samples.
  dedupe_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_platform_events_org ON platform_events(organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_events_name ON platform_events(organization_id, event_name, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_events_run ON platform_events(run_id);

-- ---------------------------------------------------------------------------
-- 3. Provenance: out-of-order protection for provider-sourced catalogue rows
-- ---------------------------------------------------------------------------
ALTER TABLE products ADD COLUMN external_updated_at TEXT;
CREATE INDEX IF NOT EXISTS idx_products_external_updated
  ON products(organization_id, external_provider, external_updated_at);

-- Which webhook delivery last touched this row (auditable provenance).
ALTER TABLE products ADD COLUMN last_webhook_event_id TEXT;

-- ---------------------------------------------------------------------------
-- 4. Execution honesty
--    `status` keeps its original CHECK domain, so terminal human decisions are
--    distinguished from silent failures via an explicit resolution column.
-- ---------------------------------------------------------------------------
ALTER TABLE opportunity_actions ADD COLUMN resolution TEXT;
ALTER TABLE opportunity_actions ADD COLUMN verification_method TEXT;
ALTER TABLE opportunity_actions ADD COLUMN verification_evidence_refs_json TEXT NOT NULL DEFAULT '[]';

-- ---------------------------------------------------------------------------
-- 5. Integration verification state (a stored token is not a working integration)
-- ---------------------------------------------------------------------------
ALTER TABLE integrations ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK(verification_status IN ('unverified', 'verified', 'failed'));
ALTER TABLE integrations ADD COLUMN verified_at TEXT;
ALTER TABLE integrations ADD COLUMN credential_fingerprint TEXT;
ALTER TABLE integrations ADD COLUMN last_webhook_at TEXT;
ALTER TABLE integrations ADD COLUMN last_error TEXT;
ALTER TABLE integrations ADD COLUMN api_version TEXT;

-- ---------------------------------------------------------------------------
-- 6. Billing integrity: a gateway payment/order may only be applied once
--    (existing rows contain no duplicates; verified before writing this index)
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_gateway_unique
  ON payment_transactions(gateway_payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_orders_gateway_unique
  ON billing_orders(gateway_order_id) WHERE gateway_order_id IS NOT NULL;

-- Link a subscription period to the order that paid for it, so entitlement
-- checks can prove payment instead of inferring it from local defaults.
ALTER TABLE subscriptions ADD COLUMN source_order_id TEXT REFERENCES billing_orders(id);
ALTER TABLE subscriptions ADD COLUMN payment_verified_at TEXT;

CREATE INDEX IF NOT EXISTS idx_consent_org_purpose
  ON consent_records(organization_id, purpose, is_granted);

-- ---------------------------------------------------------------------------
-- 7. Provider order + variant mirror needed by order/inventory webhooks.
--    Orders intentionally store no customer PII: only a pseudonymous reference
--    owned by the provider, so order sync cannot become a customer database.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS commerce_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'shopify' CHECK(provider IN ('shopify')),
  external_id TEXT NOT NULL,
  order_number TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  total_price REAL NOT NULL DEFAULT 0,
  financial_status TEXT,
  fulfillment_status TEXT,
  cancelled_at TEXT,
  customer_ref TEXT,
  line_items_json TEXT NOT NULL DEFAULT '[]',
  provider_updated_at TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, provider, external_id)
);
ALTER TABLE commerce_orders ADD COLUMN last_webhook_event_id TEXT;
CREATE INDEX IF NOT EXISTS idx_commerce_orders_org ON commerce_orders(organization_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_commerce_orders_updated ON commerce_orders(organization_id, provider_updated_at);

CREATE TABLE IF NOT EXISTS product_variants (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  external_provider TEXT NOT NULL DEFAULT 'shopify',
  external_variant_id TEXT NOT NULL,
  external_inventory_item_id TEXT,
  sku TEXT,
  title TEXT,
  price REAL,
  inventory_quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, external_provider, external_variant_id)
);
CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_variants_inventory_item
  ON product_variants(organization_id, external_inventory_item_id);

-- ---------------------------------------------------------------------------
-- 8. Known schema drift (documented, intentionally not "fixed" here)
--    organizations.tier CHECK allows ('starter','professional','enterprise')
--    while subscriptions.plan_id CHECK allows ('starter','premium','enterprise').
--    `organizations.tier` is legacy and authoritative plan state lives in
--    `subscriptions`; nothing in the codebase writes a non-'starter' tier.
--    Rebasing that CHECK would require a destructive table rebuild of a table
--    referenced by 20+ foreign keys, so it is deferred rather than forced.
-- ---------------------------------------------------------------------------
