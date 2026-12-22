-- Migration: 010_password_reset_and_email.sql
-- Password-reset token store (hashed, single-use, expiring) and Brevo
-- delivery-event receipts (deduplicated per message+event).
--
-- Additive and non-destructive. No existing table is rebuilt or dropped.
-- A separate email_events table is used instead of extending webhook_events
-- because webhook_events.provider has a closed CHECK domain that must not be
-- rewritten (checksum-immutable history).

-- ---------------------------------------------------------------------------
-- 1. Password reset tokens.
--    Only the SHA-256 hash is stored; the raw token is emailed once and never
--    persisted. Tokens are single-use (used_at) and expire after 1 hour.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Email delivery events (Brevo webhooks).
--    Recipient addresses are never stored — only a salted hash for
--    correlation without PII retention.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  event TEXT NOT NULL,
  recipient_hash TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'received'
    CHECK(status IN ('received', 'processed', 'ignored')),
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider_message_id, event)
);
CREATE INDEX IF NOT EXISTS idx_email_events_org ON email_events(organization_id, received_at DESC);
