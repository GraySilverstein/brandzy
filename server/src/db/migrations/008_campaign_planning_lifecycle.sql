-- Migration: 008_campaign_planning_lifecycle.sql
-- Natural-language campaign planning: versioned plans, draft source tracking,
-- retry idempotency, and approval-to-plan binding.
--
-- Additive and non-destructive. No existing table is rebuilt or dropped.

-- ---------------------------------------------------------------------------
-- 1. Campaign provenance and retry safety.
--    source: how the draft was created (manual form, natural language, strategy).
--    client_request_id: caller-supplied idempotency key; a retried from-text
--      request with the same key returns the original draft instead of a copy.
--    approved_plan_version: the plan version the last approval bound to. A
--      material edit after approval clears it, invalidating the approval.
--    last_material_change_at: when the campaign body last changed (audit aid).
-- ---------------------------------------------------------------------------
ALTER TABLE campaigns ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'
  CHECK(source IN ('manual', 'natural_language', 'strategy'));
ALTER TABLE campaigns ADD COLUMN client_request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_campaigns_client_request
  ON campaigns(organization_id, client_request_id) WHERE client_request_id IS NOT NULL;
ALTER TABLE campaigns ADD COLUMN approved_plan_version INTEGER;
ALTER TABLE campaigns ADD COLUMN last_material_change_at TEXT;

-- ---------------------------------------------------------------------------
-- 2. Versioned campaign plans.
--    Every from-text draft and every revision persists a full plan snapshot:
--    the structured plan, the explicit assumptions, the open questions, the
--    evidence references it was grounded in, and the raw input text.
--    Approval binds to (campaign_id, version); editing creates a new version
--    and clears approved_plan_version on the campaign row.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS campaign_plan_versions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  input_text TEXT NOT NULL DEFAULT '',
  plan_json TEXT NOT NULL DEFAULT '{}',
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  questions_json TEXT NOT NULL DEFAULT '[]',
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(campaign_id, version)
);
CREATE INDEX IF NOT EXISTS idx_plan_versions_campaign
  ON campaign_plan_versions(campaign_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_plan_versions_org
  ON campaign_plan_versions(organization_id, created_at DESC);
