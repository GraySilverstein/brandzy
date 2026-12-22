-- 035. Deterministic web-research evidence intelligence (Tavily-backed).
--
-- research_runs records every research operation with purpose, feature,
-- usage and cost data so intelligence spend is observable and research and
-- media-generation costs stay separable. Rows are never deleted by account
-- erasure: they contain no document content, only counts, and serve as the
-- audit record of provider spend.
CREATE TABLE IF NOT EXISTS research_runs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT,
  purpose TEXT NOT NULL,
  feature TEXT NOT NULL DEFAULT 'research_run',
  intent TEXT NOT NULL DEFAULT 'general'
    CHECK(intent IN ('general', 'brand', 'reviews', 'competitor', 'market')),
  query_hash TEXT NOT NULL,
  queries_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'running'
    CHECK(status IN ('running', 'completed', 'failed', 'blocked')),
  block_code TEXT,
  documents_retrieved INTEGER NOT NULL DEFAULT 0,
  sources_used INTEGER NOT NULL DEFAULT 0,
  extractions_used INTEGER NOT NULL DEFAULT 0,
  provider_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL,
  cost_basis TEXT NOT NULL DEFAULT 'unpriced'
    CHECK(cost_basis IN ('unpriced', 'configured_rates')),
  duration_ms INTEGER,
  error_json TEXT,
  synthesis_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_research_runs_org_created
  ON research_runs(organization_id, created_at);
CREATE INDEX IF NOT EXISTS idx_research_runs_org_status
  ON research_runs(organization_id, status);

-- Per-subscription research overrides. NULL means the plan default applies;
-- Enterprise-custom coverage is expressed here, never by inventing a plan.
ALTER TABLE subscriptions ADD COLUMN research_monthly_limit INTEGER;
ALTER TABLE subscriptions ADD COLUMN research_concurrent_limit INTEGER;
