import request from 'supertest';
import { establishPaidAccess } from './paid-access.js';
import { CreditService } from '../../src/services/credit.service.js';

/**
 * Development-only subscription-tier test accounts.
 *
 * NEVER usable in production: creating one outside a non-production
 * environment throws. Credentials are throwaway test logins, and payments
 * use the sandbox `pay_test_` prefix the server only accepts outside
 * production.
 *
 * Tier mapping (the product sells starter/premium/enterprise; the five
 * brief tiers map onto the closest sellable bundle, documented here):
 *   Free       -> no subscription, no verified payment
 *   Starter    -> starter plan   (200 ai_call, 0 video_credit)
 *   Pro        -> premium plan   (2000 ai_call, 5 video_credit)
 *   Business   -> enterprise plan (10000 ai_call, 20 video_credit)
 *   Enterprise -> enterprise plan, created by UPGRADING a Starter account,
 *                 so the upgrade path itself is exercised
 */

export type TierName = 'Free' | 'Starter' | 'Pro' | 'Business' | 'Enterprise';

export interface TierAccount {
  tier: TierName;
  planId: 'starter' | 'premium' | 'enterprise' | null;
  token: string;
  organizationId: string;
  userId: string;
}

export function assertDevOnly(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Tier test accounts are development-only and cannot be created in production.');
  }
}

async function register(app: any, label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Works`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
  };
}

export async function createTierAccount(app: any, tier: TierName): Promise<TierAccount> {
  assertDevOnly();
  const base = await register(app, `Tier${tier}`);

  if (tier === 'Free') {
    return { tier, planId: null, ...base };
  }
  if (tier === 'Starter') {
    await establishPaidAccess(app, base.token, base.organizationId, ['ai_strategy_generation', 'marketing_planning']);
    return { tier, planId: 'starter', ...base };
  }
  // establishPaidAccess buys starter and grants consent; upgrades ride on
  // further verified payments (plan changes never happen without one).
  const { verifyTestPayment } = await import('./paid-access.js');
  if (tier === 'Pro') {
    await establishPaidAccess(app, base.token, base.organizationId, ['ai_strategy_generation', 'marketing_planning']);
    await verifyTestPayment(app, base.token, base.organizationId, 'premium');
    return { tier, planId: 'premium', ...base };
  }
  // Business and Enterprise both sit on the enterprise plan; Enterprise gets
  // there via an upgrade chain from starter so the upgrade path is covered.
  if (tier === 'Business') {
    await establishPaidAccess(app, base.token, base.organizationId, ['ai_strategy_generation', 'marketing_planning']);
    await verifyTestPayment(app, base.token, base.organizationId, 'enterprise' as never);
    return { tier, planId: 'enterprise', ...base };
  }
  await establishPaidAccess(app, base.token, base.organizationId, ['ai_strategy_generation', 'marketing_planning']);
  await verifyTestPayment(app, base.token, base.organizationId, 'premium');
  await verifyTestPayment(app, base.token, base.organizationId, 'enterprise' as never);
  return { tier, planId: 'enterprise', ...base };
}

export function creditBalance(organizationId: string, kind: 'ai_call' | 'video_credit'): number {
  return CreditService.balance(organizationId, kind);
}
