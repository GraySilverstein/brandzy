-- Migration: 013_terms_and_verification.sql
-- Server-side terms acceptance + email verification + session activity.
-- Additive and non-destructive. No existing table is rebuilt or dropped.

-- 1. Terms acceptances: explicit versioned acceptance per user.
--    Registration must record one row; re-acceptance appends a new row.
CREATE TABLE IF NOT EXISTS terms_acceptances (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  terms_version TEXT NOT NULL,
  accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
  ip_address TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_terms_user ON terms_acceptances(user_id, accepted_at DESC);
CREATE INDEX IF NOT EXISTS idx_terms_org ON terms_acceptances(organization_id, accepted_at DESC);

-- 2. Email verification tokens: single-use, hashed, expiring.
--    Only the SHA-256 hash is stored; the raw token is emailed once.
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_verify_user ON email_verification_tokens(user_id, created_at DESC);

-- 3. Email verified flag (privacy-preserving boolean, defaults unverified).
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;

-- 4. Session activity for idle timeout (timestamp only, no PII).
--    Existing rows get NULL (treated as active until absolute expiry,
--    then refreshed on next authenticated request).
ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;
ALTER TABLE sessions ADD COLUMN idle_expires_at TEXT;
