import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { BusinessIntelligenceService } from '../src/services/bi.service.js';
import { CreditService } from '../src/services/credit.service.js';
import { createTierAccount } from './helpers/tier-accounts.js';
import { establishPaidAccess } from './helpers/paid-access.js';

let app: any;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('Media services and Sarvam-routed transcription', () => {
  beforeAll(() => {
    ({ app } = setupTestEnvironment());
  });

  afterAll(() => {
    cleanupTestDatabase();
    vi.unstubAllGlobals();
    delete (config as any).SARVAM_API_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('routes transcription through Sarvam when configured (mocked transport)', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: `sarv_${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'Sarv Owner',
      organizationName: 'Sarv Works',
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
    const token = res.body.token as string;
    const organizationId = res.body.organization.id as string;
    const userId = res.body.user.id as string;
    await establishPaidAccess(app, token, organizationId, ['voice_processing']);
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      seen.push(String(url));
      return jsonResponse({ transcript: 'namaste, aaj ka order mil gaya', language_code: 'hi', duration: 5 });
    }));
    (config as any).SARVAM_API_KEY = 'test-sarvam-key';
    try {
      const out = await BusinessIntelligenceService.processVoiceInput(
        organizationId, userId, Buffer.from('audio-bytes'), 'audio/wav', 'hi'
      );
      expect(seen[0]).toBe('https://api.sarvam.ai/speech-to-text');
      expect(out.transcription.verified).toBe(true);
      expect(out.transcription.provider).toBe('sarvam');
    } finally {
      delete (config as any).SARVAM_API_KEY;
    }
  });

  it('generates draft and final images through the gateway (mocked)', async () => {
    const pro = await createTierAccount(app, 'Pro');
    CreditService.grant(pro.organizationId, 'ai_call', 10, 'test: media');
    (config as any).OPENROUTER_API_KEY = 'test-or-key';
    const seen: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: any, init: any) => {
      seen.push(JSON.parse(String(init?.body)));
      return jsonResponse({ data: [{ b64_json: 'aW1hZ2U=' }] });
    }));
    try {
      const draft = await request(app)
        .post('/api/media/image')
        .set('Authorization', `Bearer ${pro.token}`)
        .set('X-Organization-Id', pro.organizationId)
        .send({ prompt: 'red kurti flat lay', tier: 'draft' });
      expect(draft.status).toBe(200);
      expect(draft.body.image.tier).toBe('draft');
      expect(draft.body.image.model).toBe('qwen/qwen-image-2.1-turbo');
      const fin = await request(app)
        .post('/api/media/image')
        .set('Authorization', `Bearer ${pro.token}`)
        .set('X-Organization-Id', pro.organizationId)
        .send({ prompt: 'red kurti flat lay', tier: 'final' });
      expect(fin.status).toBe(200);
      expect(fin.body.image.model).toBe('qwen/qwen-image-2.1-pro');
      const usage = await request(app)
        .get('/api/media/usage')
        .set('Authorization', `Bearer ${pro.token}`)
        .set('X-Organization-Id', pro.organizationId);
      expect(usage.body.usage.byFeature['media_image_budget']?.calls).toBe(1);
      expect(usage.body.usage.byFeature['media_image_premium']?.calls).toBe(1);
    } finally {
      delete (config as any).OPENROUTER_API_KEY;
    }
  });

  it('refuses image generation without a provider key and spends nothing', async () => {
    const pro = await createTierAccount(app, 'Pro');
    const before = CreditService.balance(pro.organizationId, 'ai_call');
    const res = await request(app)
      .post('/api/media/image')
      .set('Authorization', `Bearer ${pro.token}`)
      .set('X-Organization-Id', pro.organizationId)
      .send({ prompt: 'x' });
    expect(res.status).toBe(501);
    expect(CreditService.balance(pro.organizationId, 'ai_call')).toBe(before);
  });

  it('manages monthly budgets with validation (owner role required by route)', async () => {
    const pro = await createTierAccount(app, 'Pro');
    const get = await request(app)
      .get('/api/media/budget')
      .set('Authorization', `Bearer ${pro.token}`)
      .set('X-Organization-Id', pro.organizationId);
    expect(get.status).toBe(200);
    expect(get.body.budget).toBeNull();

    const put = await request(app)
      .put('/api/media/budget')
      .set('Authorization', `Bearer ${pro.token}`)
      .set('X-Organization-Id', pro.organizationId)
      .send({ monthlyUsdCap: 25, alertAtPct: 80, mediaUsdCap: 10 });
    expect(put.status).toBe(200);
    expect(put.body.budget.monthlyUsdCap).toBe(25);

    const bad = await request(app)
      .put('/api/media/budget')
      .set('Authorization', `Bearer ${pro.token}`)
      .set('X-Organization-Id', pro.organizationId)
      .send({ monthlyUsdCap: -5 });
    expect(bad.status).toBe(400);
  });
});

