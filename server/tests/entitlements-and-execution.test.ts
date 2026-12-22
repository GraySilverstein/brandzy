import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { entitlementService } from '../src/services/entitlements.service.js';
import { governedExecutionService } from '../src/engine/governed-execution.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { verifyTestPayment, grantConsent } from './helpers/paid-access.js';

/**
 * Payment/consent gating and governed execution honesty.
 *
 * The invariants under test:
 *  - no operational processing before a backend-verified payment;
 *  - payment alone does not imply consent;
 *  - an action is never marked verified without a real executor and read-back;
 *  - a rejection is recorded as a decision, not as an anonymous failure.
 */
describe('Operational Gate & Governed Execution Honesty', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let userId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app).post('/api/auth/register').send({
      email: `gate_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Gate Operator',
      organizationName: 'Gate Test Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });

    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;
    userId = res.body.user.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('reports an unpaid organization honestly instead of provisioning a free active plan', async () => {
    const res = await request(app)
      .get('/api/monetization/subscription')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    // Plan shape is still presented for pricing, but it is explicitly unpaid.
    expect(res.body.plan_id).toBe('starter');
    expect(res.body.is_paid).toBe(false);
    expect(res.body.payment_verified).toBe(false);
    expect(res.body.operational_gate.allowed).toBe(false);

    // No subscription row was created as a side effect of reading.
    const rows = getDatabase()
      .prepare('SELECT COUNT(*) AS c FROM subscriptions WHERE organization_id = ?')
      .get(orgId) as {c: number};
    expect(rows.c).toBe(0);
  });

  it('blocks business-specific intelligence before payment', async () => {
    const res = await request(app)
      .post('/api/intelligence/run')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({userPrompt: 'Draft a growth plan'});

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_REQUIRED');
    expect(res.body.error.details.feature).toBe('intelligence_run');
  });

  it('still blocks intelligence when payment exists but consent does not', async () => {
    await verifyTestPayment(app, token, orgId);

    const res = await request(app)
      .post('/api/intelligence/run')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({userPrompt: 'Draft a growth plan'});

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect(res.body.error.details.blockers[0].details.missingPurposes).toEqual(
      expect.arrayContaining(['ai_strategy_generation', 'marketing_planning'])
    );
  });

  it('withdrawing consent re-blocks the feature that depended on it', async () => {
    await grantConsent(app, token, orgId, ['ai_strategy_generation', 'marketing_planning']);

    expect(entitlementService.evaluate(orgId, 'intelligence_run').allowed).toBe(true);

    const withdraw = await request(app)
      .post('/api/privacy/consent/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({purpose: 'ai_strategy_generation'});

    expect(withdraw.status).toBe(200);

    const gate = entitlementService.evaluate(orgId, 'intelligence_run');
    expect(gate.allowed).toBe(false);
    expect(gate.blockers.some((b) => b.code === 'CONSENT_REQUIRED')).toBe(true);

    // Restore for the remaining tests in this file.
    await grantConsent(app, token, orgId, ['ai_strategy_generation']);
  });

  it('refuses to execute an action type with no registered executor instead of simulating success', async () => {
    const db = getDatabase();
    const opportunityId = `opp_${Date.now()}`;

    db.prepare(
      `INSERT INTO opportunities
         (id, organization_id, category, title, description, reasoning, status)
       VALUES (?, ?, 'creative_coverage', 'Test opportunity', 'desc', 'because', 'discovered')`
    ).run(opportunityId, orgId);

    const action = governedExecutionService.proposeAction({
      organizationId: orgId,
      opportunityId,
      actionType: 'totally_unregistered_action',
      targetResource: 'somewhere/external',
      payload: {x: 1},
    });

    // Validation refuses it: there is no handler, so nothing could be verified.
    expect(() => governedExecutionService.validateAction(orgId, action.id)).toThrowError(
      /No execution handler is registered/
    );

    // Even if forced into the authorized state, execution fails closed.
    db.prepare(
      `UPDATE opportunity_actions SET status = 'authorized' WHERE id = ?`
    ).run(action.id);

    await expect(
      governedExecutionService.executeAndVerifyAction(orgId, action.id)
    ).rejects.toThrowError(/No execution handler is registered/);

    const after = governedExecutionService.getActionById(orgId, action.id)!;
    expect(after.status).toBe('authorized');
    expect(after.verifiedAt).toBeFalsy();
    expect(after.verificationResult).toBeFalsy();
  });

  it('records a rejection as an explicit decision rather than an anonymous failure', async () => {
    const db = getDatabase();
    const opportunityId = `opp_rej_${Date.now()}`;

    db.prepare(
      `INSERT INTO opportunities
         (id, organization_id, category, title, description, reasoning, status)
       VALUES (?, ?, 'creative_coverage', 'Rejectable opportunity', 'desc', 'because', 'discovered')`
    ).run(opportunityId, orgId);

    const res = await request(app)
      .post('/api/intelligence/actions/propose')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        opportunityId,
        actionType: 'product.price_update',
        targetResource: 'products/x',
        payload: {productId: 'x', price: 1},
      });

    expect(res.status).toBe(201);

    const rejected = await request(app)
      .post(`/api/intelligence/actions/${res.body.id}/reject`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({reason: 'Not this quarter'});

    expect(rejected.status).toBe(200);
    expect(rejected.body.resolution).toBe('rejected_by_owner');
    expect(rejected.body.errorDetails).toBe('Not this quarter');
  });

  it('verifies a real change by reading it back, and fails when the target is missing', async () => {
    const created = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({title: 'Executor Target', handle: `exec-${Date.now()}`, price: 10, inventoryQuantity: 3});

    expect(created.status).toBe(201);

    const db = getDatabase();
    const opportunityId = `opp_exec_${Date.now()}`;
    db.prepare(
      `INSERT INTO opportunities
         (id, organization_id, category, title, description, reasoning, status)
       VALUES (?, ?, 'margin_defense', 'Executable opportunity', 'desc', 'because', 'discovered')`
    ).run(opportunityId, orgId);

    // Happy path: a real price update verified by read-back.
    const action = governedExecutionService.proposeAction({
      organizationId: orgId,
      opportunityId,
      actionType: 'product.price_update',
      targetResource: `products/${created.body.id}`,
      payload: {productId: created.body.id, price: 12.5},
    });

    governedExecutionService.validateAction(orgId, action.id);
    governedExecutionService.authorizeAction(orgId, action.id, userId);
    const executed = await governedExecutionService.executeAndVerifyAction(orgId, action.id);

    expect(executed.status).toBe('verified');
    expect(executed.verificationMethod).toBe('database_read_back');

    const stored = db
      .prepare('SELECT price FROM products WHERE id = ?')
      .get(created.body.id) as {price: number};
    expect(stored.price).toBeCloseTo(12.5, 3);

    // Failure path: execution errors are recorded, never verified.
    const missing = governedExecutionService.proposeAction({
      organizationId: orgId,
      opportunityId,
      actionType: 'product.price_update',
      targetResource: 'products/does-not-exist',
      payload: {productId: 'does-not-exist', price: 99},
    });

    governedExecutionService.validateAction(orgId, missing.id);
    governedExecutionService.authorizeAction(orgId, missing.id, userId);

    await expect(
      governedExecutionService.executeAndVerifyAction(orgId, missing.id)
    ).rejects.toThrowError(/was not found/);

    const failed = governedExecutionService.getActionById(orgId, missing.id)!;
    expect(failed.status).toBe('failed');
    expect(failed.resolution).toBe('execution_error');
    expect(failed.verifiedAt).toBeFalsy();
  });

  it('records approval decisions distinctly from execution and verification', () => {
    const db = getDatabase();
    db.prepare(`DELETE FROM platform_events WHERE organization_id = ?`).run(orgId);

    telemetryService.recordApproval({organizationId: orgId, actionId: 'act_t1', outcome: 'requested'});
    telemetryService.recordApproval({organizationId: orgId, actionId: 'act_t1', outcome: 'approved'});
    telemetryService.recordEvent({
      organizationId: orgId,
      eventName: 'action.executed',
      subjectType: 'governed_action',
      subjectId: 'act_t1',
      outcome: 'executing',
    });

    const summary = telemetryService.getSummary(orgId);
    expect(summary.approvals.requested).toBe(1);
    expect(summary.approvals.approved).toBe(1);
    expect(summary.approvals.executed).toBe(1);
    // Authorization is not verification.
    expect(summary.approvals.verified).toBe(0);
  });

  it('never puts prompt text, emails, or secrets into telemetry metadata', () => {
    const db = getDatabase();

    telemetryService.recordEvent({
      organizationId: orgId,
      eventName: 'intelligence_run.completed',
      metadata: {
        userPrompt: 'Confidential strategy prompt',
        email: 'owner@example.com',
        accessToken: 'shpat_secret',
        specialistCount: 4,
        note: 'x'.repeat(500),
      },
    });

    const row = db
      .prepare(
        `SELECT metadata_json FROM platform_events
         WHERE organization_id = ? AND event_name = 'intelligence_run.completed'
         ORDER BY occurred_at DESC LIMIT 1`
      )
      .get(orgId) as {metadata_json: string};

    const metadata = JSON.parse(row.metadata_json);
    expect(metadata.userPrompt).toBeUndefined();
    expect(metadata.email).toBeUndefined();
    expect(metadata.accessToken).toBeUndefined();
    expect(metadata.specialistCount).toBe(4);
    expect(String(metadata.note).length).toBeLessThanOrEqual(201);

    expect(row.metadata_json).not.toContain('Confidential strategy prompt');
    expect(row.metadata_json).not.toContain('shpat_secret');
  });

  it('reports AI cost as unavailable rather than estimating it', () => {
    const summary = telemetryService.getSummary(orgId);
    expect(summary.aiCost.available).toBe(false);
    expect(summary.aiCost.estimatedCostMinorUnits).toBeNull();
    expect(summary.aiCost.reason).toContain('unavailable');
  });
});
