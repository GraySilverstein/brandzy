import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';

describe('dashboard service (tenant-isolated aggregation)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let otherOrgId: string;
  let otherToken: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    const res = await request(app).post('/api/auth/register').send({
      email: `dash_${Date.now()}@brandzy.ai`, password: 'Password123!', fullName: 'Dash Owner', organizationName: 'Dash Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res.status).toBe(201);
    token = res.body.token; orgId = res.body.organization.id;
    const res2 = await request(app).post('/api/auth/register').send({
      email: `dash2_${Date.now()}@brandzy.ai`, password: 'Password123!', fullName: 'Dash Two', organizationName: 'Dash Org Two',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res2.status).toBe(201);
    otherToken = res2.body.token; otherOrgId = res2.body.organization.id;
  });

  afterAll(() => { cleanupTestDatabase(); });

  const auth = (req: any) => req.set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);

  it('returns unavailable (not zero) with no telemetry', async () => {
    const res = await auth(request(app).get('/api/dashboard/summary'));
    expect(res.status).toBe(200);
    expect(res.body.marketing.roasAvailable).toBe(false);
    expect(res.body.marketing.roas).toBeNull();
    expect(res.body.marketing.marginAvailable).toBe(false);
    expect(res.body.marketing.margin).toBeNull();
    expect(res.body.dataStates.hasAnalytics).toBe(false);
    expect(res.body.campaigns.total).toBe(0);
    expect(res.body.approvals.pending).toEqual([]);
  });

  it('enforces tenant isolation (no cross-org reads)', async () => {
    const res = await request(app).get('/api/dashboard/summary').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', otherOrgId);
    expect(res.status).toBe(403);
  });

  it('computes ROAS/CPA/AOV only with real inputs and keeps revenue series honest', async () => {
    const db = getDatabase();
    const ins = (n: string, v: number) => db.prepare(`INSERT INTO analytics_observations (id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end) VALUES (?, ?, 'shopify', ?, ?, 'count', '2026-01-01', '2026-01-02')`).run(`obs_${crypto.randomUUID().slice(0, 8)}`, orgId, n, v);
    ins('spend', 100); ins('revenue', 300); ins('conversions', 3); ins('clicks', 30); ins('impressions', 1000);
    const res = await auth(request(app).get('/api/dashboard/summary'));
    expect(res.status).toBe(200);
    expect(res.body.marketing.roas).toBeCloseTo(3.0, 5);
    expect(res.body.marketing.cpaAvailable).toBe(true);
    expect(res.body.marketing.aovAvailable).toBe(true);
    expect(res.body.marketing.marginAvailable).toBe(false);
    const series = await auth(request(app).get('/api/dashboard/revenue-series'));
    expect(series.status).toBe(200);
    expect(series.body.hasData).toBe(true);
    expect(series.body.points.length).toBeGreaterThan(0);
  });
});describe('dashboard API integration (authenticated tenant verification)', () => {
  let app2: Express;
  beforeAll(async () => {
    const env = setupTestEnvironment();
    app2 = env.app;
  });
  afterAll(() => { cleanupTestDatabase(); });

  async function freshOrg(name: string) {
    const res = await request(app2).post('/api/auth/register').send({
      email: name.toLowerCase().replace(/[^a-z0-9]+/g, '') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6) + '@brandzy.ai',
      password: 'Password123!', fullName: 'Dash Tester', organizationName: name,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, orgId: res.body.organization.id as string, userId: res.body.user.id as string };
  }
  function insObs(orgId: string, metric: string, value: number, start: string, end: string) {
    getDatabase().prepare(
      "INSERT INTO analytics_observations (id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end) VALUES (?, ?, 'shopify', ?, ?, 'count', ?, ?)"
    ).run('obs_' + crypto.randomUUID().slice(0, 8), orgId, metric, value, start, end);
  }
  const tget = (token: string, orgId: string, path: string) =>
    request(app2).get(path).set('Authorization', 'Bearer ' + token).set('X-Organization-Id', orgId);

  it('rejects unauthenticated dashboard reads (401, never demo data)', async () => {
    const noAuth = await request(app2).get('/api/dashboard/summary');
    expect(noAuth.status).toBe(401);
    const noAuthSeries = await request(app2).get('/api/dashboard/revenue-series');
    expect(noAuthSeries.status).toBe(401);
  });

  it('rejects missing tenant scope (400) and foreign tenants (403)', async () => {
    const { token, orgId } = await freshOrg('Scope Org');
    const noTenant = await request(app2).get('/api/dashboard/summary').set('Authorization', 'Bearer ' + token);
    expect(noTenant.status).toBe(400);
    const foreign = await request(app2).get('/api/dashboard/summary').set('Authorization', 'Bearer ' + token).set('X-Organization-Id', 'org_does_not_exist');
    expect(foreign.status).toBe(403);
    expect(orgId.length).toBeGreaterThan(0);
  });

  it('buckets revenue by day, week and month with previous-period comparison', async () => {
    const { token, orgId } = await freshOrg('Bucket Org');
    for (let d = 2; d <= 15; d++) {
      const day = '2026-02-' + String(d).padStart(2, '0');
      insObs(orgId, 'revenue', 20, day, day);
    }
    for (let d = 19; d <= 31; d++) {
      const day = '2026-01-' + String(d).padStart(2, '0');
      insObs(orgId, 'revenue', 10, day, day);
    }
    insObs(orgId, 'revenue', 10, '2026-02-01', '2026-02-01');
    const day = await tget(token, orgId, '/api/dashboard/revenue-series?startDate=2026-02-02&endDate=2026-02-16&granularity=day');
    expect(day.status).toBe(200);
    expect(day.body.hasData).toBe(true);
    expect(day.body.points.length).toBe(14);
    expect(day.body.total).toBe(280);
    expect(day.body.prevAvailable).toBe(true);
    expect(day.body.prevTotal).toBe(140);
    const week = await tget(token, orgId, '/api/dashboard/revenue-series?startDate=2026-02-02&endDate=2026-02-16&granularity=week');
    expect(week.status).toBe(200);
    expect(week.body.points.length).toBe(2);
    expect(week.body.points[0].date).toBe('2026-02-02');
    expect(week.body.points.map((x: any) => x.revenue)).toEqual([140, 140]);
    const month = await tget(token, orgId, '/api/dashboard/revenue-series?startDate=2026-02-02&endDate=2026-02-16&granularity=month');
    expect(month.status).toBe(200);
    expect(month.body.points).toEqual([{ date: '2026-02', revenue: 280 }]);
  });

  it('reports no previous period when history is absent (never fabricated)', async () => {
    const { token, orgId } = await freshOrg('Noprev Org');
    insObs(orgId, 'revenue', 50, '2026-05-01', '2026-05-01');
    const res = await tget(token, orgId, '/api/dashboard/revenue-series?startDate=2026-05-01&endDate=2026-05-08&granularity=day');
    expect(res.status).toBe(200);
    expect(res.body.hasData).toBe(true);
    expect(res.body.prevAvailable).toBe(false);
    expect(res.body.prevPoints).toBeNull();
  });

  it('verifies summary metrics against the stored observations', async () => {
    const { token, orgId } = await freshOrg('Sums Org');
    insObs(orgId, 'spend', 200, '2026-06-01', '2026-06-02');
    insObs(orgId, 'revenue', 800, '2026-06-01', '2026-06-02');
    insObs(orgId, 'conversions', 8, '2026-06-01', '2026-06-02');
    insObs(orgId, 'clicks', 400, '2026-06-01', '2026-06-02');
    insObs(orgId, 'impressions', 8000, '2026-06-01', '2026-06-02');
    const res = await tget(token, orgId, '/api/dashboard/summary');
    expect(res.status).toBe(200);
    expect(res.body.marketing.spend).toBe(200);
    expect(res.body.marketing.revenue).toBe(800);
    expect(res.body.marketing.roas).toBeCloseTo(4.0, 5);
    expect(res.body.marketing.cpa).toBeCloseTo(25.0, 5);
    expect(res.body.marketing.aov).toBeCloseTo(100.0, 5);
    expect(res.body.marketing.ctr).toBeCloseTo(5.0, 5);
    expect(res.body.dataStates.observationCount).toBe(5);
    const db = getDatabase();
    const sums = db.prepare('SELECT metric_name, SUM(value) AS t FROM analytics_observations WHERE organization_id = ? GROUP BY metric_name').all(orgId) as Array<{ metric_name: string; t: number }>;
    const map: Record<string, number> = {};
    for (const r of sums) map[r.metric_name] = r.t;
    expect(res.body.marketing.revenue).toBe(map['revenue']);
    expect(res.body.marketing.spend).toBe(map['spend']);
  });

  it('verifies campaign and approval counts against database records', async () => {
    const { token, orgId, userId } = await freshOrg('Counts Org');
    const db = getDatabase();
    const cid = (s: string) => 'cmp_' + s + '_' + crypto.randomUUID().slice(0, 6);
    db.prepare("INSERT INTO campaigns (id, organization_id, name, objective, target_audience, start_date, end_date, lifecycle_status, created_by) VALUES (?, ?, ?, 'obj', 'aud', '2026-01-01', '2026-12-31', ?, ?)").run(cid('a'), orgId, 'Sched One', 'scheduled', userId);
    db.prepare("INSERT INTO campaigns (id, organization_id, name, objective, target_audience, start_date, end_date, lifecycle_status, created_by) VALUES (?, ?, ?, 'obj', 'aud', '2026-01-01', '2026-12-31', ?, ?)").run(cid('b'), orgId, 'Rev One', 'review', userId);
    db.prepare("INSERT INTO campaigns (id, organization_id, name, objective, target_audience, start_date, end_date, lifecycle_status, created_by) VALUES (?, ?, ?, 'obj', 'aud', '2026-01-01', '2026-12-31', ?, ?)").run(cid('c'), orgId, 'Draft One', 'draft', userId);
    const campA = db.prepare('SELECT id FROM campaigns WHERE organization_id = ? AND name = ?').get(orgId, 'Sched One') as { id: string };
    db.prepare("INSERT INTO creative_assets (id, organization_id, campaign_id, asset_type, channel, title, is_approved) VALUES (?, ?, ?, 'ad_copy', 'instagram', 'Pending Ad', 0)").run('ast_' + crypto.randomUUID().slice(0, 8), orgId, campA.id);
    db.prepare("INSERT INTO creative_assets (id, organization_id, campaign_id, asset_type, channel, title, is_approved) VALUES (?, ?, ?, 'caption', 'email', 'Done Ad', 1)").run('ast_' + crypto.randomUUID().slice(0, 8), orgId, campA.id);
    const res = await tget(token, orgId, '/api/dashboard/summary');
    expect(res.status).toBe(200);
    expect(res.body.campaigns.total).toBe(3);
    expect(res.body.campaigns.scheduled).toBe(1);
    expect(res.body.campaigns.inReview).toBe(1);
    expect(res.body.campaigns.drafts).toBe(1);
    expect(res.body.campaigns.pendingApprovals).toBe(1);
    expect(res.body.approvals.pending.length).toBe(1);
    expect(res.body.approvals.pending[0].title).toBe('Pending Ad');
    expect(res.body.approvals.pending[0].campaignName).toBe('Sched One');
  });

  it('reports store connection state honestly and isolates series per tenant', async () => {
    const { token, orgId } = await freshOrg('Store Org');
    const res = await tget(token, orgId, '/api/dashboard/summary');
    expect(res.status).toBe(200);
    expect(res.body.store.state).toBe('not_connected');
    const series = await tget(token, orgId, '/api/dashboard/revenue-series');
    expect(series.body.hasData).toBe(false);
    expect(series.body.emptyReason).toMatch(/No revenue observations/);
  });
});
