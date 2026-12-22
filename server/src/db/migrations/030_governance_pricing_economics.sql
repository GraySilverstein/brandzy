-- 030: Governance operations continuity + regional pricing + unit economics.
--
-- Additive only. No existing table is altered in a destructive way and no
-- existing row is modified. Historical reports, subscriptions and payment
-- records are preserved by construction.

-- ---------------------------------------------------------------------------
-- Governance operations: alerts, review tasks, retrieval history, freshness runs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS governance_alerts (
  id TEXT PRIMARY KEY,
  alert_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info','warning','critical')),
  title TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  source_id TEXT REFERENCES governance_sources(id) ON DELETE SET NULL,
  provision_id TEXT REFERENCES governance_provisions(id) ON DELETE SET NULL,
  check_key TEXT,
  report_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','acknowledged','resolved')),
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_alerts_status ON governance_alerts(status, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_governance_alerts_kind ON governance_alerts(kind, status);

CREATE TABLE IF NOT EXISTS governance_review_tasks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source_id TEXT REFERENCES governance_sources(id) ON DELETE CASCADE,
  provision_id TEXT REFERENCES governance_provisions(id) ON DELETE CASCADE,
  check_key TEXT,
  priority INTEGER NOT NULL DEFAULT 50,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_review','resolved','dismissed')),
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_governance_review_tasks_status ON governance_review_tasks(status, priority DESC);
CREATE INDEX IF NOT EXISTS idx_governance_review_tasks_source ON governance_review_tasks(source_id);

CREATE TABLE IF NOT EXISTS governance_retrieval_attempts (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES governance_sources(id) ON DELETE CASCADE,
  attempted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  http_status INTEGER,
  content_hash TEXT,
  result TEXT NOT NULL DEFAULT 'unknown' CHECK(result IN ('unchanged','changed','unavailable','error','unknown')),
  error TEXT,
  latency_ms INTEGER,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_governance_retrieval_source ON governance_retrieval_attempts(source_id, attempted_at DESC);

CREATE TABLE IF NOT EXISTS governance_freshness_runs (
  id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  stats_json TEXT NOT NULL DEFAULT '{}'
);

-- ---------------------------------------------------------------------------
-- Platform MFA (TOTP). Secrets are stored sealed; verification never logs codes.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS platform_admin_mfa (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_encrypted TEXT NOT NULL,
  enrolled_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_verified_at TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

CREATE TABLE IF NOT EXISTS platform_admin_mfa_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL DEFAULT 'privileged_action',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  verified_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_platform_mfa_challenges_user ON platform_admin_mfa_challenges(user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Regional price books. Plan identity is stable; regional price is a row.
-- Existing subscriptions/payment rows are untouched: this is the catalogue for
-- new sales and recommendations, not a rewrite of history.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS regional_price_books (
  id TEXT PRIMARY KEY,
  region TEXT NOT NULL CHECK(region IN ('IN','INTL')),
  plan_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  product_category TEXT NOT NULL CHECK(product_category IN ('marketing','business_brain','combined')),
  currency TEXT NOT NULL CHECK(currency IN ('INR','USD')),
  monthly_minor_units INTEGER,
  annual_minor_units INTEGER,
  billing_provider TEXT NOT NULL CHECK(billing_provider IN ('razorpay','paddle','custom')),
  provider_price_id TEXT,
  entitlements_json TEXT NOT NULL DEFAULT '{}',
  seat_limit INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(region, plan_key, version)
);
CREATE INDEX IF NOT EXISTS idx_price_books_region ON regional_price_books(region, active);

-- Provisional cost budgets for simulation. Clearly labelled as assumptions,
-- never presented to customers, editable by authorized internal users.
CREATE TABLE IF NOT EXISTS plan_cost_budgets (
  id TEXT PRIMARY KEY,
  region TEXT NOT NULL CHECK(region IN ('IN','INTL')),
  plan_key TEXT NOT NULL,
  currency TEXT NOT NULL CHECK(currency IN ('INR','USD')),
  ai_budget_minor_units INTEGER NOT NULL,
  servicing_budget_minor_units INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(region, plan_key, version)
);

-- ---------------------------------------------------------------------------
-- Cost telemetry: actual measured consumption, never secrets or content.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS cost_telemetry (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  feature TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_minor_units INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  request_id TEXT,
  subscription_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_cost_telemetry_org ON cost_telemetry(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cost_telemetry_feature ON cost_telemetry(feature, created_at DESC);

-- ---------------------------------------------------------------------------
-- Paddle webhook receipts. Mirrors the Razorpay pipeline: verify -> persist ->
-- enqueue. Acknowledgement means receipt recorded, never money applied.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS paddle_webhook_events (
  id TEXT PRIMARY KEY,
  provider_event_id TEXT NOT NULL UNIQUE,
  topic TEXT NOT NULL,
  organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','queued','processed','ignored','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_paddle_events_org ON paddle_webhook_events(organization_id, created_at DESC);

-- Provider-agnostic link between local billing records and gateway objects.
CREATE TABLE IF NOT EXISTS billing_provider_links (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('razorpay','paddle')),
  provider_object TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  local_order_id TEXT,
  local_subscription_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(provider, provider_object, provider_id)
);
CREATE INDEX IF NOT EXISTS idx_billing_links_org ON billing_provider_links(organization_id, provider);
