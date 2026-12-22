-- Migration: 003_master_intelligence_architecture.sql
-- Brandzy Master Intelligence Engine: Canonical Context, Evidence Ledger, Specialist Graph, Pricing Policy & Outcome Learning

-- 1. Canonical Versioned Business Context (Deep Tenant-Scoped Representation)
CREATE TABLE IF NOT EXISTS canonical_business_contexts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  operating_region TEXT NOT NULL DEFAULT 'IN',
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency IN ('INR', 'USD')),
  tax_context_json TEXT NOT NULL DEFAULT '{"gst_registered": true, "tax_rate": 0.18}',
  business_model TEXT NOT NULL DEFAULT 'ecommerce',
  industry TEXT,
  maturity_stage TEXT NOT NULL DEFAULT 'growth' CHECK(maturity_stage IN ('early_stage', 'growth', 'scaling', 'established')),
  operating_constraints_json TEXT NOT NULL DEFAULT '{"weekly_time_hours": 10, "staff_count": 2, "max_monthly_ad_budget": 50000}',
  revenue_objective_json TEXT NOT NULL DEFAULT '{"target_growth_pct": 25, "focus_margin_pct": 40}',
  enabled_capabilities_json TEXT NOT NULL DEFAULT '["marketing_strategy", "creative_synthesis", "catalog_sync", "inventory_governance"]',
  active_conflicts_json TEXT NOT NULL DEFAULT '[]',
  unresolved_questions_json TEXT NOT NULL DEFAULT '[]',
  provenance_summary_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, version)
);
CREATE INDEX IF NOT EXISTS idx_canonical_ctx_org ON canonical_business_contexts(organization_id, version DESC);

-- 2. Evidence & Provenance Ledger
CREATE TABLE IF NOT EXISTS evidence_records (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  source TEXT NOT NULL,
  observation_text TEXT NOT NULL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  confidence REAL NOT NULL DEFAULT 1.0,
  reliability TEXT NOT NULL DEFAULT 'high' CHECK(reliability IN ('high', 'medium', 'low', 'unverified')),
  observed_at TEXT NOT NULL DEFAULT (datetime('now')),
  freshness_expiry TEXT,
  context_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_evidence_org ON evidence_records(organization_id);
CREATE INDEX IF NOT EXISTS idx_evidence_entity ON evidence_records(organization_id, entity_type, entity_id);

-- 3. Intelligence Orchestration Traces & Specialist Task Results
CREATE TABLE IF NOT EXISTS intelligence_traces (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  user_request TEXT NOT NULL,
  intent_objective TEXT NOT NULL,
  target_entities_json TEXT NOT NULL DEFAULT '[]',
  selected_specialists_json TEXT NOT NULL DEFAULT '[]',
  dependency_graph_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('in_progress', 'completed', 'partially_failed', 'failed')),
  context_version INTEGER NOT NULL,
  execution_time_ms INTEGER NOT NULL DEFAULT 0,
  estimated_cost_minor_units INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_traces_org ON intelligence_traces(organization_id);
CREATE INDEX IF NOT EXISTS idx_traces_corr ON intelligence_traces(correlation_id);

CREATE TABLE IF NOT EXISTS intelligence_task_results (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL REFERENCES intelligence_traces(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  specialist_name TEXT NOT NULL,
  layer TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('queued', 'running', 'completed', 'failed', 'skipped')),
  findings_json TEXT NOT NULL DEFAULT '[]',
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  uncertainty_notes TEXT,
  proposed_actions_json TEXT NOT NULL DEFAULT '[]',
  execution_time_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_results_trace ON intelligence_task_results(trace_id);
CREATE INDEX IF NOT EXISTS idx_task_results_org ON intelligence_task_results(organization_id);

-- 4. Versioned Pricing Policy & Deterministic Minor-Unit Quotes
CREATE TABLE IF NOT EXISTS pricing_policies (
  version INTEGER PRIMARY KEY,
  currency TEXT NOT NULL DEFAULT 'INR',
  min_gross_margin REAL NOT NULL DEFAULT 0.65,
  payment_gateway_fee_percent REAL NOT NULL DEFAULT 0.02,
  tax_percent REAL NOT NULL DEFAULT 0.18,
  standard_starter_minor_units INTEGER NOT NULL DEFAULT 89900,  -- ₹899 / mo
  standard_premium_minor_units INTEGER NOT NULL DEFAULT 299900, -- ₹2,999 / mo
  standard_enterprise_minor_units INTEGER NOT NULL DEFAULT 799900, -- ₹7,999 / mo
  base_compute_minor_units INTEGER NOT NULL DEFAULT 15000,      -- ₹150 / mo
  per_active_campaign_minor_units INTEGER NOT NULL DEFAULT 3500, -- ₹35 / campaign
  per_channel_sync_minor_units INTEGER NOT NULL DEFAULT 2500,    -- ₹25 / channel
  uplift_engine_minor_units INTEGER NOT NULL DEFAULT 40000,     -- ₹400 / mo
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pricing_quotes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  policy_version INTEGER NOT NULL REFERENCES pricing_policies(version),
  context_version INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  essential_capabilities_json TEXT NOT NULL DEFAULT '[]',
  optional_capabilities_json TEXT NOT NULL DEFAULT '[]',
  deferred_capabilities_json TEXT NOT NULL DEFAULT '[]',
  irrelevant_capabilities_json TEXT NOT NULL DEFAULT '[]',
  cost_to_serve_minor_units INTEGER NOT NULL,
  min_sustainable_price_minor_units INTEGER NOT NULL,
  recommended_price_minor_units INTEGER NOT NULL,
  standard_starter_price_minor_units INTEGER NOT NULL,
  standard_premium_price_minor_units INTEGER NOT NULL,
  pricing_breakdown_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pricing_quotes_org ON pricing_quotes(organization_id, is_active);

-- Seed initial default pricing policy (Version 1)
INSERT OR IGNORE INTO pricing_policies (
  version, currency, min_gross_margin, payment_gateway_fee_percent, tax_percent,
  standard_starter_minor_units, standard_premium_minor_units, standard_enterprise_minor_units,
  base_compute_minor_units, per_active_campaign_minor_units, per_channel_sync_minor_units,
  uplift_engine_minor_units, is_active
) VALUES (
  1, 'INR', 0.65, 0.02, 0.18,
  89900, 299900, 799900,
  15000, 3500, 2500,
  40000, 1
);

-- 5. Outcome Evaluations & Evidence-Linked Telemetry
CREATE TABLE IF NOT EXISTS outcome_evaluations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  action_id TEXT NOT NULL REFERENCES opportunity_actions(id) ON DELETE CASCADE,
  baseline_metrics_json TEXT NOT NULL DEFAULT '{}',
  observed_metrics_json TEXT NOT NULL DEFAULT '{}',
  time_window_start TEXT NOT NULL,
  time_window_end TEXT NOT NULL,
  attribution_uncertainty REAL NOT NULL DEFAULT 0.2,
  correlation_vs_causation_notes TEXT NOT NULL,
  success_criteria_met INTEGER NOT NULL DEFAULT 0,
  cost_consumed_minor_units INTEGER NOT NULL DEFAULT 0,
  learning_takeaways TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_outcomes_org ON outcome_evaluations(organization_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_action ON outcome_evaluations(action_id);
