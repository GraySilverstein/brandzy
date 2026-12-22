import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import {
  requestScan,
  runScheduledScan,
  scanHistory,
  SCAN_JOB_TYPE,
} from '../src/intelligence/reasoning/scan-scheduler.service.js';
import { merchantMemoryService } from '../src/memory/merchant-memory.service.js';
import { establishPaidAccess } from './helpers/paid-access.js';
import { CURRENT, PREVIOUS, createLabTenant, seedOrders } from './helpers/reasoning-lab.js';

let app: any;

async function register(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Works`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
  };
}

function toJob(row: any) {
  return {
    id: row.id,
    organization_id: row.organization_id,
    type: row.type,
    payload: JSON.parse(row.payload_json || '{}'),
    status: 'processing',
    attempts: 1,
    max_attempts: 3,
    next_run_at: row.next_run_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

describe('Scheduled business scans', () => {
  beforeAll(() => {
    ({ app } = setupTestEnvironment());
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('dedupes concurrent scan requests instead of double-enqueueing', async () => {
    const a = await register('ScanDedupe');
    const first = requestScan({ organizationId: a.organizationId, actorUserId: a.userId });
    expect(first.deduped).toBe(false);
    const second = requestScan({ organizationId: a.organizationId, actorUserId: a.userId });
    expect(second.deduped).toBe(true);
    expect(second.jobId).toBe(first.jobId);
  });

  it('skips the scan when the gate fails at execution time, and records why', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'scanblocked');
    seedOrders(db, t.organizationId, { window: PREVIOUS, count: 40, price: 30 });
    seedOrders(db, t.organizationId, { window: CURRENT, count: 20, price: 30 });

    const receipt = requestScan({ organizationId: t.organizationId, actorUserId: t.userId });
    const row = db
      .prepare(`SELECT * FROM background_jobs WHERE id = ?`)
      .get(receipt.jobId) as any;
    const result = await runScheduledScan(toJob(row) as never);

    expect(result.status).toBe('skipped');
    // Nothing was persisted as business understanding — a skipped scan learns nothing.
    expect(
      merchantMemoryService
        .list(t.organizationId, { kinds: ['historical_observation'], limit: 500 })
        .filter((m) => m.key.startsWith('situation:x:'))
    ).toHaveLength(0);
    const history = scanHistory(t.organizationId);
    expect(history.runs.some((r) => r.statement.includes('skipped'))).toBe(true);
  });

  it('runs the deterministic pipeline for a permitted org, persists, and chains the next scan', async () => {
    const a = await register('ScanSuccess');
    await establishPaidAccess(app, a.token, a.organizationId, [
      'ai_strategy_generation',
      'marketing_planning',
    ]);
    const db = getDatabase();
    seedOrders(db, a.organizationId, { window: PREVIOUS, count: 60, price: 25 });
    seedOrders(db, a.organizationId, { window: CURRENT, count: 30, price: 25 });

    const receipt = requestScan({
      organizationId: a.organizationId,
      actorUserId: a.userId,
      intervalHours: 24,
    });
    const row = db.prepare(`SELECT * FROM background_jobs WHERE id = ?`).get(receipt.jobId) as any;
    const result = await runScheduledScan(toJob(row) as never);

    expect(result.status).toBe('completed');
    expect(
      merchantMemoryService
        .list(a.organizationId, { kinds: ['historical_observation'], limit: 500 })
        .filter((m) => m.key.startsWith('situation:x:')).length
    ).toBeGreaterThan(0);
    // Recurrence chained exactly once, scheduled in the future.
    const chained = db
      .prepare(
        `SELECT * FROM background_jobs WHERE organization_id = ? AND type = ? AND id != ?`
      )
      .all(a.organizationId, SCAN_JOB_TYPE, receipt.jobId) as any[];
    expect(chained).toHaveLength(1);
    expect(Date.parse(chained[0].next_run_at) > Date.now()).toBe(true);
  });

  it('keeps scan history tenant-isolated', async () => {
    const a = await register('ScanIsoA');
    const b = await register('ScanIsoB');
    requestScan({ organizationId: a.organizationId, actorUserId: a.userId });
    expect(scanHistory(b.organizationId).jobs).toHaveLength(0);
    expect(scanHistory(b.organizationId).runs).toHaveLength(0);
    expect(scanHistory(a.organizationId).jobs.length).toBeGreaterThan(0);
  });

  it('exposes scan request/history over HTTP with role and tenant gating', async () => {
    const a = await register('ScanApiA');
    const b = await register('ScanApiB');

    const ok = await request(app)
      .post('/api/intelligence/scans')
      .set('Authorization', `Bearer ${a.token}`)
      .set('X-Organization-Id', a.organizationId)
      .send({});
    expect([200, 202]).toContain(ok.status);
    expect(ok.body.jobId).toBeDefined();

    const foreign = await request(app)
      .post('/api/intelligence/scans')
      .set('Authorization', `Bearer ${a.token}`)
      .set('X-Organization-Id', b.organizationId)
      .send({});
    expect(foreign.status).toBe(403);

    const history = await request(app)
      .get('/api/intelligence/scans')
      .set('Authorization', `Bearer ${a.token}`)
      .set('X-Organization-Id', a.organizationId);
    expect(history.status).toBe(200);
    expect(history.body.jobs.length).toBeGreaterThan(0);
  });
});
