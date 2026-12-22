import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { governedExecutionService } from '../src/engine/governed-execution.service.js';
import { shopifyExecutionService } from '../src/services/shopify-execution.service.js';
import { shopifyService } from '../src/services/shopify.service.js';
import { ShopifyApiError } from '../src/adapters/commerce/shopify-admin.client.js';
import { sealSecret } from '../src/lib/secret-box.js';
import { verifyTestPayment, grantConsent } from './helpers/paid-access.js';

/**
 * Stage 7 — live Shopify execution routing (hermetic).
 *
 * The Shopify Admin API client is stubbed at the service seam: these tests
 * prove the routing, idempotency, failure and tenant-isolation logic decide
 * correctly, WITHOUT any real network call or real store write. No test here
 * asserts anything about a real Shopify response — the stub exists only to
 * observe whether (and with what payload) the execution service *attempts*
 * to call Shopify, which is exactly the routing behaviour under test.
 *
 * Invariants under test:
 *  - LIVE_EXECUTION_ENABLED=false (default) => approved Shopify price action
 *    takes the simulated path: no credential resolution, no client created,
 *    no mutation attempted; the local mirror is updated and labelled
 *    `isSimulated: true` (the sprint's "executed" maps to the governed
 *    `verified` status with a live execution record — there is no
 *    `executed` campaign status in the schema).
 *  - LIVE_EXECUTION_ENABLED=true => the approved action fires the Shopify
 *    mutation through the tenant's own credential, is verified by a Shopify
 *    read-back, and the exact request + response land in `audit_logs`.
 *  - A Shopify failure => governed status `failed` /
 *    `resolution='execution_error'` and the exact error in `audit_logs`.
 *  - Retries are idempotent: a completed execution replays from the audit
 *    trail; a price already at target skips the mutation.
 *  - Tenant isolation: an org with no integration cannot resolve another
 *    org's store credential.
 */
