-- Migration: 043_email_delivery_telemetry.sql
-- Stage 13 — Brevo delivery telemetry.
--
-- `email_events` already existed (010) with UNIQUE(provider_message_id, event),
-- which is the idempotency key the provider retries depend on. This migration
-- adds the lineage and provenance columns the campaign feedback loop needs:
--
--   dispatch_id     Brandzy's own dispatch handle from the `email.dispatched`
--                   audit row, so a delivery event can be traced back to the
--                   send that produced it (and therefore to its organization).
--   provider_event  Brevo's raw event name (`hard_bounce`, `unique_opened`,
--                   `proxy_open`, …). The `event` column keeps the canonical
--                   Brandzy value, so reporting never depends on provider naming.
--   event_at        The provider's event timestamp (not our receipt time), so
--                   out-of-order retries can be ordered correctly.
--
-- Deliberately NOT changed:
--   * UNIQUE(provider_message_id, event) stays the dedupe key. Adding the
--     timestamp, as a naive reading of "message + type + timestamp" suggests,
--     would let a retried delivery (same event, new ts) insert a second row and
--     break exactly-once ingestion.
--   * No recipient address column: only `recipient_hash` (SHA-256) is stored,
--     consistent with the PII policy already applied to every other trail.
--
-- Additive and non-destructive: no table is rebuilt or dropped.

ALTER TABLE email_events ADD COLUMN dispatch_id TEXT;
ALTER TABLE email_events ADD COLUMN provider_event TEXT;
ALTER TABLE email_events ADD COLUMN event_at TEXT;

CREATE INDEX IF NOT EXISTS idx_email_events_message ON email_events(provider_message_id);
CREATE INDEX IF NOT EXISTS idx_email_events_dispatch ON email_events(dispatch_id);
CREATE INDEX IF NOT EXISTS idx_email_events_event_at ON email_events(event_at DESC);
