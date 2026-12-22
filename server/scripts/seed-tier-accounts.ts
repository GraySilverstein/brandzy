/**
 * Development-only tier account seeder.
 *
 * Creates one loginable account per pricing tier against the LOCAL dev
 * database and prints the credentials table. Free gets no subscription;
 * paid tiers get sandbox-verified payments plus consent, matching what
 * automated tests assert in subscription-tier-accounts.test.ts.
 *
 * Idempotent: re-running logs into existing accounts and only tops up what
 * is missing (plan, consents), so an interrupted run can simply be repeated.
 *
 * Payment verification follows the same server rules as production: when a
 * live gateway is configured (RAZORPAY_KEY_SECRET set, as in this repo's
 * local .env), the seeder computes the real HMAC signature over
 * gateway_order_id|gatewayPaymentId — exactly what Razorpay checkout would
 * produce. Without a configured gateway it uses the pay_test_ sandbox path
 * the server accepts in development. No bypass, no special-casing.
 *
 * SAFETY: refuses to run when NODE_ENV=production or when DATABASE_URL
 * points at a hosted database. Dev password is intentionally committed so
 * any developer can log in locally; it must never work in production
 * (these rows only ever exist in a local sqlite file).
 *
 * Usage:  npx tsx server/scripts/seed-tier-accounts.ts
 */
import crypto from 'node:crypto';
import request from 'supertest';

const DEV_PASSWORD = 'BrandzyDev123!';

const TIERS = [
  { tier: 'Free', email: 'free@brandzy.dev', plan: null as string | null },
  { tier: 'Starter', email: 'starter@brandzy.dev', plan: 'starter' },
  { tier: 'Pro', email: 'pro@brandzy.dev', plan: 'premium' },
  { tier: 'Business', email: 'business@brandzy.dev', plan: 'enterprise' },
  { tier: 'Enterprise', email: 'enterprise@brandzy.dev', plan: 'enterprise' },
];

const CONSENTS = ['ai_strategy_generation', 'marketing_planning'];

export { assertSeedAllowed } from './seed-guard.js';
import { assertSeedAllowed } from './seed-guard.js';

async function main(): Promise<void> {
  assertSeedAllowed();
  const { createApp } = await import('../src/app.js');
  const { runMigrations } = await import('../src/db/migrations.js');
  const { AuthService } = await import('../src/services/auth.service.js');
  runMigrations();
  const app = createApp();

  console.log(`\nSeeding tier accounts (password for all: ${DEV_PASSWORD})\n`);
  for (const t of TIERS) {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({
        email: t.email,
        password: DEV_PASSWORD,
        fullName: `${t.tier} Owner`,
        organizationName: `${t.tier} Works`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30',
      });
    let token: string;
    let organizationId: string;
    if (reg.status === 409) {
      // Already seeded (possibly by an interrupted run): log in directly
      // and top up whatever is still missing.
      const session = await AuthService.login({ email: t.email, password: DEV_PASSWORD });
      token = session.token;
      organizationId = session.organization.id;
    } else if (reg.status === 201) {
      token = reg.body.token as string;
      organizationId = reg.body.organization.id as string;
    } else {
      throw new Error(`register ${t.email} failed: ${JSON.stringify(reg.body).slice(0, 200)}`);
    }

    if (t.plan) {
      const status = await request(app)
        .get('/api/billing/status')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', organizationId);
      // A provisional descriptor (no subscription row) reports plan_id
      // 'starter' with is_paid false: plan_id alone must not count as
      // already paid, or the Starter tier would silently skip its verified
      // payment and end up with no subscription row and no credits.
      const existing = status.body?.subscription;
      const needsPayment =
        existing?.plan_id !== t.plan || existing?.is_provisional === true || existing?.is_paid !== true;
      if (needsPayment) {
        const order = await request(app)
          .post('/api/billing/checkout-order')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Organization-Id', organizationId)
          .send({ planId: t.plan, currency: 'INR' });
        if (order.status !== 201) throw new Error(`checkout ${t.email} failed: ${JSON.stringify(order.body).slice(0, 200)}`);
        const gatewayPaymentId = `pay_test_seed_${Date.now()}_${t.tier}`;
        const secret = process.env.RAZORPAY_KEY_SECRET || '';
        const gatewaySignature = secret
          ? crypto
              .createHmac('sha256', secret)
              .update(`${order.body.order.gateway_order_id}|${gatewayPaymentId}`)
              .digest('hex')
          : undefined;
        const verify = await request(app)
          .post('/api/billing/verify-payment')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Organization-Id', organizationId)
          .send({ orderId: order.body.order.id, gatewayPaymentId, ...(gatewaySignature ? { gatewaySignature } : {}) });
        if (verify.status !== 200) throw new Error(`verify ${t.email} failed: ${JSON.stringify(verify.body).slice(0, 200)}`);
      }
      for (const purpose of CONSENTS) {
        await request(app)
          .post('/api/privacy/consent')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Organization-Id', organizationId)
          .send({ purpose, consentNoticeVersion: 'seed-v1' });
      }
    }
    console.log(`${t.tier.padEnd(12)} ${t.email}  plan=${t.plan ?? 'none'} org=${organizationId.slice(0, 8)}…`);
  }
  console.log('\nDone. See docs/dev-tier-accounts.md for what each tier can do.\n');
  process.exit(0);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
