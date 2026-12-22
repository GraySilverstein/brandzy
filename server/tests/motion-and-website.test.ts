import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { WebsiteService } from '../src/services/website.service.js';
import { verifyTestPayment, grantConsent } from './helpers/paid-access.js';

/**
 * Motion Studio (Phase 6 scaffold), website capture (SSRF-guarded), and the
 * Shopify OAuth failure paths.
 *
 * Invariants:
 *  - motion/website endpoints sit behind the operational gate (402 → 403);
 *  - video generation fails closed (501) until a provider is configured;
 *  - storyboard planning is product-grounded (unknown product → 404);
 *  - SSRF targets (private IPs, credentials, non-http) are rejected;
 *  - OAuth installation is authenticated and persists nothing on failure.
 */
describe('Motion Studio, Website Capture & Shopify OAuth stubs', () => {
  let app: Express;
  let token: string;
  let orgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    const res = await request(app).post('/api/auth/register').send({
      email: `motion_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Motion Operator',
      organizationName: 'Motion Test Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  const auth = (req: any) => req.set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);

  it('reports motion provider status honestly (unconfigured by default)', async () => {
    const res = await auth(request(app).get('/api/motion/status'));
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false);
    expect(res.body.provider).toBe('none');
    expect(res.body.blockers.length).toBeGreaterThan(0);
  });

  it('blocks storyboard planning before payment (402)', async () => {
    const res = await auth(request(app).post('/api/motion/storyboard').send({ productId: 'prod_x' }));
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_REQUIRED');
  });

  it('blocks storyboard planning when consent is missing (403)', async () => {
    await verifyTestPayment(app, token, orgId);
    const res = await auth(request(app).post('/api/motion/storyboard').send({ productId: 'prod_x' }));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
  });

  it('rejects storyboard planning for unknown products (404, no hallucinated plans)', async () => {
    await grantConsent(app, token, orgId, ['ai_strategy_generation', 'marketing_planning']);
    const res = await auth(request(app).post('/api/motion/storyboard').send({ productId: 'prod_missing' }));
    expect(res.status).toBe(404);
  });

  it('plans a storyboard grounded in a verified catalogue product', async () => {
    getDatabase()
      .prepare(
        `INSERT INTO products (id, organization_id, title, handle, description, category, price, currency)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run('prod_demo', orgId, 'Demo Candle', 'demo-candle', 'Hand-poured soy candle', 'Home', 899, 'INR');
    const res = await auth(request(app).post('/api/motion/storyboard').send({ productId: 'prod_demo' }));
    expect(res.status).toBe(200);
    expect(res.body.storyboard.productTitle).toBe('Demo Candle');
    expect(res.body.storyboard.scenes.length).toBeGreaterThan(0);
    expect(res.body.storyboard.totalSec).toBeGreaterThan(0);
  });

  it('fails video generation closed until a provider is live (501, consumes nothing)', async () => {
    const res = await auth(
      request(app).post('/api/motion/generate').send({ mode: 'text_to_video', prompt: 'Diwali candle montage' })
    );
    expect(res.status).toBe(501);
    expect(res.body.error.code).toBe('MOTION_PROVIDER_UNAVAILABLE');
    // No credits were minted or consumed by a refused generation.
    const ledger = getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM credit_ledger WHERE organization_id = ? AND kind = 'video_credit'`)
      .get(orgId) as { c: number };
    expect(ledger.c).toBe(0);
  });

  it('reports website capture status honestly (unconfigured by default)', async () => {
    const res = await auth(request(app).get('/api/intel/website/status'));
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false);
    expect(res.body.blockers.length).toBeGreaterThan(0);
  });

  it('rejects SSRF capture targets without touching the network', async () => {
    await expect(WebsiteService.validateTargetUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow();
    await expect(WebsiteService.validateTargetUrl('http://localhost:3000/admin')).rejects.toThrow();
    await expect(WebsiteService.validateTargetUrl('ftp://example.com/x')).rejects.toThrow();
    await expect(WebsiteService.validateTargetUrl('https://user:pass@example.com/')).rejects.toThrow();
    await expect(WebsiteService.validateTargetUrl('not a url')).rejects.toThrow();
  });

  it('rejects website capture for an unconfigured provider (501, no fake screenshot)', async () => {
    const res = await auth(request(app).post('/api/intel/website/capture').send({ url: 'https://example.com' }));
    // Either DNS is unavailable in this sandbox (400) or the provider gate
    // fires (501) — both are honest fail-closed outcomes, never a fake image.
    expect([400, 501]).toContain(res.status);
    if (res.status === 501) {
      expect(res.body.error.code).toBe('WEBSITE_CAPTURE_FAILED');
    }
  });

  it('Shopify OAuth start requires an authenticated session and persists nothing', async () => {
    // The test database is shared by every test file that runs in parallel, so
    // compare counts taken around this request rather than absolute totals.
    const countRows = (table: string) =>
      (getDatabase().prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
    const integrationsBefore = countRows('integrations');
    const statesBefore = countRows('shopify_oauth_states');
    const res = await request(app).get('/api/commerce/shopify/oauth/start?shop=brand.myshopify.com');
    // The installation route always authenticates before it looks at config, so
    // an anonymous caller can never reach Shopify or mint a state row.
    expect(res.status).toBe(401);
    expect(countRows('integrations')).toBe(integrationsBefore);
    expect(countRows('shopify_oauth_states')).toBe(statesBefore);
  });

  it('Shopify OAuth callback fails closed for an unverified state and leaks no secret', async () => {
    const before = (getDatabase().prepare('SELECT COUNT(*) AS c FROM integrations').get() as { c: number }).c;
    const res = await request(app).get(
      '/api/commerce/shopify/oauth/callback?code=abc&shop=brand.myshopify.com&state=st_x'
    );
    // Always a fixed same-origin redirect with a reason code: never a token, an
    // authorization code or an attacker-chosen destination in the Location.
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/\?shopify_oauth=error&reason=[a-z_]+/);
    expect(res.headers.location).not.toContain('abc');
    const after = (getDatabase().prepare('SELECT COUNT(*) AS c FROM integrations').get() as { c: number }).c;
    expect(after).toBe(before);
  });
});
