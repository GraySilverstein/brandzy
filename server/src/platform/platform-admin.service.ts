import crypto from 'crypto';
import { getDb, runTransaction } from '../db/connection.js';
import { config } from '../config.js';
import {
  assertPlatformPermissions,
  type PlatformPermission,
} from './permissions.js';
import { PlatformMfaService } from './mfa.service.js';

export interface PlatformAdminRow {
  userId: string;
  status: 'active' | 'revoked';
  grantedAt: string;
  grantedBy: string | null;
  grantReason: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokedReason: string | null;
  mfaEnrolledAt: string | null;
  permissions: PlatformPermission[];
}

export interface AdminAccessRecord {
  actorUserId: string | null;
  actorPermission: string | null;
  action: string;
  target?: string | null;
  outcome: 'allowed' | 'denied';
  correlationId?: string | null;
  ipAddress?: string | null;
  details?: Record<string, unknown>;
}

/**
 * Platform administration: identity, explicit permission grants, revocation and
 * the administrative audit trail.
 *
 * Invariants:
 *  - Access requires an `active` row in `platform_admins` AND an explicit row in
 *    `platform_admin_permissions`. A tenant role never satisfies either.
 *  - Revocation is immediate: the grants are deleted and every session for the
 *    user is removed, so an issued JWT cannot outlive the revocation.
 *  - Every grant, revocation and access decision is recorded in
 *    `platform_admin_audit`, including denials.
 */
export class PlatformAdminService {
  public static isActiveAdmin(userId: string): boolean {
    if (!userId) return false;
    const db = getDb();
    const row = db
      .prepare("SELECT user_id FROM platform_admins WHERE user_id = ? AND status = 'active'")
      .get(userId);
    return Boolean(row);
  }

  public static permissionsFor(userId: string): PlatformPermission[] {
    if (!userId) return [];
    const db = getDb();
    const admin = db
      .prepare("SELECT user_id FROM platform_admins WHERE user_id = ? AND status = 'active'")
      .get(userId);
    if (!admin) return [];
    const rows = db
      .prepare('SELECT permission FROM platform_admin_permissions WHERE user_id = ? ORDER BY permission ASC')
      .all(userId) as Array<{ permission: string }>;
    return rows.map((r) => r.permission as PlatformPermission);
  }

  public static hasPermission(userId: string, permission: PlatformPermission): boolean {
    if (!userId) return false;
    const db = getDb();
    const row = db
      .prepare(
        `SELECT p.permission
         FROM platform_admins a
         JOIN platform_admin_permissions p ON p.user_id = a.user_id
         WHERE a.user_id = ? AND a.status = 'active' AND p.permission = ?`
      )
      .get(userId, permission);
    return Boolean(row);
  }

