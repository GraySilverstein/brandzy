import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { createApp } from '../src/app.js';
import { getDb, runTransaction } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { config } from '../src/config.js';
import { authService } from '../src/services/auth.service.js';
import { establishPaidAccess, verifyTestPayment } from './helpers/paid-access.js';

describe('Brandzy Authentication Repair, Firebase Verification & Integration Invariants', () => {
  let app: any;
  let testUserToken: string;
  let testUserId: string;
  let testOrgId: string;

  beforeAll(() => {
    // This file drives the database directly, so it must not depend on another
    // test file having migrated the isolated test database first.
    runMigrations();
  });

  beforeEach(async () => {
    app = createApp();
    const db = getDb();

    // Reset database state for fresh test execution
    runTransaction(db, () => {
      db.prepare('DELETE FROM business_facts').run();
      db.prepare('DELETE FROM business_profiles').run();
      db.prepare('DELETE FROM integrations').run();
      db.prepare('DELETE FROM sessions').run();
      db.prepare('DELETE FROM memberships').run();
      db.prepare('DELETE FROM organizations').run();
      db.prepare('DELETE FROM users').run();
    });

    // Register a canonical test owner
    const regResult = await authService.register({ email: 'owner@precisionbrandzy.com',
      password: 'StrongPassword123!',
      fullName: 'Elena Vance',
      organizationName: 'Precision Brandzy Lab',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30'
    });

    testUserToken = regResult.token;
    testUserId = regResult.user.id;
    testOrgId = regResult.organization.id;
  });

  // =========================================================================
  // 1. 404 ROUTE HANDLING & STRUCTURED ERROR CONTRACT
  // =========================================================================
  describe('Structured Route 404 Handling', () => {
    it('returns structured JSON with ROUTE_NOT_FOUND for unmatched /api endpoints', async () => {
      const res = await request(app)
        .post('/api/non_existent_endpoint')
        .send({ foo: 'bar' });

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBeDefined();
      expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
      expect(res.body.error.message).toContain('POST /api/non_existent_endpoint not found');
      expect(res.body.error.correlationId).toBeDefined();
    });

    it('returns structured JSON when calling an unmounted subpath', async () => {
      const res = await request(app).get('/api/unknown/subpath');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    });
  });

  // =========================================================================
  // 2. FIREBASE AUTHENTICATION VERIFICATION & TOKEN DISTINCTION
  // =========================================================================
  describe('Firebase Token Distinction & Security Invariants', () => {
    it('detects a simulated Firebase RS256 token and rejects it if Firebase Admin is unconfigured on server', async () => {
      // Forge an RS256 token claiming to be from Google's securetoken service
      const fakePrivateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
      const fakeFirebaseToken = jwt.sign(
        {
          uid: 'fb_user_12345',
          email: 'fbuser@example.com',
          iss: 'https://securetoken.google.com/brandzy-demo',
          aud: 'brandzy-demo',
          auth_time: Math.floor(Date.now() / 1000),
        },
        fakePrivateKey,
        { algorithm: 'RS256' }
      );

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${fakeFirebaseToken}`);

      // When Firebase Admin is not configured, must respond with 503 FIREBASE_AUTH_UNAVAILABLE, never fall back to native session
      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('FIREBASE_AUTH_UNAVAILABLE');
    });

    it('rejects malformed token strings with INVALID_TOKEN', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer not-even-a-jwt');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_TOKEN');
    });

    it('verifies valid native JWT session and returns enriched user profile', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${testUserToken}`);

      expect(res.status).toBe(200);
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe('owner@precisionbrandzy.com');
      expect(res.body.currentOrganization).toBeDefined();
      expect(res.body.currentOrganization.id).toBe(testOrgId);
      expect(res.body.currentRole).toBe('owner');
    });

    it('rejects revoked native session tokens', async () => {
      // Revoke the session via logout
      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${testUserToken}`);

      // Subsequent request using same token must fail
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${testUserToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('SESSION_REVOKED');
    });
  });

  // =========================================================================
  // 3. ONBOARDING PERSISTENCE, RESUMPTION & RETRY IDEMPOTENCY
  // =========================================================================
  describe('Onboarding Workflow & Resumption', () => {
    it('returns incomplete onboarding status and allows pre-filling profile info', async () => {
      const statusRes = await request(app)
        .get('/api/onboarding/status')
        .set('Authorization', `Bearer ${testUserToken}`);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.completed).toBe(false);
      expect(statusRes.body.organizationId).toBe(testOrgId);
      expect(statusRes.body.organizationName).toBe('Precision Brandzy Lab');
      expect(statusRes.body.profile).toBeDefined();
    });

    it('successfully completes onboarding and binds canonical facts', async () => {
      const completeRes = await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${testUserToken}`)
        .send({
          businessName: 'Precision Brandzy Lab',
          businessType: 'dtc_ecommerce',
          websiteUrl: 'https://precisionbrandzy.com',
          country: 'United States',
          goals: ['acquire_customers', 'improve_repeat_purchases'],
          connectedIntegrations: { shopify: false, metaAds: false },
        });

      expect(completeRes.status).toBe(200);
      expect(completeRes.body.success).toBe(true);
      expect(completeRes.body.factsAdded).toBeGreaterThanOrEqual(4);

      // Verify onboarding status is now completed
      const checkRes = await request(app)
        .get('/api/onboarding/status')
        .set('Authorization', `Bearer ${testUserToken}`);

      expect(checkRes.status).toBe(200);
      expect(checkRes.body.completed).toBe(true);
      expect(checkRes.body.factsCount).toBeGreaterThanOrEqual(4);
    });

    it('does not duplicate organization or memberships on onboarding retries', async () => {
      // First submission
      await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${testUserToken}`)
        .send({
          businessName: 'Precision Brandzy Lab',
          businessType: 'dtc_ecommerce',
          goals: ['acquire_customers'],
        });

      // Retry submission with updated goals
      const retryRes = await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${testUserToken}`)
        .send({
          businessName: 'Precision Brandzy Lab',
          businessType: 'dtc_ecommerce',
          goals: ['acquire_customers', 'create_content'],
        });

      expect(retryRes.status).toBe(200);

      const db = getDb();
      const orgCount = db
        .prepare('SELECT COUNT(*) as count FROM organizations WHERE id = ?')
        .get(testOrgId) as { count: number };
      const membershipCount = db
        .prepare('SELECT COUNT(*) as count FROM memberships WHERE user_id = ?')
        .get(testUserId) as { count: number };

      expect(orgCount.count).toBe(1);
      expect(membershipCount.count).toBe(1);
    });
  });

  // =========================================================================
  // 4. INTEGRATIONS STATUS & TENANT BOUNDARY INVARIANTS
  // =========================================================================
  describe('Integrations Status & Verified Connection Invariants', () => {
    it('returns honest, verified integration statuses without simulation', async () => {
      const res = await request(app)
        .get('/api/integrations/status')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.integrations)).toBe(true);

      const shopify = res.body.integrations.find((i: any) => i.provider === 'shopify');
      const meta = res.body.integrations.find((i: any) => i.provider === 'meta_ads');
      const ga4 = res.body.integrations.find((i: any) => i.provider === 'google_analytics');

      expect(shopify).toBeDefined();
      expect(['not_connected', 'unconfigured', 'connected']).toContain(shopify.status);

      // Meta Ads is implemented but unconfigured until an operator app and a
      // stored ad account exist; it must never be reported as connected.
      expect(['unconfigured', 'not_connected', 'connected', 'error']).toContain(meta.status);
      expect(meta.status).not.toBe('connected');
      expect(meta.details).not.toContain('scheduled for Q4 release');
      // GA4 has no OAuth client/property grant in this deployment.
      expect(ga4.status).toBe('unavailable');
    });

    it('refuses to connect a store before payment is verified, persisting nothing', async () => {
      const connectRes = await request(app)
        .post('/api/integrations/shopify/connect')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          storeDomain: 'precision-brandzy.myshopify.com',
          accessToken: 'shpat_test_access_token_12345',
        });

      expect(connectRes.status).toBe(402);
      expect(connectRes.body.error.code).toBe('PAYMENT_REQUIRED');

      const db = getDb();
      const stored = db
        .prepare('SELECT COUNT(*) AS count FROM integrations WHERE organization_id = ?')
        .get(testOrgId) as {count: number};
      expect(stored.count).toBe(0);
    });

    it('requires consent as well as payment before connecting a store', async () => {
      // Payment only: consent for commerce integration is still missing.
      await verifyTestPayment(app, testUserToken, testOrgId);

      const blocked = await request(app)
        .post('/api/integrations/shopify/connect')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          storeDomain: 'precision-brandzy.myshopify.com',
          accessToken: 'shpat_test_access_token_12345',
        });

      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('CONSENT_REQUIRED');
    });

    it('never reports an unverified credential as a connected integration', async () => {
      await establishPaidAccess(app, testUserToken, testOrgId, ['commerce_integration']);

      // A non-myshopify domain is rejected by local validation, so this asserts
      // the failure path without relying on network access to Shopify.
      const connectRes = await request(app)
        .post('/api/integrations/shopify/connect')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          storeDomain: 'not-a-myshopify-domain.example.com',
          accessToken: 'shpat_test_access_token_12345',
        });

      expect(connectRes.status).toBe(400);
      expect(connectRes.body.success).toBeFalsy();

      const db = getDb();
      const stored = db
        .prepare('SELECT COUNT(*) AS count FROM integrations WHERE organization_id = ? AND status = ?')
        .get(testOrgId, 'active') as {count: number};
      expect(stored.count).toBe(0);

      const statusRes = await request(app)
        .get('/api/integrations/status')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId);

      const shopify = statusRes.body.integrations.find((i: any) => i.provider === 'shopify');
      expect(shopify.status).not.toBe('connected');
    });

    it('enforces tenant boundary on integrations (cross-tenant access rejected)', async () => {
      // Register a second tenant
      const otherTenant = await authService.register({ email: 'other@competitor.com',
        password: 'Password123!',
        fullName: 'Other Merchant',
        organizationName: 'Competitor Brand',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30'
      });

      // User 1 tries to access Org 2's integrations
      const crossTenantRes = await request(app)
        .get('/api/integrations/status')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', otherTenant.organization.id);

      expect(crossTenantRes.status).toBe(403);
      expect(crossTenantRes.body.error.code).toBe('FORBIDDEN_TENANT_ACCESS');
    });
  });
});
