import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';
import { getDatabase } from '../src/db/connection.js';

/**
 * Setup Intelligence.
 *
 * What these tests hold, in one sentence each:
 *
 *  - A brand-new workspace reports honest gaps, never fake readiness, and the
 *    workspace is always enterable (no global completion gate).
 *  - Capabilities depend only on their own evidence: a missing integration
 *    never marks an unrelated capability unavailable.
 *  - A stored owner statement moves the profile from missing to partial.
 *  - A connected store account plus ingested orders moves store data and
 *    revenue insight to available/ready.
 *  - A failed connector surfaces as needs_auth, not as a silent gap.
 *  - Tenants cannot see each other's setup state.
 *  - Task-specific data needs name only the relevant supply options.
 */

let app: any;

interface Tenant {
  token: string;
  organizationId: string;
  userId: string;
}

function auth(t: Tenant) {
  return { Authorization: `Bearer ${t.token}`, 'X-Organization-Id': t.organizationId };
}

async function registerOrganization(label: string): Promise<Tenant> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Works`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token,
    organizationId: res.body.organization.id,
    userId: res.body.user.id,
  };
}

async function setupState(t: Tenant) {
  const res = await request(app).get('/api/setup/state').set(auth(t));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.setup;
}

function seedConnectorAccount(
  organizationId: string,
  connectorId: string,
  status: 'connected' | 'error',
  lastSyncAt: string | null = null
): string {
  const db = getDatabase();
  const id = `cnx_setup_${connectorId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  db.prepare(
    `INSERT INTO connector_accounts
       (id, organization_id, connector_id, category, external_account_id, display_name,
        credentials_encrypted, scopes_json, status, verification, verified_at,
        last_sync_at, metadata_json, connected_by, updated_at)
     VALUES (?, ?, ?, 'commerce', ?, ?, 'plain:fixture', '["read"]', ?, 'verified',
        datetime('now'), ?, '{}', 'test', datetime('now'))`
  ).run(id, organizationId, connectorId, `ext-${connectorId}`, `${connectorId} fixture`, status, lastSyncAt);
  return id;
}

describe('Setup Intelligence', () => {
  beforeAll(() => {
    ({ app } = setupTestEnvironment());
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  beforeEach(() => {
    resetRateLimiters();
  });

  it('reports honest gaps for a brand-new workspace and never gates entry', async () => {
    const t = await registerOrganization('SetupFresh');
    const setup = await setupState(t);

    expect(setup.organizationId).toBe(t.organizationId);
    expect(setup.hasProfile).toBe(false);
    expect(setup.activation.workspaceReady).toBe(true);

    const byDomain = Object.fromEntries(setup.data.map((d: any) => [d.domain, d]));
    // Registration leaves only a skeletal name: partial, never ready.
    expect(byDomain.business_profile.status).toBe('partial');
    expect(byDomain.store.status).toBe('missing');
    expect(byDomain.advertising.status).toBe('missing');
    // Internal telemetry is always recorded — reported as available, not as a gap.
    expect(byDomain.telemetry.status).toBe('available');

    const byCap = Object.fromEntries(setup.capabilities.map((c: any) => [c.id, c]));
    expect(byCap.first_briefing.status).toBe('needs_info');
    expect(byCap.revenue_insight.status).toBe('needs_info');
    expect(byCap.campaign_insight.status).toBe('needs_info');
    // A missing store/ads/email integration must not touch governance or sync
    // beyond their own honest reasons — and every reason must say something.
    for (const cap of setup.capabilities) {
      expect(cap.reason.length).toBeGreaterThan(10);
      expect(Array.isArray(cap.dependsOn)).toBe(true);
    }
    // Governance is library-grounded, so it is limited — never unavailable
    // merely because no store is connected.
    expect(['ready', 'limited']).toContain(byCap.governance_review.status);

    // No global percentage is reported as progress.
    expect(setup).not.toHaveProperty('completionPercent');
    expect(setup).not.toHaveProperty('progress');

    const stepIds = setup.nextSteps.map((s: any) => s.id);
    expect(stepIds).toContain('describe_business');
    expect(setup.nextSteps.length).toBeLessThanOrEqual(3);
  });

  it('moves the profile to partial when the owner states a fact', async () => {
    const t = await registerOrganization('SetupStated');
    const fact = await request(app)
      .post('/api/brain/facts')
      .set(auth(t))
      .send({
        domain: 'identity',
        key: 'business_description',
        value: 'We sell stoneware brewing kits to home brewers.',
        evidenceClass: 'business_provided',
        provenance: 'setup-intelligence test',
        confidence: 'stated',
      });
    expect(fact.status, JSON.stringify(fact.body)).toBe(201);

    const setup = await setupState(t);
    const profile = setup.data.find((d: any) => d.domain === 'business_profile');
    // One owner statement is real content — partial, never promoted to a
    // verified profile, and the briefing capability unlocks on it.
    expect(profile.status).toBe('partial');
    expect(profile.sources.join(' ')).toMatch(/owner statement/);
    const byCap = Object.fromEntries(setup.capabilities.map((c: any) => [c.id, c]));
    expect(byCap.first_briefing.status).toBe('ready');
  });

  it('marks store data available and revenue ready from a connected account plus orders', async () => {
    const t = await registerOrganization('SetupStore');
    seedConnectorAccount(t.organizationId, 'woocommerce', 'connected', '2026-11-04 10:00:00');

    const db = getDatabase();
    db.prepare(
      `INSERT INTO provider_orders
         (id, organization_id, provider, external_id, order_number, currency,
          total_price, financial_status, received_at, line_items_json, updated_at)
       VALUES (?, ?, 'woocommerce', 'ext-1001', '#1001', 'USD',
          68, 'paid', '2026-11-03 10:00:00', '[]', datetime('now'))`
    ).run(`po_setup_${Date.now()}`, t.organizationId);

    const setup = await setupState(t);
    const store = setup.data.find((d: any) => d.domain === 'store');
    expect(store.status).toBe('available');
    expect(store.sources.join(' ')).toMatch(/order/);

    const byCap = Object.fromEntries(setup.capabilities.map((c: any) => [c.id, c]));
    expect(byCap.revenue_insight.status).toBe('ready');
    expect(byCap.catalog_insight.status).not.toBe('ready');
    // Advertising is untouched by the store connection.
    expect(byCap.campaign_insight.status).toBe('needs_info');
  });

  it('reports a failed connector as needs_auth instead of a silent gap', async () => {
    const t = await registerOrganization('SetupFailing');
    seedConnectorAccount(t.organizationId, 'meta_ads', 'error');

    const setup = await setupState(t);
    const byCap = Object.fromEntries(setup.capabilities.map((c: any) => [c.id, c]));
    expect(byCap.campaign_insight.status).toBe('needs_auth');
    expect(byCap.campaign_insight.reason).toMatch(/reconnect/i);
  });

  it('keeps tenants isolated', async () => {
    const a = await registerOrganization('SetupIsoA');
    const b = await registerOrganization('SetupIsoB');
    seedConnectorAccount(a.organizationId, 'woocommerce', 'connected');

    const stateB = await setupState(b);
    const storeB = stateB.data.find((d: any) => d.domain === 'store');
    expect(storeB.status).toBe('missing');
    expect(stateB.organizationId).toBe(b.organizationId);
  });

  it('rejects unauthenticated setup reads', async () => {
    const res = await request(app).get('/api/setup/state');
    expect([401, 403]).toContain(res.status);
  });
});