  /**
   * Grant platform administration. Only reachable from the operator CLI
   * (server/src/scripts/platform-admin.ts); there is no HTTP path to this.
   */
  public static grant(input: {
    userId: string;
    permissions: readonly string[];
    grantedBy: string;
    reason?: string;
  }): PlatformAdminRow {
    const db = getDb();
    const permissions = assertPlatformPermissions(input.permissions);
    if (permissions.length === 0) {
      throw new Error('At least one platform permission must be granted.');
    }

    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(input.userId);
    if (!user) {
      throw new Error(`No user with id ${input.userId}.`);
    }

    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO platform_admins (user_id, status, granted_by, grant_reason)
         VALUES (?, 'active', ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           status = 'active',
           granted_by = excluded.granted_by,
           grant_reason = excluded.grant_reason,
           revoked_at = NULL,
           revoked_by = NULL,
           revoked_reason = NULL`
      ).run(input.userId, input.grantedBy, input.reason ?? null);

      const insert = db.prepare(
        `INSERT INTO platform_admin_permissions (user_id, permission, granted_by)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, permission) DO NOTHING`
      );
      for (const permission of permissions) {
        insert.run(input.userId, permission, input.grantedBy);
      }
    });

    this.recordAccess({
      actorUserId: input.grantedBy === 'cli' ? null : input.grantedBy,
      actorPermission: null,
      action: 'platform_admin.grant',
      target: input.userId,
      outcome: 'allowed',
      details: { permissions, reason: input.reason ?? null, via: 'cli' },
    });

    return this.describe(input.userId)!;
  }

  /**
   * Revoke platform administration and every live session for that user, so a
   * token minted before the revocation cannot keep working.
   */
  public static revoke(input: { userId: string; revokedBy: string; reason?: string }): boolean {
    const db = getDb();
    const existing = db.prepare('SELECT user_id FROM platform_admins WHERE user_id = ?').get(input.userId);
    if (!existing) return false;

    let revokedSessions = 0;
    runTransaction(db, () => {
      db.prepare(
        `UPDATE platform_admins
         SET status = 'revoked', revoked_at = datetime('now'), revoked_by = ?, revoked_reason = ?
         WHERE user_id = ?`
      ).run(input.revokedBy, input.reason ?? null, input.userId);
      db.prepare('DELETE FROM platform_admin_permissions WHERE user_id = ?').run(input.userId);
      const result = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(input.userId);
      revokedSessions = Number((result as { changes?: number }).changes ?? 0);
      try {
        db.prepare('DELETE FROM platform_admin_mfa_challenges WHERE user_id = ?').run(input.userId);
      } catch {
        /* challenges table predates some dev DBs; sessions are already gone */
      }
    });

    this.recordAccess({
      actorUserId: input.revokedBy === 'cli' ? null : input.revokedBy,
      actorPermission: null,
      action: 'platform_admin.revoke',
      target: input.userId,
      outcome: 'allowed',
      details: { reason: input.reason ?? null, sessionsRevoked: revokedSessions, via: 'cli' },
    });

    return true;
  }

  /**
   * Revoke a single user's sessions (support/incident action). Requires
   * `platform.sessions.revoke` at the route; this method only performs it.
   */
  public static revokeUserSessions(userId: string): number {
    const db = getDb();
    const result = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    PlatformMfaService.clearChallenges(userId);
    return Number((result as { changes?: number }).changes ?? 0);
  }

  public static list(): PlatformAdminRow[] {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT user_id, status, granted_at, granted_by, grant_reason, revoked_at, revoked_by,
                revoked_reason, mfa_enrolled_at
         FROM platform_admins ORDER BY granted_at ASC`
      )
      .all() as any[];
    return rows.map((row) => this.mapRow(row, this.permissionsFor(row.user_id)));
  }

  public static describe(userId: string): PlatformAdminRow | null {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT user_id, status, granted_at, granted_by, grant_reason, revoked_at, revoked_by,
                revoked_reason, mfa_enrolled_at
         FROM platform_admins WHERE user_id = ?`
      )
      .get(userId) as any;
    if (!row) return null;
    return this.mapRow(row, this.permissionsFor(userId));
  }

  /** Administrative audit trail entry. Never throws: auditing must not break the request. */
  public static recordAccess(record: AdminAccessRecord): void {
    try {
      const db = getDb();
      db.prepare(
        `INSERT INTO platform_admin_audit
         (id, actor_user_id, actor_permission, action, target, outcome, correlation_id, ip_address, details_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        record.actorUserId ?? null,
        record.actorPermission ?? null,
        record.action,
        record.target ?? null,
        record.outcome,
        record.correlationId ?? null,
        record.ipAddress ?? null,
        JSON.stringify(record.details ?? {})
      );
    } catch (err) {
      console.error('[PLATFORM_ADMIN_AUDIT_FAILURE]', {
        action: record.action,
        outcome: record.outcome,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public static recentAccessLog(limit = 50): any[] {
    const db = getDb();
    const bounded = Math.min(Math.max(limit, 1), 200);
    return db
      .prepare(
        `SELECT id, actor_user_id, actor_permission, action, target, outcome, correlation_id,
                ip_address, details_json, created_at
         FROM platform_admin_audit ORDER BY created_at DESC, id DESC LIMIT ?`
      )
      .all(bounded) as any[];
  }

  // ---------------------------------------------------------------------------
  // Stage 8: super-admin observability aggregations (read-only).
  //
  // These methods aggregate REAL tenant data for the platform dashboard. They
  // never write, never fabricate defaults for missing rows, and return empty
  // arrays (not mock tenants) when a table is empty.
  // ---------------------------------------------------------------------------

  /**
   * Tenant health: every organization with its most recent Shopify
   * integration domain, last sync/webhook timestamps, member count and
   * audit volume. One row per organization, newest integration wins.
   */
  public static getTenantHealth(): any[] {
    const db = getDb();
    return db
      .prepare(
        `SELECT o.id AS organization_id, o.name, o.slug, o.tier, o.status, o.created_at,
                i.store_domain, i.status AS integration_status,
                i.last_sync_at, i.last_webhook_at,
                (SELECT COUNT(*) FROM memberships m WHERE m.organization_id = o.id) AS member_count,
                (SELECT COUNT(*) FROM audit_logs a WHERE a.organization_id = o.id) AS audit_event_count,
                (SELECT MAX(a.created_at) FROM audit_logs a WHERE a.organization_id = o.id) AS last_audit_at
         FROM organizations o
         LEFT JOIN integrations i ON i.id = (
           SELECT id FROM integrations
           WHERE organization_id = o.id AND provider = 'shopify'
           ORDER BY created_at DESC LIMIT 1
         )
         ORDER BY o.created_at ASC`
      )
      .all() as any[];
  }

  /**
   * Global audit feed: the newest tenant `audit_logs` across ALL
   * organizations, newest first. Bounded (max 100) and optionally scoped to
   * one organization. Cross-tenant by design — only reachable behind
   * `requireSuperAdmin`.
   */
  public static getGlobalAuditFeed(limit = 50, organizationId?: string): any[] {
    const db = getDb();
    const bounded = Math.min(Math.max(Math.floor(limit) || 50, 1), 100);
    if (organizationId) {
      return db
        .prepare(
          `SELECT a.id, a.organization_id, o.name AS organization_name,
                  a.user_id, a.action, a.entity_type, a.entity_id,
                  a.correlation_id, a.created_at
           FROM audit_logs a
           LEFT JOIN organizations o ON o.id = a.organization_id
           WHERE a.organization_id = ?
           ORDER BY a.created_at DESC, a.id DESC LIMIT ?`
        )
        .all(organizationId, bounded) as any[];
    }
    return db
      .prepare(
        `SELECT a.id, a.organization_id, o.name AS organization_name,
                a.user_id, a.action, a.entity_type, a.entity_id,
                a.correlation_id, a.created_at
         FROM audit_logs a
         LEFT JOIN organizations o ON o.id = a.organization_id
         ORDER BY a.created_at DESC, a.id DESC LIMIT ?`
      )
      .all(bounded) as any[];
  }

  /**
   * API token burn: `cost_telemetry` grouped by (organization, provider,
   * feature) with call counts, token sums and recorded cost. Telemetry rows
   * with a NULL organization (platform-level calls) are bucketed as
   * '(platform)' rather than dropped.
   */
  public static getApiUsageMetrics(): any[] {
    const db = getDb();
    return db
      .prepare(
        `SELECT COALESCE(ct.organization_id, '(platform)') AS organization_id,
                o.name AS organization_name,
                ct.provider, ct.feature,
                COUNT(*) AS calls,
                SUM(ct.input_tokens) AS input_tokens,
                SUM(ct.output_tokens) AS output_tokens,
                SUM(ct.cached_tokens) AS cached_tokens,
                SUM(ct.cost_minor_units) AS cost_minor_units,
                MAX(ct.currency) AS currency
         FROM cost_telemetry ct
         LEFT JOIN organizations o ON o.id = ct.organization_id
         GROUP BY ct.organization_id, ct.provider, ct.feature
         ORDER BY cost_minor_units DESC, calls DESC`
      )
      .all() as any[];
  }

  /**
   * Master kill-switch status. Read-only in the initial scope: the switch
   * itself is env-driven (single-process deployment), so the dashboard shows
   * its current state and whether a restart would be required to change it.
   * No `platform_settings` table exists yet — toggling is a non-goal.
   */
  public static getKillSwitchStatus(): { liveExecutionEnabled: boolean; restartRequiredToChange: true } {
    return {
      liveExecutionEnabled: config.LIVE_EXECUTION_ENABLED,
      restartRequiredToChange: true,
    };
  }

  private static mapRow(row: any, permissions: PlatformPermission[]): PlatformAdminRow {
    return {
      userId: row.user_id,
      status: row.status,
      grantedAt: row.granted_at,
      grantedBy: row.granted_by,
      grantReason: row.grant_reason,
      revokedAt: row.revoked_at,
      revokedBy: row.revoked_by,
      revokedReason: row.revoked_reason,
      mfaEnrolledAt: row.mfa_enrolled_at,
      permissions,
    };
  }
}
