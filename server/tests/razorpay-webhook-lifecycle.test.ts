import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { razorpayWebhookService } from '../src/services/razorpay-webhook.service.js';
import { QueueService } from '../src/services/queue.service.js';
import { entitlementService } from '../src/services/entitlements.service.js';
import { verifyRazorpayWebhookSignature } from '../src/adapters/billing/razorpay-webhook.verifier.js';

/**
 * Razorpay gateway webhook lifecycle.
 *
 * Covers the documented contract (https://razorpay.com/docs/webhooks/validate-test,
 * /webhooks/all, /webhooks/subscriptions):
 * - HMAC-SHA256 hex over the RAW body, X-Razorpay-Signature header
 * - Dedupe on X-Razorpay-Event-Id, out-of-order tolerance
 * - payment.captured / order.paid / payment.failed / payment.authorized
 * - refund.created / refund.processed / refund.failed (partial vs full)
 * - subscription.* lifecycle incl. stale-event protection
 *
 * Fixtures only: no Razorpay account is contacted. The signing secret is a
 * test value injected into the validated config for the duration of the suite.
 */

const SIGNING_SECRET = 'test_razorpay_webhook_secret_value';
const STARTER_AMOUNT = 89900; // matches PLAN_DEFINITIONS.INR.starter

function sign(rawBody: string, secret = SIGNING_SECRET): string {
  return crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex');
}

