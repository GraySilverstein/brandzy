import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';

/**
 * Stage 18 — approval RBAC.
 *
 * Stage 17's drill drove the full approval chain (validate -> authorize ->
 * execute -> rollback) as a `viewer` and changed a price to 1. Approval is a
 * consequential decision, so only owner/admin may take it; a viewer or a
 * marketer can propose but must be refused with 403.
 *
 * Each refusal is asserted twice: the HTTP status AND the database state, so a
 * future regression that returns 403 while still applying the change cannot
 * pass.
 */
describe('Governed action approval RBAC', () => {
  let app: any;
  let orgId: string;
  let ownerToken: string;
  let viewerToken: string;
  let viewerId: string;
  let actionId: string;
  let productId: string;

  const db = () => getDatabase();

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const owner = await request(app)
      .post('/api/auth/register')
      .send({
        email: `rbac_owner_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'RBAC Owner',
        organizationName: 'RBAC Test Co.',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30',
      });
    expect(owner.status).toBe(201);
    orgId = owner.body.organization.id;
    ownerToken = owner.body.token;

    // A second real account. Registration is the only public user-create path;
    // the membership below is the row an owner's invite would have created.
    const viewer = await request(app)
      .post('/api/auth/register')
      .send({
        email: `rbac_viewer_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'RBAC Viewer',
        organizationName: 'Viewer Own Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30',
      });
    expect(viewer.status).toBe(201);
    viewerToken = viewer.body.token;
    viewerId = viewer.body.user.id;

    db()
      .prepare('INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), orgId, viewerId, 'viewer', 'active');

    const product = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({
        title: 'RBAC Probe Product',
        handle: `rbac-probe-${Date.now()}`,
        price: 500,
        currency: 'INR',
        availabilityStatus: 'in_stock',
        inventoryQuantity: 60,
      });
    expect(product.status).toBe(201);
    productId = product.body.id;

    const scan = await request(app)
      .post('/api/opportunities/scan')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(scan.status).toBe(200);
    expect(scan.body.opportunitiesCount).toBeGreaterThan(0);

    const propose = await request(app)
      .post('/api/intelligence/actions/propose')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({
        opportunityId: scan.body.opportunities[0].id,
        actionType: 'product.price_update',
        targetResource: `product:${productId}`,
        payload: { productId, price: 100 },
        rollbackSupported: true,
      });
    expect(propose.status).toBe(201);
    actionId = propose.body.id;

    const validate = await request(app)
      .post(`/api/intelligence/actions/${actionId}/validate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(validate.status).toBe(200);
    expect(validate.body.status).toBe('awaiting_approval');
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  const state = () =>
    db()
      .prepare('SELECT status, authorized_by, resolution FROM opportunity_actions WHERE id = ?')
      .get(actionId) as { status: string; authorized_by: string | null; resolution: string | null };

  it('refuses a viewer approving on the governed route and leaves the action unapproved', async () => {
    const res = await request(app)
      .post(`/api/intelligence/actions/${actionId}/authorize`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');

    const row = state();
    expect(row.status).toBe('awaiting_approval');
    expect(row.authorized_by).toBeNull();
  });

  it('refuses a viewer approving on the legacy opportunity route', async () => {
    const res = await request(app)
      .post(`/api/opportunities/actions/${actionId}/authorize`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    expect(state().status).toBe('awaiting_approval');
  });

  it('lets the owner approve, then refuses a viewer executing', async () => {
    const authorize = await request(app)
      .post(`/api/intelligence/actions/${actionId}/authorize`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(authorize.status).toBe(200);
    expect(authorize.body.status).toBe('authorized');

    const viewerExecute = await request(app)
      .post(`/api/intelligence/actions/${actionId}/execute`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', orgId);
    expect(viewerExecute.status).toBe(403);
    expect(viewerExecute.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');

    // The price must still be the untouched original.
    const product = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(product.price).toBeCloseTo(500, 3);
  });

  it('executes for the owner, then refuses a viewer rolling it back', async () => {
    const execute = await request(app)
      .post(`/api/intelligence/actions/${actionId}/execute`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(execute.status).toBe(200);
    expect(execute.body.status).toBe('verified');

    const afterExecute = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(afterExecute.price).toBeCloseTo(100, 3);

    const viewerRollback = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Organization-Id', orgId);
    expect(viewerRollback.status).toBe(403);
    expect(viewerRollback.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');

    expect(state().status).toBe('verified');
    const unchanged = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(unchanged.price).toBeCloseTo(100, 3);
  });

  it('lets the owner roll back, and genuinely restores the prior price', async () => {
    const res = await request(app)
      .post(`/api/intelligence/actions/${actionId}/rollback`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('rolled_back');

    const product = db().prepare('SELECT price FROM products WHERE id = ?').get(productId) as { price: number };
    expect(product.price).toBeCloseTo(500, 3);
  });
});
