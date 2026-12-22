import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { masterIntelligenceEngine } from '../src/engine/master-intelligence-engine.js';

/**
 * Stage 18 — rollback integrity.
 *
 * Stage 17's drill showed `rollbackAction` flipping status to 'rolled_back'
 * and writing a success audit row without reversing anything: the price stayed
 * at the value the action applied. These tests pin the repaired contract:
 *
 *  - a successful rollback restores the recorded prior state and proves it by
 *    read-back;
 *  - a rollback that cannot be performed (no handler, provider failure,
 *    unverifiable read-back, live execution with the kill-switch off) returns
 *    a failure, leaves the truthful status ('verified'), sets an explicit
 *    resolution, and audits `governed_action.rollback_failed`.
 */
describe('Rollback integrity', () => {
  let app: any;
  let orgId: string;
  let token: string;
  let opportunityId: string;
  let productId: string;

  const db = () => getDatabase();

  // Scoped to the entity: an earlier test in this file legitimately produces a
  // `governed_action.rolled_back` row, which must not satisfy this test's
  // "no success was recorded" assertion.
  const audit = (action: string, entityId: string) =>
    db()
      .prepare(
        `SELECT details_json FROM audit_logs
         WHERE organization_id = ? AND action = ? AND entity_id = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(orgId, action, entityId) as { details_json: string } | undefined;

  const actionRow = (id: string) =>
    db()
      .prepare('SELECT status, resolution, error_details FROM opportunity_actions WHERE id = ?')
      .get(id) as { status: string; resolution: string | null; error_details: string | null };

  async function proposeValidateAuthorizeExecute(actionType: string, payload: Record<string, unknown>) {
    const propose = await request(app)
      .post('/api/intelligence/actions/propose')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        opportunityId,
        actionType,
        targetResource: `probe:${actionType}`,
        payload,
        rollbackSupported: true,
      });
    expect(propose.status).toBe(201);
    const id = propose.body.id;

    const validate = await request(app)
      .post(`/api/intelligence/actions/${id}/validate`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(validate.status).toBe(200);

    const authorize = await request(app)
      .post(`/api/intelligence/actions/${id}/authorize`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(authorize.status).toBe(200);

    const execute = await request(app)
      .post(`/api/intelligence/actions/${id}/execute`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(execute.status).toBe(200);
    expect(execute.body.status).toBe('verified');

    return id as string;
  }

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const reg = await request(app).post('/api/auth/register').send({
      email: `rollback_${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'Rollback Operator',
      organizationName: 'Rollback Test Co.',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    expect(reg.status).toBe(201);
    orgId = reg.body.organization.id;
    token = reg.body.token;

    const product = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        title: 'Rollback Probe Product',
        handle: `rollback-probe-${Date.now()}`,
        price: 1000,
        currency: 'INR',
        availabilityStatus: 'in_stock',
        inventoryQuantity: 70,
      });
    expect(product.status).toBe(201);
    productId = product.body.id;

    const scan = await request(app)
      .post('/api/opportunities/scan')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(scan.status).toBe(200);
    opportunityId = scan.body.opportunities[0].id;
    expect(opportunityId).toBeTruthy();

    const governed = masterIntelligenceEngine.governedExecution;

    // A provider that is down: the compensating write throws.
    governed.registerExecutor('test.rollback_outage', async () => ({
      execution: { operation: 'test.write' },
      verification: { verified: true, method: 'test', observation: 'apply ok' },
    }));
    governed.registerRollbackHandler('test.rollback_outage', async () => {
      throw new Error('Shopify 502 Bad Gateway: the provider refused the revert');
    });

    // A provider that accepts the call but the read-back disagrees.
    governed.registerExecutor('test.rollback_unverified', async () => ({
      execution: { operation: 'test.write' },
      verification: { verified: true, method: 'test', observation: 'apply ok' },
    }));
    governed.registerRollbackHandler('test.rollback_unverified', async () => ({
      rollback: { operation: 'test.write.revert' },
      verification: {
        verified: false,
        method: 'test_read_back',
        observation: 'Read-back still shows the applied value, not the prior value.',
      },
    }));

    // An action type with an executor but no compensating operation.
    governed.registerExecutor('test.rollback_unsupported', async () => ({
      execution: { operation: 'test.write' },
      verification: { verified: true, method: 'test', observation: 'apply ok' },
    }));
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('genuinely reverts an applied price change and audits the verified revert', async () => {
    const actionId = await proposeValidateAuthorizeExecute('product.price_update', {
      productId,
      price: 700,
    });

    const applied = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(applied.price).toBeCloseTo(700, 3);

    const rollback = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(rollback.status).toBe(200);
    expect(rollback.body.status).toBe('rolled_back');

    const restored = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(restored.price).toBeCloseTo(1000, 3);

    const row = actionRow(actionId);
    expect(row.status).toBe('rolled_back');
    expect(row.resolution).toBeNull();

    const logged = audit('governed_action.rolled_back', actionId);
    expect(logged).toBeTruthy();
    const details = JSON.parse(logged!.details_json);
    expect(details.verification.verified).toBe(true);
    expect(details.verification.method).toBe('database_read_back');
    expect(details.rollback.restoredPrice).toBe(1000);
  });

  it('fails closed when the compensating write throws, keeping the action applied', async () => {
    const actionId = await proposeValidateAuthorizeExecute('test.rollback_outage', { value: 1 });

    const res = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('ROLLBACK_FAILED');
    expect(res.body.error.message).toContain('The applied change was left in place.');
    expect(res.body.error.message).toContain('502 Bad Gateway');

    const row = actionRow(actionId);
    expect(row.status).toBe('verified');
    expect(row.resolution).toBe('execution_error');
    expect(row.error_details).toContain('502 Bad Gateway');

    const logged = audit('governed_action.rollback_failed', actionId);
    expect(logged).toBeTruthy();
    const details = JSON.parse(logged!.details_json);
    expect(details.changeStillApplied).toBe(true);
    expect(details.handlerError.message).toContain('502 Bad Gateway');

    // No success row may exist for a rollback that did not happen.
    expect(audit('governed_action.rolled_back', actionId)).toBeUndefined();
  });

  it('fails closed when the post-rollback read-back does not confirm the revert', async () => {
    const actionId = await proposeValidateAuthorizeExecute('test.rollback_unverified', { value: 2 });

    const res = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('ROLLBACK_UNVERIFIED');
    expect(res.body.error.message).toContain('Read-back still shows the applied value');

    const row = actionRow(actionId);
    expect(row.status).toBe('verified');
    expect(row.resolution).toBe('verification_failed');
  });

  it('fails closed when no compensating operation is registered for the action type', async () => {
    const actionId = await proposeValidateAuthorizeExecute('test.rollback_unsupported', { value: 3 });

    const res = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ROLLBACK_HANDLER_UNAVAILABLE');

    const row = actionRow(actionId);
    expect(row.status).toBe('verified');
    expect(row.resolution).toBe('unsupported_action');
  });

  it('refuses to claim a revert of a live Shopify write when the kill-switch is off', async () => {
    // Exactly the state a production rollback would face after an operator
    // disabled live execution: the original write happened on Shopify, but this
    // process can no longer send or verify the reverse mutation.
    const actionId = `act_live_${Date.now()}`;
    db()
      .prepare(
        `INSERT INTO opportunity_actions
           (id, organization_id, opportunity_id, action_type, target_resource, payload_json,
            status, idempotency_key, rollback_supported, execution_record_json,
            verification_result_json, verification_method, authorized_by, authorized_at, executed_at, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, 1, ?, '{}', 'shopify_read_back', NULL, datetime('now'), datetime('now'), datetime('now'))`
      )
      .run(
        actionId,
        orgId,
        opportunityId,
        'shopify.product_variant_price_update',
        'product_variant:gid://shopify/ProductVariant/1',
        JSON.stringify({ variantGid: 'gid://shopify/ProductVariant/1', newPrice: 700 }),
        `idemp_live_${Date.now()}`,
        JSON.stringify({
          operation: 'shopify.product_variant_price_update',
          mode: 'live',
          productGid: 'gid://shopify/Product/1',
          variantGid: 'gid://shopify/ProductVariant/1',
          previousPrice: 1000,
          appliedPrice: 700,
          localProductId: productId,
        })
      );

    // The live execution had mirrored 700 locally; a refused rollback must
    // leave that mirror untouched rather than "restoring" it while Shopify
    // still holds the applied price.
    db().prepare('UPDATE products SET price = 700 WHERE id = ?').run(productId);

    const res = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('ROLLBACK_FAILED');
    expect(res.body.error.message).toContain('LIVE_EXECUTION_ENABLED');

    const row = actionRow(actionId);
    expect(row.status).toBe('verified');
    expect(row.resolution).toBe('execution_error');

    // The local mirror must not be "reverted" while Shopify still holds 700:
    // that would recreate the exact audit/reality divergence being fixed.
    const local = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(local.price).toBeCloseTo(700, 3);
  });
});
