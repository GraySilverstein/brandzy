-- Migration: 011_credit_ledger.sql
-- Auditable credit ledger for AI calls and Motion Studio video credits.
-- Balances are derived (SUM of deltas), never stored, so history is the
-- source of truth. No expiry yet: monthly allowances accumulate per paid
-- period; explicit period-reset is tracked as future work in OPERATIONS.
--
-- Additive and non-destructive.
CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('ai_call', 'video_credit')),
  delta INTEGER NOT NULL CHECK(delta != 0),
  reason TEXT NOT NULL,
  ref_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_org ON credit_ledger(organization_id, kind, created_at DESC);
