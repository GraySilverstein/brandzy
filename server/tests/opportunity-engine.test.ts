import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Shared Opportunity Engine & Controlled Action Lifecycle', () => {
  let app: Express;
  let authToken: string;
  let organizationId: string;
  let testProductId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    // Register test merchant
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        email: `opp_tester_${Date.now()}@aurabotanicals.com`,
        password: 'Password123!',
        fullName: 'Sarah Vance',
        organizationName: 'Aura Test Lab',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    expect(regRes.status).toBe(201);
    authToken = regRes.body.token;
    organizationId = regRes.body.organization.id;

    // Create a product with high inventory (e.g. 50 units) to trigger opportunity engine
    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        title: 'Botanical Ceramide Peptide Mist',
        handle: 'ceramide-peptide-mist',
        description: 'Deep hydration barrier mist.',
        category: 'Facial Mists',
        price: 38.0,
        currency: 'USD',
        inventoryQuantity: 50,
      });

    expect(prodRes.status).toBe(201);
    testProductId = prodRes.body.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should scan organization data and automatically discover cross-functional opportunities', async () => {
    const res = await request(app)
      .post('/api/opportunities/scan')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(res.status).toBe(200);
    expect(res.body.scanned).toBe(true);
    expect(res.body.opportunitiesCount).toBeGreaterThanOrEqual(1);

    // Verify discovered inventory opportunity
    const invOpp = res.body.opportunities.find((o: any) => o.category === 'inventory_visibility');
    expect(invOpp).toBeDefined();
    expect(invOpp.title).toContain('Ceramide Peptide Mist');
    expect(invOpp.priority_score).toBeGreaterThan(0);
    expect(invOpp.requires_human_approval).toBe(true);
  });

  it('should avoid creating duplicate opportunities for the same entity and category', async () => {
    // Run second scan
    const res = await request(app)
      .post('/api/opportunities/scan')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(res.status).toBe(200);
    const oppList = await request(app)
      .get('/api/opportunities')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    const matches = oppList.body.filter(
      (o: any) => o.category === 'inventory_visibility' && o.title.includes('Ceramide Peptide Mist')
    );
    expect(matches.length).toBe(1); // Deduplication works!
  });

  it('should strictly execute the controlled action lifecycle: Propose -> Validate -> Authorize -> Execute -> Verified', async () => {
    const oppList = await request(app)
      .get('/api/opportunities')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    const opp = oppList.body[0];
    expect(opp).toBeDefined();

    // 1. Propose action
    const propRes = await request(app)
      .post(`/api/opportunities/${opp.id}/actions/propose`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        actionType: 'create_campaign_flight',
        targetResource: testProductId,
        payload: { channels: ['instagram', 'email'], budget: 600 },
        rollbackSupported: true,
      });

    expect(propRes.status).toBe(201);
    const actionId = propRes.body.id;
    expect(propRes.body.status).toBe('proposed');

    // 2. Reject execution if unvalidated & unauthorized
    const prematureExec = await request(app)
      .post(`/api/opportunities/actions/${actionId}/execute`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(prematureExec.status).toBe(400); // Deterministic policy block!

    // 3. Validate action
    const valRes = await request(app)
      .post(`/api/opportunities/actions/${actionId}/validate`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(valRes.status).toBe(200);
    expect(valRes.body.status).toBe('validated');

    // 4. Authorize action by human owner
    const authRes = await request(app)
      .post(`/api/opportunities/actions/${actionId}/authorize`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(authRes.status).toBe(200);
    expect(authRes.body.status).toBe('authorized');
    expect(authRes.body.authorized_by).toBeDefined();

    // 5. Execute and verify action
    const execRes = await request(app)
      .post(`/api/opportunities/actions/${actionId}/execute`)
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    expect(execRes.status).toBe(200);
    expect(execRes.body.status).toBe('verified');
    expect(execRes.body.verification_result.verified).toBe(true);

    // Verify parent opportunity transitioned to completed
    const updatedOpp = await request(app)
      .get('/api/opportunities')
      .set('Authorization', `Bearer ${authToken}`)
      .set('X-Organization-Id', organizationId);

    const completed = updatedOpp.body.find((o: any) => o.id === opp.id);
    expect(completed.status).toBe('completed');
  });
});
