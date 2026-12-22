-- 036. Generation job claims for idempotent AI work.
--
-- One row per (organization, idempotency_key) while a keyed generation is
-- in flight or completed. The gateway claims the row BEFORE touching credits
-- or providers, so a retried, double-submitted, or concurrently duplicated
-- request replays the stored result instead of running the provider twice.
-- Failed jobs delete their claim so a retry is allowed; stale 'started'
-- claims (worker died mid-flight) may be taken over after CLAIM_TTL_MIN.
-- This table stores job outcomes, never prompts: result_json is the
-- provider's structured return (small, capped by the gateway), while
-- operational cost accounting stays in platform_events.
CREATE TABLE IF NOT EXISTS ai_generation_jobs (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'completed')),
  kind TEXT,
  feature TEXT,
  user_id TEXT,
  campaign_id TEXT,
  result_json TEXT,
  estimated_cost_usd REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (organization_id, idempotency_key)
);
