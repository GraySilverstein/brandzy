-- 019: Align affiliate_referrals with the canonical affiliate-ledger schema.
--
-- Migration 002 created affiliate_referrals with legacy columns (reasoning,
-- referral_url, disclosed_terms, ...); migration 015's CREATE TABLE IF NOT
-- EXISTS was therefore a no-op on every existing database, leaving the
-- canonical affiliate service (affiliateService.evaluate / recordClick, which
-- use offer_key, disclosure, reason_json, revenue_stream) broken with
-- "no such column" errors. Fresh databases are affected too, because 002
-- always runs first.
--
-- This rebuilds the table to the canonical 015 shape while preserving rows:
-- legacy 'evaluated'/'presented' statuses map onto 'shown', and the legacy
-- evidence snapshot is carried over as the reason payload. No referral URLs
-- are invented or preserved here; links are only ever emitted from the
-- operator-configured programme at request time.

CREATE TABLE IF NOT EXISTS affiliate_referrals_new (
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

INSERT OR IGNORE INTO affiliate_referrals_new (
  id, organization_id, provider, surface, offer_key, disclosure, status,
  reason_json, revenue_stream, estimated_commission_minor, recorded_at, updated_at
)
SELECT
  id,
  organization_id,
  provider,
  'workspace',
  'shopify_adoption',
  disclosed_terms,
  CASE status
    WHEN 'evaluated' THEN 'shown'
    WHEN 'presented' THEN 'shown'
    WHEN 'clicked' THEN 'clicked'
    WHEN 'converted' THEN 'converted'
    ELSE 'shown'
  END,
  evidence_snapshot_json,
  'affiliate',
  NULL,
  created_at,
  updated_at
FROM affiliate_referrals;

DROP TABLE IF EXISTS affiliate_referrals;
ALTER TABLE affiliate_referrals_new RENAME TO affiliate_referrals;
CREATE INDEX IF NOT EXISTS idx_affiliate_referrals_org
  ON affiliate_referrals(organization_id, provider, status);
