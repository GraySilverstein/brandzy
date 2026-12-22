-- 029: Governance evidence operations.
--
-- Additive only. The regulatory library keeps its existing tables and gains:
--   * operator workflow metadata (status lifecycle, expiry, verifier, rationale),
--   * provision-level verification metadata,
--   * append-only evidence events and immutable snapshots,
--   * a citation ledger so a source can be traced to the reports that used it.
--
-- Nothing here rewrites a historical report. Reports stay byte-for-byte as
-- generated; the citation ledger is metadata that can be flagged when the
-- underlying evidence later expires or is withdrawn.

ALTER TABLE governance_sources ADD COLUMN applicable_categories_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE governance_sources ADD COLUMN expiry_date TEXT;
ALTER TABLE governance_sources ADD COLUMN last_verified_at TEXT;
ALTER TABLE governance_sources ADD COLUMN verified_by TEXT;
ALTER TABLE governance_sources ADD COLUMN verification_rationale TEXT;
ALTER TABLE governance_sources ADD COLUMN original_reference TEXT;
ALTER TABLE governance_sources ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

ALTER TABLE governance_provisions ADD COLUMN provision_title TEXT;
ALTER TABLE governance_provisions ADD COLUMN jurisdiction TEXT;
ALTER TABLE governance_provisions ADD COLUMN applicability_conditions TEXT;
ALTER TABLE governance_provisions ADD COLUMN effective_date TEXT;
ALTER TABLE governance_provisions ADD COLUMN expiry_date TEXT;
ALTER TABLE governance_provisions ADD COLUMN official_location TEXT;
ALTER TABLE governance_provisions ADD COLUMN applicable_categories_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE governance_provisions ADD COLUMN verified_by TEXT;
ALTER TABLE governance_provisions ADD COLUMN verified_at TEXT;
ALTER TABLE governance_provisions ADD COLUMN verification_rationale TEXT;
ALTER TABLE governance_provisions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

-- Append-only domain history. Separate from platform_admin_audit (which records
-- access decisions) because this is the evidence lifecycle itself: what changed,
-- from which status to which, by whom, and why.
CREATE TABLE IF NOT EXISTS governance_evidence_events (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('source', 'provision')),
  subject_id TEXT NOT NULL,
  source_id TEXT,
  action TEXT NOT NULL,
  actor_user_id TEXT,
  actor_permission TEXT,
  from_status TEXT,
  to_status TEXT,
  reason TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_events_subject
  ON governance_evidence_events(subject_type, subject_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_governance_events_source
  ON governance_evidence_events(source_id, created_at DESC);

-- Snapshot of the row before it changes, so an earlier version can be
-- reconstructed without trusting the current value.
CREATE TABLE IF NOT EXISTS governance_source_snapshots (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  actor_user_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_source_snapshots
  ON governance_source_snapshots(source_id, revision DESC);

CREATE TABLE IF NOT EXISTS governance_provision_snapshots (
  id TEXT PRIMARY KEY,
  provision_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  actor_user_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_provision_snapshots
  ON governance_provision_snapshots(provision_id, revision DESC);

-- Audit history is append-only at the database level, not only in application
-- code. Neither an HTTP route nor a direct connection can rewrite it.
CREATE TRIGGER IF NOT EXISTS trg_governance_events_no_update
BEFORE UPDATE ON governance_evidence_events
BEGIN
  SELECT RAISE(ABORT, 'governance_evidence_events is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_governance_events_no_delete
BEFORE DELETE ON governance_evidence_events
BEGIN
  SELECT RAISE(ABORT, 'governance_evidence_events is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_governance_source_snapshots_no_update
BEFORE UPDATE ON governance_source_snapshots
BEGIN
  SELECT RAISE(ABORT, 'governance_source_snapshots is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_governance_source_snapshots_no_delete
BEFORE DELETE ON governance_source_snapshots
BEGIN
  SELECT RAISE(ABORT, 'governance_source_snapshots is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_governance_provision_snapshots_no_update
BEFORE UPDATE ON governance_provision_snapshots
BEGIN
  SELECT RAISE(ABORT, 'governance_provision_snapshots is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_governance_provision_snapshots_no_delete
BEFORE DELETE ON governance_provision_snapshots
BEGIN
  SELECT RAISE(ABORT, 'governance_provision_snapshots is append-only');
END;

-- Which reports cited which provisions. Written when a report is generated;
-- never rewritten. `flagged_at` records that the evidence behind a historical
-- citation later expired, was superseded or was withdrawn — the report itself
-- is left untouched.
CREATE TABLE IF NOT EXISTS discovery_report_citations (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  assessment_id TEXT NOT NULL,
  organization_id TEXT,
  check_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  provision_id TEXT NOT NULL,
  obligation_class TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  flagged_at TEXT,
  flag_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_discovery_citations_report
  ON discovery_report_citations(report_id);
CREATE INDEX IF NOT EXISTS idx_discovery_citations_source
  ON discovery_report_citations(source_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_citations_provision
  ON discovery_report_citations(provision_id);
CREATE INDEX IF NOT EXISTS idx_discovery_citations_org
  ON discovery_report_citations(organization_id, created_at DESC);
