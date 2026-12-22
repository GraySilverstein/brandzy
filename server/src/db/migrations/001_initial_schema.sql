-- Brandzy Marketing Platform Core Schema
-- Migration: 001_initial_schema.sql

-- 1. Organizations & Tenancy
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL DEFAULT 'starter' CHECK(tier IN ('starter', 'professional', 'enterprise')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'marketer' CHECK(role IN ('owner', 'admin', 'marketer', 'viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'invited', 'suspended')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_org ON memberships(organization_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Early Access Leads (for Landing Page form preservation)
CREATE TABLE IF NOT EXISTS early_access_leads (
  id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  email TEXT NOT NULL,
  source TEXT DEFAULT 'landing_modal',
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Business Intelligence & Canonical Profile
CREATE TABLE IF NOT EXISTS business_profiles (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  business_name TEXT NOT NULL,
  industry TEXT,
  mission TEXT,
  brand_voice TEXT,
  positioning TEXT,
  target_audience TEXT,
  budget_constraints TEXT,
  preferred_channels TEXT DEFAULT '[]', -- JSON array
  raw_context TEXT,
  updated_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, version)
);
CREATE INDEX IF NOT EXISTS idx_profiles_org ON business_profiles(organization_id);

CREATE TABLE IF NOT EXISTS business_facts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES business_profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK(category IN ('identity', 'product', 'audience', 'positioning', 'competitor', 'channel', 'constraint')),
  statement TEXT NOT NULL,
  fact_type TEXT NOT NULL DEFAULT 'confirmed_fact' CHECK(fact_type IN ('confirmed_fact', 'working_assumption')),
  source TEXT NOT NULL DEFAULT 'onboarding' CHECK(source IN ('onboarding', 'text_chat', 'voice_transcription', 'csv_import', 'shopify_sync')),
  confidence REAL NOT NULL DEFAULT 1.0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_facts_org ON business_facts(organization_id);
CREATE INDEX IF NOT EXISTS idx_facts_profile ON business_facts(profile_id);

CREATE TABLE IF NOT EXISTS profile_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES business_profiles(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  delta_summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  changed_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_history_org ON profile_history(organization_id);

-- 3. Products and Catalogue
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  handle TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT DEFAULT 'Uncategorized',
  price REAL NOT NULL DEFAULT 0.0,
  currency TEXT NOT NULL DEFAULT 'USD',
  availability_status TEXT NOT NULL DEFAULT 'in_stock' CHECK(availability_status IN ('in_stock', 'out_of_stock', 'discontinued')),
  image_urls_json TEXT DEFAULT '[]',
  external_provider TEXT NOT NULL DEFAULT 'manual' CHECK(external_provider IN ('manual', 'shopify')),
  external_id TEXT,
  inventory_quantity INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, handle)
);
CREATE INDEX IF NOT EXISTS idx_products_org ON products(organization_id);
CREATE INDEX IF NOT EXISTS idx_products_external ON products(organization_id, external_provider, external_id);

CREATE TABLE IF NOT EXISTS product_import_jobs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0,
  processed_rows INTEGER NOT NULL DEFAULT 0,
  successful_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'validating', 'importing', 'completed', 'failed')),
  errors_json TEXT DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_org ON product_import_jobs(organization_id);

-- 4. Marketing Strategy
CREATE TABLE IF NOT EXISTS marketing_strategies (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'review', 'approved', 'active', 'archived')),
  profile_version INTEGER NOT NULL DEFAULT 1,
  objectives_json TEXT NOT NULL DEFAULT '[]',
  target_audiences_json TEXT NOT NULL DEFAULT '[]',
  messaging_pillars_json TEXT NOT NULL DEFAULT '[]',
  channel_recommendations_json TEXT NOT NULL DEFAULT '[]',
  content_themes_json TEXT NOT NULL DEFAULT '[]',
  proposed_cadence TEXT NOT NULL DEFAULT '3 posts / week',
  success_metrics_json TEXT NOT NULL DEFAULT '[]',
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  rationale TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_strategies_org ON marketing_strategies(organization_id);

