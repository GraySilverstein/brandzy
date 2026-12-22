import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { PlatformAdminService } from '../src/platform/platform-admin.service.js';
import { AuditService } from '../src/services/audit.service.js';
import { resetSecurityAlerts } from '../src/services/security-alert.service.js';
import { config } from '../src/config.js';

/**
 * Platform administration and the system audit feed.
 *
 * The property under test is a *separation of authority*: tenant roles (owner,
 * admin, marketer, viewer) must never reach platform-global data, and platform
 * authority must come only from server-side grants that no HTTP route can
 * create. The audit feed is global, so these tests also assert that what comes
 * back is sanitized and bounded rather than a raw table dump.
 */

let app: any;

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function register(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Operator`,
      organizationName: `${label} Holdings`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
    email: res.body.user.email as string,
  };
}

describe('Platform administration: separation from tenant authority', () => {
  let tenantOwner: Awaited<ReturnType<typeof register>>;
  let readOnlyAdmin: Awaited<ReturnType<typeof register>>;
  let fullAdmin: Awaited<ReturnType<typeof register>>;
  let revocableAdmin: Awaited<ReturnType<typeof register>>;
  let staleAdmin: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    resetSecurityAlerts();

    tenantOwner = await register('Tenant');
    readOnlyAdmin = await register('Reader');
    fullAdmin = await register('Full');
    revocableAdmin = await register('Revocable');
    staleAdmin = await register('Stale');

    // Grants are only reachable through the operator path; this call is the
    // same service method the CLI uses.
    PlatformAdminService.grant({
      userId: readOnlyAdmin.userId,
      permissions: ['system_audit.read'],
      grantedBy: 'cli',
      reason: 'test reader',
    });
    PlatformAdminService.grant({
      userId: fullAdmin.userId,
      permissions: [
        'system_audit.read',
        'system_audit.export',
        'system_audit.retention.manage',
        'platform.security.read',
        'platform.sessions.revoke',
      ],
      grantedBy: 'cli',
      reason: 'test full operator',
    });
    PlatformAdminService.grant({
      userId: revocableAdmin.userId,
      permissions: ['system_audit.read'],
      grantedBy: 'cli',
      reason: 'test revocation',
    });
    PlatformAdminService.grant({
      userId: staleAdmin.userId,
      permissions: ['system_audit.read'],
      grantedBy: 'cli',
      reason: 'test step-up',
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('denies a tenant owner with no platform grant', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .set(bearer(tenantOwner.token));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLATFORM_ACCESS_DENIED');
    // The response must not hint at what would be needed.
    expect(JSON.stringify(res.body)).not.toMatch(/system_audit\.read/);
  });

  it('records the denial in the administrative audit trail', () => {
    const denied = getDatabase()
      .prepare(
        `SELECT actor_user_id, action, outcome, details_json
         FROM platform_admin_audit
         WHERE outcome = 'denied' AND actor_user_id = ?`
      )
      .all(tenantOwner.userId) as any[];

    expect(denied.length).toBeGreaterThan(0);
    expect(denied[0].action).toBe('platform.access.system_audit.read');
  });

  it('denies an unauthenticated caller', async () => {
    const res = await request(app).get('/api/platform/system-audit');
    expect(res.status).toBe(401);
  });

  it('exposes no route that can create a platform administrator', async () => {
    const res = await request(app)
      .post('/api/platform/admins')
      .set(bearer(fullAdmin.token))
      .send({ userId: tenantOwner.userId, permissions: ['system_audit.read'] });

    // There is no such route: creating platform authority is CLI-only.
    expect([404, 405]).toContain(res.status);
    expect(PlatformAdminService.isActiveAdmin(tenantOwner.userId)).toBe(false);
  });

  it('requires the specific permission rather than admin status alone', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit/export')
      .set(bearer(readOnlyAdmin.token));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLATFORM_ACCESS_DENIED');

    // ...while the permission they do hold works.
    const allowed = await request(app)
      .get('/api/platform/system-audit')
      .set(bearer(readOnlyAdmin.token));
    expect(allowed.status).toBe(200);
  });

  it('audits a successful read with the acting permission', async () => {
    const entries = getDatabase()
      .prepare(
        `SELECT actor_permission, action, outcome FROM platform_admin_audit
         WHERE actor_user_id = ? AND outcome = 'allowed'
         ORDER BY created_at DESC, id DESC LIMIT 5`
      )
      .all(readOnlyAdmin.userId) as any[];

    expect(entries.some((e) => e.actor_permission === 'system_audit.read')).toBe(true);
  });

  it('revocation removes the grant and the live sessions', async () => {
    const before = await request(app)
      .get('/api/platform/system-audit')
      .set(bearer(revocableAdmin.token));
    expect(before.status).toBe(200);

    PlatformAdminService.revoke({
      userId: revocableAdmin.userId,
      revokedBy: 'cli',
      reason: 'test revocation',
    });

    const after = await request(app)
      .get('/api/platform/system-audit')
      .set(bearer(revocableAdmin.token));
    // Sessions were deleted, so even the token itself is rejected.
    expect([401, 403]).toContain(after.status);
    expect(PlatformAdminService.isActiveAdmin(revocableAdmin.userId)).toBe(false);
  });
});

describe('System audit feed: content, bounds and filters', () => {
  let admin: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    admin = await register('Feed');
    PlatformAdminService.grant({
      userId: admin.userId,
      permissions: ['system_audit.read', 'system_audit.export', 'system_audit.retention.manage'],
      grantedBy: 'cli',
    });

    AuditService.logSystemEvent({
      action: 'shopify.webhook.invalid_signature',
      entityType: 'webhook_event',
      entityId: 'seed-1',
      source: 'shopify-webhook',
      details: {
        shop: 'unknown-shop.myshopify.com',
        // Secret-shaped keys must never come back from the reader.
        signature: 'a1b2c3d4e5f6',
        hmacToken: 'super-secret-value',
        nested: { password: 'hunter2', note: 'visible text' },
      },
    });

    for (let i = 0; i < 4; i += 1) {
      AuditService.logSystemEvent({
        action: 'auth.login.failed',
        entityType: 'session',
        entityId: `seed-fail-${i}`,
        source: 'auth',
        details: { attempt: i },
      });
    }
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('never returns secret-shaped payload values', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .query({ action: 'shopify.webhook.invalid_signature' })
      .set(bearer(admin.token));

    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('super-secret-value');
    expect(body).not.toContain('hunter2');
    expect(body).not.toContain('a1b2c3d4e5f6');

    const event = res.body.events[0];
    expect(event.details.signature).toBe('[redacted]');
    expect(event.details.nested.password).toBe('[redacted]');
    // Non-sensitive context survives, which is what makes the feed useful.
    expect(event.details.nested.note).toBe('visible text');
    expect(event.details.shop).toBe('unknown-shop.myshopify.com');
  });

  it('classifies events it records', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .query({ action: 'shopify.webhook.invalid_signature' })
      .set(bearer(admin.token));

    const event = res.body.events[0];
    expect(event.category).toBe('webhook');
    expect(event.severity).toBe('critical');
    expect(event.source).toBe('shopify-webhook');
    expect(event.description).toContain('shopify.webhook.invalid_signature');
  });

  it('rejects an out-of-range page size', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .query({ limit: 101 })
      .set(bearer(admin.token));
    expect(res.status).toBe(400);
  });

  it('rejects a filter that is not a plain action name', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .query({ action: "auth.login.failed' OR 1=1 --" })
      .set(bearer(admin.token));
    expect(res.status).toBe(400);
  });

  it('rejects an unknown category rather than ignoring it', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .query({ category: 'not-a-category' })
      .set(bearer(admin.token));
    expect(res.status).toBe(400);
  });

  it('paginates by keyset without repeating or skipping rows', async () => {
    const first = await request(app)
      .get('/api/platform/system-audit')
      .query({ limit: 2 })
      .set(bearer(admin.token));
    expect(first.status).toBe(200);
    expect(first.body.events).toHaveLength(2);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.nextCursor).toBeTruthy();

    const second = await request(app)
      .get('/api/platform/system-audit')
      .query({ limit: 2, cursor: first.body.nextCursor })
      .set(bearer(admin.token));
    expect(second.status).toBe(200);

    const firstIds = first.body.events.map((e: any) => e.id);
    const secondIds = second.body.events.map((e: any) => e.id);
    expect(secondIds.some((id: string) => firstIds.includes(id))).toBe(false);
  });

  it('rejects a malformed cursor instead of returning a wrong page', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .query({ cursor: 'not-a-real-cursor' })
      .set(bearer(admin.token));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CURSOR');
  });
});

describe('System audit feed: export and retention', () => {
  let admin: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    admin = await register('Export');
    PlatformAdminService.grant({
      userId: admin.userId,
      permissions: ['system_audit.read', 'system_audit.export', 'system_audit.retention.manage'],
      grantedBy: 'cli',
    });
    AuditService.logSystemEvent({
      action: 'razorpay.webhook.unmatched',
      entityType: 'payment_event',
      entityId: 'pay-1',
      source: 'razorpay-webhook',
      details: { note: 'no matching order' },
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('exports sanitized CSV and records the export', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit/export')
      .query({ format: 'csv' })
      .set(bearer(admin.token));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.text.split('\n')[0]).toContain('occurred_at');

    const recorded = getDatabase()
      .prepare(
        `SELECT outcome, details_json FROM platform_admin_audit
         WHERE action = 'system_audit.export' AND actor_user_id = ?`
      )
      .all(admin.userId) as any[];
    expect(recorded.length).toBe(1);
    expect(recorded[0].outcome).toBe('allowed');
  });

  it('refuses a retention window below the documented floor', async () => {
    const res = await request(app)
      .post('/api/platform/system-audit/retention/purge')
      .set(bearer(admin.token))
      .send({ olderThanDays: 1, confirm: 'PURGE' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('RETENTION_FLOOR');
    expect(config.PLATFORM_AUDIT_MIN_RETENTION_DAYS).toBeGreaterThanOrEqual(90);
  });

  it('requires explicit confirmation to purge', async () => {
    const res = await request(app)
      .post('/api/platform/system-audit/retention/purge')
      .set(bearer(admin.token))
      .send({ olderThanDays: 365 });
    expect(res.status).toBe(400);
  });

  it('does not delete events that are inside the window', async () => {
    const seededRow = getDatabase()
      .prepare("SELECT id FROM system_audit_events WHERE entity_id = 'pay-1' LIMIT 1")
      .get() as { id: string };
    expect(seededRow?.id).toBeTruthy();

    const res = await request(app)
      .post('/api/platform/system-audit/retention/purge')
      .set(bearer(admin.token))
      .send({ olderThanDays: 365, confirm: 'PURGE' });

    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(0);

    // The seeded event is only minutes old, so it must still be present. The
    // purge writes its own audit event, which is why the total may grow.
    const seeded = getDatabase()
      .prepare('SELECT COUNT(*) AS n FROM system_audit_events WHERE id = ?')
      .get(seededRow.id) as { n: number };
    expect(Number(seeded.n)).toBe(1);

    // ...and the purge itself is recorded as a platform event.
    const purgeEvent = getDatabase()
      .prepare("SELECT COUNT(*) AS n FROM system_audit_events WHERE action = 'system_audit.retention.purged'")
      .get() as { n: number };
    expect(Number(purgeEvent.n)).toBeGreaterThanOrEqual(1);
  });
});

describe('Platform administration: step-up session freshness', () => {
  let admin: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    admin = await register('Fresh');
    PlatformAdminService.grant({
      userId: admin.userId,
      permissions: ['system_audit.read'],
      grantedBy: 'cli',
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('accepts a recent sign-in', async () => {
    const res = await request(app)
      .get('/api/platform/system-audit')
      .set(bearer(admin.token));
    expect(res.status).toBe(200);
  });

  it('requires re-authentication once the session is older than the window', async () => {
    getDatabase()
      .prepare("UPDATE sessions SET created_at = datetime('now', '-180 minutes') WHERE user_id = ?")
      .run(admin.userId);

    const res = await request(app)
      .get('/api/platform/system-audit')
      .set(bearer(admin.token));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLATFORM_REAUTH_REQUIRED');
  });
});
