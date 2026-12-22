-- 040: Versioned Growth Briefs (evidence-backed business intelligence artifact).
--
-- One row per generated Brief version. History is immutable: a regeneration
-- inserts a new version and marks the previous 'ready' row 'superseded';
-- rows are never updated in place except for the generating→ready/failed
-- transition of the row the worker owns. Evidence is pinned at generation
-- time (context_version + evidence_ids_json) so a Brief is always traceable
-- to what Brandzy actually knew. Expensive generation never runs inline: the
-- request path only inserts the 'generating' row and enqueues a
-- background job; the worker fills in the sections.
CREATE TABLE IF NOT EXISTS growth_briefs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'generating' CHECK (status IN ('generating', 'ready', 'failed', 'superseded')),
  context_version INTEGER,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  sections_json TEXT NOT NULL DEFAULT '{}',
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  unknowns_json TEXT NOT NULL DEFAULT '[]',
  validation_json TEXT,
  model_version TEXT,
  prompt_version TEXT NOT NULL DEFAULT 'brief-v1',
  content_fingerprint TEXT,
  generation_reason TEXT,
  client_key TEXT,
  supersedes_id TEXT REFERENCES growth_briefs(id),
  job_id TEXT,
  error TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (organization_id, version)
);
CREATE INDEX IF NOT EXISTS idx_growth_briefs_org_status ON growth_briefs(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_growth_briefs_org_version ON growth_briefs(organization_id, version DESC);
