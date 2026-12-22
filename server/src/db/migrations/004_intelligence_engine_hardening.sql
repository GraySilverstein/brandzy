-- Migration: 004_intelligence_engine_hardening.sql
-- Layered Intelligence Architecture: Action Plans, User Corrections, and Background Orchestration Reliability

-- 1. Action Plans Generated from Validated Opportunities (Layer 8)
CREATE TABLE IF NOT EXISTS action_plans (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  desired_outcome TEXT NOT NULL,
  ordered_actions_json TEXT NOT NULL DEFAULT '[]',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  required_integrations_json TEXT NOT NULL DEFAULT '[]',
  budget_constraints_json TEXT NOT NULL DEFAULT '{}',
  approval_requirements_json TEXT NOT NULL DEFAULT '{}',
  risks_and_recovery_json TEXT NOT NULL DEFAULT '{}',
  verification_requirements_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'awaiting_approval', 'approved', 'in_progress', 'completed', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_action_plans_org ON action_plans(organization_id);
CREATE INDEX IF NOT EXISTS idx_action_plans_opp ON action_plans(opportunity_id);

-- 2. User Context Corrections & Grounding Audit (Layer 2)
CREATE TABLE IF NOT EXISTS user_context_corrections (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  fact_id TEXT,
  prior_statement TEXT NOT NULL,
  corrected_statement TEXT NOT NULL,
  user_id TEXT NOT NULL,
  rationale TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_user_corrections_org ON user_context_corrections(organization_id);
