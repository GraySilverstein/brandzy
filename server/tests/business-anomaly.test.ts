import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { businessAnomalyService } from '../src/services/business-anomaly.service.js';
import { shopifyService } from '../src/services/shopify.service.js';
import { shopifyWebhookService } from '../src/services/shopify-webhook.service.js';
import { establishPaidAccess } from './helpers/paid-access.js';

/**
 * BusinessAnomalyService — deterministic detection (Stage 4.2).
 *
 * Hermetic: products, ledger rows, and orders are inserted directly into the
 * test database. No Shopify/Gemini/Tavily/Sarvam account is contacted.
 * Every assertion reads the `opportunities` table and the scan result.
 */

function insertProduct(db: any, orgId: string, fields: Record<string, any>) {
  const row = {
    id: `prd_${crypto.randomUUID()}`,
    organization_id: orgId,
    title: 'Fixture',
    handle: `fixture-${crypto.randomUUID().slice(0, 8)}`,
    price: 100,
    currency: 'INR',
    availability_status: 'in_stock',
    external_provider: 'shopify',
    external_id: null,
    inventory_quantity: 0,
    ...fields,
  };
  db.prepare(
    `INSERT INTO products (id, organization_id, title, handle, price, currency,
      availability_status, external_provider, external_id, inventory_quantity)
     VALUES (@id, @organization_id, @title, @handle, @price, @currency,
      @availability_status, @external_provider, @external_id, @inventory_quantity)`
  ).run(row);
  return row;
}

function insertLedger(db: any, orgId: string, productId: string, fields: Record<string, any>) {
  const row = {
    id: `pph_${crypto.randomUUID()}`,
    organization_id: orgId,
    product_id: productId,
    variant_id: null,
    price_old: null,
    price_new: 100,
    currency: 'INR',
    change_type: 'change',
    source: 'shopify_sync',
    external_event_id: null,
    recorded_at: null as string | null, // null => SQL datetime('now')
    ...fields,
  };
  db.prepare(
    `INSERT INTO product_price_history (id, organization_id, product_id, variant_id,
      price_old, price_new, currency, change_type, source, external_event_id,
      recorded_at)
     VALUES (@id, @organization_id, @product_id, @variant_id,
      @price_old, @price_new, @currency, @change_type, @source, @external_event_id,
      COALESCE(@recorded_at, datetime('now')))`
  ).run(row);
  return row;
}

function insertOrder(db: any, orgId: string, lineItems: any[], receivedSql = `datetime('now', '-5 days')`) {
  const id = `co_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO commerce_orders (id, organization_id, provider, external_id,
      line_items_json, received_at)
     VALUES (?, ?, 'shopify', ?, ?, ${receivedSql})`
  ).run(id, orgId, `ext_${crypto.randomUUID().slice(0, 8)}`, JSON.stringify(lineItems));
  return id;
}

function opportunitiesFor(db: any, orgId: string) {
  return db
    .prepare(
      `SELECT id, category, title, status, evidence_json, affected_entities_json
       FROM opportunities WHERE organization_id = ? ORDER BY title ASC`
    )
    .all(orgId) as any[];
}

const PIPELINE_SHOP_DOMAIN = 'anomaly-pipeline.myshopify.com';
const PIPELINE_SIGNING_SECRET = 'test_anomaly_pipeline_secret';

function signPipelineWebhook(rawBody: string): string {
  return crypto.createHmac('sha256', PIPELINE_SIGNING_SECRET).update(Buffer.from(rawBody, 'utf8')).digest('base64');
}