describe('Stage 7 execution workflow: Shopify price adjustment routing', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let userId: string;
  let otherOrgId: string;

  const STORE_DOMAIN = 'exec-fixture.myshopify.com';
  const PRODUCT_GID = 'gid://shopify/Product/9001';
  const VARIANT_GID = 'gid://shopify/ProductVariant/7001';

  // The singleton's seams, swapped per-test and restored afterwards.
  const svc: any = shopifyExecutionService;
  const originalIsLive = svc.isLiveEnabled;
  const originalCreateClient = svc.createClient;
  const originalResolve = svc.resolveCredential;

  interface CallLog {
    getVariantPrice: string[];
    updateVariantPrice: Array<{productGid: string; variantGid: string; price: number}>;
  }

  function installStubClient(behaviour: {
    currentPrice: number;
    failUpdate?: Error;
    readBackPrice?: number;
  }) {
    const calls: CallLog = {getVariantPrice: [], updateVariantPrice: []};
    let price = behaviour.currentPrice;
    svc.isLiveEnabled = () => true;
    svc.resolveCredential = (_organizationId: string, _storeDomain?: string) => ({
      token: 'stub-token-never-logged',
      storeDomain: STORE_DOMAIN,
    });
    svc.createClient = () => ({
      getVariantPrice: async (variantId: string) => {
        calls.getVariantPrice.push(variantId);
        return {variantId, productId: PRODUCT_GID, price};
      },
      updateVariantPrice: async (productGid: string, variantGid: string, newPrice: number) => {
        calls.updateVariantPrice.push({productGid, variantGid, price: newPrice});
        if (behaviour.failUpdate) throw behaviour.failUpdate;
        price = behaviour.readBackPrice ?? newPrice;
        return {
          variantId: variantGid,
          productId: productGid,
          price,
          request: {
            query: 'mutation productVariantsBulkUpdate(...)',
            variables: {productId: productGid, variants: [{id: variantGid, price: newPrice.toFixed(2)}]},
          },
          response: {productVariantsBulkUpdate: {productVariants: [{id: variantGid, price: price.toFixed(2)}], userErrors: []}},
        };
      },
    });
    return calls;
  }

  function restoreSeams() {
    svc.isLiveEnabled = originalIsLive;
    svc.createClient = originalCreateClient;
    svc.resolveCredential = originalResolve;
  }

  function createLocalProduct(price: number): string {
    const id = `prod_${crypto.randomUUID()}`;
    getDatabase()
      .prepare(
        `INSERT INTO products
           (id, organization_id, title, handle, price, currency, availability_status, inventory_quantity)
         VALUES (?, ?, 'Exec Widget', ?, ?, 'USD', 'in_stock', 10)`
      )
      .run(id, orgId, `exec-widget-${crypto.randomUUID()}`, price);
    return id;
  }

  function createOpportunity(): string {
    const id = `opp_${crypto.randomUUID()}`;
    getDatabase()
      .prepare(
        `INSERT INTO opportunities
           (id, organization_id, category, title, description, reasoning, status)
         VALUES (?, ?, 'creative_coverage', 'Price test', 'desc', 'because', 'discovered')`
      )
      .run(id, orgId);
    return id;
  }

  function proposeAndAuthorize(payload: Record<string, any>) {
    const action = governedExecutionService.proposeAction({
      organizationId: orgId,
      opportunityId: createOpportunity(),
      actionType: 'shopify.product_variant_price_update',
      targetResource: 'shopify/product_variant/7001',
      payload,
    });
    governedExecutionService.validateAction(orgId, action.id);
    governedExecutionService.authorizeAction(orgId, action.id, userId, 'Approved for Stage 7 test');
    return action.id;
  }

  function auditRows(action: string, entityId?: string): any[] {
    const db = getDatabase();
    return (
      entityId
        ? db.prepare(`SELECT * FROM audit_logs WHERE organization_id = ? AND action = ? AND entity_id = ? ORDER BY created_at DESC`)
        : db.prepare(`SELECT * FROM audit_logs WHERE organization_id = ? AND action = ? ORDER BY created_at DESC`)
    ).all(orgId, action, ...(entityId ? [entityId] : [])) as any[];
  }

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app).post('/api/auth/register').send({
      email: `exec_owner_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Exec Owner',
      organizationName: 'Exec Goods Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;
    userId = res.body.user.id;

    const other = await request(app).post('/api/auth/register').send({
      email: `exec_other_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Exec Other',
      organizationName: 'Other Goods Co',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    otherOrgId = other.body.organization.id;

    await verifyTestPayment(app, token, orgId);
    await grantConsent(app, token, orgId, ['ai_strategy_generation']);
  });

  afterAll(() => {
    restoreSeams();
    cleanupTestDatabase();
  });

  it('simulated mode (default): approved action verifies locally and never resolves a Shopify credential', async () => {
    // No integration row exists for this org, and the default kill-switch is
    // off. Success here proves the simulated path touches neither the
    // credential store nor the network.
    const localProductId = createLocalProduct(100);
    const actionId = proposeAndAuthorize({
      productGid: PRODUCT_GID,
      variantGid: VARIANT_GID,
      newPrice: 79,
      productId: localProductId,
    });

    const result = await governedExecutionService.executeAndVerifyAction(orgId, actionId);

    expect(result.status).toBe('verified');
    expect(result.verificationResult.verified).toBe(true);
    expect(result.verificationResult.method).toBe('database_read_back');
    expect(result.executionRecord.mode).toBe('simulated');
    expect(result.executionRecord.isSimulated).toBe(true);
    expect(result.executionRecord.shopifyMutationSent).toBe(false);

    const product = getDatabase()
      .prepare(`SELECT price FROM products WHERE id = ?`)
      .get(localProductId) as {price: number};
    expect(product.price).toBe(79);

    const simulated = auditRows('shopify.price_adjustment.simulated', VARIANT_GID);
    expect(simulated.length).toBeGreaterThan(0);
    const details = JSON.parse(simulated[0].details_json);
    expect(details.shopifyMutationSent).toBe(false);
    expect(details.intendedPrice).toBe(79);
  });

  it('live mode: approved action fires the Shopify mutation, verifies by read-back, and audit-logs the exact payload', async () => {
    const localProductId = createLocalProduct(100);
    const calls = installStubClient({currentPrice: 100});
    const actionId = proposeAndAuthorize({
      productGid: PRODUCT_GID,
      variantGid: VARIANT_GID,
      newPrice: 64,
      productId: localProductId,
    });

    const result = await governedExecutionService.executeAndVerifyAction(orgId, actionId);
    restoreSeams();

    expect(result.status).toBe('verified');
    expect(result.verificationResult.verified).toBe(true);
    expect(result.verificationResult.method).toBe('shopify_read_back');
    expect(result.executionRecord.mode).toBe('live');
    expect(result.executionRecord.isSimulated).toBe(false);
    expect(result.executionRecord.shopifyMutationSent).toBe(true);
    expect(result.executionRecord.storeDomain).toBe(STORE_DOMAIN);
    expect(result.executionRecord.appliedPrice).toBe(64);

    // The client was called with exactly the approved payload, once.
    expect(calls.updateVariantPrice).toEqual([
      {productGid: PRODUCT_GID, variantGid: VARIANT_GID, price: 64},
    ]);
    // Read-back happened: once before, once after the mutation.
    expect(calls.getVariantPrice).toEqual([VARIANT_GID, VARIANT_GID]);

    // Local mirror only moves after Shopify confirmed.
    const product = getDatabase()
      .prepare(`SELECT price FROM products WHERE id = ?`)
      .get(localProductId) as {price: number};
    expect(product.price).toBe(64);

    // The exact request + response are in the audit trail, token-free.
    const executed = auditRows('shopify.price_adjustment.executed', VARIANT_GID);
    expect(executed.length).toBeGreaterThan(0);
    const details = JSON.parse(executed[0].details_json);
    expect(details.mode).toBe('live');
    expect(details.shopifyRequest.variables.variants[0].price).toBe('64.00');
    expect(details.shopifyResponse.productVariantsBulkUpdate.productVariants[0].price).toBe('64.00');
    expect(JSON.stringify(details)).not.toContain('stub-token');
  });

  it('live mode: a Shopify failure marks the action failed/execution_error and writes the exact error to the audit log', async () => {
    const localProductId = createLocalProduct(100);
    const failure = new ShopifyApiError(
      'SHOPIFY_THROTTLED',
      'Shopify throttled the mutation (429).',
      {details: [{message: 'Throttled'}]}
    );
    installStubClient({currentPrice: 100, failUpdate: failure});
    const actionId = proposeAndAuthorize({
      productGid: PRODUCT_GID,
      variantGid: VARIANT_GID,
      newPrice: 50,
      productId: localProductId,
    });

    await expect(
      governedExecutionService.executeAndVerifyAction(orgId, actionId)
    ).rejects.toThrowError(/throttled/);
    restoreSeams();

    const after = governedExecutionService.getActionById(orgId, actionId)!;
    expect(after.status).toBe('failed');
    expect(after.resolution).toBe('execution_error');
    expect(after.errorDetails).toContain('throttled');
    expect(after.verifiedAt).toBeFalsy();

    // Local mirror was NOT updated on failure.
    const product = getDatabase()
      .prepare(`SELECT price FROM products WHERE id = ?`)
      .get(localProductId) as {price: number};
    expect(product.price).toBe(100);

    const failed = auditRows('shopify.price_adjustment.failed', VARIANT_GID);
    expect(failed.length).toBeGreaterThan(0);
    const failedDetails = JSON.parse(failed[0].details_json);
    expect(failedDetails.error.code).toBe('SHOPIFY_THROTTLED');
    expect(failedDetails.error.message).toContain('throttled');

    const governed = auditRows('governed_action.execution_failed', actionId);
    expect(governed.length).toBeGreaterThan(0);
    const governedDetails = JSON.parse(governed[0].details_json);
    expect(governedDetails.error.message).toContain('throttled');
  });

  it('idempotency: a retry under the same key replays the audit record instead of re-sending the mutation', async () => {
    const calls = installStubClient({currentPrice: 100});
    const input = {
      organizationId: orgId,
      productGid: PRODUCT_GID,
      variantGid: VARIANT_GID,
      newPrice: 42,
      idempotencyKey: 'idem-key-stage7-replay',
    };

    const first = await shopifyExecutionService.executePriceAdjustment(input);
    const second = await shopifyExecutionService.executePriceAdjustment(input);
    restoreSeams();

    expect(first.mutationSent).toBe(true);
    expect(second.mutationSent).toBe(false);
    expect(second.idempotentReplay).toBe(true);
    expect(second.appliedPrice).toBe(42);
    expect(calls.updateVariantPrice).toHaveLength(1);
  });

  it('idempotency: a price already at target skips the mutation entirely (safe timeout retry)', async () => {
    const calls = installStubClient({currentPrice: 42});
    const result = await shopifyExecutionService.executePriceAdjustment({
      organizationId: orgId,
      productGid: PRODUCT_GID,
      variantGid: VARIANT_GID,
      newPrice: 42,
      idempotencyKey: 'idem-key-stage7-already-applied',
    });
    restoreSeams();

    expect(result.mutationSent).toBe(false);
    expect(result.alreadyApplied).toBe(true);
    expect(result.appliedPrice).toBe(42);
    expect(calls.updateVariantPrice).toHaveLength(0);
  });

  it('tenant isolation: credential resolution is scoped to the owning org only', () => {
    getDatabase()
      .prepare(
        `INSERT INTO integrations
           (id, organization_id, provider, store_domain, access_token_encrypted,
            scopes_json, status, verification_status, verified_at)
         VALUES (?, ?, 'shopify', ?, ?, '["write_products"]', 'active', 'verified', datetime('now'))`
      )
      .run(`int_${crypto.randomUUID()}`, orgId, STORE_DOMAIN, sealSecret('shpat_fixture_token_stage7'));

    // Owning org resolves its own store.
    const credential = shopifyService.resolveExecutionCredential(orgId);
    expect(credential.storeDomain).toBe(STORE_DOMAIN);
    expect(credential.token).toBe('shpat_fixture_token_stage7');

    // An org with no integration cannot reach this org's credential...
    expect(() => shopifyService.resolveExecutionCredential(otherOrgId)).toThrowError(
      /Shopify integration/
    );
    // ...and cannot name the other org's store domain either.
    expect(() => shopifyService.resolveExecutionCredential(otherOrgId, STORE_DOMAIN)).toThrowError(
      /Shopify integration/
    );
    // An unknown domain for the owning org is refused too.
    expect(() => shopifyService.resolveExecutionCredential(orgId, 'unknown.myshopify.com')).toThrowError(
      /Shopify integration/
    );
  });
});
