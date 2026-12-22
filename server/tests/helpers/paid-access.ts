import request from 'supertest';
import { expect } from 'vitest';

/**
 * Test helpers for the operational gate.
 *
 * Operational features (intelligence runs, Shopify connect/sync, catalogue
 * import, storefront audits) require a backend-verified payment and explicit
 * consent. Tests must establish those preconditions through the real API rather
 * than bypassing the gate, so the gate itself stays covered.
 */

export type ConsentPurpose =
  | 'marketing_planning'
  | 'ai_strategy_generation'
  | 'voice_processing'
  | 'analytics_tracking'
  | 'commerce_integration';

const TEST_PAYMENT_PREFIX = 'pay_test_';

function uniquePaymentId(): string {
  return `${TEST_PAYMENT_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Creates a checkout order and has the server verify a sandbox payment.
 * Sandbox payments are only accepted outside production.
 */
export async function verifyTestPayment(
  app: any,
  token: string,
  organizationId: string,
  planId: 'starter' | 'premium' = 'starter'
) {
  const orderRes = await request(app)
    .post('/api/billing/checkout-order')
    .set('Authorization', `Bearer ${token}`)
    .set('X-Organization-Id', organizationId)
    .send({planId, currency: 'INR'});

  expect(orderRes.status, `checkout-order failed: ${JSON.stringify(orderRes.body)}`).toBe(201);

  const verifyRes = await request(app)
    .post('/api/billing/verify-payment')
    .set('Authorization', `Bearer ${token}`)
    .set('X-Organization-Id', organizationId)
    .send({orderId: orderRes.body.order.id, gatewayPaymentId: uniquePaymentId()});

  expect(verifyRes.status, `verify-payment failed: ${JSON.stringify(verifyRes.body)}`).toBe(200);

  return verifyRes.body;
}

export async function grantConsent(
  app: any,
  token: string,
  organizationId: string,
  purposes: ConsentPurpose[]
): Promise<void> {
  for (const purpose of purposes) {
    const res = await request(app)
      .post('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', organizationId)
      .send({purpose, consentNoticeVersion: 'test-v1'});

    expect(res.status, `consent failed for ${purpose}: ${JSON.stringify(res.body)}`).toBe(201);
  }
}

/** Grants payment + the requested consent purposes in one call. */
export async function establishPaidAccess(
  app: any,
  token: string,
  organizationId: string,
  consents: ConsentPurpose[] = []
): Promise<void> {
  await verifyTestPayment(app, token, organizationId);
  if (consents.length > 0) {
    await grantConsent(app, token, organizationId, consents);
  }
}
