-- 024: Platform-level administration, separate from tenant roles.
--
-- `memberships.role` is a *tenant* role (owner/admin/marketer/viewer). It can
-- never authorize a global operation: an owner of one organization must not be
-- able to read the platform-wide audit trail just because they are an owner.
--
-- Platform administration is therefore a distinct identity axis with its own
-- grant table, its own permission table and its own audit trail. Nothing is
-- seeded here: a platform administrator exists only after an operator runs the
-- documented grant command (server/src/scripts/platform-admin.ts). There is no
-- HTTP route that can create one, so no user or tenant admin can self-grant.

CREATE TABLE IF NOT EXISTS platform_admins (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'revoked')),
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_by TEXT,
  grant_reason TEXT,
  revoked_at TEXT,
  revoked_by TEXT,
  revoked_reason TEXT,
  -- Reserved for a future step-up/MFA requirement. Recorded, not yet enforced.
  mfa_enrolled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_platform_admins_status ON platform_admins(status);

-- Explicit per-permission grants. A platform admin does not implicitly hold
-- every permission; least privilege is enforced at the check site.
CREATE TABLE IF NOT EXISTS platform_admin_permissions (
  user_id TEXT NOT NULL REFERENCES platform_admins(user_id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_by TEXT,
  PRIMARY KEY (user_id, permission)
);

-- Administrative audit trail. Separate from `audit_logs` (tenant-bound: its
-- organization_id is NOT NULL) because platform actions have no tenant. Every
-- admin read, export, grant, revocation, purge and *denial* is recorded here.
CREATE TABLE IF NOT EXISTS platform_admin_audit (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  actor_permission TEXT,
  action TEXT NOT NULL,
  target TEXT,
  outcome TEXT NOT NULL CHECK(outcome IN ('allowed', 'denied')),
  correlation_id TEXT,
  ip_address TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_platform_admin_audit_created ON platform_admin_audit(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_admin_audit_actor ON platform_admin_audit(actor_user_id, created_at DESC);

-- The system audit feed needs operational dimensions to be readable and
-- filterable. Existing rows predate classification, so the defaults describe
-- them honestly ("unclassified, informational, recorded") instead of
-- retroactively inventing a category.
ALTER TABLE system_audit_events ADD COLUMN event_category TEXT NOT NULL DEFAULT 'system';
ALTER TABLE system_audit_events ADD COLUMN severity TEXT NOT NULL DEFAULT 'info';
ALTER TABLE system_audit_events ADD COLUMN source_service TEXT NOT NULL DEFAULT 'api';
ALTER TABLE system_audit_events ADD COLUMN status TEXT NOT NULL DEFAULT 'recorded';

CREATE INDEX IF NOT EXISTS idx_system_audit_created ON system_audit_events(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_system_audit_severity ON system_audit_events(severity, created_at DESC);
