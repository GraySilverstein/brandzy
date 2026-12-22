import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import { PLAN_DEFINITIONS, ADDON_DEFINITIONS } from '../src/services/monetization.service.js';
import { AIOrchestratorService } from '../src/services/ai-orchestrator.service.js';
import type { Express } from 'express';

/**
 * F7 pricing integrity + AI metering/spend-cap tests.
 * - Studio (INR) is defined but blocked until cost validation.
 * - USD Studio has no invented price and is blocked.
 * - Legacy USD plans are preserved and still sellable (flagged for research).
 * - AI daily cap refuses work over quota; usage accounting is deterministic.
 */
describe('Pricing lifecycle (F7) + AI metering', () => {
  let app: Express;
  let token: string;
  let orgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    const res = await request(app).post('/api/auth/register').send({
      email: `pricing_${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'Pricing Auditor',
      organizationName: `Pricing Org ${Date.now()}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    token = res.body.token;
    orgId = res.body.organization.id;
    AIOrchestratorService.resetDailyUsage();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('defines Studio INR at ₹5,999 as pending-validation (not sellable)', () => {
    expect(PLAN_DEFINITIONS.INR.studio.amountMinorUnits).toBe(599900);
    expect(PLAN_DEFINITIONS.INR.studio.pricingStatus).toBe('pending-validation');
  });

  it('blocks Studio INR checkout with an explicit message', async () => {
    const res = await request(app)
      .post('/api/billing/checkout-order')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ planId: 'studio', currency: 'INR' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/not available for purchase yet/);
  });

  it('gives USD Studio no invented price and blocks it', () => {
    expect(PLAN_DEFINITIONS.USD.studio.amountMinorUnits).toBe(0);
    expect(PLAN_DEFINITIONS.USD.studio.pricingStatus).toBe('pending-approval');
  });

  it('keeps legacy USD plans readable but blocks new international checkout', async () => {
    // International pricing is custom/unapproved: rows stay visible for
    // historic records, but no new purchase may be created from them.
    expect(PLAN_DEFINITIONS.USD.starter.pricingStatus).toBe('legacy-review');
    expect(PLAN_DEFINITIONS.USD.starter.amountMinorUnits).toBe(19900);
    const res = await request(app)
      .post('/api/billing/checkout-order')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ planId: 'starter', currency: 'USD' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/not available for purchase yet/);
  });

  it('keeps approved INR plans sellable and exposes motion allowances', async () => {
    const res = await request(app)
      .post('/api/billing/checkout-order')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ planId: 'premium', currency: 'INR' });
    expect(res.status).toBe(201);
    expect(PLAN_DEFINITIONS.INR.premium.motionCreditsIncluded).toBe(5);
    expect(ADDON_DEFINITIONS.INR.motion_starter.amountMinorUnits).toBe(60000);
    expect(ADDON_DEFINITIONS.INR.motion_starter.pricingStatus).toBe('pending-validation');
  });

  it('computes an inclusive GST breakup for INR and none for USD', async () => {
    const { invoiceBreakup } = await import('../src/services/billing.service.js');
    const inr = invoiceBreakup(89900, 'INR');
    expect(inr.taxRate).toBe(0.18);
    expect(inr.subtotalMinorUnits + inr.taxMinorUnits).toBe(89900);
    expect(inr.taxMinorUnits).toBe(89900 - Math.round(89900 / 1.18));
    const usd = invoiceBreakup(19900, 'USD');
    expect(usd.taxMinorUnits).toBe(0);
    expect(usd.subtotalMinorUnits).toBe(19900);
  });

  it('refuses CORS with 403 and no origin echo (F2)', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://evil-probe.example');
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('evil-probe');
  });

  it('enforces the AI daily call cap deterministically', async () => {
    const prev = (config as any).AI_DAILY_CALL_LIMIT;
    (config as any).AI_DAILY_CALL_LIMIT = 2;
    try {
      await AIOrchestratorService.meteredCall({ organizationId: orgId, kind: 'generateText', fn: async () => 'a' });
      await AIOrchestratorService.meteredCall({ organizationId: orgId, kind: 'generateText', fn: async () => 'b' });
      await expect(
        AIOrchestratorService.meteredCall({ organizationId: orgId, kind: 'generateText', fn: async () => 'c' })
      ).rejects.toThrow(/usage limit reached/);
      expect(AIOrchestratorService.getDailyUsage(orgId).count).toBe(2);
    } finally {
      (config as any).AI_DAILY_CALL_LIMIT = prev;
      AIOrchestratorService.resetDailyUsage();
    }
  });
});
