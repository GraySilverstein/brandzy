import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { getDb, runTransaction } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { authService } from '../src/services/auth.service.js';

describe('Brandzy Billing, Deterministic Packaging & Server-Side Payment Verification', () => {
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
      // Order matters: subscriptions reference billing_orders via
      // source_order_id, so dependent rows must go first.
      db.prepare('DELETE FROM payment_transactions').run();
      db.prepare('DELETE FROM subscriptions').run();
      db.prepare('DELETE FROM billing_orders').run();
      db.prepare('DELETE FROM sessions').run();
      db.prepare('DELETE FROM memberships').run();
      db.prepare('DELETE FROM organizations').run();
      db.prepare('DELETE FROM users').run();
    });

    // Register test user
    const regResult = await authService.register({ email: 'founder@aurabotanicals.com',
      password: 'SecurePassword123!',
      fullName: 'Maya Lin',
      organizationName: 'Aura Botanicals',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30'
    });

    testUserToken = regResult.token;
    testUserId = regResult.user.id;
    testOrgId = regResult.organization.id;
  });

  describe('1. Gateway Status & Blocker Detection', () => {
    it('returns honest payment gateway configuration status without fabricated credentials', async () => {
      const res = await request(app).get('/api/billing/gateway-status');

      expect(res.status).toBe(200);
      expect(typeof res.body.isConfigured).toBe('boolean');
      expect(Array.isArray(res.body.blockers)).toBe(true);
      expect(Array.isArray(res.body.allowedModes)).toBe(true);
    });
  });

  describe('2. Deterministic Package Recommendation', () => {
    it('recommends a configuration from business requirements, not internal margins', async () => {
      const res = await request(app)
        .post('/api/billing/recommend-package')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          businessCategory: 'dtc_ecommerce',
          stage: 'early_growth',
          currency: 'INR',
          scale: 'up_to_3_campaigns',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.currency).toBe('INR');
      expect(res.body.standardPlans.starter.priceMinorUnits).toBe(89900); // ₹899
      expect(res.body.standardPlans.premium.priceMinorUnits).toBe(299900); // ₹2,999

      // The recommendation is requirement-driven and priced by the catalogue.
      expect(res.body.recommendedPlanId).toBe('starter');
      expect(res.body.recommendation.configuration.planId).toBe('starter');
      expect(res.body.recommendation.configuration.monthlyPriceMinorUnits).toBe(89900);
      expect(res.body.recommendation.validation.valid).toBe(true);

      // Internal cost-to-serve and margin floors must never reach the customer.
      expect(res.body.policyTransparency).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/gross margin|cost to serve/i);
    });

    it('distinguishes USD pricing and applies proper international tier amounts', async () => {
      const res = await request(app)
        .post('/api/billing/recommend-package')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          businessCategory: 'b2b_saas',
          stage: 'scaling',
          currency: 'USD',
          scale: 'scaling_campaigns',
        });

      expect(res.status).toBe(200);
      expect(res.body.currency).toBe('USD');
      expect(res.body.standardPlans.starter.priceMinorUnits).toBe(19900); // $199 legacy reference
      expect(res.body.standardPlans.premium.priceMinorUnits).toBe(49900); // $499 legacy reference

      // International pricing is not approved for sale: no USD price is quoted.
      expect(res.body.recommendation.configuration.kind).toBe('custom_quote');
      expect(res.body.recommendation.configuration.monthlyPriceMinorUnits).toBeNull();
      expect(res.body.standardPlans.starter.sellable).toBe(false);
    });
  });

  describe('3. Checkout Orders & Server-Side Verification', () => {
    it('creates a formal pending checkout order with unique minor-unit amount', async () => {
      const orderRes = await request(app)
        .post('/api/billing/checkout-order')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          planId: 'starter',
          currency: 'INR',
        });

      expect(orderRes.status).toBe(201);
      expect(orderRes.body.success).toBe(true);
      expect(orderRes.body.order).toBeDefined();
      expect(orderRes.body.order.plan_id).toBe('starter');
      expect(orderRes.body.order.amount_minor_units).toBe(89900);
      expect(orderRes.body.order.status).toBe('pending');
    });

    it('rejects unauthenticated checkout order creation', async () => {
      const orderRes = await request(app)
        .post('/api/billing/checkout-order')
        .send({
          planId: 'starter',
          currency: 'INR',
        });

      expect(orderRes.status).toBe(401);
    });

    it('verifies payment on the server and activates subscription with audit receipt', async () => {
      // 1. Create order
      const orderRes = await request(app)
        .post('/api/billing/checkout-order')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          planId: 'starter',
          currency: 'INR',
        });

      const orderId = orderRes.body.order.id;

      // 2. Server-side verification
      const verifyRes = await request(app)
        .post('/api/billing/verify-payment')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          orderId,
          gatewayPaymentId: 'pay_test_verified_12345',
          isTestMode: true,
        });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.success).toBe(true);
      expect(verifyRes.body.verified).toBe(true);
      expect(verifyRes.body.order.status).toBe('completed');
      expect(verifyRes.body.receiptNumber).toMatch(/^BRANDZY-/);
      expect(verifyRes.body.subscription.status).toBe('active');
      expect(verifyRes.body.subscription.active_campaign_limit).toBe(3);

      // 3. Verify billing status reports paid subscription
      const statusRes = await request(app)
        .get('/api/billing/status')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.hasPaidSubscription).toBe(true);
      expect(statusRes.body.recentOrders.length).toBeGreaterThanOrEqual(1);
      expect(statusRes.body.recentTransactions.length).toBeGreaterThanOrEqual(1);
    });

    it('rejects payment verification with invalid or missing payment identifier', async () => {
      const orderRes = await request(app)
        .post('/api/billing/checkout-order')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          planId: 'premium',
          currency: 'INR',
        });

      const verifyRes = await request(app)
        .post('/api/billing/verify-payment')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          orderId: orderRes.body.order.id,
          gatewayPaymentId: 'forged_fake_token',
          isTestMode: true,
        });

      expect(verifyRes.status).toBe(400);
      expect(verifyRes.body.error.code).toBe('PAYMENT_VERIFICATION_FAILED');
    });

    it('enforces tenant boundary on payment verification', async () => {
      // Create order for tenant 1
      const orderRes = await request(app)
        .post('/api/billing/checkout-order')
        .set('Authorization', `Bearer ${testUserToken}`)
        .set('X-Organization-Id', testOrgId)
        .send({
          planId: 'starter',
          currency: 'INR',
        });

      // Register tenant 2
      const tenant2 = await authService.register({ email: 'attacker@other.com',
        password: 'Password123!',
        fullName: 'Attacker',
        organizationName: 'Other Brand',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30'
      });

      // Tenant 2 tries to verify Tenant 1's order
      const crossRes = await request(app)
        .post('/api/billing/verify-payment')
        .set('Authorization', `Bearer ${tenant2.token}`)
        .set('X-Organization-Id', tenant2.organization.id)
        .send({
          orderId: orderRes.body.order.id,
          gatewayPaymentId: 'pay_test_token',
          isTestMode: true,
        });

      expect(crossRes.status).toBe(400);
      expect(crossRes.body.error.message).toContain('not found for this organization');
    });
  });
});
