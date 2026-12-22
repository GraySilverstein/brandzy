import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { shopifyWebhookService } from '../src/services/shopify-webhook.service.js';
import { establishPaidAccess } from './helpers/paid-access.js';

/**
 * Shopify webhook pipeline: signature verification, tenant association via the
 * stored integration (never a caller-supplied org header), durable receipt,
 * delivery deduplication, and idempotent processing.
 *
 * These are fixtures only: no Shopify account is contacted.
 */

const SHOP_DOMAIN = 'brandzy-webhook-test.myshopify.com';
const SIGNING_SECRET = 'test_webhook_signing_secret_value';

function sign(rawBody: string, secret = SIGNING_SECRET): string {
  return crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('base64');
}

function productPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: 900100200,
    title: 'Webhook Test Roast',
    handle: 'webhook-test-roast',
    body_html: '<p>Fixture product</p>',
    product_type: 'Coffee',
    status: 'active',
    updated_at: '2026-10-01T10:00:00Z',
    variants: [
      {id: 111222, title: '250g', price: '21.00', sku: 'WH-250', inventory_quantity: 7, inventory_item_id: 555001},
    ],
    images: [{id: 1, src: 'https://cdn.example.com/fixture.png'}],
    ...overrides,
  };
}

describe('Shopify Webhook Pipeline (HMAC, tenancy, dedupe, idempotency)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  const originalSecret = config.SHOPIFY_WEBHOOK_SECRET;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    // A signing secret is mandatory for the pipeline to accept deliveries.
    (config as any).SHOPIFY_WEBHOOK_SECRET = SIGNING_SECRET;

    const res = await request(app).post('/api/auth/register').send({
      email: `webhook_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Webhook Operator',
      organizationName: 'Webhook Test Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });

    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;

    // Webhook processing is gated exactly like a manual sync.
    await establishPaidAccess(app, token, orgId, ['commerce_integration']);

    // A verified integration is what associates the shop domain to the tenant.
    getDatabase()
      .prepare(
        `INSERT INTO integrations
           (id, organization_id, provider, store_domain, access_token_encrypted,
            scopes_json, status, verification_status, verified_at)
         VALUES (?, ?, 'shopify', ?, 'sealed_fixture_token', '["read_products"]',
                 'active', 'verified', datetime('now'))`
      )
      .run(`int_${crypto.randomUUID()}`, orgId, SHOP_DOMAIN);
  });

  afterAll(() => {
    (config as any).SHOPIFY_WEBHOOK_SECRET = originalSecret;
    cleanupTestDatabase();
  });

  beforeEach(() => {
    getDatabase().prepare(`DELETE FROM webhook_events WHERE organization_id = ?`).run(orgId);
  });

  function deliver(rawBody: string, headers: Record<string, string> = {}) {
    return request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', headers.topic ?? 'products/update')
      .set('X-Shopify-Shop-Domain', headers.shopDomain ?? SHOP_DOMAIN)
      .set('X-Shopify-Webhook-Id', headers.webhookId ?? `wh_${crypto.randomUUID()}`)
      .set('X-Shopify-Hmac-Sha256', headers.hmac ?? sign(rawBody))
      .send(rawBody);
  }

  it('rejects a delivery whose HMAC does not match the raw body', async () => {
    const rawBody = JSON.stringify(productPayload());
    const res = await deliver(rawBody, {
      hmac: sign(rawBody, 'a_different_secret'),
    });

    expect(res.status).toBe(401);

    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT status, signature_verified, organization_id FROM webhook_events
         WHERE provider = 'shopify' AND status = 'rejected' AND signature_verified = 0
         ORDER BY received_at DESC LIMIT 1`
      )
      .get() as {status: string; signature_verified: number; organization_id: string | null};

    expect(row).toBeDefined();
    expect(row.signature_verified).toBe(0);
    // A rejected delivery is never attributed to a tenant.
    expect(row.organization_id).toBeNull();
  });

  it('rejects a signature computed over a re-serialized body (raw-byte verification)', async () => {
    // Same JSON semantics, different byte order: Shopify signs the bytes it sent.
    const sentBody = '{"id":900100201,"title":"Byte Order","variants":[],"images":[]}';
    const reordered = '{"title":"Byte Order","id":900100201,"images":[],"variants":[]}';

    const res = await deliver(sentBody, {hmac: sign(reordered)});
    expect(res.status).toBe(401);
  });

  it('accepts a valid delivery, persists the receipt, and processes it asynchronously', async () => {
    const payload = productPayload();
    const rawBody = JSON.stringify(payload);
    const webhookId = `wh_${crypto.randomUUID()}`;

    const res = await deliver(rawBody, {webhookId});

    // Any 2xx tells Shopify not to retry; the receipt exists before this point.
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('accepted');

    const db = getDatabase();
    const event = db
      .prepare(`SELECT id, status, organization_id, signature_verified FROM webhook_events WHERE id = ?`)
      .get(res.body.webhookEventId) as any;

    expect(event.organization_id).toBe(orgId);
    expect(event.signature_verified).toBe(1);

    // Process the queued delivery the way the worker would.
    const processed = shopifyWebhookService.processEvent(res.body.webhookEventId);
    expect(processed.status).toBe('processed');

    const product = db
      .prepare(
        `SELECT id, title, inventory_quantity, external_provider FROM products
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = ?`
      )
      .get(orgId, String(payload.id)) as any;

    expect(product).toBeDefined();
    expect(product.title).toBe('Webhook Test Roast');
    expect(product.inventory_quantity).toBe(7);

    const variant = db
      .prepare(
        `SELECT external_inventory_item_id FROM product_variants
         WHERE organization_id = ? AND external_variant_id = ?`
      )
      .get(orgId, '111222') as any;
    expect(variant.external_inventory_item_id).toBe('555001');

    const after = db.prepare(`SELECT status FROM webhook_events WHERE id = ?`).get(res.body.webhookEventId) as any;
    expect(after.status).toBe('processed');
  });

  it('deduplicates a repeated delivery of the same webhook id', async () => {
    const rawBody = JSON.stringify(productPayload());
    const webhookId = `wh_${crypto.randomUUID()}`;

    const first = await deliver(rawBody, {webhookId});
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('accepted');

    const second = await deliver(rawBody, {webhookId});
    expect(second.status).toBe(200);
    expect(second.body.status).toBe('duplicate');

    const db = getDatabase();
    const count = db
      .prepare(`SELECT COUNT(*) AS c FROM webhook_events WHERE provider = 'shopify' AND provider_event_id = ?`)
      .get(webhookId) as {c: number};
    expect(count.c).toBe(1);
  });

  it('is idempotent: reprocessing a processed delivery does not duplicate the product', async () => {
    const rawBody = JSON.stringify(productPayload());
    const res = await deliver(rawBody);

    shopifyWebhookService.processEvent(res.body.webhookEventId);
    const again = shopifyWebhookService.processEvent(res.body.webhookEventId);
    expect(again.status).toBe('skipped');

    const db = getDatabase();
    const count = db
      .prepare(
        `SELECT COUNT(*) AS c FROM products
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = '900100200'`
      )
      .get(orgId) as {c: number};
    expect(count.c).toBe(1);
  });

  it('ignores a delayed product update that is older than the applied state', async () => {
    const newer = JSON.stringify(productPayload({title: 'Newer Title', updated_at: '2026-10-05T12:00:00Z'}));
    const first = await deliver(newer);
    shopifyWebhookService.processEvent(first.body.webhookEventId);

    const older = JSON.stringify(productPayload({title: 'Older Title', updated_at: '2026-10-01T09:00:00Z'}));
    const second = await deliver(older);
    const result = shopifyWebhookService.processEvent(second.body.webhookEventId);

    expect(result.status).toBe('processed');
    expect(result.detail.action).toBe('skipped_stale');

    const db = getDatabase();
    const product = db
      .prepare(
        `SELECT title FROM products
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = '900100200'`
      )
      .get(orgId) as {title: string};
    expect(product.title).toBe('Newer Title');
  });

  it('applies inventory_levels/update to the mapped product and recomputes availability', async () => {
    const createRaw = JSON.stringify(productPayload());
    const createRes = await deliver(createRaw, {topic: 'products/update'});
    shopifyWebhookService.processEvent(createRes.body.webhookEventId);

    const inventoryRaw = JSON.stringify({
      inventory_item_id: 555001,
      location_id: 42,
      available: 0,
      updated_at: '2026-10-06T08:00:00Z',
    });

    const res = await deliver(inventoryRaw, {topic: 'inventory_levels/update'});
    const result = shopifyWebhookService.processEvent(res.body.webhookEventId);

    expect(result.status).toBe('processed');
    expect(result.detail.action).toBe('inventory_updated');

    const rich = getDatabase()
      .prepare(
        `SELECT inventory_quantity, availability_status FROM products
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = '900100200'`
      )
      .get(orgId) as {inventory_quantity: number; availability_status: string};

    expect(rich.inventory_quantity).toBe(0);
    expect(rich.availability_status).toBe('out_of_stock');
  });

  it('does not update inventory for an unmapped inventory item and records why', async () => {
    const raw = JSON.stringify({inventory_item_id: 999999, location_id: 42, available: 5});
    const res = await deliver(raw, {topic: 'inventory_levels/update'});
    const result = shopifyWebhookService.processEvent(res.body.webhookEventId);

    expect(result.status).toBe('processed');
    expect(result.detail.action).toBe('unmapped_inventory_item');
  });

  it('records orders without storing customer PII', async () => {
    const raw = JSON.stringify({
      id: 700011,
      name: '#1001',
      currency: 'INR',
      total_price: '1499.00',
      financial_status: 'paid',
      fulfillment_status: null,
      updated_at: '2026-10-07T09:00:00Z',
      customer: {id: 8888, email: 'buyer@example.com', first_name: 'Buyer'},
      line_items: [
        {id: 1, title: 'Webhook Test Roast', quantity: 2, sku: 'WH-250', price: '749.50', product_id: 900100200},
      ],
    });

    const res = await deliver(raw, {topic: 'orders/create'});
    const result = shopifyWebhookService.processEvent(res.body.webhookEventId);
    expect(result.status).toBe('processed');

    const db = getDatabase();
    const order = db
      .prepare(`SELECT * FROM commerce_orders WHERE organization_id = ? AND external_id = '700011'`)
      .get(orgId) as any;

    expect(order).toBeDefined();
    expect(order.total_price).toBeCloseTo(1499, 2);
    expect(order.customer_ref).toBe('shopify_customer_8888');

    // No raw customer email or name may be persisted.
    const serialized = JSON.stringify(order);
    expect(serialized).not.toContain('buyer@example.com');
    expect(serialized).not.toContain('Buyer');
  });

  it('acknowledges but does not apply a delivery from an unassociated shop', async () => {
    const rawBody = JSON.stringify(productPayload());
    const res = await deliver(rawBody, {shopDomain: 'someone-else.myshopify.com'});

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored_unknown_shop');

    const db = getDatabase();
    const row = db
      .prepare(`SELECT organization_id, status FROM webhook_events WHERE id = ?`)
      .get(res.body.webhookEventId) as any;

    expect(row.organization_id).toBeNull();
    expect(row.status).toBe('rejected');
  });

  it('fails closed when no signing secret is configured instead of skipping verification', async () => {
    const rawBody = JSON.stringify(productPayload());

    (config as any).SHOPIFY_WEBHOOK_SECRET = undefined;
    const previousAppSecret = config.SHOPIFY_API_SECRET;
    (config as any).SHOPIFY_API_SECRET = undefined;

    try {
      const res = await deliver(rawBody);
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('verification_unavailable');
    } finally {
      (config as any).SHOPIFY_WEBHOOK_SECRET = SIGNING_SECRET;
      (config as any).SHOPIFY_API_SECRET = previousAppSecret;
    }
  });

  it('does not trust a caller-supplied organization header', async () => {
    const rawBody = JSON.stringify(productPayload());

    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', SHOP_DOMAIN)
      .set('X-Shopify-Webhook-Id', `wh_${crypto.randomUUID()}`)
      .set('X-Shopify-Hmac-Sha256', sign(rawBody))
      .set('X-Organization-Id', 'attacker-chosen-org-id')
      .send(rawBody);

    expect(res.status).toBe(200);

    const db = getDatabase();
    const row = db
      .prepare(`SELECT organization_id FROM webhook_events WHERE id = ?`)
      .get(res.body.webhookEventId) as {organization_id: string};

    // Tenant comes from the verified shop domain association, not the header.
    expect(row.organization_id).toBe(orgId);
  });

  it('exposes accurate synchronization status for the tenant', async () => {
    const rawBody = JSON.stringify(productPayload());
    const res = await deliver(rawBody);
    shopifyWebhookService.processEvent(res.body.webhookEventId);

    const statusRes = await request(app)
      .get('/api/integrations/shopify/sync-status')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.integration.storeDomain).toBe(SHOP_DOMAIN);
    expect(statusRes.body.webhookCounts.processed).toBeGreaterThanOrEqual(1);
    expect(statusRes.body.signingSecretConfigured).toBe(true);
  });
});
