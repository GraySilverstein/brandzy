-- 042: Append-only product price history ledger.
--
-- Shopify price changes previously overwrote products.price and
-- product_variants.price in place, destroying the temporal record the
-- Business Brain needs for margin and replenishment reasoning. This table
-- records every detected product/variant price change as an immutable row:
-- writers only INSERT (no UPDATE/DELETE path exists in the services), and
-- each entry pins what changed, when, from which source event, and in which
-- currency. Initial catalogue entries are recorded with price_old NULL and
-- change_type 'initial' so the ledger is complete from first sight.
CREATE TABLE IF NOT EXISTS product_price_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
  price_old REAL,
  price_new REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  change_type TEXT NOT NULL DEFAULT 'change' CHECK(change_type IN ('initial', 'change')),
  source TEXT NOT NULL DEFAULT 'shopify_sync' CHECK(source IN ('shopify_sync', 'shopify_webhook', 'csv_import', 'manual')),
  external_event_id TEXT,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_price_history_product ON product_price_history(organization_id, product_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_price_history_variant ON product_price_history(organization_id, variant_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_price_history_recent ON product_price_history(organization_id, recorded_at DESC);
