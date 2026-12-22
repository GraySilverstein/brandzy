-- 034: Provider integrations advertised on the landing page.
--
-- Adds the persistence required by the real Meta Ads, Google Ads, WooCommerce
-- and Klaviyo connectors:
--   1. single-use OAuth state (CSRF/replay protection) shared by providers
--   2. short-lived OAuth hand-off sessions so a provider token never reaches
--      the browser, even as a redirect query parameter
--   3. a refresh-token slot for providers that issue one (Google)
--   4. provider-neutral product/order mirrors, because the legacy
--      products.external_provider and commerce_orders.provider CHECK
--      constraints only allow Shopify/manual and SQLite cannot relax a CHECK
--      in place without rebuilding tables that other rows reference
--   5. read views used by the business context so WooCommerce rows are visible
--      to the same reasoning layer as Shopify rows
--   6. a WooCommerce webhook receipt ledger (signature-verified over raw bytes)
--
-- Additive only: no existing table is dropped, rewritten or back-filled.

-- ---------------------------------------------------------------------------
-- 1. OAuth authorization states
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connector_oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- PKCE verifier for providers that support it (Google). Never leaves the
  -- server and is deleted with the state row's expiry.
  code_verifier TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_connector_oauth_states_org
  ON connector_oauth_states(organization_id, expires_at);

-- ---------------------------------------------------------------------------
-- 2. OAuth hand-off sessions
--
-- The provider callback writes the sealed credential payload here and returns
-- only a random ticket id to the browser. The ticket is single-use, expires in
-- 15 minutes and is bound to the organization that started the flow, so a
-- copied ticket cannot be redeemed by another tenant.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connector_oauth_sessions (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payload_encrypted TEXT NOT NULL,
  accounts_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_connector_oauth_sessions_org
  ON connector_oauth_sessions(organization_id, provider, expires_at);

-- ---------------------------------------------------------------------------
-- 3. Refresh-token slot (Google Ads issues one with access_type=offline)
-- ---------------------------------------------------------------------------
ALTER TABLE connector_accounts ADD COLUMN refresh_token_encrypted TEXT;
ALTER TABLE connector_accounts ADD COLUMN token_expires_at TEXT;

-- ---------------------------------------------------------------------------
-- 4a. Provider-neutral catalogue mirror
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS provider_products (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  handle TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Uncategorized',
  price REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  availability_status TEXT NOT NULL DEFAULT 'in_stock'
    CHECK(availability_status IN ('in_stock', 'out_of_stock', 'discontinued')),
  image_urls_json TEXT NOT NULL DEFAULT '[]',
  inventory_quantity INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  external_updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_provider_products_org
  ON provider_products(organization_id, provider);

-- ---------------------------------------------------------------------------
-- 4b. Provider-neutral order mirror
--
-- Same privacy posture as commerce_orders: no customer name, email, phone or
-- address. customer_ref is a one-way hash of the provider's customer id.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS provider_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  order_number TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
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
CREATE INDEX IF NOT EXISTS idx_provider_orders_org
  ON provider_orders(organization_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_provider_orders_updated
  ON provider_orders(organization_id, provider_updated_at);

-- ---------------------------------------------------------------------------
-- 5. Unified read views for the business context
-- ---------------------------------------------------------------------------
CREATE VIEW IF NOT EXISTS products_all AS
  SELECT id, organization_id, title, price, currency, inventory_quantity,
         availability_status, external_id, metadata_json, updated_at
  FROM products
  UNION ALL
  SELECT id, organization_id, title, price, currency, inventory_quantity,
         availability_status, external_id, metadata_json, updated_at
  FROM provider_products;

CREATE VIEW IF NOT EXISTS commerce_orders_all AS
  SELECT id, organization_id, provider, external_id, order_number, currency,
         total_price, financial_status, fulfillment_status, cancelled_at,
         customer_ref, line_items_json, provider_updated_at, received_at
  FROM commerce_orders
  UNION ALL
  SELECT id, organization_id, provider, external_id, order_number, currency,
         total_price, financial_status, fulfillment_status, cancelled_at,
         customer_ref, line_items_json, provider_updated_at, received_at
  FROM provider_orders;

-- ---------------------------------------------------------------------------
-- 6. WooCommerce webhook receipts
--
-- provider_event_id is the X-WC-Webhook-Delivery-ID, unique per tenant so a
-- provider retry is acknowledged without being applied twice.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS woocommerce_webhook_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES connector_accounts(id) ON DELETE SET NULL,
  provider_event_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  signature_verified INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK(status IN ('received', 'processed', 'failed', 'ignored')),
  payload_sha256 TEXT NOT NULL,
  last_error TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT,
  UNIQUE(organization_id, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_woo_webhook_org
  ON woocommerce_webhook_events(organization_id, received_at DESC);