function paymentEntity(overrides: Record<string, unknown> = {}) {
  return {
    id: `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
    order_id: 'order_fixture',
    amount: STARTER_AMOUNT,
    currency: 'INR',
    status: 'captured',
    captured: true,
    method: 'card',
    created_at: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

function refundEntity(overrides: Record<string, unknown> = {}) {
  return {
    id: `rfnd_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
    payment_id: 'pay_fixture',
    amount: STARTER_AMOUNT,
    currency: 'INR',
    status: 'processed',
    created_at: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

function subscriptionEntity(overrides: Record<string, unknown> = {}) {
  return {
    id: `sub_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
    plan_id: 'plan_fixture',
    customer_id: 'cust_fixture',
    status: 'active',
    current_start: Math.floor(Date.now() / 1000) - 100,
    current_end: Math.floor(Date.now() / 1000) + 30 * 24 * 3600,
    ended_at: null,
    paid_count: 1,
    remaining_count: 11,
    ...overrides,
  };
}

function envelope(event: string, payload: Record<string, unknown>, createdAt?: number) {
  return {
    entity: 'event',
    account_id: 'acc_test123',
    event,
    contains: Object.keys(payload),
    payload,
    created_at: createdAt ?? Math.floor(Date.now() / 1000),
  };
}

describe('Razorpay Webhook Lifecycle (signature, idempotency, billing transitions)', () => {
  let app: Express;
  const originalSecret = config.RAZORPAY_WEBHOOK_SECRET;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    (config as any).RAZORPAY_WEBHOOK_SECRET = SIGNING_SECRET;
  });

  afterAll(() => {
    (config as any).RAZORPAY_WEBHOOK_SECRET = originalSecret;
    cleanupTestDatabase();
  });

  // -------------------------------------------------------------------------
  // Scenario scaffolding: a registered org with a pending checkout order.
  // -------------------------------------------------------------------------

  async function registerOrg(tag: string) {
    const res = await request(app).post('/api/auth/register').send({
      email: `rzp_${tag}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Razorpay Operator',
      organizationName: `Razorpay Test ${tag}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, orgId: res.body.organization.id as string };
  }

  async function createOrder(token: string, orgId: string, planId = 'starter') {
    const res = await request(app)
      .post('/api/billing/checkout-order')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ planId, currency: 'INR' });
    expect(res.status).toBe(201);
    return res.body.order as { id: string; gateway_order_id: string; amount_minor_units: number };
  }

  /** Activates the org through the real verify-payment path; returns the gateway payment id used. */
  async function activateViaCheckout(token: string, orgId: string, planId = 'starter') {
    const order = await createOrder(token, orgId, planId);
    const gatewayPaymentId = `pay_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const res = await request(app)
      .post('/api/billing/verify-payment')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ orderId: order.id, gatewayPaymentId });
    expect(res.status).toBe(200);
    return { order, gatewayPaymentId };
  }

  function deliver(rawBody: string, headers: Record<string, string> = {}) {
    const req = request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json');
    if (headers.signature !== '__omit__') req.set('X-Razorpay-Signature', headers.signature ?? sign(rawBody));
    if (headers.eventId !== '__omit__') req.set('X-Razorpay-Event-Id', headers.eventId ?? `evt_${crypto.randomUUID()}`);
    return req.send(rawBody);
  }

  function processStored(webhookEventId: string) {
    return razorpayWebhookService.processEvent(webhookEventId);
  }

  function txnsForPayment(gatewayPaymentId: string) {
    return getDatabase()
      .prepare(`SELECT * FROM payment_transactions WHERE gateway_payment_id = ?`)
      .all(gatewayPaymentId) as any[];
  }

  // -------------------------------------------------------------------------
  // 1-5. Signature verification and fail-closed behavior
  // -------------------------------------------------------------------------

  it('accepts a valid signed webhook and durably records the receipt', async () => {
    const { token, orgId } = await registerOrg('sig-ok');
    const order = await createOrder(token, orgId);
    const rawBody = JSON.stringify(
      envelope('payment.failed', { payment: { entity: paymentEntity({ id: 'pay_sigok1', order_id: order.gateway_order_id, status: 'failed' }) } })
    );
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('accepted');

    const row = getDatabase()
      .prepare(`SELECT signature_verified, status, organization_id FROM webhook_events WHERE id = ?`)
      .get(res.body.webhookEventId) as any;
    // payment.failed without an order_id cannot associate; still recorded honestly.
    expect(row.signature_verified).toBe(1);
    expect(orgId).toBeTruthy();
  });

  it('rejects a delivery whose HMAC does not match (401, no tenant attribution)', async () => {
    const rawBody = JSON.stringify(envelope('payment.captured', { payment: { entity: paymentEntity() } }));
    const res = await deliver(rawBody, { signature: sign(rawBody, 'a_different_secret') });
    expect(res.status).toBe(401);

    const row = getDatabase()
      .prepare(
        `SELECT signature_verified, organization_id FROM webhook_events
         WHERE provider = 'razorpay' AND signature_verified = 0 ORDER BY received_at DESC LIMIT 1`
      )
      .get() as any;
    expect(row).toBeDefined();
    expect(row.organization_id).toBeNull();
  });

  it('rejects a delivery with a missing signature', async () => {
    const rawBody = JSON.stringify(envelope('payment.captured', { payment: { entity: paymentEntity() } }));
    const res = await deliver(rawBody, { signature: '__omit__' });
    expect(res.status).toBe(401);
  });

  it('fails closed with 503 when the webhook secret is not configured', async () => {
    (config as any).RAZORPAY_WEBHOOK_SECRET = undefined;
    try {
      const rawBody = JSON.stringify(envelope('payment.captured', { payment: { entity: paymentEntity() } }));
      const res = await deliver(rawBody, { signature: sign(rawBody) });
      expect(res.status).toBe(503);
    } finally {
      (config as any).RAZORPAY_WEBHOOK_SECRET = SIGNING_SECRET;
    }
  });

  it('verifies against the exact raw bytes: reordered keys or extra whitespace fail', async () => {
    // Same JSON semantics, different bytes than the signer produced.
    const sentBody = '{"event":"payment.captured","entity":"event","payload":{"payment":{"entity":{"id":"pay_raw1"}}}}';
    const res = await deliver(sentBody, { signature: sign('{"entity":"event", "event" : "payment.captured", "payload" : {"payment" : {"entity" : {"id" : "pay_raw1"}}}}') });
    expect(res.status).toBe(401);
    expect(verifyRazorpayWebhookSignature(Buffer.from(sentBody), sign(sentBody), SIGNING_SECRET)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 6-7. Captured and failed payments
  // -------------------------------------------------------------------------

  it('applies payment.captured to the matching order: verified txn, active subscription, gate passes', async () => {
    const { token, orgId } = await registerOrg('capture');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_cap_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) } })
    );

    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('accepted');
    const processed = processStored(res.body.webhookEventId);
    expect(processed.status).toBe('processed');

    const rows = txnsForPayment(gatewayPaymentId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('verified');
    expect(rows[0].organization_id).toBe(orgId);

    const dbSub = getDatabase()
      .prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`)
      .get(orgId) as any;
    expect(dbSub.status).toBe('active');

    const gate = entitlementService.evaluate(orgId, 'integration_sync');
    expect(gate.payment.verified).toBe(true);
  });

  it('payment.failed records the failure without granting anything', async () => {
    const { orgId } = await registerOrg('fail');
    const db = getDatabase();
    // Order created directly so the tenant association resolves server-side.
    const orderId = `ord_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO billing_orders (id, organization_id, user_id, plan_id, currency, amount_minor_units, gateway_provider, gateway_order_id, status)
       VALUES (?, ?, (SELECT id FROM users LIMIT 1), 'starter', 'INR', ?, 'razorpay', ?, 'pending')`
    ).run(orderId, orgId, STARTER_AMOUNT, `order_fail_${Date.now()}`);

    const gatewayPaymentId = `pay_fail_${Date.now()}`;
    const orderRow = db.prepare(`SELECT gateway_order_id FROM billing_orders WHERE id = ?`).get(orderId) as any;
    const rawBody = JSON.stringify(
      envelope('payment.failed', {
        payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: orderRow.gateway_order_id, status: 'failed', error_code: 'BAD_REQUEST_ERROR' }) },
      })
    );
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');

    const rows = txnsForPayment(gatewayPaymentId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('failed');

    const order = db.prepare(`SELECT status FROM billing_orders WHERE id = ?`).get(orderId) as any;
    expect(order.status).toBe('failed');
    expect(entitlementService.evaluate(orgId, 'integration_sync').allowed).toBe(false);
  });

  it('payment.authorized is recorded but changes no money state', async () => {
    const { token, orgId } = await registerOrg('authonly');
    const order = await createOrder(token, orgId);
    const rawBody = JSON.stringify(
      envelope('payment.authorized', { payment: { entity: paymentEntity({ order_id: order.gateway_order_id, status: 'authorized', captured: false }) } })
    );
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    const out = processStored(res.body.webhookEventId);
    expect(out.status).toBe('ignored');
    expect(out.detail.reason).toBe('authorization_only');
    expect(getDatabase().prepare(`SELECT status FROM billing_orders WHERE id = ?`).get(order.id) as any).toMatchObject({ status: 'pending' });
  });

  // -------------------------------------------------------------------------
  // 8-9. Duplicates and repeated processing
  // -------------------------------------------------------------------------

  it('duplicate deliveries (same X-Razorpay-Event-Id) apply money exactly once', async () => {
    const { token, orgId } = await registerOrg('dupe');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_dupe_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) } })
    );
    const eventId = `evt_dupe_${Date.now()}`;

    const first = await deliver(rawBody, { eventId });
    expect(first.body.status).toBe('accepted');
    expect(processStored(first.body.webhookEventId).status).toBe('processed');

    const periodAfterFirst = (getDatabase().prepare(`SELECT current_period_end FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).current_period_end;

    const second = await deliver(rawBody, { eventId });
    expect(second.body.status).toBe('duplicate');
    expect(second.body.webhookEventId).toBe(first.body.webhookEventId);

    expect(txnsForPayment(gatewayPaymentId)).toHaveLength(1);
    const periodAfterSecond = (getDatabase().prepare(`SELECT current_period_end FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).current_period_end;
    expect(periodAfterSecond).toBe(periodAfterFirst);
  });

  it('reprocessing a processed event is a skipped no-op', async () => {
    const { token, orgId } = await registerOrg('replay');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_replay_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('order.paid', {
        payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) },
        order: { entity: { id: order.gateway_order_id, amount: STARTER_AMOUNT, currency: 'INR', status: 'paid' } },
      })
    );
    const res = await deliver(rawBody);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');
    const again = processStored(res.body.webhookEventId);
    expect(again.status).toBe('skipped');
    expect(txnsForPayment(gatewayPaymentId)).toHaveLength(1);
    void orgId;
  });

  // -------------------------------------------------------------------------
  // 10-11. Full and partial refunds
  // -------------------------------------------------------------------------

  it('full refund marks the payment refunded and revokes the subscription', async () => {
    const { token, orgId } = await registerOrg('fullrefund');
    const { gatewayPaymentId } = await activateViaCheckout(token, orgId);
    expect(entitlementService.evaluate(orgId, 'integration_sync').payment.verified).toBe(true);

    const rawBody = JSON.stringify(
      envelope('refund.processed', { refund: { entity: refundEntity({ payment_id: gatewayPaymentId, amount: STARTER_AMOUNT }) } })
    );
    const res = await deliver(rawBody);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');

    const txn = txnsForPayment(gatewayPaymentId)[0];
    expect(txn.status).toBe('refunded');
    expect(Number(txn.refunded_amount_minor_units)).toBe(STARTER_AMOUNT);

    const sub = getDatabase().prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any;
    expect(sub.status).toBe('cancelled');
    expect(entitlementService.evaluate(orgId, 'integration_sync').allowed).toBe(false);
  });

  it('partial refund is recorded honestly with access unchanged, and never double-applies', async () => {
    const { token, orgId } = await registerOrg('partialrefund');
    const { gatewayPaymentId } = await activateViaCheckout(token, orgId);

    const refundId = `rfnd_part_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('refund.processed', { refund: { entity: refundEntity({ id: refundId, payment_id: gatewayPaymentId, amount: 10000 }) } })
    );
    const res = await deliver(rawBody);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');

    // Same refund delivered again under a new event id: idempotent.
    const replay = await deliver(rawBody);
    expect(processStored(replay.body.webhookEventId).status).toBe('processed');

    const txn = txnsForPayment(gatewayPaymentId)[0];
    expect(txn.status).toBe('verified');
    expect(Number(txn.refunded_amount_minor_units)).toBe(10000);

    const sub = getDatabase().prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any;
    expect(sub.status).toBe('active');
    expect(entitlementService.evaluate(orgId, 'integration_sync').payment.verified).toBe(true);

    const refunds = getDatabase().prepare(`SELECT COUNT(*) AS n FROM gateway_refunds WHERE gateway_refund_id = ?`).get(refundId) as any;
    expect(refunds.n).toBe(1);
  });

  it('refund.created registers a pending refund; refund.failed marks it failed without touching money', async () => {
    const { token, orgId } = await registerOrg('refundflow');
    const { gatewayPaymentId } = await activateViaCheckout(token, orgId);
    const refundId = `rfnd_flow_${Date.now()}`;

    const created = JSON.stringify(
      envelope('refund.created', { refund: { entity: refundEntity({ id: refundId, payment_id: gatewayPaymentId, amount: 5000, status: 'created' }) } })
    );
    const createdRes = await deliver(created);
    expect(processStored(createdRes.body.webhookEventId).status).toBe('processed');
    let row = getDatabase().prepare(`SELECT status FROM gateway_refunds WHERE gateway_refund_id = ?`).get(refundId) as any;
    expect(row.status).toBe('pending');

    const failed = JSON.stringify(
      envelope('refund.failed', { refund: { entity: refundEntity({ id: refundId, payment_id: gatewayPaymentId, amount: 5000, status: 'failed' }) } })
    );
    const failedRes = await deliver(failed);
    expect(processStored(failedRes.body.webhookEventId).status).toBe('processed');
    row = getDatabase().prepare(`SELECT status FROM gateway_refunds WHERE gateway_refund_id = ?`).get(refundId) as any;
    expect(row.status).toBe('failed');

    const txn = txnsForPayment(gatewayPaymentId)[0];
    expect(txn.status).toBe('verified');
    expect(Number(txn.refunded_amount_minor_units)).toBe(0);
    void orgId;
  });

  // -------------------------------------------------------------------------
  // 12-14. Renewals, failed renewals, cancellation and reactivation
  // -------------------------------------------------------------------------

  it('a renewal capture extends the period from the existing end (never shortens)', async () => {
    const { token, orgId } = await registerOrg('renewal');
    const first = await activateViaCheckout(token, orgId);
    const before = (getDatabase().prepare(`SELECT current_period_end FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).current_period_end;

    const second = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_renew_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('subscription.charged', {
        subscription: { entity: subscriptionEntity({ id: `sub_renew_${Date.now()}` }) },
        payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: second.gateway_order_id }) },
      })
    );
    const res = await deliver(rawBody);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');

    const after = (getDatabase().prepare(`SELECT status, current_period_end FROM subscriptions WHERE organization_id = ?`).get(orgId) as any);
    expect(after.status).toBe('active');
    expect(new Date(after.current_period_end).getTime()).toBeGreaterThanOrEqual(new Date(before).getTime());
    void first;
  });

  it('pending keeps access during dunning; halted moves the subscription to past_due', async () => {
    const { token, orgId } = await registerOrg('dunning');
    await activateViaCheckout(token, orgId);
    const db = getDatabase();
    const gatewaySubId = `sub_dun_${Date.now()}`;
    db.prepare(`UPDATE subscriptions SET gateway_subscription_id = ? WHERE organization_id = ?`).run(gatewaySubId, orgId);

    const pending = JSON.stringify(envelope('subscription.pending', { subscription: { entity: subscriptionEntity({ id: gatewaySubId, status: 'pending' }) } }));
    expect(processStored((await deliver(pending)).body.webhookEventId).status).toBe('processed');
    expect((db.prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).status).toBe('active');

    const halted = JSON.stringify(envelope('subscription.halted', { subscription: { entity: subscriptionEntity({ id: gatewaySubId, status: 'halted' }) } }));
    expect(processStored((await deliver(halted)).body.webhookEventId).status).toBe('processed');
    expect((db.prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).status).toBe('past_due');
    expect(entitlementService.evaluate(orgId, 'integration_sync').allowed).toBe(false);
  });

  it('cancellation ends access; a fresh resume reactivates', async () => {
    const { token, orgId } = await registerOrg('cancel');
    await activateViaCheckout(token, orgId);
    const db = getDatabase();
    const gatewaySubId = `sub_can_${Date.now()}`;
    db.prepare(`UPDATE subscriptions SET gateway_subscription_id = ? WHERE organization_id = ?`).run(gatewaySubId, orgId);

    const cancelled = JSON.stringify(
      envelope('subscription.cancelled', { subscription: { entity: subscriptionEntity({ id: gatewaySubId, status: 'cancelled', ended_at: Math.floor(Date.now() / 1000) }) } })
    );
    expect(processStored((await deliver(cancelled)).body.webhookEventId).status).toBe('processed');
    expect((db.prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).status).toBe('cancelled');
    expect(entitlementService.evaluate(orgId, 'integration_sync').allowed).toBe(false);

    const resumed = JSON.stringify(
      envelope('subscription.resumed', { subscription: { entity: subscriptionEntity({ id: gatewaySubId, status: 'active' }) } })
    );
    expect(processStored((await deliver(resumed)).body.webhookEventId).status).toBe('processed');
    expect((db.prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).status).toBe('active');
  });

  // -------------------------------------------------------------------------
  // 15-17. Out-of-order, unknown events, unknown identifiers
  // -------------------------------------------------------------------------

  it('a stale charged event cannot resurrect a cancelled subscription', async () => {
    const { token, orgId } = await registerOrg('stale');
    await activateViaCheckout(token, orgId);
    const db = getDatabase();
    const gatewaySubId = `sub_stale_${Date.now()}`;
    db.prepare(`UPDATE subscriptions SET gateway_subscription_id = ? WHERE organization_id = ?`).run(gatewaySubId, orgId);

    const cancelled = JSON.stringify(
      envelope('subscription.cancelled', { subscription: { entity: subscriptionEntity({ id: gatewaySubId, status: 'cancelled', ended_at: Math.floor(Date.now() / 1000) }) } })
    );
    expect(processStored((await deliver(cancelled)).body.webhookEventId).status).toBe('processed');

    // A delayed charge from before the cancellation arrives late.
    const staleCharge = JSON.stringify(
      envelope(
        'subscription.charged',
        { subscription: { entity: subscriptionEntity({ id: gatewaySubId }) } },
        Math.floor(Date.now() / 1000) - 7200
      )
    );
    const out = processStored((await deliver(staleCharge)).body.webhookEventId);
    expect(out.status).toBe('ignored');
    expect(out.detail.reason).toBe('stale_event');
    expect((db.prepare(`SELECT status FROM subscriptions WHERE organization_id = ?`).get(orgId) as any).status).toBe('cancelled');
  });

  it('unknown event types are acknowledged and ignored without side effects', async () => {
    const rawBody = JSON.stringify(envelope('payment.downtime.started', { payment: { entity: { id: 'pay_x' } } }));
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored_unsupported');
  });

  it('payments for unknown orders grant nothing and are recorded as unassociated', async () => {
    const { orgId } = await registerOrg('unknown');
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: `pay_unk_${Date.now()}`, order_id: 'order_no_such_order' }) } })
    );
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored_unassociated');
    expect(txnsForPayment('pay_unk_')).toHaveLength(0);
    expect(entitlementService.evaluate(orgId, 'integration_sync').allowed).toBe(false);
  });

  it('unlinked subscription events never fabricate a subscription', async () => {
    const { orgId } = await registerOrg('unlinked');
    const before = getDatabase().prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE organization_id = ?`).get(orgId) as any;
    const rawBody = JSON.stringify(
      envelope('subscription.activated', { subscription: { entity: subscriptionEntity({ id: `sub_nolink_${Date.now()}` }) } })
    );
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored_unassociated');
    const after = getDatabase().prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE organization_id = ?`).get(orgId) as any;
    expect(after.n).toBe(before.n);
  });

  // -------------------------------------------------------------------------
  // 18-19. Mismatches and inconsistent relationships
  // -------------------------------------------------------------------------

  it('amount or currency mismatch fails the event without granting entitlements', async () => {
    const { token, orgId } = await registerOrg('mismatch');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_mm_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id, amount: 100 }) } })
    );
    const res = await deliver(rawBody);
    expect(res.status).toBe(200);

    expect(() => processStored(res.body.webhookEventId)).toThrow(/does not match/);
    const row = getDatabase().prepare(`SELECT status FROM webhook_events WHERE id = ?`).get(res.body.webhookEventId) as any;
    expect(row.status).toBe('failed');
    expect(txnsForPayment(gatewayPaymentId)).toHaveLength(0);
    expect((getDatabase().prepare(`SELECT status FROM billing_orders WHERE id = ?`).get(order.id) as any).status).toBe('pending');
    expect(entitlementService.evaluate(orgId, 'integration_sync').allowed).toBe(false);
  });

  it('a payload whose order belongs to another tenant is rejected without cross-org writes', async () => {
    const a = await registerOrg('xtenant-a');
    const b = await registerOrg('xtenant-b');
    const orderA = await createOrder(a.token, a.orgId);

    // Forged association: event row attributed to B, payload proving A.
    const payload = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: `pay_x_${Date.now()}`, order_id: orderA.gateway_order_id }) } })
    );
    const eventId = `whk_${crypto.randomUUID()}`;
    getDatabase()
      .prepare(
        `INSERT INTO webhook_events (id, organization_id, provider, provider_event_id, topic, payload_json, payload_sha256, signature_verified, status)
         VALUES (?, ?, 'razorpay', ?, 'payment.captured', ?, ?, 1, 'received')`
      )
      .run(eventId, b.orgId, `evt_x_${Date.now()}`, payload, crypto.createHash('sha256').update(payload).digest('hex'));

    expect(() => processStored(eventId)).toThrow(/different organization/);
    expect(getDatabase().prepare(`SELECT COUNT(*) AS n FROM payment_transactions WHERE organization_id = ?`).get(b.orgId) as any).toMatchObject({ n: 0 });
    expect((getDatabase().prepare(`SELECT status FROM billing_orders WHERE id = ?`).get(orderA.id) as any).status).toBe('pending');
  });

  // -------------------------------------------------------------------------
  // 20-21. Failure recovery and queue durability
  // -------------------------------------------------------------------------

  it('a failed event is retryable: fixing the cause then reprocessing succeeds', async () => {
    const { token, orgId } = await registerOrg('retry');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_retry_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id, amount: 50 }) } })
    );
    const res = await deliver(rawBody);
    expect(() => processStored(res.body.webhookEventId)).toThrow();
    expect((getDatabase().prepare(`SELECT status FROM webhook_events WHERE id = ?`).get(res.body.webhookEventId) as any).status).toBe('failed');

    // Operator corrects the payload record to the genuine capture and retries.
    const fixed = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) } })
    );
    getDatabase().prepare(`UPDATE webhook_events SET payload_json = ?, status = 'received', last_error = NULL WHERE id = ?`).run(fixed, res.body.webhookEventId);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');
    expect(txnsForPayment(gatewayPaymentId)).toHaveLength(1);
    void orgId;
  });

  it('queue failure falls back to inline processing without losing the receipt', async () => {
    const { token, orgId } = await registerOrg('qfail');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_qf_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) } })
    );

    const originalEnqueue = QueueService.enqueue;
    (QueueService as any).enqueue = () => {
      throw new Error('simulated queue outage');
    };
    try {
      const res = await deliver(rawBody);
      expect(res.status).toBe(200);
      expect(res.body.processed).toBe('processed');
    } finally {
      (QueueService as any).enqueue = originalEnqueue;
    }

    expect(txnsForPayment(gatewayPaymentId)).toHaveLength(1);
    void orgId;
  });

  it('the durable queue path (enqueue -> claim -> process -> complete) applies the event', async () => {
    const { token, orgId } = await registerOrg('qpath');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_qp_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) } })
    );
    // Drain jobs enqueued by earlier deliveries so the claim below is deterministic.
    for (let i = 0; i < 50; i++) {
      const stale = QueueService.claimNextJob('test-drain');
      if (!stale) break;
      QueueService.completeJob(stale.id, { status: 'drained' });
    }

    const res = await deliver(rawBody);
    expect(res.body.status).toBe('accepted');

    const job = QueueService.claimNextJob('test-worker');
    expect(job).toBeDefined();
    expect((job!.payload as any).webhookEventId).toBe(res.body.webhookEventId);
    const out = razorpayWebhookService.processEvent((job!.payload as any).webhookEventId);
    expect(out.status).toBe('processed');
    QueueService.completeJob(job!.id, { status: out.status });
    expect(txnsForPayment(gatewayPaymentId)).toHaveLength(1);
    void orgId;
  });

  // -------------------------------------------------------------------------
  // 22-25. Tenancy, entitlement enforcement, telemetry hygiene
  // -------------------------------------------------------------------------

  it('one tenant webhook never changes another tenant billing state', async () => {
    const a = await registerOrg('iso-a');
    const b = await registerOrg('iso-b');
    const orderA = await createOrder(a.token, a.orgId);
    const gatewayPaymentId = `pay_iso_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: orderA.gateway_order_id }) } })
    );
    const res = await deliver(rawBody);
    expect(processStored(res.body.webhookEventId).status).toBe('processed');

    expect(getDatabase().prepare(`SELECT COUNT(*) AS n FROM payment_transactions WHERE organization_id = ?`).get(b.orgId) as any).toMatchObject({ n: 0 });
    expect(getDatabase().prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE organization_id = ?`).get(b.orgId) as any).toMatchObject({ n: 0 });
    expect(entitlementService.evaluate(b.orgId, 'integration_sync').allowed).toBe(false);
  });

  it('telemetry and audit record the lifecycle without secrets or signatures', async () => {
    const { token, orgId } = await registerOrg('telemetry');
    const order = await createOrder(token, orgId);
    const gatewayPaymentId = `pay_tel_${Date.now()}`;
    const rawBody = JSON.stringify(
      envelope('payment.captured', { payment: { entity: paymentEntity({ id: gatewayPaymentId, order_id: order.gateway_order_id }) } })
    );
    const res = await deliver(rawBody);
    processStored(res.body.webhookEventId);

    const db = getDatabase();
    const events = db
      .prepare(`SELECT event_name, metadata_json, dedupe_key FROM platform_events WHERE organization_id = ? AND subject_id = ?`)
      .all(orgId, res.body.webhookEventId) as any[];
    const names = events.map((e) => e.event_name);
    expect(names).toContain('webhook.received');
    expect(names).toContain('webhook.processed');
    for (const e of events) {
      expect(e.metadata_json).not.toMatch(/secret|signature|whsec/i);
      expect(e.metadata_json).toContain('razorpay');
    }

    const audits = db
      .prepare(`SELECT action, details_json FROM audit_logs WHERE organization_id = ? AND entity_id = ?`)
      .all(orgId, res.body.webhookEventId) as any[];
    expect(audits.length).toBeGreaterThan(0);
    for (const a of audits) {
      expect(a.details_json ?? '').not.toMatch(/whsec|RAZORPAY_WEBHOOK_SECRET/);
    }
    void token;
  });
});
