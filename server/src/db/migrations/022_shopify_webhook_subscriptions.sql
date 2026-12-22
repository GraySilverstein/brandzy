-- 022: Shopify webhook subscription health.
--
-- Registration itself is idempotent (see ShopifyAdminClient.registerWebhookSubscriptions),
-- but a successful call is not proof that the subscriptions still exist later:
-- a merchant can delete them, an app reinstall can drop them, or a single topic
-- can be rejected while the others succeed. This table records what Brandzy
-- believes it registered, when it last verified it against Shopify, and what is
-- still missing, so operators can see drift instead of discovering it when an
-- order never arrives.
--
-- States:
--   registered -> Brandzy created the subscription
--   existing   -> Shopify already had an identical subscription
--   failed     -> Shopify rejected that topic (last_error holds the reason)
--   missing    -> required topic was not present at the last reconciliation
--
-- No credential material is stored here; only topic names and states.

CREATE TABLE IF NOT EXISTS shopify_webhook_subscriptions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  store_domain TEXT NOT NULL,
  topic TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'missing'
    CHECK(state IN ('registered', 'existing', 'failed', 'missing')),
  subscription_id TEXT,
  callback_url TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_checked_at TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, store_domain, topic)
);
CREATE INDEX IF NOT EXISTS idx_shopify_webhook_subs_org
  ON shopify_webhook_subscriptions(organization_id, store_domain);
CREATE INDEX IF NOT EXISTS idx_shopify_webhook_subs_state
  ON shopify_webhook_subscriptions(state);
