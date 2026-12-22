-- Migration: 044_email_events_provider_key.sql
-- Stage 14 fix — idempotency must key on the provider's event name.
--
-- 010 created UNIQUE(provider_message_id, event) when `event` held the raw
-- provider name. Stage 13 introduced `provider_event` and started storing the
-- *canonical* value in `event`, which silently collapsed distinct provider
-- events that map onto one canonical name:
--
--   opened        -> canonical 'opened'
--   unique_opened -> canonical 'opened'   <-- rejected as a "duplicate"
--
-- That lost real telemetry Brevo sent us (every open collapses to the first),
-- so the dedupe key moves to UNIQUE(provider_message_id, provider_event):
-- a retried delivery is still ignored, but two different provider events for
-- the same message are both kept.
--
-- SQLite cannot alter a table-level UNIQUE constraint, so the table is rebuilt
-- and its rows copied across. `provider_event` is backfilled from `event` for
-- rows written before Stage 13 added the column, and made NOT NULL so the
-- unique index can never be defeated by a NULL (SQLite treats NULLs as distinct).
--
-- Data-preserving: every existing row is copied; nothing is deleted.

CREATE TABLE email_events_rebuild (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  event TEXT NOT NULL,
  recipient_hash TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'received'
    CHECK(status IN ('received', 'processed', 'ignored')),
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  dispatch_id TEXT,
  provider_event TEXT NOT NULL DEFAULT '',
  event_at TEXT,
  UNIQUE(provider_message_id, provider_event)
);

INSERT INTO email_events_rebuild
  (id, organization_id, provider_message_id, event, recipient_hash, payload_json,
   status, received_at, dispatch_id, provider_event, event_at)
SELECT
  id, organization_id, provider_message_id, event, recipient_hash, payload_json,
  status, received_at, dispatch_id,
  COALESCE(NULLIF(provider_event, ''), event),
  event_at
FROM email_events;

DROP TABLE email_events;
ALTER TABLE email_events_rebuild RENAME TO email_events;

CREATE INDEX IF NOT EXISTS idx_email_events_org ON email_events(organization_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_events_message ON email_events(provider_message_id);
CREATE INDEX IF NOT EXISTS idx_email_events_dispatch ON email_events(dispatch_id);
CREATE INDEX IF NOT EXISTS idx_email_events_event_at ON email_events(event_at DESC);