describe('BusinessAnomalyService (deterministic)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let spikeId: string;
  let steadyId: string;
  let hotId: string;
  let dustyId: string;
  let spikeLedgerId: string;
  let hotOrderIds: string[];
  const originalSecret = config.SHOPIFY_WEBHOOK_SECRET;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app).post('/api/auth/register').send({
      email: `anomaly_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Anomaly Scanner',
      organizationName: 'Anomaly Scan Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;
    (config as any).SHOPIFY_WEBHOOK_SECRET = PIPELINE_SIGNING_SECRET;

    const db = getDatabase();

    // A: +33% price move (900 -> 1200), still stocked, with one recent sale.
    const spike = insertProduct(db, orgId, {
      title: 'Spike Serum',
      price: 1200,
      inventory_quantity: 10,
      external_id: 'spk1',
    });
    spikeId = spike.id;
    insertLedger(db, orgId, spikeId, { price_old: null, price_new: 900, change_type: 'initial' });
    spikeLedgerId = insertLedger(db, orgId, spikeId, { price_old: 900, price_new: 1200 }).id;
    insertOrder(db, orgId, [{ productExternalId: 'spk1', quantity: 1, price: 1200 }]);

    // B: +2% move (500 -> 510) — below the 10% threshold, must NOT flag.
    // Also given a recent sale so it is not stale.
    const steady = insertProduct(db, orgId, {
      title: 'Steady Soap',
      price: 510,
      inventory_quantity: 20,
      external_id: 'stb1',
    });
    steadyId = steady.id;
    insertLedger(db, orgId, steadyId, { price_old: 500, price_new: 510 });
    insertOrder(db, orgId, [{ productExternalId: 'stb1', quantity: 2, price: 510 }]);

    // C: stocked out but sold 6 units in the window => best-seller stockout.
    const hot = insertProduct(db, orgId, {
      title: 'Hot Cream',
      price: 700,
      inventory_quantity: 0,
      availability_status: 'out_of_stock',
      external_id: 'hot1',
    });
    hotId = hot.id;
    hotOrderIds = [
      insertOrder(db, orgId, [{ productExternalId: 'hot1', quantity: 3, price: 700 }]),
      insertOrder(db, orgId, [{ productExternalId: 'hot1', quantity: 3, price: 700 }], `datetime('now', '-2 days')`),
    ];

    // D: 50 units on hand, zero sales ever => stale inventory.
    // Backdated past the stale window so the new-product grace period does
    // not (correctly) suppress it: Dusty has genuinely sat unsold for 70d.
    dustyId = insertProduct(db, orgId, {
      title: 'Dusty Lotion',
      price: 300,
      inventory_quantity: 50,
      external_id: 'dst1',
    }).id;
    db.prepare(`UPDATE products SET created_at = datetime('now', '-70 days') WHERE id = ?`).run(dustyId);
  });

  afterAll(async () => {
    (config as any).SHOPIFY_WEBHOOK_SECRET = originalSecret;
    await cleanupTestDatabase();
  });

  it('flags the +33% price move, the stocked-out best seller, and the stale product — and nothing else', () => {
    const result = businessAnomalyService.scanOrganization(orgId);

    expect(result.organizationId).toBe(orgId);
    expect(result.rules.price_change.evaluated).toBe(2);
    expect(result.rules.price_change.flagged).toBe(1);
    expect(result.rules.stockout_best_seller.flagged).toBe(1);
    expect(result.rules.stale_inventory.flagged).toBe(1);
    expect(result.opportunityIds).toHaveLength(3);

    const db = getDatabase();
    const opps = opportunitiesFor(db, orgId);
    expect(opps).toHaveLength(3);

    const priceOpp = opps.find((o) => o.category === 'margin_defense');
    expect(priceOpp).toBeTruthy();
    expect(priceOpp.title).toContain('Spike Serum');
    expect(priceOpp.title).toContain('33.3%');
    // Evidence pinned to the exact ledger row.
    expect(priceOpp.evidence_json).toContain(spikeLedgerId);
    expect(priceOpp.affected_entities_json).toContain(spikeId);
    expect(priceOpp.status).toBe('prioritized');

    const stockoutOpp = opps.find((o) => o.title.includes('Hot Cream'));
    expect(stockoutOpp).toBeTruthy();
    expect(stockoutOpp.category).toBe('inventory_visibility');
    expect(stockoutOpp.evidence_json).toContain(hotOrderIds[0]);
    expect(stockoutOpp.evidence_json).toContain(hotOrderIds[1]);
    expect(stockoutOpp.affected_entities_json).toContain(hotId);

    const staleOpp = opps.find((o) => o.title.includes('Dusty Lotion'));
    expect(staleOpp).toBeTruthy();
    expect(staleOpp.category).toBe('inventory_visibility');
    expect(staleOpp.affected_entities_json).toContain(dustyId);

    // The +2% move on Steady Soap must not produce a margin_defense finding.
    expect(opps.filter((o) => o.title.includes('Steady Soap'))).toHaveLength(0);
  });

  it('is idempotent: a re-scan updates in place instead of duplicating', () => {
    const db = getDatabase();
    const before = opportunitiesFor(db, orgId);
    expect(before).toHaveLength(3);

    const result = businessAnomalyService.scanOrganization(orgId);
    expect(result.opportunityIds).toHaveLength(3);

    const after = opportunitiesFor(db, orgId);
    expect(after).toHaveLength(3);
    expect(after.map((o) => o.id).sort()).toEqual(before.map((o) => o.id).sort());
  });

  it('respects a custom threshold (a 33% move is quiet at 50%)', () => {
    const db = getDatabase();
    db.prepare(`DELETE FROM opportunities WHERE organization_id = ?`).run(orgId);

    const result = businessAnomalyService.scanOrganization(orgId, { priceChangeThreshold: 0.5 });
    expect(result.rules.price_change.flagged).toBe(0);
    const opps = opportunitiesFor(db, orgId);
    expect(opps.find((o) => o.category === 'margin_defense')).toBeUndefined();
    // Stockout + stale rules are unaffected by the price threshold.
    expect(result.rules.stockout_best_seller.flagged).toBe(1);
    expect(result.rules.stale_inventory.flagged).toBe(1);
  });

  it('shopify catalogue sync triggers the anomaly scan and reports its findings', async () => {
    const db = getDatabase();
    db.prepare(`DELETE FROM opportunities WHERE organization_id = ?`).run(orgId);
    db.prepare(
      `INSERT INTO integrations
         (id, organization_id, provider, store_domain, access_token_encrypted,
          scopes_json, status, verification_status, verified_at)
       VALUES (?, ?, 'shopify', ?, 'sealed_fixture_token', '["read_products"]',
               'active', 'verified', datetime('now'))`
    ).run(`int_${crypto.randomUUID()}`, orgId, PIPELINE_SHOP_DOMAIN);

    // Spike Serum moves 1200 -> 1500 (+25%) through a real syncCatalogue call.
    const sync = await shopifyService.syncCatalogue(orgId, PIPELINE_SHOP_DOMAIN, {
      fixtureProducts: [
        {
          externalId: 'spk1',
          externalProvider: 'shopify',
          title: 'Spike Serum',
          handle: 'spike-serum',
          description: 'Fixture product',
          category: 'Skincare',
          price: 1500,
          currency: 'INR',
          availabilityStatus: 'in_stock',
          imageUrls: [],
          inventoryQuantity: 10,
          externalUpdatedAt: '2026-11-02T10:00:00Z',
          variants: [],
        },
      ],
    });
    expect(sync.createdCount).toBe(0);
    expect(sync.updatedCount).toBe(1);
    expect(sync.anomalyScan.opportunityIds.length).toBeGreaterThan(0);

    const opps = opportunitiesFor(db, orgId);
    const spikeOpp = opps.find((o) => o.category === 'margin_defense' && o.title.includes('Spike Serum'));
    expect(spikeOpp).toBeTruthy();
    expect(spikeOpp.evidence_json).toContain('1500');
    expect(spikeOpp.evidence_json).toContain('shopify_sync');
  });

  it('shopify webhook processing triggers the anomaly scan on data topics', async () => {
    await establishPaidAccess(app, token, orgId, ['commerce_integration']);
    const db = getDatabase();

    // Product E: numeric external id so the webhook upsert matches it.
    const widget = insertProduct(db, orgId, {
      title: 'Webhook Widget',
      price: 1000,
      inventory_quantity: 5,
      external_id: '99001',
    });
    insertOrder(db, orgId, [{ productExternalId: '99001', quantity: 1, price: 1000 }]);

    const payload = {
      id: 99001,
      title: 'Webhook Widget',
      handle: 'webhook-widget',
      body_html: '<p>Fixture product</p>',
      product_type: 'Skincare',
      status: 'active',
      updated_at: '2026-11-03T10:00:00Z',
      variants: [
        { id: 99101, title: 'Default', price: '1300.00', sku: 'WW-1', inventory_quantity: 5, inventory_item_id: 999101 },
      ],
      images: [],
    };
    const rawBody = JSON.stringify(payload);
    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', PIPELINE_SHOP_DOMAIN)
      .set('X-Shopify-Webhook-Id', `wh_${crypto.randomUUID()}`)
      .set('X-Shopify-Hmac-Sha256', signPipelineWebhook(rawBody))
      .send(rawBody);
    expect(res.status).toBe(200);
    const processed = shopifyWebhookService.processEvent(res.body.webhookEventId);
    expect(processed.status).toBe('processed');

    // +30% via webhook (1000 -> 1300) must produce a margin_defense finding
    // pinned to a shopify_webhook ledger row.
    const opps = opportunitiesFor(db, orgId);
    const widgetOpp = opps.find((o) => o.category === 'margin_defense' && o.title.includes('Webhook Widget'));
    expect(widgetOpp).toBeTruthy();
    expect(widgetOpp.evidence_json).toContain('1300');
    expect(widgetOpp.evidence_json).toContain('shopify_webhook');
    expect(widgetOpp.affected_entities_json).toContain(widget.id);
  });
});
