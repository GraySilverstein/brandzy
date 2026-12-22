import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import type { Express } from 'express';

describe('Campaign Lifecycle State Machine & Asset Approval Invalidation', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let campaignId: string;
  let assetId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    // Simulated publishing must be explicitly enabled for execution drills.
    (config as any).ENABLE_SIMULATED_PUBLISHING = true;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `campaign_tester_${Date.now()}@brandzy.ai`,
        password: 'Password123!',
        fullName: 'Campaign Director',
        organizationName: 'Veloce Cycling Goods',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    token = res.body.token;
    orgId = res.body.organization.id;
    // Marketing consent is required before scheduling (DPDP enforcement).
    await request(app).post('/api/privacy/consent').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ purpose: 'marketing_planning', consentNoticeVersion: 'test-v1' });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should create a campaign in draft status', async () => {
    const res = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        name: 'Spring Carbon Wheelset Launch',
        objective: 'Drive pre-orders for new aerodynamic wheel line',
        targetAudience: 'Road cyclists and triathletes',
        targetChannels: ['instagram', 'email'],
        budgetAllocated: 2500,
        currency: 'USD',
        startDate: '2026-04-01T00:00:00Z',
        endDate: '2026-04-30T23:59:59Z',
      });

    expect(res.status).toBe(201);
    expect(res.body.lifecycleStatus).toBe('draft');
    expect(res.body.name).toBe('Spring Carbon Wheelset Launch');
    campaignId = res.body.id;
  });

  it('should reject invalid lifecycle transitions with 400 Bad Request', async () => {
    // Attempting invalid transition directly from 'draft' to 'published'
    const res = await request(app)
      .post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ targetStatus: 'published' });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid status transition');
  });

  it('should advance lifecycle from draft -> review -> approved', async () => {
    // 1. Move to review
    const r1 = await request(app)
      .post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ targetStatus: 'review' });
    expect(r1.status).toBe(200);
    expect(r1.body.lifecycleStatus).toBe('review');

    // 2. Move to approved
    const r2 = await request(app)
      .post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ targetStatus: 'approved' });
    expect(r2.status).toBe(200);
    expect(r2.body.lifecycleStatus).toBe('approved');
  });

  it('should generate grounded creative asset in version 1 (unapproved)', async () => {
    const res = await request(app)
      .post(`/api/campaigns/${campaignId}/assets/generate`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        assetType: 'caption',
        channel: 'instagram',
        promptOrContext: 'Emphasize wind-tunnel aerodynamic testing and weight savings',
      });

    expect(res.status).toBe(201);
    expect(res.body.currentVersion).toBe(1);
    expect(res.body.isApproved).toBe(false);
    expect(res.body.versions.length).toBe(1);
    assetId = res.body.id;
  });

  it('should approve asset version 1', async () => {
    const res = await request(app)
      .post(`/api/campaigns/${campaignId}/assets/${assetId}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body.isApproved).toBe(true);
    expect(res.body.approvedVersion).toBe(1);
    expect(res.body.approvedBy).toBeDefined();
    expect(res.body.approvedAt).toBeDefined();
  });

  it('CRITICAL: editing an approved asset MUST invalidate approval and increment version', async () => {
    const updatedCopy = 'UPDATED COPY: Tested in Silverstone wind tunnel, 18 watts faster at 45km/h.';

    const res = await request(app)
      .put(`/api/campaigns/${campaignId}/assets/${assetId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ content: updatedCopy });

    expect(res.status).toBe(200);
    expect(res.body.currentVersion).toBe(2);
    // CRITICAL: approval must now be invalidated
    expect(res.body.isApproved).toBe(false);
    expect(res.body.approvedVersion).toBeNull();
    expect(res.body.approvedBy).toBeNull();
    expect(res.body.currentContent).toBe(updatedCopy);
  });

  it('should reject scheduling an asset whose approval is invalidated', async () => {
    const scheduledTime = new Date(Date.now() + 86400000).toISOString();

    const res = await request(app)
      .post('/api/schedule/events')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        campaignId,
        assetId,
        channel: 'instagram',
        scheduledTime,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Cannot schedule an unapproved asset');
  });

  it('should re-approve version 2 and successfully schedule publication', async () => {
    // 1. Re-approve version 2
    const approveRes = await request(app)
      .post(`/api/campaigns/${campaignId}/assets/${assetId}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.isApproved).toBe(true);
    expect(approveRes.body.approvedVersion).toBe(2);

    // 2. Schedule publication
    const scheduledTime = new Date(Date.now() + 86400000).toISOString();
    const scheduleRes = await request(app)
      .post('/api/schedule/events')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        campaignId,
        assetId,
        channel: 'instagram',
        scheduledTime,
      });

    expect(scheduleRes.status).toBe(201);
    expect(scheduleRes.body.status).toBe('pending');
    expect(scheduleRes.body.idempotency_key).toBeDefined();

    // Verify calendar events reflect the scheduled publication
    const calRes = await request(app)
      .get('/api/schedule/calendar')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(calRes.status).toBe(200);
    expect(calRes.body.length).toBeGreaterThanOrEqual(1);
  });

  it('should refuse execution when simulated publishing is disabled (fail closed)', async () => {
    (config as any).ENABLE_SIMULATED_PUBLISHING = false;
    const calRes = await request(app)
      .get('/api/schedule/calendar')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    const jobId = calRes.body[0].publishing_job_id;

    const execRes = await request(app)
      .post(`/api/schedule/execute/${jobId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(execRes.status).toBe(400);
    expect(execRes.body.error).toMatch(/Publishing is disabled/);
    (config as any).ENABLE_SIMULATED_PUBLISHING = true;
  });

  it('should execute publishing with simulated mode indicator', async () => {
    // Get the scheduled job id
    const calRes = await request(app)
      .get('/api/schedule/calendar')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    const event = calRes.body[0];
    const jobId = event.publishing_job_id;

    const execRes = await request(app)
      .post(`/api/schedule/execute/${jobId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(execRes.status).toBe(200);
    expect(execRes.body.success).toBe(true);
    expect(execRes.body.isSimulated).toBe(true);
    expect(execRes.body.providerPostId).toContain('instagram_mock_');
  });
});
