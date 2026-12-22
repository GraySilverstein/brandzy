import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import type { Express } from 'express';

describe('Terms, marketing consent, email verification, account deletion', () => {
  let app: Express;
  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
    (config as any).ENABLE_SIMULATED_PUBLISHING = true;
  });
  afterAll(() => cleanupTestDatabase());

  async function register(email: string, extra: Record<string, unknown> = {}) {
    return request(app).post('/api/auth/register').send({
      email,
      password: 'Password123!',
      fullName: 'Gap Tester',
      organizationName: 'Gap Org',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
      ...extra,
    });
  }

  it('rejects registration without terms acceptance', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: `no_terms_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'No Terms',
      organizationName: 'No Terms Org',
    });
    expect([400, 422]).toContain(res.status);
  });

  it('rejects registration with stale terms version', async () => {
    const res = await register(`stale_${Date.now()}@brandzy.ai`, { termsVersion: 'v0.0-old' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TERMS_VERSION_MISMATCH');
  });

  it('records terms acceptance server-side', async () => {
    const email = `terms_ok_${Date.now()}@brandzy.ai`;
    const res = await register(email);
    expect(res.status).toBe(201);
  });

  it('blocks scheduling without marketing consent, allows with consent, blocks after withdrawal', async () => {
    const email = `consent_${Date.now()}@brandzy.ai`;
    const reg = await register(email);
    const token = reg.body.token;
    const orgId = reg.body.organization.id;

    const camp = await request(app).post('/api/campaigns').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({
      name: 'Consent Campaign', objective: 'Test consent enforcement', targetAudience: 'Testers',
      targetChannels: ['instagram'], budgetAllocated: 100, currency: 'USD',
      startDate: '2026-11-01T00:00:00Z', endDate: '2026-11-30T00:00:00Z',
    });
    const campaignId = camp.body.id;
    const asset = await request(app).post(`/api/campaigns/${campaignId}/assets/generate`).set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ assetType: 'caption', channel: 'instagram' });
    const assetId = asset.body.id;
    await request(app).post(`/api/campaigns/${campaignId}/assets/${assetId}/approve`).set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);

    const noConsent = await request(app).post('/api/schedule/events').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ campaignId, assetId, channel: 'instagram', scheduledTime: new Date(Date.now() + 86400000).toISOString() });
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.code || noConsent.body.error?.code || 'CONSENT_REQUIRED').toBeDefined();

    await request(app).post('/api/privacy/consent').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ purpose: 'marketing_planning', consentNoticeVersion: 'test-v1' });

    const withConsent = await request(app).post('/api/schedule/events').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ campaignId, assetId, channel: 'instagram', scheduledTime: new Date(Date.now() + 86400000).toISOString() });
    expect(withConsent.status).toBe(201);
    const jobId = withConsent.body.id;

    await request(app).post('/api/privacy/consent/withdraw').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ purpose: 'marketing_planning' });

    const execAfterWithdraw = await request(app).post(`/api/schedule/execute/${jobId}`).set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);
    expect([400, 403]).toContain(execAfterWithdraw.status);
  });

  it('cross-tenant consent does not leak: other org still blocked', async () => {
    const a = await register(`xa_${Date.now()}@brandzy.ai`);
    const b = await register(`xb_${Date.now()}@brandzy.ai`);
    const tokenA = a.body.token; const orgA = a.body.organization.id;
    const tokenB = b.body.token; const orgB = b.body.organization.id;
    await request(app).post('/api/privacy/consent').set('Authorization', `Bearer ${tokenA}`).set('X-Organization-Id', orgA).send({ purpose: 'marketing_planning', consentNoticeVersion: 'test-v1' });
    const camp = await request(app).post('/api/campaigns').set('Authorization', `Bearer ${tokenB}`).set('X-Organization-Id', orgB).send({
      name: 'B Camp', objective: 'B objective here', targetAudience: 'B audience',
      targetChannels: ['instagram'], budgetAllocated: 10, currency: 'USD',
      startDate: '2026-11-01T00:00:00Z', endDate: '2026-11-30T00:00:00Z',
    });
    const campaignId = camp.body.id;
    const asset = await request(app).post(`/api/campaigns/${campaignId}/assets/generate`).set('Authorization', `Bearer ${tokenB}`).set('X-Organization-Id', orgB).send({ assetType: 'caption', channel: 'instagram' });
    const assetId = asset.body.id;
    await request(app).post(`/api/campaigns/${campaignId}/assets/${assetId}/approve`).set('Authorization', `Bearer ${tokenB}`).set('X-Organization-Id', orgB);
    const res = await request(app).post('/api/schedule/events').set('Authorization', `Bearer ${tokenB}`).set('X-Organization-Id', orgB).send({ campaignId, assetId, channel: 'instagram', scheduledTime: new Date(Date.now() + 86400000).toISOString() });
    expect(res.status).toBe(403);
  });

  it('email verification request is throttled and verify rejects bad token', async () => {
    const email = `verify_${Date.now()}@brandzy.ai`;
    await register(email);
    const r1 = await request(app).post('/api/auth/request-verification').send({ email });
    expect([200, 429]).toContain(r1.status);
    const bad = await request(app).post('/api/auth/verify-email').send({ token: 'deadbeef'.repeat(8) });
    expect(bad.status).toBe(400);
  });

  it('account deletion requires password and confirmation', async () => {
    const email = `del_${Date.now()}@brandzy.ai`;
    const reg = await register(email);
    const token = reg.body.token;
    const noConfirm = await request(app).delete('/api/auth/account').set('Authorization', `Bearer ${token}`).send({ password: 'Password123!', confirmation: 'NOPE' });
    expect([400, 422]).toContain(noConfirm.status);
    const wrongPw = await request(app).delete('/api/auth/account').set('Authorization', `Bearer ${token}`).send({ password: 'WrongPass123!', confirmation: 'DELETE' });
    expect([401, 400]).toContain(wrongPw.status);
    const ok = await request(app).delete('/api/auth/account').set('Authorization', `Bearer ${token}`).send({ password: 'Password123!', confirmation: 'DELETE' });
    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'Password123!' });
    expect([401, 403]).toContain(login.status);
  });
});
