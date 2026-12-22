-- 028: Business Discovery objectives become measurable, and their progress is
-- recorded as history rather than overwritten.
--
-- Additive only. Existing objectives keep working: every new column is nullable
-- except `progress`, which defaults to 0. `baseline_value` is deliberately not
-- defaulted — an objective either records a real starting measurement or leaves
-- it empty. Brandzy never invents a baseline to make a chart look complete.
--
-- `pillars_json` records which of the four Brandzy pillars the objective draws on
-- (business, marketing, performance, governance), so a recommendation can be
-- traced from the gap it addresses to the work being tracked.

ALTER TABLE discovery_objectives ADD COLUMN baseline_value TEXT;
ALTER TABLE discovery_objectives ADD COLUMN target_value TEXT;
ALTER TABLE discovery_objectives ADD COLUMN unit TEXT;
ALTER TABLE discovery_objectives ADD COLUMN deadline TEXT;
ALTER TABLE discovery_objectives ADD COLUMN owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE discovery_objectives ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;
ALTER TABLE discovery_objectives ADD COLUMN evidence TEXT;
ALTER TABLE discovery_objectives ADD COLUMN pillars_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_discovery_objectives_owner
  ON discovery_objectives(organization_id, owner_user_id);

-- Append-only progress entries. The objective row keeps the current percentage
-- for cheap reads; this table keeps every reading so a trend can be shown
-- without relying on a single mutable number.
CREATE TABLE IF NOT EXISTS discovery_objective_progress (
  id TEXT PRIMARY KEY,
  objective_id TEXT NOT NULL REFERENCES discovery_objectives(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  progress INTEGER NOT NULL,
  value TEXT,
  note TEXT,
  evidence TEXT,
  recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_discovery_objective_progress
  ON discovery_objective_progress(objective_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_objective_progress_org
  ON discovery_objective_progress(organization_id, recorded_at DESC);
