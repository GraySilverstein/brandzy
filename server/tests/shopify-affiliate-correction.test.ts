import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { isSafeAffiliateUrl } from '../src/intelligence/affiliate.service.js';

/**
 * Shopify affiliate correction: no fabricated links, programme-gated offers,
 * tenant-isolated click tracking, and a deprecated-but-honest legacy route.
 */
describe('Shopify affiliate correction', () => {
  let app: Express;
  let authToken: string;
  let organizationId: string;
  let otherToken: string;
  let otherOrgId: string;

  const prevEnabled = config.SHOPIFY_AFFILIATE_ENABLED;
  const prevTracking = config.SHOPIFY_AFFILIATE_TRACKING_URL;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const regRes = await request(app).post('/api/auth/register').send({
      email: `affiliate_${Date.now()}@aurabotanicals.com`,
      password: 'Password123!',
      fullName: 'Affiliate Auditor',
      organizationName: 'Affiliate Audit Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(regRes.status).toBe(201);
    authToken = regRes.body.token;
    organizationId = regRes.body.organization.id;

    const otherRes = await request(app).post('/api/auth/register').send({
      email: `affiliate_other_${Date.now()}@aurabotanicals.com`,
      password: 'Password123!',
      fullName: 'Other Auditor',
      organizationName: 'Other Audit Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(otherRes.status).toBe(201);
    otherToken = otherRes.body.token;
    otherOrgId = otherRes.body.organization.id;

    // Catalogue that makes a storefront referral relevant.
    for (let i = 1; i <= 3; i++) {
      await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId)
        .send({
          title: `Affiliate Test Product #${i}`,
          handle: `affiliate-product-${i}`,
          price: 30.0,
          inventoryQuantity: 10,
        });
    }
  });

  afterAll(() => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = prevEnabled;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = prevTracking;
    cleanupTestDatabase();
  });

  function authz(token: string, org: string) {
    return { Authorization: `Bearer ${token}`, 'X-Organization-Id': org };
  }

  it('reports programme_not_configured with no URL when disabled', async () => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = false;
    const res = await request(app).get('/api/affiliate').set(authz(authToken, organizationId));
    expect(res.status).toBe(200);
    expect(res.body.offer.state).toBe('programme_not_configured');
    expect(res.body.offer.url).toBeUndefined();
    expect(res.body.offer.disclosure).toContain('commission');
  });

  it('reports programme_not_configured when the tracking URL is not https', async () => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = true;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = 'http://example.com/insecure-referral';
    const res = await request(app).get('/api/affiliate').set(authz(authToken, organizationId));
    expect(res.status).toBe(200);
    expect(res.body.offer.state).toBe('programme_not_configured');
    expect(res.body.offer.url).toBeUndefined();
  });

  it('emits the approved tracking URL once the programme is configured', async () => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = true;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = 'https://example.com/approved-shopify-referral';
    const res = await request(app).get('/api/affiliate').set(authz(authToken, organizationId));
    expect(res.status).toBe(200);
    expect(res.body.offer.state).toBe('available');
    expect(res.body.offer.url).toBe('https://example.com/approved-shopify-referral');
    expect(res.body.offer.trackingId).toMatch(/^aff_/);
    expect(res.body.offer.revenueStream).toBe('affiliate');
  });

  it('records a referral click and scopes it to the owning tenant', async () => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = true;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = 'https://example.com/approved-shopify-referral';
    const offerRes = await request(app).get('/api/affiliate').set(authz(authToken, organizationId));
    const trackingId = offerRes.body.offer.trackingId as string;
    expect(trackingId).toMatch(/^aff_/);

    // Cross-tenant click must not touch another organization's referral row.
    await request(app)
      .post(`/api/affiliate/referrals/${trackingId}/click`)
      .set(authz(otherToken, otherOrgId))
      .send({});
    const stillShown = getDatabase()
      .prepare(`SELECT status FROM affiliate_referrals WHERE id = ?`)
      .get(trackingId) as { status: string };
    expect(stillShown.status).toBe('shown');

    // Owning tenant click transitions shown -> clicked.
    const clickRes = await request(app)
      .post(`/api/affiliate/referrals/${trackingId}/click`)
      .set(authz(authToken, organizationId))
      .send({});
    expect(clickRes.status).toBe(200);
    expect(clickRes.body.recorded).toBe(true);
    const clicked = getDatabase()
      .prepare(`SELECT status FROM affiliate_referrals WHERE id = ?`)
      .get(trackingId) as { status: string };
    expect(clicked.status).toBe('clicked');
  });

  it('suppresses the offer and hides it from every surface', async () => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = true;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = 'https://example.com/approved-shopify-referral';
    const suppressRes = await request(app)
      .post('/api/affiliate/suppress')
      .set(authz(authToken, organizationId))
      .send({});
    expect(suppressRes.status).toBe(200);

    const res = await request(app).get('/api/affiliate').set(authz(authToken, organizationId));
    expect(res.body.offer.state).toBe('suppressed');
    expect(res.body.offer.url).toBeUndefined();

    const resumeRes = await request(app)
      .post('/api/affiliate/resume')
      .set(authz(authToken, organizationId))
      .send({});
    expect(resumeRes.status).toBe(200);
  });

  it('never recommends a store to a merchant that already connected Shopify', async () => {
    getDatabase()
      .prepare(
        `INSERT INTO integrations
           (id, organization_id, provider, store_domain, access_token_encrypted,
            scopes_json, status, verification_status, verified_at)
         VALUES (?, ?, 'shopify', ?, 'sealed_test_token', '[]', 'active', 'verified', datetime('now'))`
      )
      .run(`int_${Date.now()}`, otherOrgId, 'affiliate-audit-store.myshopify.com');

    for (let i = 1; i <= 3; i++) {
      await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${otherToken}`)
        .set('X-Organization-Id', otherOrgId)
        .send({
          title: `Other Store Product #${i}`,
          handle: `other-store-product-${i}`,
          price: 20.0,
          inventoryQuantity: 5,
        });
    }

    (config as any).SHOPIFY_AFFILIATE_ENABLED = true;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = 'https://example.com/approved-shopify-referral';
    const res = await request(app).get('/api/affiliate').set(authz(otherToken, otherOrgId));
    expect(res.status).toBe(200);
    expect(res.body.offer.state).toBe('not_relevant');
    expect(res.body.offer.url).toBeUndefined();
  });

  it('legacy monetization route emits no fabricated link and points at the canonical endpoint', async () => {
    (config as any).SHOPIFY_AFFILIATE_ENABLED = false;
    const res = await request(app)
      .get('/api/monetization/referrals/shopify')
      .set(authz(authToken, organizationId));
    expect(res.status).toBe(200);
    expect(res.body.recommended).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('shopify.pxf.io');
    expect(JSON.stringify(res.body)).not.toContain('pxf.io');
    expect(res.body.deprecated).toBe('GET /api/affiliate');
    expect(res.headers['deprecation']).toBe('true');
  });

  it('rejects unsafe affiliate URL schemes', () => {
    expect(isSafeAffiliateUrl(undefined)).toBe(false);
    expect(isSafeAffiliateUrl('')).toBe(false);
    expect(isSafeAffiliateUrl('http://example.com/x')).toBe(false);
    expect(isSafeAffiliateUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeAffiliateUrl('//example.com/x')).toBe(false);
    expect(isSafeAffiliateUrl('https://example.com/approved')).toBe(true);
  });
});
