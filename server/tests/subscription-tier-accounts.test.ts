import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { entitlementService } from '../src/services/entitlements.service.js';
import { verifyTestPayment } from './helpers/paid-access.js';
import {
  assertDevOnly,
  createTierAccount,
  creditBalance,
  type TierName,
} from './helpers/tier-accounts.js';

let app: any;

const EXPECTED: Record<TierName, { planId: string | null; aiCallsMin: number; videoCreditsMin: number; gateAllowed: boolean }> = {
  Free: { planId: null, aiCallsMin: 0, videoCreditsMin: 0, gateAllowed: false },
  Starter: { planId: 'starter', aiCallsMin: 200, videoCreditsMin: 0, gateAllowed: true },
  Pro: { planId: 'premium', aiCallsMin: 2000, videoCreditsMin: 5, gateAllowed: true },
  Business: { planId: 'enterprise', aiCallsMin: 10000, videoCreditsMin: 20, gateAllowed: true },
  Enterprise: { planId: 'enterprise', aiCallsMin: 10000, videoCreditsMin: 20, gateAllowed: true },
};

describe('Subscription tier test accounts (dev-only)', () => {
  beforeAll(() => {
    ({ app } = setupTestEnvironment());
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('refuses to exist in production', () => {
    assertDevOnly();
    expect(process.env.NODE_ENV).not.toBe('production');
  });

  for (const tier of ['Free', 'Starter', 'Pro', 'Business', 'Enterprise'] as TierName[]) {
    it(`${tier}: correct entitlements, credits and gate`, async () => {
      const account = await createTierAccount(app, tier);
      const want = EXPECTED[tier];

      const gate = entitlementService.evaluate(account.organizationId, 'intelligence_run');
      expect(gate.allowed).toBe(want.gateAllowed);

      expect(creditBalance(account.organizationId, 'ai_call')).toBeGreaterThanOrEqual(want.aiCallsMin);
      expect(creditBalance(account.organizationId, 'video_credit')).toBeGreaterThanOrEqual(want.videoCreditsMin);

      const status = await request(app)
        .get('/api/billing/status')
        .set('Authorization', `Bearer ${account.token}`)
        .set('X-Organization-Id', account.organizationId);
      expect(status.status).toBe(200);
      if (want.planId === null) {
        expect(status.body.subscription?.is_paid ?? false).toBe(false);
      } else {
        expect(status.body.subscription.plan_id).toBe(want.planId);
        expect(status.body.hasPaidSubscription).toBe(true);
      }

      // The gate is enforced over HTTP, not just at the service layer.
      const probe = await request(app)
        .post('/api/recommendations/analyze')
        .set('Authorization', `Bearer ${account.token}`)
        .set('X-Organization-Id', account.organizationId)
        .send({});
      if (!want.gateAllowed) {
        expect(probe.status).toBe(402);
      } else {
        expect([200, 201, 400, 422, 502]).toContain(probe.status);
      }
    });
  }

  it('tier seeding is refused in production and against hosted databases', async () => {
    const { assertSeedAllowed } = await import('../scripts/seed-guard.js');
    const priorNodeEnv = process.env.NODE_ENV;
    const priorDbUrl = process.env.DATABASE_URL;
    try {
      process.env.NODE_ENV = 'production';
      expect(() => assertSeedAllowed()).toThrow(/disabled in production/);
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = 'postgresql://prod.example.com/brandzy';
      expect(() => assertSeedAllowed()).toThrow(/hosted/);
      process.env.DATABASE_URL = 'file:data/talos.db';
      expect(() => assertSeedAllowed()).not.toThrow();
    } finally {
      if (priorNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = priorNodeEnv;
      if (priorDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = priorDbUrl;
    }
  });

  it('usage exhaustion surfaces before generation, not after spend', async () => {
    const starter = await createTierAccount(app, 'Starter');
    // Drain the Starter allowance through the ledger, then prove the next
    // consumption is refused instead of going negative.
    const balance = creditBalance(starter.organizationId, 'ai_call');
    expect(balance).toBeGreaterThan(0);
    const { CreditService } = await import('../src/services/credit.service.js');
    CreditService.consume(starter.organizationId, 'ai_call', balance, 'test: drain');
    expect(() =>
      CreditService.consume(starter.organizationId, 'ai_call', 1, 'test: overdraw')
    ).toThrow(/Insufficient ai_call balance/);
  });

  it('Enterprise upgrade path is additive and downgrade preserves history', async () => {
    const account = await createTierAccount(app, 'Starter');
    expect(creditBalance(account.organizationId, 'ai_call')).toBeGreaterThanOrEqual(200);

    await verifyTestPayment(app, account.token, account.organizationId, 'premium');
    const afterUpgrade = await request(app)
      .get('/api/billing/status')
      .set('Authorization', `Bearer ${account.token}`)
      .set('X-Organization-Id', account.organizationId);
    expect(afterUpgrade.body.subscription.plan_id).toBe('premium');
    // Allowance grants are additive ledger entries, never overwrites.
    expect(creditBalance(account.organizationId, 'ai_call')).toBeGreaterThanOrEqual(2200);

    // Downgrade back: mechanically possible through a verified payment, and
    // the ledger keeps every grant (history is never rewritten).
    const { verifyTestPayment: verifyAgain } = await import('./helpers/paid-access.js');
    await verifyAgain(app, account.token, account.organizationId, 'starter');
    const afterDowngrade = await request(app)
      .get('/api/billing/status')
      .set('Authorization', `Bearer ${account.token}`)
      .set('X-Organization-Id', account.organizationId);
    expect(afterDowngrade.body.subscription.plan_id).toBe('starter');
    expect(creditBalance(account.organizationId, 'ai_call')).toBeGreaterThanOrEqual(2400);
  });
});
