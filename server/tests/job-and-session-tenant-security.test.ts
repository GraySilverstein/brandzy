import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { QueueService } from '../src/services/queue.service.js';

/**
 * Background-job tenant boundaries and session revocation.
 *
 * Jobs are the classic place a tenant boundary is lost: a worker runs without a
 * request, so any tenant identity it uses must come from the trusted job row and
 * every resource id in the payload must be re-checked against that tenant. These
 * tests pin both halves — that a payload cannot override the stored tenant, and
 * that no tenant can read, retry or inspect another tenant's job.
 */

let app: any;

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function register(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Trading`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
    email: res.body.user.email as string,
  };
}

describe('Background jobs: tenant trust boundary', () => {
  let orgA: Awaited<ReturnType<typeof register>>;
  let orgB: Awaited<ReturnType<typeof register>>;
  let jobId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    orgA = await register('JobsAlpha');
    orgB = await register('JobsBeta');

    jobId = QueueService.enqueue(orgA.organizationId, 'shopify_sync', {
      storeDomain: 'alpha.myshopify.com',
      // A caller-supplied tenant id in the payload must never win over the
      // column the queue owns.
      organizationId: orgB.organizationId,
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('stores the tenant from the producer argument, not the payload', () => {
    const row = getDatabase()
      .prepare('SELECT organization_id, payload_json FROM background_jobs WHERE id = ?')
      .get(jobId) as { organization_id: string; payload_json: string };

    expect(row.organization_id).toBe(orgA.organizationId);

    const payload = JSON.parse(row.payload_json);
    // The conflicting value is preserved as inert data — proving it was not
    // simply rewritten, and that nothing downstream treats it as authoritative.
    expect(payload.organizationId).toBe(orgB.organizationId);
  });

  it('hands a worker the stored tenant context when it claims the job', () => {
    const claimed: any[] = [];
    for (let i = 0; i < 10; i += 1) {
      const job = QueueService.claimNextJob('worker-test');
      if (!job) break;
      claimed.push(job);
      if (job.id === jobId) {
        expect(job.organization_id).toBe(orgA.organizationId);
        return;
      }
      QueueService.completeJob(job.id, { skipped: true });
    }
    throw new Error('the seeded job was never claimed');
  });

  it('does not let another tenant read the job by id', async () => {
    const res = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);

    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('alphashop');
    expect(JSON.stringify(res.body)).not.toContain('alpha.myshopify.com');
  });

  it('does not let another tenant retry the job', async () => {
    const before = getDatabase()
      .prepare('SELECT status, attempts FROM background_jobs WHERE id = ?')
      .get(jobId) as { status: string; attempts: number };

    const res = await request(app)
      .post(`/api/jobs/${jobId}/retry`)
      .set(bearer(orgB.token))
      .set('X-Organization-Id', orgB.organizationId);

    expect(res.status).toBe(404);

    const after = getDatabase()
      .prepare('SELECT status, attempts FROM background_jobs WHERE id = ?')
      .get(jobId) as { status: string; attempts: number };
    expect(after).toEqual(before);
  });

  it('refuses to retry a job that is still active', async () => {
    const queuedId = QueueService.enqueue(orgA.organizationId, 'shopify_sync', {
      storeDomain: 'alpha2.myshopify.com',
    });

    const res = await request(app)
      .post(`/api/jobs/${queuedId}/retry`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);

    // The seeded job above was claimed by the worker test, but this one is
    // untouched, so a retry must be refused rather than duplicating work.
    expect([409]).toContain(res.status);
    expect(res.body.error.code).toBe('JOB_ALREADY_ACTIVE');
  });

  it('lets the owning tenant read its own job', async () => {
    const res = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set(bearer(orgA.token))
      .set('X-Organization-Id', orgA.organizationId);

    expect(res.status).toBe(200);
    expect(res.body.job.id).toBe(jobId);
  });
});

describe('Sessions: revocation and expiry end access', () => {
  let user: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    user = await register('SessionCheck');
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('accepts a live session', async () => {
    const res = await request(app)
      .get('/api/jobs')
      .set(bearer(user.token))
      .set('X-Organization-Id', user.organizationId);
    expect(res.status).toBe(200);
  });

  it('rejects the token once the session row is deleted', async () => {
    getDatabase().prepare('DELETE FROM sessions WHERE user_id = ?').run(user.userId);

    const res = await request(app)
      .get('/api/jobs')
      .set(bearer(user.token))
      .set('X-Organization-Id', user.organizationId);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
  });

  it('rejects an expired session even though the JWT is still valid', async () => {
    // Re-login to get a fresh session row, then expire it behind the client's
    // back: the token itself remains cryptographically valid.
    const refreshed = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'Password123!' });
    expect([200, 201]).toContain(refreshed.status);

    const token = refreshed.body.token as string;
    expect(token).toBeTruthy();

    getDatabase()
      .prepare("UPDATE sessions SET expires_at = datetime('now', '-1 hour') WHERE user_id = ?")
      .run(user.userId);

    const res = await request(app)
      .get('/api/jobs')
      .set(bearer(token))
      .set('X-Organization-Id', user.organizationId);

    expect(res.status).toBe(401);
  });
});
