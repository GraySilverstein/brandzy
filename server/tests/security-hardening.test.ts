import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { QueueService } from '../src/services/queue.service.js';
import type { Express } from 'express';

/**
 * Stage A regression tests: CORS allowlist, security headers, readiness,
 * job inspection authorization, asset URL validation, voice upload gating,
 * and atomic job claiming.
 */
describe('Security hardening (Stage A)', () => {
  let app: Express;
  let ownerToken: string;
  let orgId: string;
  let ownerUserId: string;
  let memberToken: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const ts = Date.now();
    const reg = await request(app).post('/api/auth/register').send({
      email: `sec_owner_${ts}@example.com`,
      password: 'SecurePassword123!',
      fullName: 'Sec Owner',
      organizationName: `Sec Org ${ts}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(reg.status).toBe(201);
    ownerToken = reg.body.token;
    orgId = reg.body.organization.id;
    ownerUserId = reg.body.user.id;

    // Same-org marketer (non-owner) for role-gate tests.
    const memberId = crypto.randomUUID();
    const db = getDatabase();
    db.prepare(`INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)`).run(
      memberId,
      `sec_member_${ts}@example.com`,
      'x',
      'Sec Member'
    );
    db.prepare(
      `INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'marketer', 'active')`
    ).run(crypto.randomUUID(), orgId, memberId);

    const login = await request(app).post('/api/auth/login').send({
      email: `sec_member_${ts}@example.com`,
      password: 'x',
    });
    // bcrypt compare against 'x' will fail — issue a session row directly.
    // Instead, fall back: create a real member via register then attach.
    if (login.status !== 200) {
      const reg2 = await request(app).post('/api/auth/register').send({
        email: `sec_member2_${ts}@example.com`,
        password: 'SecurePassword123!',
        fullName: 'Sec Member2',
        organizationName: `Sec Org2 ${ts}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });
      const member2Id = reg2.body.user.id as string;
      db.prepare(
        `INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'marketer', 'active')`
      ).run(crypto.randomUUID(), orgId, member2Id);
      const login2 = await request(app).post('/api/auth/login').send({
        email: `sec_member2_${ts}@example.com`,
        password: 'SecurePassword123!',
        organizationId: orgId,
      });
      expect(login2.status).toBe(200);
      memberToken = login2.body.token;
    } else {
      memberToken = login.body.token;
    }
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('serves security headers on API responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('rejects credentialed CORS from an unlisted origin', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://attacker.example');
    // No ACAO header for the attacker origin: the browser will block it.
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('exposes a readiness probe backed by the database', async () => {
    const res = await request(app).get('/api/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
  });

  it('lets owners inspect jobs but hides them from marketers and strangers', async () => {
    const owner = await request(app)
      .get('/api/jobs')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(owner.status).toBe(200);
    expect(owner.body).toHaveProperty('jobs');

    const member = await request(app)
      .get('/api/jobs')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('X-Organization-Id', orgId);
    expect(member.status).toBe(403);

    const anon = await request(app).get('/api/jobs').set('X-Organization-Id', orgId);
    expect(anon.status).toBe(401);

    const cross = await request(app)
      .get('/api/jobs/some-job-id')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', 'org_does_not_exist');
    expect([403, 404]).toContain(cross.status);
  });

  it('rejects non-https storageUrl on asset updates', async () => {
    // Create a campaign + asset first via the service layer to get IDs.
    const { campaignService } = await import('../src/services/campaign.service.js');
    const campaign = await campaignService.createCampaign(orgId, ownerUserId, {
      name: 'URL Test',
      objective: 'Validate storage URL handling safely',
      targetAudience: 'testers everywhere',
      targetChannels: ['email'],
      productIds: [],
      budgetAllocated: 0,
      currency: 'USD',
      startDate: '2026-01-01',
      endDate: '2026-02-01',
    } as any);
    const asset = await campaignService.generateCreativeAsset(
      orgId,
      (campaign as any).id,
      ownerUserId,
      'caption',
      'general',
      'test context'
    );

    const bad = await request(app)
      .put(`/api/campaigns/${(campaign as any).id}/assets/${asset!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .send({ content: 'new content', storageUrl: 'file:///etc/passwd' });
    expect(bad.status).toBe(400);
  });

  it('rejects non-audio voice uploads at the gateway', async () => {
    const res = await request(app)
      .post('/api/bi/voice')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId)
      .attach('audio', Buffer.from('not audio at all'), { filename: 'evil.txt', contentType: 'text/plain' });
    expect([400, 415]).toContain(res.status);
  });

  it('retries failed jobs as owner but never active ones (F6)', async () => {
    // Drain jobs left claimable by other suites (shared test DB) so the
    // claim below targets our job deterministically.
    for (let i = 0; i < 50; i++) {
      const stale = QueueService.claimNextJob('test-drain');
      if (!stale) break;
      QueueService.completeJob(stale.id, { status: 'drained' });
    }
    const jobId = QueueService.enqueue(orgId, 'store_audit', { probe: 'retry' });
    QueueService.failJob(jobId, 'boom', false);

    const retry = await request(app)
      .post(`/api/jobs/${jobId}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(retry.status).toBe(200);
    expect(retry.body.job.status).toBe('queued');
    expect(retry.body.job.attempts).toBe(0);

    // Active job: claim it, then retry must refuse with 409.
    const claimed = QueueService.claimNextJob('worker-retry');
    expect(claimed?.id).toBe(jobId);
    const conflict = await request(app)
      .post(`/api/jobs/${jobId}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', orgId);
    expect(conflict.status).toBe(409);
    QueueService.completeJob(jobId, { ok: true });

    // Marketer cannot retry; strangers get 404/403 boundary.
    const jobId2 = QueueService.enqueue(orgId, 'store_audit', { probe: 'retry2' });
    QueueService.failJob(jobId2, 'boom', false);
    const forbidden = await request(app)
      .post(`/api/jobs/${jobId2}/retry`)
      .set('Authorization', `Bearer ${memberToken}`)
      .set('X-Organization-Id', orgId);
    expect(forbidden.status).toBe(403);
    QueueService.completeJob(jobId2, { ok: true });
  });

  it('claims a job atomically: second worker cannot steal it', () => {
    // Drain jobs left claimable by other suites (shared test DB) so the
    // claim below is deterministic — same pattern as the webhook lifecycle test.
    for (let i = 0; i < 50; i++) {
      const stale = QueueService.claimNextJob('test-drain');
      if (!stale) break;
      QueueService.completeJob(stale.id, { status: 'drained' });
    }
    const jobId = QueueService.enqueue(orgId, 'store_audit', { probe: true });
    const first = QueueService.claimNextJob('worker-A');
    expect(first?.id).toBe(jobId);
    const second = QueueService.claimNextJob('worker-B');
    expect(second).toBeNull();
    QueueService.completeJob(jobId, { ok: true });
    expect(QueueService.claimNextJob('worker-B')).toBeNull();
  });
});
