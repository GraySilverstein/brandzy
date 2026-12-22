-- Migration: 009_currency_preferences_and_fx.sql
-- Global display-currency preference (per organization) and a managed
-- foreign-exchange reference table for display-only conversions.
--
-- Additive and non-destructive. No existing table is rebuilt or dropped.
-- Original transaction amounts and billing records are NEVER converted here;
-- conversion happens at the presentation layer from explicit source currency.

-- ---------------------------------------------------------------------------
-- 1. Organization settings (key-value, tenant-scoped)
--    Currently used for: display_currency ('INR' | 'USD').
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organization_settings (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, key)
);

CREATE INDEX IF NOT EXISTS idx_org_settings_org ON organization_settings(organization_id);

-- ---------------------------------------------------------------------------
-- 2. FX reference rates (global, display-only conversions)
--    Rates are explicitly labeled estimates: provider names the source,
--    as_of records when the rate was set, and consumers must surface
--    staleness instead of presenting conversions as exact figures.
--    Seed values are static references ONLY (provider = 'static-reference')
--    until an operator configures a live feed via POST /api/fx/rates.
--    Documented reference: 1 USD = 83.50 INR (both directions stored).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fx_rates (
  id TEXT PRIMARY KEY,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  rate REAL NOT NULL CHECK(rate > 0),
  as_of TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'static-reference',
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(base_currency, quote_currency)
);

INSERT OR IGNORE INTO fx_rates (id, base_currency, quote_currency, rate, as_of, provider)
VALUES
  ('fx_usd_inr_reference', 'USD', 'INR', 83.50, date('now'), 'static-reference'),
  ('fx_inr_usd_reference', 'INR', 'USD', 0.011976, date('now'), 'static-reference');
