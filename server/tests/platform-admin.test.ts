import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { PlatformAdminService } from '../src/platform/platform-admin.service.js';
import { AuditService } from '../src/services/audit.service.js';

/**
 * Stage 8: Super Admin Platform Dashboard (hermetic).
 *
 * The property under test is ABSOLUTE ISOLATION: the /api/platform/health,
 * /audits and /usage surfaces are reachable only behind `requireSuperAdmin`
 * (an active platform_admins grant holding platform.security.read). Standard
 * tenant users, partially-granted admins, unauthenticated callers and revoked
 * grants must all be denied. The aggregation endpoints are also asserted
 * against seeded REAL rows (organizations, integrations, audit_logs,
 * cost_telemetry) — never mock objects.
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
  };
}

describe('Stage 8: requireSuperAdmin isolation', () => {
  let tenantOwner: Awaited<ReturnType<typeof register>>;
  let superAdmin: Awaited<ReturnType<typeof register>>;
  let partialAdmin: Awaited<ReturnType<typeof register>>;
  let secondsOrgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    tenantOwner = await register('Tenant');
    superAdmin = await register('Super');
    partialAdmin = await register('Partial');

    // A second organization with a connected Shopify domain + usage rows,
    // so cross-tenant aggregation is exercised with real seeded data.
    const db = getDatabase();
    secondsOrgId = `p8_org_${crypto.randomUUID()}`;
    db.prepare('INSERT INTO organizations (id, name, slug) VALUES (?, ?, ?)').run(
      secondsOrgId,
      'Second Holdings',
      `second-${secondsOrgId}`
    );
    db.prepare(
      `INSERT INTO integrations (id, organization_id, provider, store_domain, access_token_encrypted, last_sync_at)
       VALUES (?, ?, 'shopify', 'second-store.myshopify.com', 'sealed:fake', datetime('now'))`
    ).run(`p8_int_${crypto.randomUUID()}`, secondsOrgId);
    db.prepare(
      `INSERT INTO cost_telemetry (id, organization_id, feature, provider, model, input_tokens, output_tokens, cached_tokens, cost_minor_units)
       VALUES (?, ?, 'business_brain', 'gemini', 'gemini-3.5-flash-lite', 1000, 500, 200, 42)`
    ).run(`p8_cost_${crypto.randomUUID()}`, secondsOrgId);
    db.prepare(
      `INSERT INTO cost_telemetry (id, organization_id, feature, provider, model, input_tokens, output_tokens, cached_tokens, cost_minor_units)
       VALUES (?, ?, 'research_run', 'tavily', 'tavily-search', 0, 0, 0, 17)`
    ).run(`p8_cost_${crypto.randomUUID()}`, secondsOrgId);

    AuditService.log({
      organizationId: tenantOwner.organizationId,
      action: 'shopify.price_adjustment.executed',
      entityType: 'product_variant',
      entityId: 'p8_ent_1',
      details: { mode: 'live' },
    });
    AuditService.log({
      organizationId: secondsOrgId,
      action: 'shopify.price_adjustment.failed',
      entityType: 'product_variant',
      entityId: 'p8_ent_2',
      details: { code: 'ACCESS_DENIED' },
    });

    PlatformAdminService.grant({
      userId: superAdmin.userId,
      permissions: ['platform.security.read', 'system_audit.read'],
      grantedBy: 'cli',
      reason: 'stage8 super admin',
    });
    // Partial admin: holds a DIFFERENT platform permission — must not reach
    // the observability surfaces.
    PlatformAdminService.grant({
      userId: partialAdmin.userId,
      permissions: ['system_audit.read'],
      grantedBy: 'cli',
      reason: 'stage8 partial admin',
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  const surfaces = ['/api/platform/health', '/api/platform/audits', '/api/platform/usage'];

  it('rejects unauthenticated callers with 401 on all three surfaces', async () => {
    for (const url of surfaces) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(401);
    }
  });

  it('denies standard tenant users with 403 on all three surfaces', async () => {
    for (const url of surfaces) {
      const res = await request(app).get(url).set(bearer(tenantOwner.token));
      expect(res.status, url).toBe(403);
      expect(res.body.error.code, url).toBe('PLATFORM_ACCESS_DENIED');
    }
  });

  it('denies a platform admin lacking platform.security.read', async () => {
    for (const url of surfaces) {
      const res = await request(app).get(url).set(bearer(partialAdmin.token));
      expect(res.status, url).toBe(403);
      expect(res.body.error.code, url).toBe('PLATFORM_ACCESS_DENIED');
    }
  });

  it('allows the super admin and returns real tenant health + kill-switch', async () => {
    const res = await request(app).get('/api/platform/health').set(bearer(superAdmin.token));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Array.isArray(res.body.tenants)).toBe(true);

    const second = res.body.tenants.find((t: any) => t.organization_id === secondsOrgId);
    expect(second, 'seeded second org must appear').toBeTruthy();
    expect(second.store_domain).toBe('second-store.myshopify.com');
    expect(second.last_sync_at).toBeTruthy();
    expect(second.audit_event_count).toBeGreaterThanOrEqual(1);

    const first = res.body.tenants.find((t: any) => t.organization_id === tenantOwner.organizationId);
    expect(first.audit_event_count).toBeGreaterThanOrEqual(1);

    expect(typeof res.body.killSwitch.liveExecutionEnabled).toBe('boolean');
    expect(res.body.killSwitch.restartRequiredToChange).toBe(true);
  });

  it('returns the global cross-tenant audit feed, filterable by organization', async () => {
    const all = await request(app).get('/api/platform/audits?limit=20').set(bearer(superAdmin.token));
    expect(all.status).toBe(200);
    const actions = all.body.events.map((e: any) => e.action);
    expect(actions).toContain('shopify.price_adjustment.executed');
    expect(actions).toContain('shopify.price_adjustment.failed');
    const orgs = new Set(all.body.events.map((e: any) => e.organization_id));
    expect(orgs.has(tenantOwner.organizationId)).toBe(true);
    expect(orgs.has(secondsOrgId)).toBe(true);

    const filtered = await request(app)
      .get(`/api/platform/audits?organizationId=${secondsOrgId}`)
      .set(bearer(superAdmin.token));
    expect(filtered.status).toBe(200);
    expect(filtered.body.events.length).toBeGreaterThanOrEqual(1);
    expect(filtered.body.events.every((e: any) => e.organization_id === secondsOrgId)).toBe(true);
  });

  it('aggregates API token burn per organization/provider/feature', async () => {
    const res = await request(app).get('/api/platform/usage').set(bearer(superAdmin.token));
    expect(res.status).toBe(200);
    const rows = res.body.usage.filter((u: any) => u.organization_id === secondsOrgId);
    expect(rows.length).toBe(2);
    const gemini = rows.find((u: any) => u.provider === 'gemini');
    expect(gemini.calls).toBe(1);
    expect(gemini.input_tokens).toBe(1000);
    expect(gemini.output_tokens).toBe(500);
    expect(gemini.cost_minor_units).toBe(42);
    const tavily = rows.find((u: any) => u.provider === 'tavily');
    expect(tavily.cost_minor_units).toBe(17);
  });

  it('service methods execute valid SQL against the migrated schema', () => {
    const health = PlatformAdminService.getTenantHealth();
    expect(health.some((t: any) => t.organization_id === secondsOrgId)).toBe(true);
    const feed = PlatformAdminService.getGlobalAuditFeed(5);
    expect(feed.length).toBeGreaterThan(0);
    expect(PlatformAdminService.getApiUsageMetrics().length).toBeGreaterThanOrEqual(2);
    const sw = PlatformAdminService.getKillSwitchStatus();
    expect(typeof sw.liveExecutionEnabled).toBe('boolean');
  });

  it('denies the super admin after revocation', async () => {
    PlatformAdminService.revoke({ userId: superAdmin.userId, revokedBy: 'cli', reason: 'stage8 revocation test' });
    const res = await request(app).get('/api/platform/health').set(bearer(superAdmin.token));
    // Revocation deletes the user's sessions, so the stale token fails
    // authentication entirely (401) — either way, no data is returned.
    expect([401, 403]).toContain(res.status);
    expect(res.body.tenants).toBeUndefined();
  });
});
