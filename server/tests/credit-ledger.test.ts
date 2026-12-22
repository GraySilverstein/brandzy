import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { CreditService } from '../src/services/credit.service.js';
import { monetizationService } from '../src/services/monetization.service.js';
import type { Express } from 'express';

/** Credit ledger: derived balances, grant on subscription, enforced consume. */
describe('Credit ledger', () => {
  let app: Express;
  let orgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    const reg = await request(app).post('/api/auth/register').send({
      email: `credit_${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'Credit User',
      organizationName: `Credit Org ${Date.now()}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    orgId = reg.body.organization.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('starts at zero and grants additively', () => {
    expect(CreditService.balance(orgId, 'ai_call')).toBe(0);
    CreditService.grant(orgId, 'ai_call', 100, 'test');
    CreditService.grant(orgId, 'ai_call', 50, 'test2');
    expect(CreditService.balance(orgId, 'ai_call')).toBe(150);
  });

  it('consumes atomically and refuses overdrafts', () => {
    const remaining = CreditService.consume(orgId, 'ai_call', 40, 'test-use');
    expect(remaining).toBe(110);
    expect(() => CreditService.consume(orgId, 'ai_call', 1000, 'overdraft')).toThrow(/Insufficient/);
    expect(CreditService.balance(orgId, 'ai_call')).toBe(110);
  });

  it('rejects non-positive amounts', () => {
    expect(() => CreditService.grant(orgId, 'ai_call', 0, 'x')).toThrow();
    expect(() => CreditService.consume(orgId, 'ai_call', -1, 'x')).toThrow();
  });

  it('grants plan allowances on subscription activation', () => {
    const before = CreditService.balance(orgId, 'video_credit');
    monetizationService.updateSubscriptionPlan(orgId, 'premium', 'INR', { paymentVerifiedAt: new Date().toISOString() });
    expect(CreditService.balance(orgId, 'ai_call')).toBeGreaterThanOrEqual(2000);
    expect(CreditService.balance(orgId, 'video_credit')).toBe(before + 5);
  });

  it('refuses activation grants for pending plans', () => {
    expect(() => monetizationService.updateSubscriptionPlan(orgId, 'studio', 'INR')).toThrow(/not available/);
  });
});
