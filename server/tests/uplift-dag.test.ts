import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { establishPaidAccess } from './helpers/paid-access.js';
import { upliftService, UpliftProposalItem } from '../src/services/uplift.service.js';
import type { Express } from 'express';

describe('Brandzy Uplift (Store Audits, Dependency DAG & Rollback)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let auditId: string;
  let proposals: UpliftProposalItem[];

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `uplift_tester_${Date.now()}@brandzy.ai`,
        password: 'Password123!',
        fullName: 'Conversion Lead',
        organizationName: 'Nordic Apparel Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    token = res.body.token;
    orgId = res.body.organization.id;

    // Storefront audits process this business's own site: gate them properly.
    await establishPaidAccess(app, token, orgId, ['marketing_planning']);
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should run store audit and generate structured proposals with dependency chain', async () => {
    const res = await request(app)
      .post('/api/uplift/audits')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ storeUrl: 'https://nordic-apparel.com' });

    expect(res.status).toBe(201);
    expect(res.body.storeUrl).toBe('https://nordic-apparel.com');
    expect(res.body.overallScore).toBeGreaterThan(0);
    expect(res.body.findings.length).toBeGreaterThan(0);
    expect(res.body.proposals.length).toBe(3);

    auditId = res.body.id;
    proposals = res.body.proposals;
  });

  it('should topologically sort proposals according to prerequisite constraints', () => {
    const sortedOrder = upliftService.resolveExecutionOrder(proposals);

    expect(sortedOrder.length).toBe(3);

    // Finding items
    const p1 = proposals.find((p) => p.prerequisiteIds.length === 0)!;
    const p2 = proposals.find((p) => p.prerequisiteIds.includes(p1.id))!;
    const p3 = proposals.find((p) => p.prerequisiteIds.includes(p2.id))!;

    // Verification of Kahn's topological sort result
    expect(sortedOrder.indexOf(p1.id)).toBeLessThan(sortedOrder.indexOf(p2.id));
    expect(sortedOrder.indexOf(p2.id)).toBeLessThan(sortedOrder.indexOf(p3.id));
  });

  it('should detect circular dependencies and throw error', () => {
    const circularProposals: UpliftProposalItem[] = [
      {
        id: 'node_A',
        auditId: 'dummy',
        changeType: 'schema_markup',
        targetResource: 'res_A',
        title: 'Node A',
        reasoning: '',
        beforeState: '',
        afterState: '',
        prerequisiteIds: ['node_B'], // A depends on B
        status: 'proposed',
        rollbackSupported: true,
        createdAt: '',
      },
      {
        id: 'node_B',
        auditId: 'dummy',
        changeType: 'schema_markup',
        targetResource: 'res_B',
        title: 'Node B',
        reasoning: '',
        beforeState: '',
        afterState: '',
        prerequisiteIds: ['node_A'], // B depends on A (Circular cycle!)
        status: 'proposed',
        rollbackSupported: true,
        createdAt: '',
      },
    ];

    expect(() => upliftService.resolveExecutionOrder(circularProposals)).toThrow(
      'Invalid proposal dependency graph: Circular dependency'
    );
  });

  it('should reject applying a proposal when its prerequisites are unexecuted', async () => {
    const p1 = proposals.find((p) => p.prerequisiteIds.length === 0)!;
    const p2 = proposals.find((p) => p.prerequisiteIds.includes(p1.id))!;

    // Try applying p2 before p1 is executed
    const res = await request(app)
      .post(`/api/uplift/proposals/${p2.id}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Prerequisite proposals must be executed first');
  });

  it('should apply proposals in valid prerequisite sequence', async () => {
    const p1 = proposals.find((p) => p.prerequisiteIds.length === 0)!;
    const p2 = proposals.find((p) => p.prerequisiteIds.includes(p1.id))!;

    // 1. Apply p1 (prerequisites satisfied: none)
    const res1 = await request(app)
      .post(`/api/uplift/proposals/${p1.id}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res1.status).toBe(200);
    expect(res1.body.proposal.status).toBe('executed');

    // 2. Now apply p2 (p1 is executed, so prerequisite satisfied)
    const res2 = await request(app)
      .post(`/api/uplift/proposals/${p2.id}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res2.status).toBe(200);
    expect(res2.body.proposal.status).toBe('executed');
  });

  it('should rollback an executed proposal and restore prior state', async () => {
    const p1 = proposals.find((p) => p.prerequisiteIds.length === 0)!;

    const res = await request(app)
      .post(`/api/uplift/proposals/${p1.id}/rollback`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body.proposal.status).toBe('rolled_back');
    expect(res.body.proposal.afterState).toBe(p1.beforeState);
  });
});
