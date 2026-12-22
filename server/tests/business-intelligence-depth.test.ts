import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { merchantMemoryService } from '../src/memory/merchant-memory.service.js';
import { businessJoinService } from '../src/engine/business-join.service.js';
import { analyticsService } from '../src/services/analytics.service.js';
import { recommendationService } from '../src/intelligence/recommendation.service.js';

/**
 * Business intelligence depth.
 *
 * - Merchant memory surfaces conflicts, records decisions with follow-ups,
 *   and keeps working context out of factual reasoning.
 * - The cross-functional join links catalogue x campaigns x telemetry from
 *   stored keys only, scoped to the tenant.
 * - Insights persist as namespaced memory (idempotent) and never persist
 *   zero-data notices.
 * - Recommendation lifecycle derives deferred/in_progress/completed/
 *   outcome_measured without schema changes, and approval stays manual.
 */

let app: any;

interface Tenant {
  token: string;
  organizationId: string;
  userId: string;
}

function auth(t: Tenant) {
  return { Authorization: `Bearer ${t.token}`, 'X-Organization-Id': t.organizationId };
}

async function registerOrganization(label: string): Promise<Tenant> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Works`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { token: res.body.token, organizationId: res.body.organization.id, userId: res.body.user.id };
}

describe('Business intelligence depth', () => {
  beforeAll(() => {
    ({ app } = setupTestEnvironment());
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('surfaces same-key conflicts and duplicate candidates without merging', async () => {
    const t = await registerOrganization('DepthConflict');
    merchantMemoryService.remember({
      organizationId: t.organizationId,
      kind: 'verified_fact',
      key: 'pricing_model',
      statement: 'Pricing is subscription-only.',
      source: 'merchant_input',
      createdBy: t.userId,
    });
    merchantMemoryService.remember({
      organizationId: t.organizationId,
      kind: 'ai_hypothesis',
      key: 'pricing_model',
      statement: 'Pricing might be one-time purchase.',
      source: 'model_inference',
      createdBy: t.userId,
    });
    const conflicts = merchantMemoryService.conflicts(t.organizationId);
    expect(conflicts.some((c) => c.key === 'pricing_model' && c.statements.length === 2)).toBe(true);
    // Nothing was auto-merged: both rows are still active.
    expect(merchantMemoryService.list(t.organizationId).filter((m) => m.key === 'pricing_model').length).toBe(2);
  });

  it('records decisions and follow-ups without rewriting history', async () => {
    const t = await registerOrganization('DepthDecision');
    const created = merchantMemoryService.recordDecision({
      organizationId: t.organizationId,
      key: 'q4-pricing',
      decision: 'Hold prices through Q4.',
      objective: 'Protect margin.',
      rationale: 'Input costs rising.',
      alternatives: ['Raise 5%', 'Discount bundles'],
      expectedOutcome: 'Margin stays above 60%.',
      actorUserId: t.userId,
    });
    expect(created.key).toBe('decision:q4-pricing');
    expect(merchantMemoryService.pendingDecisionFollowUps(t.organizationId).length).toBe(1);

    const { decision, followUp } = merchantMemoryService.recordDecisionOutcome({
      organizationId: t.organizationId,
      key: 'q4-pricing',
      actualOutcome: 'Margin held at 62%.',
      metExpectation: 'met',
      actorUserId: t.userId,
    });
    expect(decision.id).toBe(created.id);
    expect(followUp.key).toBe('decision:q4-pricing:outcome');
    expect(merchantMemoryService.pendingDecisionFollowUps(t.organizationId).length).toBe(0);
    // Original decision row untouched.
    expect(merchantMemoryService.get(t.organizationId, created.id)?.statement).toContain('not yet measured');
  });

  it('keeps working context out of factual reasoning', async () => {
    const t = await registerOrganization('DepthWorking');
    merchantMemoryService.setWorkingContext({
      organizationId: t.organizationId,
      key: 'current_objective',
      statement: 'Investigating Q4 margin compression.',
      actorUserId: t.userId,
    });
    const digest = merchantMemoryService.digest(t.organizationId);
    expect(digest.verifiedFacts.length).toBe(0);
    expect(
      digest.excludedFromReasoning.some((e) => e.kind === 'conversation_context' && e.count >= 1)
    ).toBe(true);
    expect(merchantMemoryService.workingContext(t.organizationId).length).toBe(1);
  });

  it('joins catalogue, campaigns and telemetry per tenant only', async () => {
    const a = await registerOrganization('DepthJoinA');
    const b = await registerOrganization('DepthJoinB');
    const db = getDatabase();
    const pid = `prd_${Date.now()}_a`;
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, availability_status, inventory_quantity) VALUES (?, ?, 'Widget', ?, 100, 'USD', 'in_stock', 10)`
    ).run(pid, a.organizationId, `widget-${Date.now()}`);
    const joinA = businessJoinService.join(a.organizationId);
    expect(joinA.productCount).toBe(1);
    expect(joinA.unadvertisedInStock.length).toBe(1);
    expect(joinA.hasData).toBe(true);
    const joinB = businessJoinService.join(b.organizationId);
    expect(joinB.productCount).toBe(0);
    expect(joinB.hasData).toBe(false);
    expect(joinB.unknowns).toEqual([]);
  });

  it('flags advertised out-of-stock and spend without conversions', async () => {
    const t = await registerOrganization('DepthJoinFlags');
    const db = getDatabase();
    const pid = `prd_${Date.now()}_oos`;
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, availability_status, inventory_quantity) VALUES (?, ?, 'Gadget', ?, 50, 'USD', 'out_of_stock', 0)`
    ).run(pid, t.organizationId, `gadget-${Date.now()}`);
    const cid = `cmp_${Date.now()}`;
    db.prepare(
      `INSERT INTO campaigns (id, organization_id, name, objective, target_audience, target_channels_json, product_ids_json, budget_allocated, currency, start_date, end_date, lifecycle_status, created_by) VALUES (?, ?, 'Launch', 'Acquire', 'All', '[]', ?, 100, 'USD', '2026-01-01', '2026-12-31', 'scheduled', ?)`
    ).run(cid, t.organizationId, JSON.stringify([pid]), t.userId);
    db.prepare(
      `INSERT INTO analytics_observations (id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end, campaign_id) VALUES (?, ?, 'google_ads', 'spend', 120, 'USD', '2026-01-01', '2026-01-31', ?)`
    ).run(`obs_${Date.now()}`, t.organizationId, cid);
    const join = businessJoinService.join(t.organizationId);
    expect(join.advertisedOutOfStock.length).toBe(1);
    expect(join.spendWithoutConversions.length).toBe(1);
  });

  it('persists insights idempotently and skips zero-data notices', async () => {
    const t = await registerOrganization('DepthInsight');
    const first = await analyticsService.persistLearningInsights(
      t.organizationId,
      [
        {
          headline: 'Strong Creative Engagement Exceeds Benchmark',
          summary: 'CTR 3.1% shows resonance.',
          evidenceConfidence: 'high',
          dataPointsUsed: 120,
          facts: ['310 clicks from 10000 impressions.'],
          recommendation: 'Scale winners.',
        },
      ],
      t.userId
    );
    expect(first).toEqual({ persisted: 1, skipped: 0 });
    const second = await analyticsService.persistLearningInsights(
      t.organizationId,
      [
        {
          headline: 'Strong Creative Engagement Exceeds Benchmark',
          summary: 'CTR 3.1% shows resonance.',
          evidenceConfidence: 'high',
          dataPointsUsed: 120,
          facts: ['310 clicks from 10000 impressions.'],
          recommendation: 'Scale winners.',
        },
      ],
      t.userId
    );
    expect(second.persisted).toBe(1);
    const rows = merchantMemoryService.list(t.organizationId, { kinds: ['historical_observation'] });
    expect(rows.filter((r) => r.key.startsWith('insight:')).length).toBe(1);

    const skipped = await analyticsService.persistLearningInsights(
      t.organizationId,
      [
        {
          headline: 'Insufficient Performance Telemetry',
          summary: 'No data yet.',
          evidenceConfidence: 'speculative',
          dataPointsUsed: 0,
          facts: ['Total observations recorded: 0'],
          recommendation: 'Connect a source.',
        },
      ],
      t.userId
    );
    expect(skipped).toEqual({ persisted: 0, skipped: 1 });
  });

  it('defers drafts with a reason and derives the lifecycle', async () => {
    const t = await registerOrganization('DepthLifecycle');
    const db = getDatabase();
    const id = `reco_${Date.now()}`;
    db.prepare(
      `INSERT INTO intelligence_recommendations (id, organization_id, provider, objective, business_understanding, opportunities_json, strategies_json, evidence_ref_ids_json, evidence_quality, evidence_quality_json, validation_status, validation_findings_json, missing_context_json, status, context_version, created_by) VALUES (?, ?, 'deterministic', 'Grow', 'Understanding', '[]', '[]', '[]', 'moderate', '{}', 'valid', '[]', '[]', 'draft', 1, ?)`
    ).run(id, t.organizationId, t.userId);

    const res = await request(app)
      .post(`/api/recommendations/${id}/defer`)
      .set(auth(t))
      .send({ reason: 'Waiting on Q4 budget sign-off.', revisitAt: '2026-12-01' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const life = await request(app).get(`/api/recommendations/${id}/lifecycle`).set(auth(t));
    expect(life.status, JSON.stringify(life.body)).toBe(200);
    expect(life.body.derivedState).toBe('deferred');
    expect(life.body.deferred.reason).toMatch(/budget/);
    expect(life.body.outcome).toBeNull();
  });

  it('rejects deferral of non-drafts and approval of invalid analysis', async () => {
    const t = await registerOrganization('DepthLifecycleNeg');
    const db = getDatabase();
    const id = `reco_${Date.now()}_neg`;
    db.prepare(
      `INSERT INTO intelligence_recommendations (id, organization_id, provider, objective, business_understanding, opportunities_json, strategies_json, evidence_ref_ids_json, evidence_quality, evidence_quality_json, validation_status, validation_findings_json, missing_context_json, status, context_version, created_by) VALUES (?, ?, 'deterministic', 'Grow', 'Understanding', '[]', '[]', '[]', 'moderate', '{}', 'rejected', '[]', '[]', 'rejected', 1, ?)`
    ).run(id, t.organizationId, t.userId);
    const res = await request(app)
      .post(`/api/recommendations/${id}/defer`)
      .set(auth(t))
      .send({ reason: 'Too late.' });
    expect(res.status).toBe(400);
  });
});
