import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { verifyTestPayment } from './helpers/paid-access.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import type { Express } from 'express';

describe('Monetization, Pricing Plans & Referral Separation', () => {
  let app: Express;
  let authToken: string;
  let organizationId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    // Register test merchant
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        email: `monetize_test_${Date.now()}@aurabotanicals.com`,
        password: 'Password123!',
        fullName: 'Elena Rostova',
        organizationName: 'Aura Monetization Lab',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    expect(regRes.status).toBe(201);
    authToken = regRes.body.token;
    organizationId = regRes.body.organization.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should initialize organization subscription with Starter plan in INR (₹899 / 89900 paise)', async () => {
    const res = await request(app)
      .get('/api/monetization/subscription')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(res.status).toBe(200);
    expect(res.body.plan_id).toBe('starter');
    expect(res.body.currency).toBe('INR');
    expect(res.body.amount_minor_units).toBe(89900); // ₹899 in integer minor units
    expect(res.body.active_campaign_limit).toBe(3);
    expect(res.body.automated_uplift_enabled).toBe(false);
  });

  it('refuses a plan upgrade when no payment has been verified', async () => {
    const res = await request(app)
      .post('/api/monetization/subscription/upgrade')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId)
      .send({planId: 'premium', currency: 'INR'});

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_REQUIRED');
  });

  it('should upgrade subscription plan to Premium (₹2,999 / 299900 paise) with expanded entitlements after verified payment', async () => {
    await verifyTestPayment(app, authToken, organizationId, 'premium');

    const res = await request(app)
      .post('/api/monetization/subscription/upgrade')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        planId: 'premium',
        currency: 'INR',
      });

    expect(res.status).toBe(200);
    expect(res.body.plan_id).toBe('premium');
    expect(res.body.currency).toBe('INR');
    expect(res.body.amount_minor_units).toBe(299900); // ₹2,999 in minor units
    expect(res.body.active_campaign_limit).toBe(25);
    expect(res.body.automated_uplift_enabled).toBe(true);
  });

  it('never invents a Shopify referral URL while the affiliate programme is unconfigured', async () => {
    // Add 3 products to merchant catalogue to simulate DTC catalogue
    for (let i = 1; i <= 3; i++) {
      await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId)
        .send({
          title: `Organic Facial Formulation #${i}`,
          handle: `formulation-${i}`,
          price: 45.0,
          inventoryQuantity: 20,
        });
    }

    const res = await request(app)
      .get('/api/monetization/referrals/shopify')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(res.status).toBe(200);
    // Programme disabled by default: no referral, and no fabricated link anywhere.
    expect(res.body.recommended).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('shopify.pxf.io');
    expect(res.body.referralDetails?.referralUrl).toBeUndefined();
    expect(res.body.deprecated).toBe('GET /api/affiliate');
  });

  it('returns the approved tracking URL once the affiliate programme is configured', async () => {
    const prevEnabled = config.SHOPIFY_AFFILIATE_ENABLED;
    const prevTracking = config.SHOPIFY_AFFILIATE_TRACKING_URL;
    (config as any).SHOPIFY_AFFILIATE_ENABLED = true;
    (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = 'https://example.com/approved-shopify-referral';
    try {
      const res = await request(app)
        .get('/api/monetization/referrals/shopify')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId);

      expect(res.status).toBe(200);
      expect(res.body.recommended).toBe(true);
      expect(res.body.referralDetails.referralUrl).toBe('https://example.com/approved-shopify-referral');
      expect(res.body.referralDetails.disclosedTerms).toContain('commission');
      expect(JSON.stringify(res.body)).not.toContain('shopify.pxf.io');
    } finally {
      (config as any).SHOPIFY_AFFILIATE_ENABLED = prevEnabled;
      (config as any).SHOPIFY_AFFILIATE_TRACKING_URL = prevTracking;
    }
  });

  it('CRITICAL SEPARATION: should NOT recommend Shopify if the merchant already has an active Shopify connection', async () => {
    // A connection can only exist after a credential was verified against
    // Shopify. This test covers referral suppression, not the connect flow, so
    // the verified connection is seeded directly.
    const db = getDatabase();
    db.prepare(
      `INSERT INTO integrations
         (id, organization_id, provider, store_domain, access_token_encrypted,
          scopes_json, status, verification_status, verified_at)
       VALUES (?, ?, 'shopify', ?, 'sealed_test_token', '[]', 'active', 'verified', datetime('now'))`
    ).run(`int_${Date.now()}`, organizationId, 'aura-botanicals-direct.myshopify.com');

    const res = await request(app)
      .get('/api/monetization/referrals/shopify')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(res.status).toBe(200);
    expect(res.body.recommended).toBe(false);
    expect(res.body.reasoning).toContain('already connected');
  });

  it('should evaluate custom domain recommendation with format validation and disclosed referral link', async () => {
    // Valid domain
    const validRes = await request(app)
      .post('/api/monetization/referrals/domain')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        suggestedDomain: 'aurabotanicals.com',
      });

    expect(validRes.status).toBe(200);
    expect(validRes.body.recommended).toBe(true);
    expect(validRes.body.referralDetails.disclosedTerms).toContain('Transparent Referral Disclosure');

    // Invalid domain syntax rejected
    const invalidRes = await request(app)
      .post('/api/monetization/referrals/domain')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        suggestedDomain: 'invalid_domain_with_underscores',
      });

    expect(invalidRes.status).toBe(200);
    expect(invalidRes.body.recommended).toBe(false);
  });
});
