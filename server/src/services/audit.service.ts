import crypto from 'crypto';
import { getDb } from '../db/connection.js';
import { classifyEvent } from '../platform/system-audit.service.js';
import { recordSecuritySignal } from './security-alert.service.js';

interface AuditLogParams {
  organizationId: string;
  userId?: string;
  action: string;
  entityType: string;
  entityId: string;
  correlationId?: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
  /** Which component produced the event, shown in the platform audit feed. */
  source?: string;
}

interface SystemEventParams {
  action: string;
  entityType: string;
  entityId: string;
  /** The organization the event referenced, if any. Need not exist. */
  requestedOrganizationId?: string | null;
  actorUserId?: string | null;
  correlationId?: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
  source?: string;
}

export class AuditService {
  /**
   * Persists an audit event and returns whether it was stored.
   *
   * Routing policy:
   *  - A known organization: the event goes to `audit_logs`, the tenant-scoped trail.
   *  - An unknown or placeholder organization (e.g. a webhook for an unrecognised
   *    shop): the event goes to `system_audit_events`, which has no tenant foreign
   *    key, so it is still recorded. The requested organization id is kept there.
   *
   * It never throws, so an audit problem cannot fail the request that triggered
   * it. A false return, or the `[AUDIT_LOG_FAILURE]` line, means the record was
   * lost and should be investigated. Security-sensitive handlers also persist
   * their own durable record (for example a webhook_events row) before logging.
   */
  public static log(params: AuditLogParams): boolean {
    try {
      const db = getDb();
      const id = crypto.randomUUID();
      const details = { ...(params.details || {}) };

      let validUserId = params.userId || null;
      if (validUserId) {
        const userExists = db.prepare('SELECT id FROM users WHERE id = ?').get(validUserId);
        if (!userExists) {
          details.actor = validUserId;
          validUserId = null;
        }
      }

      const tenantExists = params.organizationId
        ? db.prepare('SELECT id FROM organizations WHERE id = ?').get(params.organizationId)
        : undefined;

      const detailsJson = JSON.stringify(details);

      if (tenantExists) {
        db.prepare(
          `INSERT INTO audit_logs 
           (id, organization_id, user_id, action, entity_type, entity_id, correlation_id, ip_address, details_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          params.organizationId,
          validUserId,
          params.action,
          params.entityType,
          params.entityId,
          params.correlationId || null,
          params.ipAddress || null,
          detailsJson
        );
      } else {
        if (validUserId) {
          details.actor = validUserId;
        }
        const classification = classifyEvent(params.action);
        db.prepare(
          `INSERT INTO system_audit_events
           (id, requested_organization_id, action, entity_type, entity_id, correlation_id, ip_address,
            details_json, event_category, severity, source_service, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          params.organizationId || null,
          params.action,
          params.entityType,
          params.entityId,
          params.correlationId || null,
          params.ipAddress || null,
          JSON.stringify(details),
          classification.category,
          classification.severity,
          params.source ?? 'api',
          classification.status
        );
      }
      return true;
    } catch (err) {
      // Identifiers and the error only: `details` can contain customer data.
      console.error('[AUDIT_LOG_FAILURE]', {
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        organizationId: params.organizationId,
        error: err instanceof Error ? err.message : String(err),
      });
      recordSecuritySignal({ kind: 'audit_write_failure', reason: 'audit_log_write_failed' });
      return false;
    }
  }

  /**
   * Record a platform-level event explicitly, without attempting tenant
   * resolution. Use this when the event is known not to belong to a tenant
   * (authorization denials with no valid organization, platform operations).
   * Never throws; returns false when the write failed.
   */
  public static logSystemEvent(params: SystemEventParams): boolean {
    try {
      const db = getDb();
      const classification = classifyEvent(params.action);
      const details = { ...(params.details || {}) };
      if (params.actorUserId) details.actor = params.actorUserId;

      db.prepare(
        `INSERT INTO system_audit_events
         (id, requested_organization_id, action, entity_type, entity_id, correlation_id, ip_address,
          details_json, event_category, severity, source_service, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        params.requestedOrganizationId ?? null,
        params.action,
        params.entityType,
        params.entityId,
        params.correlationId ?? null,
        params.ipAddress ?? null,
        JSON.stringify(details),
        classification.category,
        classification.severity,
        params.source ?? 'api',
        classification.status
      );
      return true;
    } catch (err) {
      console.error('[AUDIT_LOG_FAILURE]', {
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        error: err instanceof Error ? err.message : String(err),
      });
      recordSecuritySignal({ kind: 'audit_write_failure', reason: 'system_event_write_failed' });
      return false;
    }
  }

  public static getLogs(organizationId: string, limit = 50, offset = 0) {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, organization_id, user_id, action, entity_type, entity_id, correlation_id, ip_address, details_json, created_at
         FROM audit_logs
         WHERE organization_id = ?
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(organizationId, limit, offset) as Array<{
      id: string;
      organization_id: string;
      user_id: string | null;
      action: string;
      entity_type: string;
      entity_id: string;
      correlation_id: string | null;
      ip_address: string | null;
      details_json: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      ...r,
      details: JSON.parse(r.details_json || '{}'),
    }));
  }
}

export const auditService = AuditService;

