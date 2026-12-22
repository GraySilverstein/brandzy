import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase, runTransaction } from '../src/db/connection.js';
import { AuditService } from '../src/services/audit.service.js';

/**
 * Audit persistence policy:
 *  - tenant-bound events land in audit_logs;
 *  - events for an unknown/placeholder tenant land in system_audit_events
 *    (no tenant foreign key) instead of being lost;
 *  - audit writes inside a transaction commit or roll back with that transaction.
 */
describe('Audit log reliability', () => {
  let orgId: string;
  const created: Array<{ table: string; id: string }> = [];

  beforeAll(() => {
    setupTestEnvironment();
    const db = getDatabase();
    orgId = `audit_org_${crypto.randomUUID()}`;
    db.prepare('INSERT INTO organizations (id, name, slug) VALUES (?, ?, ?)').run(
      orgId,
      'Audit Test Org',
      `audit-${orgId}`
    );
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('persists a tenant-bound event to audit_logs', () => {
    const entityId = `ent_${crypto.randomUUID()}`;
    const ok = AuditService.log({
      organizationId: orgId,
      action: 'test.tenant_event',
      entityType: 'test',
      entityId,
      details: { step: 1 },
    });

    expect(ok).toBe(true);
    const rows = getDatabase()
      .prepare('SELECT organization_id, details_json FROM audit_logs WHERE entity_id = ?')
      .all(entityId) as Array<{ organization_id: string; details_json: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].organization_id).toBe(orgId);
    expect(JSON.parse(rows[0].details_json)).toEqual({ step: 1 });
  });

  it('records an event for an unknown tenant in system_audit_events without losing it', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const entityId = `wh_${crypto.randomUUID()}`;

    const ok = AuditService.log({
      organizationId: 'unassociated',
      action: 'test.unassociated_event',
      entityType: 'webhook_event',
      entityId,
      details: { event: 'payment.captured' },
    });

    expect(ok).toBe(true);
    expect(errorSpy).not.toHaveBeenCalledWith('[AUDIT_LOG_FAILURE]', expect.anything());
    errorSpy.mockRestore();

    const system = getDatabase()
      .prepare('SELECT requested_organization_id, details_json FROM system_audit_events WHERE entity_id = ?')
      .all(entityId) as Array<{ requested_organization_id: string; details_json: string }>;
    expect(system).toHaveLength(1);
    expect(system[0].requested_organization_id).toBe('unassociated');
    expect(JSON.parse(system[0].details_json)).toEqual({ event: 'payment.captured' });

    const tenantRows = getDatabase()
      .prepare('SELECT id FROM audit_logs WHERE entity_id = ?')
      .all(entityId);
    expect(tenantRows).toHaveLength(0);
  });

  it('reports a failed write and does not throw', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // An action that violates the NOT NULL constraint on audit_logs.action.
    const ok = AuditService.log({
      organizationId: orgId,
      action: null as unknown as string,
      entityType: 'test',
      entityId: `bad_${crypto.randomUUID()}`,
    });

    expect(ok).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(
      '[AUDIT_LOG_FAILURE]',
      expect.objectContaining({ action: null, entityType: 'test' })
    );
    errorSpy.mockRestore();
  });

  it('rolls back an audit record together with its transaction', () => {
    const db = getDatabase();
    const entityId = `tx_${crypto.randomUUID()}`;

    expect(() =>
      runTransaction(db, () => {
        AuditService.log({
          organizationId: orgId,
          action: 'test.rolled_back',
          entityType: 'test',
          entityId,
        });
        throw new Error('simulated failure after audit write');
      })
    ).toThrow('simulated failure after audit write');

    const rows = db.prepare('SELECT id FROM audit_logs WHERE entity_id = ?').all(entityId);
    expect(rows).toHaveLength(0);
  });

  it('commits an audit record together with a successful transaction', () => {
    const db = getDatabase();
    const entityId = `tx_ok_${crypto.randomUUID()}`;

    runTransaction(db, () => {
      AuditService.log({
        organizationId: orgId,
        action: 'test.committed',
        entityType: 'test',
        entityId,
      });
    });

    const rows = db.prepare('SELECT id FROM audit_logs WHERE entity_id = ?').all(entityId);
    expect(rows).toHaveLength(1);
  });
});
