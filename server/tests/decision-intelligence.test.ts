import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDb } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { resetRateLimiters } from '../src/middleware/rate-limit.js';
import { DashboardService } from '../src/services/dashboard.service.js';
import { crossInsightService } from '../src/intelligence/insight.service.js';
import { merchantMemoryService } from '../src/memory/merchant-memory.service.js';

/**
 * Decision intelligence consumption (Phases 6, 9): the dashboard surfaces
 * active insights and decisions awaiting follow-up; the decisions API records
 * decisions and measured outcomes per tenant. Empty stays empty.
 */
describe('Decision intelligence: dashboard section and decisions API', () => {
  let app: Express;

  beforeAll(() => {
    expect((config.DATABASE_PATH || '').replace(/\\/g, '/')).toContain('talos.test.db');
    const env = setupTestEnvironment();
    app = env.app;
  });

  beforeEach(() => {
    resetRateLimiters();
    const db = getDb();
    for (const t of [
      'merchant_memory_events', 'merchant_memory', 'analytics_observations', 'campaigns',
      'products', 'commerce_orders', 'provider_orders', 'creative_assets',
      'sessions', 'memberships', 'organizations', 'users',
    ]) {
      try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* ignore ordering */ }
    }
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  async function register(email: string, org: string) {
    const res = await request(app).post('/api/auth/register').send({
      email, password: 'StrongPassword123!', fullName: 'Decision Tester', organizationName: org,
      termsAccepted: true, termsVersion: 'v1.0-2026-10-30',
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, orgId: res.body.organization.id as string };
  }

  it('serves an empty intelligence section on a fresh workspace without inventing items', async () => {
    const { orgId } = await register(`fresh_${Date.now()}@brandzy.ai`, 'Fresh Workspace');
    const summary = await DashboardService.getSummary(orgId);
    expect(summary.intelligence).toBeDefined();
    expect(summary.intelligence.insights).toEqual([]);
    expect(summary.intelligence.pendingDecisions).toEqual([]);
    expect(summary.intelligence.hasItems).toBe(false);
    // Existing honesty semantics are untouched.
    expect(summary.dataStates.hasAnalytics).toBe(false);
    expect(summary.marketing.roasAvailable).toBe(false);
  });

  it('surfaces persisted insights and pending decisions on the dashboard', async () => {
    const { orgId } = await register(`busy_${Date.now()}@brandzy.ai`, 'Busy Workspace');
    const db = getDb();
    const pid = 'prd_dashboard_1';
    db.prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, inventory_quantity, availability_status)
       VALUES (?, ?, 'Quiet Oil', 'quiet-oil', 700, 'INR', 25, 'in_stock')`
    ).run(pid, orgId);
    crossInsightService.persist(orgId, crossInsightService.detect(orgId));
    merchantMemoryService.recordDecision({
      organizationId: orgId, key: 'holiday-pricing',
      decision: 'Hold prices through the festive rush.', expectedOutcome: 'Margin above 50%.',
    });
    const summary = await DashboardService.getSummary(orgId);
    expect(summary.intelligence.hasItems).toBe(true);
    expect(summary.intelligence.insights.length).toBeGreaterThan(0);
    expect(summary.intelligence.insights[0].confidence).toBeGreaterThan(0);
    expect(summary.intelligence.pendingDecisions.map((d: any) => d.key)).toContain('decision:holiday-pricing');
  });

  it('records decisions and outcomes through the API with tenant isolation', async () => {
    const a = await register(`deca_${Date.now()}@brandzy.ai`, 'Decision Org A');
    const b = await register(`decb_${Date.now()}@brandzy.ai`, 'Decision Org B');
    const authA = { Authorization: `Bearer ${a.token}`, 'X-Organization-Id': a.orgId };

    const created = await request(app).post('/api/decisions').set(authA).send({
      key: 'diwali-pricing', decision: 'Hold the ghee price at ₹550 through Diwali.',
      objective: 'Protect margin.', alternatives: ['Cut to ₹499'],
      expectedOutcome: 'Margin stays above 55%.',
    });
    expect(created.status).toBe(201);
    expect(created.body.key).toBe('decision:diwali-pricing');

    const pending = await request(app).get('/api/decisions/pending').set(authA);
    expect(pending.body.pendingFollowUps.map((m: any) => m.key)).toContain('decision:diwali-pricing');

    const outcome = await request(app).post('/api/decisions/diwali-pricing/outcome').set(authA).send({
      actualOutcome: 'Margin held at 57% on 4,100 units.', metExpectation: 'met',
    });
    expect(outcome.status).toBe(201);
    expect(outcome.body.outcome.statement).toContain('57%');
    // The recorded decision row is untouched by the outcome.
    expect(outcome.body.decision.statement).toContain('not yet measured');

    const fetched = await request(app).get('/api/decisions/diwali-pricing').set(authA);
    expect(fetched.body.outcome).not.toBeNull();
    expect(fetched.body.history.length).toBeGreaterThan(0);

    // Tenant B sees nothing of tenant A.
    const authB = { Authorization: `Bearer ${b.token}`, 'X-Organization-Id': b.orgId };
    expect((await request(app).get('/api/decisions').set(authB)).body.decisions).toEqual([]);
    expect((await request(app).get('/api/decisions/diwali-pricing').set(authB)).status).toBe(404);
    expect((await request(app).post('/api/decisions/diwali-pricing/outcome').set(authB).send({
      actualOutcome: 'x', metExpectation: 'met',
    })).status).toBe(400);
  });

  it('exposes insight generation as an explicit action: reads never generate findings', async () => {
    const { token, orgId } = await register(`insgen_${Date.now()}@brandzy.ai`, 'Insight Generation Org');
    const auth = { Authorization: `Bearer ${token}`, 'X-Organization-Id': orgId };

    const before = await request(app).get('/api/intelligence/insights').set(auth);
    expect(before.status).toBe(200);
    expect(before.body.insights).toEqual([]);

    // Refresh on an empty workspace detects nothing and stores nothing.
    const emptyRefresh = await request(app).post('/api/intelligence/insights/refresh').set(auth);
    expect(emptyRefresh.status).toBe(200);
    expect(emptyRefresh.body.detected).toBe(0);
    expect(emptyRefresh.body.persisted).toBe(0);
    expect(emptyRefresh.body.insights).toEqual([]);

    // A stocked product with no campaign is a real, deterministic observation.
    getDb().prepare(
      `INSERT INTO products (id, organization_id, title, handle, price, currency, inventory_quantity, availability_status)
       VALUES (?, ?, 'Quiet Oil', 'quiet-oil-gen', 700, 'INR', 25, 'in_stock')`
    ).run('prd_insight_gen', orgId);
    const seeded = await request(app).post('/api/intelligence/insights/refresh').set(auth);
    expect(seeded.status).toBe(200);
    expect(seeded.body.persisted).toBeGreaterThan(0);
    expect(seeded.body.insights.length).toBeGreaterThan(0);

    // Reading again returns the stored insight without generating a new one.
    const after = await request(app).get('/api/intelligence/insights').set(auth);
    expect(after.body.insights.length).toBe(seeded.body.insights.length);
  });

  it('validates decision input and rejects bad slugs', async () => {
    const { token, orgId } = await register(`decv_${Date.now()}@brandzy.ai`, 'Decision Validation Org');
    const auth = { Authorization: `Bearer ${token}`, 'X-Organization-Id': orgId };
    expect((await request(app).post('/api/decisions').set(auth).send({
      key: 'not a slug!!', decision: 'Do something.',
    })).status).toBe(400);
    expect((await request(app).post('/api/decisions').set(auth).send({ key: 'ok-slug' })).status).toBe(400);
  });
});
