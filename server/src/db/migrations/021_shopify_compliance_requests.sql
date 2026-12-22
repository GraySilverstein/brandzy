-- 021: Shopify privacy-law compliance requests.
--
-- Durable record of the three mandatory compliance webhooks
-- (customers/data_request, customers/redact, shop/redact). Shopify requires an
-- acknowledgement within the delivery and completion within 30 days; this table
-- is the audit trail that proves both.
--
-- Privacy posture (deliberate, see docs/SECURITY.md):
--   * No direct identifiers are persisted. The customer is referenced only by
--     the pseudonymous `shopify_customer_<id>` value Brandzy already stores on
--     orders (customer_ref); the webhook's email/phone fields are discarded on
--     receipt and never written to disk or logs.
--   * `orders_referenced` is a count, never the order identifiers themselves.
--   * Financial totals stay intact after redaction because they are the
--     merchant's own accounting records; only the customer reference is removed.

CREATE TABLE IF NOT EXISTS shopify_compliance_requests (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  shop_domain TEXT NOT NULL,
  shop_id TEXT,
  topic TEXT NOT NULL CHECK(topic IN ('customers/data_request', 'customers/redact', 'shop/redact')),
  customer_ref TEXT,
  orders_referenced INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received', 'completed', 'ignored')),
  detail TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  UNIQUE(shop_domain, topic, received_at, customer_ref)
);
CREATE INDEX IF NOT EXISTS idx_shopify_compliance_shop
  ON shopify_compliance_requests(shop_domain, topic, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_shopify_compliance_org
  ON shopify_compliance_requests(organization_id, received_at DESC);
