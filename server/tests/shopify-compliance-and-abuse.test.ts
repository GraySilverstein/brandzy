import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { shopifyWebhookHealthService } from '../src/services/shopify-webhook-health.service.js';

/**
 * Adversarial coverage for the hardening work:
 *
 *  - Shopify privacy-law compliance webhooks (customers/data_request,
 *    customers/redact, shop/redact), including signature enforcement;
 *  - bounded webhook and API request bodies (413), malformed JSON (400);
 *  - tenant authorization on the new webhook-health surface;
 *  - subscription health bookkeeping (used to detect silently missing
 *    subscriptions).
 *
 * Everything here is a fixture: no Shopify or other provider is contacted.
 */

const SHOP = 'compliance-hardening.myshopify.com';
const SIGNING_SECRET = 'compliance_hardening_signing_secret';

function sign(rawBody: string, secret = SIGNING_SECRET): string {
  return crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('base64');
}

function compliancePayload(overrides: Record<string, unknown> = {}) {
  return {
    shop_id: 991122,
    shop_domain: SHOP,
    customer: { id: 555000111, email: 'subject@example.com', phone: '+10000000000' },
    orders_requested: [1001, 1002],
    ...overrides,
  };
}

describe('Shopify compliance webhooks and request-abuse guards', () => {
  let app: Express;
  let ownerToken: string;
  let orgId: string;
  let otherToken: string;
  let otherOrgId: string;
  const originalSecret = config.SHOPIFY_WEBHOOK_SECRET;

  const db = () => getDatabase();

  function deliver(topic: string, rawBody: string, hmac?: string) {
    return request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', topic)
      .set('X-Shopify-Shop-Domain', SHOP)
      .set('X-Shopify-Webhook-Id', `wh_${crypto.randomUUID()}`)
      .set('X-Shopify-Hmac-Sha256', hmac ?? sign(rawBody))
      .send(rawBody);
  }

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    (config as any).SHOPIFY_WEBHOOK_SECRET = SIGNING_SECRET;

    const ts = Date.now();
    const owner = await request(app).post('/api/auth/register').send({
      email: `compliance_owner_${ts}@example.com`,
      password: 'SecurePassword123!',
      fullName: 'Compliance Owner',
      organizationName: `Compliance Org ${ts}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(owner.status, JSON.stringify(owner.body)).toBe(201);
    ownerToken = owner.body.token;
    orgId = owner.body.organization.id;

    const other = await request(app).post('/api/auth/register').send({
      email: `compliance_other_${ts}@example.com`,
      password: 'SecurePassword123!',
      fullName: 'Other Owner',
      organizationName: `Other Org ${ts}`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(other.status).toBe(201);
    otherToken = other.body.token;
    otherOrgId = other.body.organization.id;

    // A shop-scoped integration is what ties the shop domain to this tenant.
    db()
      .prepare(
        `INSERT INTO integrations
           (id, organization_id, provider, store_domain, access_token_encrypted,
            scopes_json, status, verification_status, verified_at)
         VALUES (?, ?, 'shopify', ?, 'sealed_fixture_token', '["read_products"]',
                 'active', 'verified', datetime('now'))`
      )
      .run(`int_${crypto.randomUUID()}`, orgId, SHOP);

    // Two orders: one belonging to the data subject, one that must survive.
    for (const [externalId, customerRef] of [
      ['1001', 'shopify_customer_555000111'],
      ['2002', 'shopify_customer_999999999'],
    ]) {
      db()
        .prepare(
          `INSERT INTO commerce_orders
             (id, organization_id, provider, external_id, order_number, currency,
              total_price, customer_ref, line_items_json)
           VALUES (?, ?, 'shopify', ?, ?, 'INR', 100, ?, '[]')`
        )
        .run(`ord_${crypto.randomUUID()}`, orgId, externalId, `#${externalId}`, customerRef);
    }

    // A stored delivery body, to prove shop/redact erases payload fragments.
    db()
      .prepare(
        `INSERT INTO webhook_events
           (id, organization_id, provider, provider_event_id, topic, external_account,
            payload_json, payload_sha256, signature_verified, status)
         VALUES (?, ?, 'shopify', ?, 'orders/create', ?, '{"customer":{"email":"subject@example.com"}}',
                 'fixturehash', 1, 'processed')`
      )
      .run(`whk_${crypto.randomUUID()}`, orgId, `wh_${crypto.randomUUID()}`, SHOP);
  });

  afterAll(() => {
    (config as any).SHOPIFY_WEBHOOK_SECRET = originalSecret;
    cleanupTestDatabase();
  });

  it('rejects a compliance webhook with an invalid signature and records nothing', async () => {
    const rawBody = JSON.stringify(compliancePayload());
    const before = (
      db().prepare(`SELECT COUNT(*) AS c FROM shopify_compliance_requests`).get() as {c: number}
    ).c;

    const res = await deliver('customers/redact', rawBody, sign(rawBody, 'the_wrong_secret'));
    expect(res.status).toBe(401);

    const after = (
      db().prepare(`SELECT COUNT(*) AS c FROM shopify_compliance_requests`).get() as {c: number}
    ).c;
    expect(after).toBe(before);

    // The data subject's reference is untouched by an unauthenticated call.
    const order = db()
      .prepare(`SELECT customer_ref FROM commerce_orders WHERE organization_id = ? AND external_id = '1001'`)
      .get(orgId) as {customer_ref: string | null};
    expect(order.customer_ref).toBe('shopify_customer_555000111');
  });

  it('acknowledges customers/data_request and stores no direct identifiers', async () => {
    const rawBody = JSON.stringify(compliancePayload());
    const res = await deliver('customers/data_request', rawBody);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('compliance_handled');

    const row = db()
      .prepare(
        `SELECT topic, status, orders_referenced, customer_ref, detail
         FROM shopify_compliance_requests WHERE id = ?`
      )
      .get(res.body.webhookEventId) as any;

    expect(row.topic).toBe('customers/data_request');
    expect(row.status).toBe('received');
    expect(row.orders_referenced).toBe(2);
    // Email and phone from the payload must never be persisted.
    expect(JSON.stringify(row)).not.toContain('subject@example.com');
    expect(JSON.stringify(row)).not.toContain('+10000000000');
    expect(row.customer_ref).toBe('shopify_customer_555000111');
  });

  it('customers/redact clears only that customer reference and keeps financial totals', async () => {
    const rawBody = JSON.stringify(compliancePayload());
    const res = await deliver('customers/redact', rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('compliance_handled');

    const subject = db()
      .prepare(`SELECT customer_ref, total_price FROM commerce_orders WHERE organization_id = ? AND external_id = '1001'`)
      .get(orgId) as {customer_ref: string | null; total_price: number};
    expect(subject.customer_ref).toBeNull();
    expect(subject.total_price).toBe(100);

    // Another customer's order in the same tenant is untouched.
    const other = db()
      .prepare(`SELECT customer_ref FROM commerce_orders WHERE organization_id = ? AND external_id = '2002'`)
      .get(orgId) as {customer_ref: string | null};
    expect(other.customer_ref).toBe('shopify_customer_999999999');

    const record = db()
      .prepare(`SELECT status, completed_at FROM shopify_compliance_requests WHERE id = ?`)
      .get(res.body.webhookEventId) as any;
    expect(record.status).toBe('completed');
    expect(record.completed_at).not.toBeNull();
  });

  it('shop/redact revokes the credential, purges payload bodies and clears health state', async () => {
    // Seed health rows so their removal is observable.
    shopifyWebhookHealthService.recordRegistration(orgId, SHOP, 'https://brandzy.example/api/webhooks/shopify', {
      registered: ['products/create'],
      existing: [],
      failed: [],
    });
    expect(
      (db().prepare(`SELECT COUNT(*) AS c FROM shopify_webhook_subscriptions WHERE store_domain = ?`).get(SHOP) as {c: number}).c
    ).toBeGreaterThan(0);

    const rawBody = JSON.stringify({ shop_id: 991122, shop_domain: SHOP });
    const res = await deliver('shop/redact', rawBody);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('compliance_handled');

    const integration = db()
      .prepare(`SELECT id FROM integrations WHERE organization_id = ? AND store_domain = ?`)
      .get(orgId, SHOP);
    expect(integration).toBeUndefined();

    const payload = db()
      .prepare(`SELECT payload_json FROM webhook_events WHERE organization_id = ? AND external_account = ?`)
      .get(orgId, SHOP) as {payload_json: string} | undefined;
    expect(payload?.payload_json).toBe('{}');

    const health = db()
      .prepare(`SELECT COUNT(*) AS c FROM shopify_webhook_subscriptions WHERE store_domain = ?`)
      .get(SHOP) as {c: number};
    expect(health.c).toBe(0);

    // Idempotent: a repeated delivery is acknowledged, not an error.
    const again = await deliver('shop/redact', rawBody);
    expect(again.status).toBe(200);
  });

  it('refuses an oversized webhook body before signature verification', async () => {
    const huge = JSON.stringify({ id: 1, filler: 'x'.repeat(config.SHOPIFY_WEBHOOK_MAX_BYTES + 200_000) });
    const res = await deliver('products/update', huge, 'not-a-real-signature');
    expect(res.status).toBe(413);
  });

  it('answers oversized JSON with 413 instead of a 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(2_000_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers malformed JSON with 400 instead of a 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken"');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('protects the webhook-health surface with authentication and tenant scoping', async () => {
    const anon = await request(app).get(`/api/commerce/shopify/webhooks/health?storeDomain=${SHOP}`);
    expect(anon.status).toBe(401);

    const crossTenant = await request(app)
      .get(`/api/commerce/shopify/webhooks/health?storeDomain=${SHOP}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .set('X-Organization-Id', orgId);
    expect([403, 404]).toContain(crossTenant.status);

    const missingParam = await request(app)
      .get('/api/commerce/shopify/webhooks/health')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(missingParam.status).toBe(400);

    // The shop was redacted above, so no credential remains: setup guidance,
    // never a fabricated "healthy" answer.
    const noIntegration = await request(app)
      .get(`/api/commerce/shopify/webhooks/health?storeDomain=${SHOP}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(noIntegration.status).toBe(409);
    expect(noIntegration.body.error.code).toBe('SHOPIFY_NOT_CONFIGURED');
  });

  it('reports missing subscriptions from recorded state (no network)', () => {
    const summary = shopifyWebhookHealthService.summary(otherOrgId, 'never-registered.myshopify.com');
    expect(summary.healthy).toBe(false);
    expect(summary.missing.length).toBe(summary.required.length);
    expect(summary.registered).toEqual([]);
    expect(summary.failed).toEqual([]);
  });

  it('never exposes a sealed credential through the health summary', () => {
    shopifyWebhookHealthService.recordRegistration(otherOrgId, 'health-shape.myshopify.com', 'https://brandzy.example/api/webhooks/shopify', {
      registered: ['products/create'],
      existing: [],
      failed: [{topic: 'orders/create', error: 'Shopify rejected the topic.'}],
    });
    const summary = shopifyWebhookHealthService.summary(otherOrgId, 'health-shape.myshopify.com');
    const serialized = JSON.stringify(summary);
    expect(serialized).toContain('products/create');
    expect(serialized).toContain('orders/create');
    expect(serialized.toLowerCase()).not.toContain('shpat_');
    expect(serialized.toLowerCase()).not.toContain('sealed');
  });
});
