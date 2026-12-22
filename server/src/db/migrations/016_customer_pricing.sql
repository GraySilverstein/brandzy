-- 016: Customer-centric dynamic pricing assessments.
--
-- Stores the requirements the merchant supplied (or that were read from
-- authorized connected sources) together with the deterministic recommendation
-- that was presented. The recommendation JSON is the exact object the customer
-- saw, so a later support question can be answered without recomputing rules.
--
-- Additive only. Nothing here replaces pricing_quotes (the internal
-- cost-to-serve record) and no existing table is altered.

CREATE TABLE IF NOT EXISTS pricing_assessments (
  id TEXT PRIMARY KEY,
  -- NULL for an anonymous assessment from the public pricing page. Tenant
  -- isolation checks treat NULL as "no organization data was used".
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id TEXT,
  currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
  kind TEXT NOT NULL
    CHECK(kind IN ('standard_plan', 'tailored_configuration', 'custom_quote', 'insufficient_information')),
  plan_id TEXT,
  price_minor_units INTEGER,
  requirements_json TEXT NOT NULL,
  recommendation_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'presented'
    CHECK(status IN ('presented', 'accepted', 'dismissed')),
  decided_by TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pricing_assessments_org
  ON pricing_assessments(organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pricing_assessments_status
  ON pricing_assessments(organization_id, status);
