-- 026: Business Discovery.
--
-- Two free assessment journeys (idea validation, existing-business assessment),
-- versioned reports and the business objectives that reports can be turned
-- into. Additive only: no existing table is altered and nothing here is
-- referenced by tenant routes except through the discovery API, which scopes
-- every query by organization_id.
--
-- Anonymous visitors can start an assessment, so `owner_user_id` and
-- `organization_id` are nullable. That is the *only* way anonymous rows differ
-- from organization rows, and they are:
--   * reachable solely by presenting the opaque token whose hash is stored
--     below (the raw token is never persisted or logged),
--   * given an `expires_at` so they cannot accumulate forever,
--   * transferred to an account only through a token-verified claim that
--     refuses rows that already have an owner.
--
-- `anonymous_ip_hash` exists only to enforce a per-visitor daily quota. It is a
-- salted hash, not an address, and it is cleared when a row is claimed.

CREATE TABLE IF NOT EXISTS discovery_assessments (
  id TEXT PRIMARY KEY,
  assessment_type TEXT NOT NULL CHECK(assessment_type IN ('idea', 'business')),
  status TEXT NOT NULL DEFAULT 'complete' CHECK(status IN ('complete', 'expired', 'deleted')),
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  anonymous_token_hash TEXT,
  anonymous_ip_hash TEXT,
  input_json TEXT NOT NULL DEFAULT '{}',
  goals_json TEXT NOT NULL DEFAULT '[]',
  custom_goal TEXT,
  horizon TEXT,
  consent_at TEXT NOT NULL,
  retention_days INTEGER NOT NULL DEFAULT 30,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_discovery_owner ON discovery_assessments(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_org ON discovery_assessments(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_token ON discovery_assessments(anonymous_token_hash);
CREATE INDEX IF NOT EXISTS idx_discovery_expiry ON discovery_assessments(expires_at);

-- One row per generated report. A new generation always inserts; nothing is
-- overwritten, so historical assessments stay comparable.
CREATE TABLE IF NOT EXISTS discovery_reports (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES discovery_assessments(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  report_json TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  ai_used INTEGER NOT NULL DEFAULT 0,
  generated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(assessment_id, version)
);
CREATE INDEX IF NOT EXISTS idx_discovery_reports_assessment ON discovery_reports(assessment_id, version DESC);

-- Business objectives belong to an organization. A report may seed them; the
-- objective outlives the report and is never exposed across tenants.
CREATE TABLE IF NOT EXISTS discovery_objectives (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  assessment_id TEXT REFERENCES discovery_assessments(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  detail TEXT,
  horizon TEXT,
  metric TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'achieved', 'archived')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_discovery_objectives_org ON discovery_objectives(organization_id, status, created_at DESC);
