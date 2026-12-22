import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Privacy & Indian DPDP Act Compliance', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let userId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `dpdp_subject_${Date.now()}@brandzy.ai`,
        password: 'Password123!',
        fullName: 'Rajesh Sharma',
        organizationName: 'Kaveri Handicrafts',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    token = res.body.token;
    orgId = res.body.organization.id;
    userId = res.body.user.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should record explicit consent with notice version and purpose', async () => {
    const res = await request(app)
      .post('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        purpose: 'ai_strategy_generation',
        consentNoticeVersion: 'v2026.1_in_dpdp',
      });

    expect(res.status).toBe(201);
    expect(res.body.isGranted).toBe(true);
    expect(res.body.purpose).toBe('ai_strategy_generation');
    expect(res.body.noticeVersion).toBe('v2026.1_in_dpdp');
  });

  it('should record second consent purpose and list all active consents', async () => {
    await request(app)
      .post('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        purpose: 'voice_processing',
        consentNoticeVersion: 'v2026.1_in_dpdp',
      });

    const res = await request(app)
      .get('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body.length).toBe(2);
    expect(res.body.some((c: any) => c.purpose === 'ai_strategy_generation' && c.isGranted)).toBe(true);
    expect(res.body.some((c: any) => c.purpose === 'voice_processing' && c.isGranted)).toBe(true);
  });

  it('should withdraw consent for a specific purpose without affecting others', async () => {
    const res = await request(app)
      .post('/api/privacy/consent/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ purpose: 'voice_processing' });

    expect(res.status).toBe(200);
    expect(res.body.isGranted).toBe(false);
    expect(res.body.purpose).toBe('voice_processing');

    const listRes = await request(app)
      .get('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    const voiceConsent = listRes.body.find((c: any) => c.purpose === 'voice_processing');
    const aiConsent = listRes.body.find((c: any) => c.purpose === 'ai_strategy_generation');

    expect(voiceConsent.isGranted).toBe(false);
    expect(aiConsent.isGranted).toBe(true);
  });

  it('should support Data Subject Request (DSR) export for data portability', async () => {
    const res = await request(app)
      .get('/api/privacy/dsr/export')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('user');
    expect(res.body.user.email).toContain('dpdp_subject');
    expect(res.body).toHaveProperty('consents');
    expect(res.body).toHaveProperty('businessProfile');
  });

  it('should submit and execute Right to Erasure request under DPDP Act', async () => {
    // 1. Submit erasure request
    const submitRes = await request(app)
      .post('/api/privacy/dsr')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        requestType: 'erasure',
        details: { reason: 'Merchant closing business account' },
      });

    expect(submitRes.status).toBe(201);
    expect(submitRes.body.requestType).toBe('erasure');
    expect(submitRes.body.status).toBe('submitted');
    const requestId = submitRes.body.id;

    // 2. Execute erasure
    const eraseRes = await request(app)
      .post(`/api/privacy/dsr/${requestId}/erase`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(eraseRes.status).toBe(200);
    expect(eraseRes.body.success).toBe(true);
    expect(eraseRes.body.status).toBe('completed');

    // 3. Verify user credentials are now revoked and cannot log in
    const loginAttempt = await request(app)
      .post('/api/auth/login')
      .send({
        email: `dpdp_subject_${userId}@brandzy.ai`,
        password: 'Password123!',
      });

    expect(loginAttempt.status).toBe(401);
  });
});
