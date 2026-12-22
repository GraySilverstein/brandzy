-- 018 Governance critic foundation (Nemotron via OpenRouter).
--
-- Brandzy remains the decision-maker. This migration only adds the storage the
-- deterministic engine needs to (a) hold retrieved legal documents and their
-- versions without promoting anything to "verified legislation", and (b)
-- record an independent critic's criticism as immutable, append-only evidence
-- that a human may act on.
--
-- Invariants encoded here:
--   * Retrieved/extracted legal text is NEVER auto-published into
--     governance_provisions. Extraction lands in
--     governance_extracted_provisions with verification_status =
--     'pending_verification' and must be promoted by a human via
--     registerProvision.
--   * A criticism row can never be edited after insert (trigger below), so the
--     record of what the critic said survives reconciliation.
--   * governance_assessments is never written by the critic: reconciliation
--     lives in its own table and the original status is copied, not replaced.
--   * At most one running critic job per assessment (partial unique index).

CREATE TABLE IF NOT EXISTS governance_documents (
  id TEXT PRIMARY KEY,
  -- NULL for jurisdiction-level documents shared by every tenant; set only
  -- when a tenant supplied the document.
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  source_id TEXT REFERENCES governance_sources(id) ON DELETE SET NULL,
  title TEXT,
  authority TEXT,
  official_url TEXT NOT NULL,
  document_type TEXT,
  publication_date TEXT,
  effective_date TEXT,
  version_label TEXT,
  current_version TEXT,
  latest_known_version TEXT,
  content_hash TEXT,
  byte_size INTEGER,
  mime_type TEXT,
  -- 'pending' | 'verified' | 'failed' — only a human operator may set verified.
  verification_status TEXT NOT NULL DEFAULT 'pending',
  retrieval_status TEXT NOT NULL DEFAULT 'pending',
  last_retrieved_at TEXT,
  last_verified_at TEXT,
  supersession_status TEXT NOT NULL DEFAULT 'unknown',
  notes_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_documents_org ON governance_documents(organization_id);
CREATE INDEX IF NOT EXISTS idx_governance_documents_source ON governance_documents(source_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_governance_documents_url_version
  ON governance_documents(official_url, IFNULL(version_label, ''));

CREATE TABLE IF NOT EXISTS governance_document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES governance_documents(id) ON DELETE CASCADE,
  organization_id TEXT,
  version_label TEXT NOT NULL,
  content_hash TEXT,
  -- Extracted plain text of the retrieved document, as retrieved. NULL when
  -- the format could not be read (e.g. PDF without a parser) — never filled
  -- with a reconstruction.
  content_text TEXT,
  bytes INTEGER,
  retrieved_at TEXT NOT NULL,
  -- Legal commencement is never inferred from a publication date.
  legal_effect_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(document_id, version_label)
);

CREATE TABLE IF NOT EXISTS governance_extracted_provisions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES governance_documents(id) ON DELETE CASCADE,
  organization_id TEXT,
  section_identifier TEXT NOT NULL,
  original_text TEXT NOT NULL,
  page_reference TEXT,
  document_version TEXT NOT NULL,
  extraction_confidence REAL NOT NULL DEFAULT 0,
  -- Always pending until a human promotes it through registerProvision.
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(document_id, document_version, section_identifier)
);

CREATE TABLE IF NOT EXISTS governance_critic_runs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  assessment_id TEXT NOT NULL REFERENCES governance_assessments(id) ON DELETE CASCADE,
  -- Brandzy-authored execution state; the model cannot set this.
  status TEXT NOT NULL DEFAULT 'running'
    CHECK(status IN ('running', 'completed', 'incomplete', 'unavailable', 'failed')),
  provider TEXT,
  model TEXT,
  -- What the model *claimed*, kept for audit; never trusted as authority.
  claimed_critic_status TEXT,
  claimed_recommendation TEXT,
  review_summary TEXT,
  limitations_json TEXT NOT NULL DEFAULT '[]',
  tool_execution_json TEXT NOT NULL DEFAULT '{}',
  iterations_used INTEGER NOT NULL DEFAULT 0,
  failed_tool_calls INTEGER NOT NULL DEFAULT 0,
  deduplicated_tool_calls INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  duration_ms INTEGER,
  error_code TEXT,
  error_message TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_critic_runs_assessment
  ON governance_critic_runs(assessment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_governance_critic_runs_org
  ON governance_critic_runs(organization_id);
-- One running job per assessment: a second concurrent run fails at insert.
CREATE UNIQUE INDEX IF NOT EXISTS idx_governance_critic_runs_running
  ON governance_critic_runs(assessment_id) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS governance_critic_items (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES governance_critic_runs(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  assessment_id TEXT NOT NULL,
  finding_id TEXT,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  explanation TEXT NOT NULL,
  provision_ids_json TEXT NOT NULL DEFAULT '[]',
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL,
  recommended_action TEXT NOT NULL DEFAULT '',
  requires_human_review INTEGER NOT NULL DEFAULT 0,
  -- Reference validation: what the model cited vs. what Brandzy could verify.
  valid_provision_ids_json TEXT NOT NULL DEFAULT '[]',
  invalid_provision_ids_json TEXT NOT NULL DEFAULT '[]',
  valid_evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  invalid_evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  reference_valid INTEGER NOT NULL DEFAULT 1,
  rejected_reason TEXT,
  -- The raw model object, preserved verbatim for audit.
  raw_item_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_critic_items_run ON governance_critic_items(run_id);
CREATE INDEX IF NOT EXISTS idx_governance_critic_items_assessment
  ON governance_critic_items(assessment_id);

-- Append-only: criticism that has been recorded cannot be rewritten.
CREATE TRIGGER IF NOT EXISTS trg_governance_critic_items_no_update
BEFORE UPDATE ON governance_critic_items
BEGIN
  SELECT RAISE(ABORT, 'governance_critic_items is append-only');
END;

CREATE TABLE IF NOT EXISTS governance_critic_reconciliations (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES governance_critic_runs(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  assessment_id TEXT NOT NULL,
  -- The deterministic engine's own verdict, copied verbatim.
  original_status TEXT NOT NULL,
  original_evidence_quality TEXT NOT NULL,
  -- Brandzy-calculated outcome. Never copied from the model's recommendation.
  reconciled_status TEXT NOT NULL,
  decision TEXT NOT NULL,
  human_review_required INTEGER NOT NULL DEFAULT 0,
  escalation_reasons_json TEXT NOT NULL DEFAULT '[]',
  applied_rules_json TEXT NOT NULL DEFAULT '[]',
  accepted_item_ids_json TEXT NOT NULL DEFAULT '[]',
  rejected_item_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_critic_recon_org
  ON governance_critic_reconciliations(organization_id);
CREATE INDEX IF NOT EXISTS idx_governance_critic_recon_assessment
  ON governance_critic_reconciliations(assessment_id);
