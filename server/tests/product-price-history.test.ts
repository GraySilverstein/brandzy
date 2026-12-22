import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { shopifyService } from '../src/services/shopify.service.js';
import { shopifyWebhookService } from '../src/services/shopify-webhook.service.js';
import { productPriceHistoryService } from '../src/services/product-price-history.service.js';
import { establishPaidAccess } from './helpers/paid-access.js';

/**
 * Append-only price history ledger (migration 042).
 *
 * Fixtures only: no Shopify account is contacted. Sync uses injected
 * fixture products; the webhook path uses HMAC-signed local deliveries.
 * Every assertion reads the ledger table directly.
 */

const SHOP_DOMAIN = 'brandzy-price-test.myshopify.com';
const SIGNING_SECRET = 'test_price_history_signing_secret';

function sign(rawBody: string): string {
  return crypto.createHmac('sha256', SIGNING_SECRET).update(Buffer.from(rawBody, 'utf8')).digest('base64');
}

function fixtureProduct(price: number, variantPrice: number) {
  return {
    externalId: '77001',
    externalProvider: 'shopify' as const,
    title: 'Ledger Test Serum',
    handle: 'ledger-test-serum',
    description: 'Fixture product',
    category: 'Skincare',
    price,
    currency: 'INR',
    availabilityStatus: 'in_stock' as const,
    imageUrls: [],
    inventoryQuantity: 10,
    externalUpdatedAt: '2026-11-01T10:00:00Z',
    variants: [
      {
        externalVariantId: '88001',
        externalInventoryItemId: null,
        sku: 'LED-30',
        title: '30ml',
        price: variantPrice,
        inventoryQuantity: 10,
      },
    ],
  };
}

function ledgerRows(orgId: string) {
  return getDatabase()
    .prepare(
      `SELECT product_id, variant_id, price_old, price_new, currency, change_type, source
       FROM product_price_history WHERE organization_id = ? ORDER BY rowid ASC`
    )
    .all(orgId) as any[];
}

describe('Product price history ledger (append-only)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  const originalSecret = config.SHOPIFY_WEBHOOK_SECRET;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    (config as any).SHOPIFY_WEBHOOK_SECRET = SIGNING_SECRET;

    const res = await request(app).post('/api/auth/register').send({
      email: `priceledger_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Price Ledger',
      organizationName: 'Price Ledger Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;
    expect(token).toBeTruthy();

    await establishPaidAccess(app, token, orgId, ['commerce_integration']);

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

  it('sync records initial entries, then change entries on price movement, then nothing when stable', async () => {
    const first = await shopifyService.syncCatalogue(orgId, SHOP_DOMAIN, {
      fixtureProducts: [fixtureProduct(1000, 1000)],
    });
    expect(first.createdCount).toBe(1);

    let rows = ledgerRows(orgId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ price_old: null, price_new: 1000, change_type: 'initial', source: 'shopify_sync', variant_id: null });
    expect(rows[1]).toMatchObject({ price_old: null, price_new: 1000, change_type: 'initial', source: 'shopify_sync' });
    expect(rows[1].variant_id).toBeTruthy();

    await shopifyService.syncCatalogue(orgId, SHOP_DOMAIN, {
      fixtureProducts: [fixtureProduct(1200, 1100)],
    });
    rows = ledgerRows(orgId);
    expect(rows).toHaveLength(4);
    expect(rows[2]).toMatchObject({ price_old: 1000, price_new: 1200, change_type: 'change', source: 'shopify_sync', variant_id: null });
    expect(rows[3]).toMatchObject({ price_old: 1000, price_new: 1100, change_type: 'change', source: 'shopify_sync' });

    await shopifyService.syncCatalogue(orgId, SHOP_DOMAIN, {
      fixtureProducts: [fixtureProduct(1200, 1100)],
    });
    expect(ledgerRows(orgId)).toHaveLength(4);

    const productId = rows[0].product_id;
    const history = productPriceHistoryService.historyForProduct(orgId, productId);
    // Newest first; variant entries carry the same product_id.
    expect(history.map((h: any) => h.price_new)).toEqual([1100, 1200, 1000, 1000]);
    expect(history.filter((h: any) => !h.variant_id).map((h: any) => h.price_new)).toEqual([1200, 1000]);
  });

  it('webhook product update appends a source-pinned change entry', async () => {
    const before = ledgerRows(orgId).length;
    const payload = {
      id: 77001,
      title: 'Ledger Test Serum',
      handle: 'ledger-test-serum',
      body_html: '<p>Fixture product</p>',
      product_type: 'Skincare',
      status: 'active',
      updated_at: '2026-11-02T10:00:00Z',
      variants: [
        { id: 88001, title: '30ml', price: '1300.00', sku: 'LED-30', inventory_quantity: 9, inventory_item_id: 999001 },
      ],
      images: [],
    };
    const rawBody = JSON.stringify(payload);
    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', SHOP_DOMAIN)
      .set('X-Shopify-Webhook-Id', `wh_${crypto.randomUUID()}`)
      .set('X-Shopify-Hmac-Sha256', sign(rawBody))
      .send(rawBody);
    expect(res.status).toBe(200);
    // The route only enqueues; process the queued delivery the way the worker would.
    const processed = shopifyWebhookService.processEvent(res.body.webhookEventId);
    expect(processed.status).toBe('processed');

    const rows = ledgerRows(orgId);
    expect(rows.length).toBeGreaterThan(before);
    const webhookRows = rows.filter((r) => r.source === 'shopify_webhook');
    expect(webhookRows.length).toBeGreaterThanOrEqual(2);
    expect(webhookRows[0]).toMatchObject({ price_old: 1200, price_new: 1300, change_type: 'change' });
  });
});
