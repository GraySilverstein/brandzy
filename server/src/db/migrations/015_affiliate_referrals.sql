-- 015: Contextual affiliate referrals (separate revenue stream, merchant controlled).
--
-- Referrals are recorded here and never mixed with subscription or credit
-- revenue. No row can be created without a configured programme (the service
-- refuses), and a merchant suppression removes the offer from every surface.

CREATE TABLE IF NOT EXISTS affiliate_referrals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  surface TEXT NOT NULL DEFAULT 'workspace',
  offer_key TEXT NOT NULL,
  disclosure TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'shown'
    CHECK(status IN ('shown', 'clicked', 'dismissed', 'converted', 'reversed')),
  reason_json TEXT NOT NULL DEFAULT '[]',
  revenue_stream TEXT NOT NULL DEFAULT 'affiliate' CHECK(revenue_stream = 'affiliate'),
  estimated_commission_minor INTEGER,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_affiliate_referrals_org
  ON affiliate_referrals(organization_id, provider, status);