-- 5. Campaigns & Creative Assets
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  strategy_id TEXT REFERENCES marketing_strategies(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  target_audience TEXT NOT NULL,
  target_channels_json TEXT NOT NULL DEFAULT '[]',
  product_ids_json TEXT NOT NULL DEFAULT '[]',
  budget_allocated REAL NOT NULL DEFAULT 0.0,
  currency TEXT NOT NULL DEFAULT 'USD',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  lifecycle_status TEXT NOT NULL DEFAULT 'draft' CHECK(lifecycle_status IN ('draft', 'review', 'approved', 'scheduled', 'publishing', 'published', 'rejected', 'cancelled', 'failed')),
  rejection_reason TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_campaigns_org ON campaigns(organization_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(organization_id, lifecycle_status);

CREATE TABLE IF NOT EXISTS creative_assets (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  asset_type TEXT NOT NULL CHECK(asset_type IN ('caption', 'ad_copy', 'email_copy', 'graphic_prompt', 'story_concept')),
  channel TEXT NOT NULL DEFAULT 'general' CHECK(channel IN ('instagram', 'facebook', 'email', 'general')),
  title TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  is_approved INTEGER NOT NULL DEFAULT 0,
  approved_version INTEGER,
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assets_campaign ON creative_assets(campaign_id);
CREATE INDEX IF NOT EXISTS idx_assets_org ON creative_assets(organization_id);

CREATE TABLE IF NOT EXISTS creative_asset_versions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES creative_assets(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  metadata_json TEXT DEFAULT '{}',
  storage_url TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(asset_id, version)
);
CREATE INDEX IF NOT EXISTS idx_asset_versions ON creative_asset_versions(asset_id);

-- 6. Approval, Scheduling & Calendar
CREATE TABLE IF NOT EXISTS publishing_jobs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES creative_assets(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('instagram', 'facebook', 'email', 'general')),
  scheduled_time TEXT NOT NULL,
  executed_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'executing', 'published', 'failed', 'cancelled')),
  provider_post_id TEXT,
  error_details TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_publishing_jobs_org ON publishing_jobs(organization_id);
CREATE INDEX IF NOT EXISTS idx_publishing_jobs_scheduled ON publishing_jobs(status, scheduled_time);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  publishing_job_id TEXT REFERENCES publishing_jobs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  channel TEXT NOT NULL,
  event_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_org ON calendar_events(organization_id);

-- 7. Social Accounts & Integrations
CREATE TABLE IF NOT EXISTS social_accounts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('instagram', 'facebook')),
  account_name TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  access_token_encrypted TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected', 'expired', 'disconnected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, provider, provider_account_id)
);

CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('shopify', 'custom_webhook')),
  store_domain TEXT NOT NULL,
  access_token_encrypted TEXT NOT NULL,
  scopes_json TEXT DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'error', 'disconnected')),
  last_sync_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, provider, store_domain)
);

-- 8. Brandzy Uplift (Store Audits & Dependency-Aware Proposals)
CREATE TABLE IF NOT EXISTS store_audits (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  store_url TEXT NOT NULL,
  overall_score INTEGER NOT NULL,
  findings_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_store_audits_org ON store_audits(organization_id);

CREATE TABLE IF NOT EXISTS uplift_proposals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  audit_id TEXT NOT NULL REFERENCES store_audits(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK(change_type IN ('meta_description', 'product_copy', 'cta_enhancement', 'schema_markup', 'pricing_clarity')),
  target_resource TEXT NOT NULL,
  title TEXT NOT NULL,
  reasoning TEXT NOT NULL,
  before_state TEXT NOT NULL,
  after_state TEXT NOT NULL,
  prerequisite_ids_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed', 'approved', 'rejected', 'executed', 'rolled_back')),
  executed_at TEXT,
  rollback_supported INTEGER NOT NULL DEFAULT 1,
  rollback_data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_uplift_proposals_org ON uplift_proposals(organization_id);
CREATE INDEX IF NOT EXISTS idx_uplift_proposals_audit ON uplift_proposals(audit_id);

-- 9. Analytics Observations & Insights
CREATE TABLE IF NOT EXISTS analytics_observations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK(source IN ('shopify', 'instagram', 'facebook', 'google_ads')),
  metric_name TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  time_window_start TEXT NOT NULL,
  time_window_end TEXT NOT NULL,
  campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  asset_id TEXT REFERENCES creative_assets(id) ON DELETE SET NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  retrieved_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_analytics_org ON analytics_observations(organization_id);
CREATE INDEX IF NOT EXISTS idx_analytics_metric ON analytics_observations(organization_id, metric_name, time_window_start);

-- 10. Privacy & DPDP Act Compliance
CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('marketing_planning', 'ai_strategy_generation', 'voice_processing', 'analytics_tracking', 'commerce_integration')),
  is_granted INTEGER NOT NULL DEFAULT 1,
  consent_notice_version TEXT NOT NULL,
  ip_address TEXT,
  granted_at TEXT DEFAULT (datetime('now')),
  withdrawn_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_consent_org_user ON consent_records(organization_id, user_id);

CREATE TABLE IF NOT EXISTS data_subject_requests (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK(request_type IN ('access', 'correction', 'erasure')),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted', 'in_review', 'completed', 'rejected')),
  details_json TEXT DEFAULT '{}',
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 11. Background Jobs & Idempotency
CREATE TABLE IF NOT EXISTS background_jobs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_run_at TEXT NOT NULL DEFAULT (datetime('now')),
  locked_at TEXT,
  locked_by TEXT,
  last_error TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_jobs_status_run ON background_jobs(status, next_run_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_code INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  UNIQUE(organization_id, key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at);

-- 12. Structured Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  correlation_id TEXT,
  ip_address TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(organization_id);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(organization_id, action);
