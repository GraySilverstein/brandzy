import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';

/**
 * POST /api/intelligence/commands/prepare (Stage 10) — hermetic.
 *
 * The reasoning provider is replaced by an in-test adapter that returns a
 * fixed intent object, so the route's real work is exercised offline: the
 * intent is validated against the Zod schema, the product is resolved from
 * the tenant's own synced catalogue, and the governed action is left in
 * `awaiting_approval`. No network call and no Shopify mutation happens.
 */

let app: any;
beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function auth(account: { token: string; organizationId: string }) {
  return {
    Authorization: `Bearer ${account.token}`,
    'X-Organization-Id': account.organizationId,
  };
}

const PRODUCT_GID = 'gid://shopify/Product/111';
const VARIANT_GID = 'gid://shopify/ProductVariant/222';

async function seedCatalogue(organizationId: string) {
  const { getDatabase } = await import('../src/db/connection.js');
  const db = getDatabase();
  const productId = `prd_test_snowboard_${organizationId.slice(0, 8)}`;
  db.prepare(
    `INSERT INTO products (id, organization_id, title, handle, description, category, price, currency,
       availability_status, inventory_quantity, image_urls_json, external_provider, external_id)
     VALUES (?, ?, 'The Minimal Snowboard', 'the-minimal-snowboard', '', 'snowboard',
       885.95, 'USD', 'in_stock', 10, '[]', 'shopify', ?)`
  ).run(productId, organizationId, PRODUCT_GID);
  db.prepare(
    `INSERT INTO product_variants (id, organization_id, product_id, external_provider, external_variant_id, sku, title, price, inventory_quantity)
     VALUES (?, ?, ?, 'shopify', ?, 'SNB-1', 'Default', 885.95, 10)`
  ).run(`var_test_snowboard_${organizationId.slice(0, 8)}`, organizationId, productId, VARIANT_GID);
  return productId;
}

/**
 * The command gateway refuses to interpret commands on the deterministic
 * mock provider (it must never guess). The test therefore reports a live
 * provider while the metered call itself is stubbed — no network is used.
 */
async function withReasoningProvider(fn: () => Promise<void>) {
  const { config } = await import('../src/config.js');
  const saved = { provider: (config as any).AI_PROVIDER, model: (config as any).AI_MODEL };
  (config as any).AI_PROVIDER = 'gemini';
  (config as any).AI_MODEL = 'test-model';
  try {
    await fn();
  } finally {
    (config as any).AI_PROVIDER = saved.provider;
    (config as any).AI_MODEL = saved.model;
  }
}

function adapterReturning(intent: Record<string, unknown>) {
  return {
    providerName: 'test-gemini',
    getLastUsage: () => ({ model: 'test-model' }),
    generateStructured: async () => intent,
  } as any;
}

describe('POST /api/intelligence/commands/prepare (voice command → governed action)', () => {
  it('turns a spoken price command into an action awaiting owner approval', async () => {
    const account = await createTierAccount(app, 'Business');
    const productId = await seedCatalogue(account.organizationId);

    const { AIOrchestratorService } = await import('../src/services/ai-orchestrator.service.js');
    const adapter = adapterReturning({
      intent: 'set_product_price',
      productQuery: 'The Minimal Snowboard',
      newPrice: 800,
      confidence: 0.94,
      rationale: 'Operator asked to set the snowboard price to 800.',
    });
    vi.spyOn(AIOrchestratorService, 'meteredCall').mockImplementation(async (input: any) =>
      input.runWith(adapter)
    );

    let res: any;
    await withReasoningProvider(async () => {
      res = await request(app)
        .post('/api/intelligence/commands/prepare')
        .set(auth(account))
        .send({ command: 'Change the price of The Minimal Snowboard to 800' });
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.intentSource).toBe('gemini');
    expect(res.body.product.title).toBe('The Minimal Snowboard');
    expect(res.body.product.currentPrice).toBe(885.95);
    expect(res.body.action.actionType).toBe('shopify.product_variant_price_update');
    expect(res.body.action.status).toBe('awaiting_approval');
    expect(res.body.action.payload).toMatchObject({
      productGid: PRODUCT_GID,
      variantGid: VARIANT_GID,
      newPrice: 800,
      productId,
    });
    // Nothing executed at proposal time.
    expect(res.body.action.executedAt).toBeNull();
  });

  it('refuses a command whose product is not in the tenant catalogue', async () => {
    const account = await createTierAccount(app, 'Business');
    await seedCatalogue(account.organizationId);

    const { AIOrchestratorService } = await import('../src/services/ai-orchestrator.service.js');
    const adapter = adapterReturning({
      intent: 'set_product_price',
      productQuery: 'Invisible Snowboard From Another Store',
      newPrice: 100,
      confidence: 0.9,
      rationale: 'Price change.',
    });
    vi.spyOn(AIOrchestratorService, 'meteredCall').mockImplementation(async (input: any) =>
      input.runWith(adapter)
    );

    let res: any;
    await withReasoningProvider(async () => {
      res = await request(app)
        .post('/api/intelligence/commands/prepare')
        .set(auth(account))
        .send({ command: 'Set the price of the invisible snowboard to 100' });
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PRODUCT_NOT_FOUND');
  });

  it('refuses unsupported and low-confidence intents instead of guessing', async () => {
    const account = await createTierAccount(app, 'Business');
    await seedCatalogue(account.organizationId);

    const { AIOrchestratorService } = await import('../src/services/ai-orchestrator.service.js');
    let adapter = adapterReturning({
      intent: 'unsupported',
      productQuery: null,
      newPrice: null,
      confidence: 0.99,
      rationale: 'Not a price change.',
    });
    const spy = vi
      .spyOn(AIOrchestratorService, 'meteredCall')
      .mockImplementation(async (input: any) => input.runWith(adapter));

    let unsupported: any;
    await withReasoningProvider(async () => {
      unsupported = await request(app)
        .post('/api/intelligence/commands/prepare')
        .set(auth(account))
        .send({ command: 'Write me a poem about snowboards' });
    });
    expect(unsupported.status).toBe(422);
    expect(unsupported.body.error.code).toBe('UNSUPPORTED_COMMAND');

    adapter = adapterReturning({
      intent: 'set_product_price',
      productQuery: 'The Minimal Snowboard',
      newPrice: 800,
      confidence: 0.2,
      rationale: 'Unclear.',
    });
    spy.mockImplementation(async (input: any) => input.runWith(adapter));

    let unsure: any;
    await withReasoningProvider(async () => {
      unsure = await request(app)
        .post('/api/intelligence/commands/prepare')
        .set(auth(account))
        .send({ command: 'Um, maybe the board thing, whatever price' });
    });
    expect(unsure.status).toBe(422);
    expect(unsure.body.error.code).toBe('LOW_CONFIDENCE');
  });
});
