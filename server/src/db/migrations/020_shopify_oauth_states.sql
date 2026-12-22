-- 020: Shopify OAuth authorization states (CSRF + replay protection).
--
-- One row per installation attempt. The state token is a 256-bit random
-- value (hex) that binds the Shopify authorization round-trip to the Brandzy
-- organization and user that initiated it. Rows are single-use
-- (consumed_at) and short-lived (expires_at); the callback rejects anything
-- missing, expired, shop-mismatched or already consumed.

CREATE TABLE IF NOT EXISTS shopify_oauth_states (
  state TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_domain TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shopify_oauth_states_org
  ON shopify_oauth_states(organization_id, expires_at);
