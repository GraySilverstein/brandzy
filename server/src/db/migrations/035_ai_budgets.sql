-- 035. Per-organization AI spend budgets (intelligence vs media separated).
--
-- A NULL cap means "no cap". Caps are monthly USD planning figures reconciled
-- against telemetry-reported provider usage, never against hardcoded prices.
-- No existing data is touched: this table is new and starts empty (uncapped).
CREATE TABLE IF NOT EXISTS ai_budgets (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  monthly_usd_cap REAL,
  alert_at_pct REAL NOT NULL DEFAULT 80 CHECK(alert_at_pct > 0 AND alert_at_pct <= 100),
  intelligence_usd_cap REAL,
  media_usd_cap REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
