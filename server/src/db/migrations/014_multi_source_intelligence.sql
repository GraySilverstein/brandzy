-- 014: Multi-source business intelligence foundation.
--
-- Adds the persistence layer for:
--   1. a generic data-source connector framework (accounts, sync state, sync runs)
--   2. normalized metrics from any source (without the legacy 4-value CHECK)
--   3. merchant-scoped persistent business memory with typed kinds
--   4. schema-validated intelligence recommendations + validation findings
--   5. recommendation -> campaign -> outcome learning links
--   6. affiliate recommendation suppressions
--
-- Additive only: no existing table is dropped, rewritten or back-filled.

-- ---------------------------------------------------------------------------
-- 1. Connector accounts (one per connected external account per connector)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connector_accounts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL,
  category TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  credentials_encrypted TEXT,
  credential_fingerprint TEXT,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'connected', 'degraded', 'error', 'disconnected')),
  verification TEXT NOT NULL DEFAULT 'unverified'
    CHECK(verification IN ('verified', 'unverified', 'failed')),
  verified_at TEXT,
  last_sync_at TEXT,
  last_sync_status TEXT,
  error_json TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  connected_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, connector_id, external_account_id)
);
CREATE INDEX IF NOT EXISTS idx_connector_accounts_org
  ON connector_accounts(organization_id, connector_id);

-- ---------------------------------------------------------------------------
-- 2. Per-resource synchronization state (incremental cursors + failure counts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connector_sync_state (
  account_id TEXT NOT NULL REFERENCES connector_accounts(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  connector_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  cursor TEXT,
  watermark_at TEXT,
  last_success_at TEXT,
  last_attempt_at TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  records_total INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (account_id, resource)
);
CREATE INDEX IF NOT EXISTS idx_sync_state_org ON connector_sync_state(organization_id);

-- ---------------------------------------------------------------------------
-- 3. Sync run ledger (resumable, idempotent, inspectable)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connector_sync_runs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL,
  account_id TEXT REFERENCES connector_accounts(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK(mode IN ('initial', 'incremental', 'manual', 'webhook')),
  status TEXT NOT NULL CHECK(status IN ('running', 'succeeded', 'partial', 'failed', 'skipped')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  resources_json TEXT NOT NULL DEFAULT '[]',
  records_ingested INTEGER NOT NULL DEFAULT 0,
  records_skipped INTEGER NOT NULL DEFAULT 0,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  error_code TEXT,
  error_message TEXT,
  idempotency_key TEXT,
  triggered_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_org ON connector_sync_runs(organization_id, started_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_runs_idempotency
  ON connector_sync_runs(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Normalized metrics from any source
--
-- The legacy analytics_observations table hard-codes four allowed sources.
-- Adding a source there would require rewriting a populated table, so new
-- connector metrics land here instead and the context layer unions both.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS metric_observations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL,
  account_id TEXT REFERENCES connector_accounts(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL DEFAULT 'account',
  entity_external_id TEXT,
  entity_local_id TEXT,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  dimensions_json TEXT NOT NULL DEFAULT '{}',
  observed_at TEXT NOT NULL DEFAULT (datetime('now')),
  source_reliability TEXT NOT NULL DEFAULT 'high'
    CHECK(source_reliability IN ('high', 'medium', 'low', 'unverified')),
  UNIQUE(organization_id, connector_id, entity_type, entity_external_id, metric, window_start, window_end)
);
CREATE INDEX IF NOT EXISTS idx_metric_obs_org
  ON metric_observations(organization_id, metric, window_start);
CREATE INDEX IF NOT EXISTS idx_metric_obs_entity
  ON metric_observations(organization_id, entity_type, entity_local_id);

-- ---------------------------------------------------------------------------
-- 5. Persistent merchant memory
--
-- kind encodes epistemic status, so a hypothesis can never be read as a
-- verified fact and a conversation fragment never becomes business truth.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS merchant_memory (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL
    CHECK(kind IN ('verified_fact', 'merchant_preference', 'historical_observation', 'ai_hypothesis', 'conversation_context')),
  memory_key TEXT NOT NULL,
  statement TEXT NOT NULL,
  source TEXT NOT NULL,
  source_ref TEXT,
  evidence_ref_ids_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 1.0,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK(status IN ('active', 'superseded', 'expired', 'deleted')),
  supersedes_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  valid_from TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_active_key
  ON merchant_memory(organization_id, kind, memory_key)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_memory_org ON merchant_memory(organization_id, kind, status);

CREATE TABLE IF NOT EXISTS merchant_memory_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  memory_id TEXT NOT NULL,
  event TEXT NOT NULL
    CHECK(event IN ('created', 'updated', 'superseded', 'expired', 'deleted', 'restored', 'promoted')),
  actor TEXT NOT NULL DEFAULT 'system',
  reason TEXT,
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_memory_events_org ON merchant_memory_events(organization_id, memory_id);

-- ---------------------------------------------------------------------------
-- 6. Intelligence recommendations (provider output + deterministic validation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS intelligence_recommendations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  trace_id TEXT,
  provider TEXT NOT NULL DEFAULT 'deterministic',
  model TEXT,
  objective TEXT NOT NULL,
  business_understanding TEXT NOT NULL DEFAULT '',
  opportunities_json TEXT NOT NULL DEFAULT '[]',
  strategies_json TEXT NOT NULL DEFAULT '[]',
  evidence_ref_ids_json TEXT NOT NULL DEFAULT '[]',
  evidence_quality TEXT NOT NULL DEFAULT 'insufficient'
    CHECK(evidence_quality IN ('insufficient', 'weak', 'moderate', 'strong')),
  evidence_quality_json TEXT NOT NULL DEFAULT '{}',
  validation_status TEXT NOT NULL DEFAULT 'rejected'
    CHECK(validation_status IN ('valid', 'partially_valid', 'rejected')),
  validation_findings_json TEXT NOT NULL DEFAULT '[]',
  missing_context_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK(status IN ('draft', 'approved', 'rejected', 'converted', 'archived')),
  campaign_id TEXT,
  context_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reco_org ON intelligence_recommendations(organization_id, created_at);

CREATE TABLE IF NOT EXISTS recommendation_outcomes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  recommendation_id TEXT NOT NULL REFERENCES intelligence_recommendations(id) ON DELETE CASCADE,
  campaign_id TEXT,
  action_id TEXT,
  outcome_evaluation_id TEXT,
  status TEXT NOT NULL
    CHECK(status IN ('pending', 'achieved', 'not_achieved', 'inconclusive')),
  summary TEXT NOT NULL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  correlation_note TEXT NOT NULL,
  learned_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reco_outcomes_org ON recommendation_outcomes(organization_id, recommendation_id);

-- ---------------------------------------------------------------------------
-- 7. Affiliate suppressions (merchant control over contextual referrals)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS affiliate_suppressions (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  suppressed_by TEXT,
  suppressed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (organization_id, provider)
);
