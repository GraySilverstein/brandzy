-- Migration: 002_intelligence_and_monetization.sql
-- Brandzy Shared Intelligence Architecture, Controlled Execution Lifecycle & Revenue Separation

-- 1. Shared Opportunities (Unified Marketing & Commerce Intelligence)
CREATE TABLE IF NOT EXISTS opportunities (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK(category IN ('inventory_visibility', 'creative_coverage', 'conversion_rate_optimization', 'channel_expansion', 'storefront_readiness', 'margin_defense')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  affected_entities_json TEXT NOT NULL DEFAULT '[]',
  evidence_json TEXT NOT NULL DEFAULT '{}',
  reasoning TEXT NOT NULL,
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 1.0,
  urgency REAL NOT NULL DEFAULT 1.0,
  cost_effort REAL NOT NULL DEFAULT 1.0,
  risk_factor REAL NOT NULL DEFAULT 0.2,
  priority_score REAL NOT NULL DEFAULT 0.0,
  recommended_action_json TEXT NOT NULL DEFAULT '{}',
  required_permissions_json TEXT NOT NULL DEFAULT '[]',
  requires_human_approval INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'discovered' CHECK(status IN ('discovered', 'prioritized', 'in_progress', 'completed', 'dismissed', 'conflicted')),
  outcome_evaluation_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_opportunities_org ON opportunities(organization_id);
CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_opportunities_priority ON opportunities(organization_id, priority_score DESC);

-- 2. Controlled Action Execution Lifecycle (Proposed -> Validated -> Awaiting Approval -> Authorized -> Executing -> Verified/Failed)
CREATE TABLE IF NOT EXISTS opportunity_actions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL,
  target_resource TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed', 'validated', 'awaiting_approval', 'authorized', 'executing', 'verified', 'failed', 'rolled_back')),
  idempotency_key TEXT NOT NULL UNIQUE,
  authorized_by TEXT REFERENCES users(id),
  authorized_at TEXT,
  executed_at TEXT,
  verified_at TEXT,
  execution_record_json TEXT DEFAULT '{}',
  verification_result_json TEXT DEFAULT '{}',
  error_details TEXT,
  rollback_supported INTEGER NOT NULL DEFAULT 0,
  rollback_data_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_opp_actions_org ON opportunity_actions(organization_id);
CREATE INDEX IF NOT EXISTS idx_opp_actions_opp ON opportunity_actions(opportunity_id);
CREATE INDEX IF NOT EXISTS idx_opp_actions_status ON opportunity_actions(status);

-- 3. Subscriptions & Server-Side Entitlements (Integer Minor Units in INR / USD)
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL CHECK(plan_id IN ('starter', 'premium', 'enterprise')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency IN ('INR', 'USD')),
  amount_minor_units INTEGER NOT NULL,
  interval TEXT NOT NULL DEFAULT 'monthly' CHECK(interval IN ('monthly', 'yearly')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'past_due', 'cancelled', 'trialing')),
  active_campaign_limit INTEGER NOT NULL DEFAULT 3,
  connected_channels_limit INTEGER NOT NULL DEFAULT 2,
  automated_uplift_enabled INTEGER NOT NULL DEFAULT 0,
  current_period_start TEXT NOT NULL DEFAULT (datetime('now')),
  current_period_end TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_org ON subscriptions(organization_id);

-- 4. Disclosed Affiliate Referrals (Strict Technical Separation from Intelligence Engine)
CREATE TABLE IF NOT EXISTS affiliate_referrals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('shopify', 'domain_registrar', 'hosting')),
  reasoning TEXT NOT NULL,
  evidence_snapshot_json TEXT NOT NULL DEFAULT '{}',
  disclosed_terms TEXT NOT NULL,
  referral_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'evaluated' CHECK(status IN ('evaluated', 'presented', 'clicked', 'converted')),
  commission_tracking_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_affiliate_org ON affiliate_referrals(organization_id);
