-- 023: Audit events that cannot belong to a tenant.
--
-- `audit_logs` is tenant-bound: organization_id is NOT NULL and references
-- organizations(id). Some security-relevant events have no tenant yet (a webhook
-- for an unknown Shopify shop, a Razorpay delivery that matches no order). Those
-- were previously written with a placeholder organization id, which violated the
-- foreign key, so the insert failed and the record was lost.
--
-- Such events now go here instead. This table deliberately has no foreign key so
-- a delivery for an unknown tenant can always be recorded. It is never returned
-- by tenant-scoped queries; it is read only by operators.

CREATE TABLE IF NOT EXISTS system_audit_events (
  id TEXT PRIMARY KEY,
  requested_organization_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  correlation_id TEXT,
  ip_address TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_system_audit_action ON system_audit_events(action, created_at DESC);
