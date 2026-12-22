import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createApp } from '../src/app.js';
import { createTierAccount } from './helpers/tier-accounts.js';
import { grantConsent } from './helpers/paid-access.js';
import { CreditService } from '../src/services/credit.service.js';
import { config } from '../src/config.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Minimal WAV bytes: the upload filter checks MIME, not audio validity. */
function wavBuffer(): Buffer {
  const header = Buffer.from('RIFF____WAVEfmt Ocean audio tune for diwali sale', 'utf8');
  return Buffer.concat([header, Buffer.alloc(16000, 7)]);
}

/**
 * End-to-end merchant workflow (mocked providers, real governance).
 *
 * Walks the product journey a real merchant takes — speak, understand,
 * plan, create, estimate, budget-block, approve, publish-gate — and proves
 * at each step that tenant isolation, entitlements, budgets and the
 * owner-approval rule hold. Provider pixels are stubbed; every gate,
 * ledger entry and status transition is the production code path.
 */
describe('Merchant workflow end to end', () => {
  let app: ReturnType<typeof createApp>;
  let fetchCalls = 0;

  beforeAll(() => {
    setupTestEnvironment();
    app = createApp();
    (config as any).OPENROUTER_API_KEY = 'test-or-key';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        fetchCalls += 1;
        return jsonResponse({ data: [{ b64_json: 'aW1hZ2U=' }] });
      })
    );
  });

  afterAll(() => {
    cleanupTestDatabase();
    vi.unstubAllGlobals();
    delete (config as any).OPENROUTER_API_KEY;
  });

  afterEach(() => {
    fetchCalls = 0;
  });

  it('Pro merchant: speak, plan, create, generate, budget-block, approve, publish-gate', async () => {
    const pro = await createTierAccount(app, 'Pro');
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${pro.token}`).set('X-Organization-Id', pro.organizationId);

    // 1. Billing shows an active subscription.
    const billing = await auth(request(app).get('/api/billing/status'));
    expect(billing.status).toBe(200);

    // 2. Voice without consent is refused; with consent it transcribes
    // honestly (mock sample is labelled, never passed off as real).
    const noConsent = await auth(
      request(app).post('/api/bi/voice').attach('audio', wavBuffer(), { filename: 'req.wav', contentType: 'audio/wav' })
    );
    expect(noConsent.status).toBe(403);
    await grantConsent(app, pro.token, pro.organizationId, ['voice_processing']);
    const voice = await auth(
      request(app).post('/api/bi/voice').attach('audio', wavBuffer(), { filename: 'req.wav', contentType: 'audio/wav' })
    );
    expect(voice.status).toBe(200);
    expect(voice.body.transcription.verified).toBe(false);
    expect(voice.body.transcription.disclaimer).toMatch(/NOT transcribed/i);

    // 3. Typed planning understands the request and creates a draft (local,
    // deterministic work — no paid gate).
    const plan = await auth(
      request(app).post('/api/campaigns/from-text').send({ text: 'Diwali kurti sale for repeat buyers on Instagram' })
    );
    expect(plan.status).toBe(201);
    expect(plan.body.status).toBe('draft_created');

    // 4. A real campaign is created as a draft.
    const created = await auth(
      request(app).post('/api/campaigns').send({
        name: 'Diwali Kurti Sale',
        objective: 'Clear festive inventory to repeat buyers',
        targetAudience: 'repeat buyers aged 25-44',
        targetChannels: ['instagram'],
        budgetAllocated: 5000,
        currency: 'INR',
        startDate: '2026-11-10',
        endDate: '2026-11-20',
      })
    );
    expect(created.status).toBe(201);
    const campaignId = created.body.id as string;

    // 5. AI creative asset generation works on the paid tier (mock = free drill).
    const asset = await auth(
      request(app).post(`/api/campaigns/${campaignId}/assets/generate`).send({
        assetType: 'caption',
        channel: 'instagram',
        promptOrContext: 'festive, warm, under 150 chars',
      })
    );
    expect(asset.status).toBe(201);

    // 6. Media generation: estimate, charge exactly one ai_call, account it.
    const before = CreditService.balance(pro.organizationId, 'ai_call');
    const image = await auth(request(app).post('/api/media/image').send({ prompt: 'red kurti flat lay', tier: 'draft' }));
    expect(image.status).toBe(200);
    expect(image.body.image.tier).toBe('draft');
    expect(image.body.image.estimatedCostUsd).toBeCloseTo(0.0184, 6);
    expect(CreditService.balance(pro.organizationId, 'ai_call')).toBe(before - 1);
    const usage = await auth(request(app).get('/api/media/usage'));
    expect(usage.body.usage.byFeature['media_image_budget']?.calls).toBe(1);

    // 7. A media budget cap blocks the next generation BEFORE spend:
    // 402, no provider call, no quota consumed.
    await auth(request(app).put('/api/media/budget').send({ mediaUsdCap: 0.001 }));
    const blocked = await auth(request(app).post('/api/media/image').send({ prompt: 'red kurti flat lay', tier: 'draft' }));
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe('AI_BUDGET_EXCEEDED');
    expect(fetchCalls).toBe(1);
    expect(CreditService.balance(pro.organizationId, 'ai_call')).toBe(before - 1);
    await auth(request(app).put('/api/media/budget').send({ mediaUsdCap: null }));

    // 8. Publishing without approval is refused: draft cannot jump to published.
    const shortcut = await auth(request(app).post(`/api/campaigns/${campaignId}/transition`).send({ targetStatus: 'published' }));
    expect(shortcut.status).toBe(400);

    // 9. Owner approval path works, and editing invalidates the approval.
    expect((await auth(request(app).post(`/api/campaigns/${campaignId}/transition`).send({ targetStatus: 'review' }))).status).toBe(200);
    expect((await auth(request(app).post(`/api/campaigns/${campaignId}/transition`).send({ targetStatus: 'approved' }))).status).toBe(200);
    const edited = await auth(request(app).put(`/api/campaigns/${campaignId}`).send({ name: 'Diwali Kurti Sale v2' }));
    expect(edited.status).toBe(200);
    expect(edited.body.lifecycleStatus).toBe('draft');
    expect((await auth(request(app).post(`/api/campaigns/${campaignId}/transition`).send({ targetStatus: 'review' }))).status).toBe(200);
    expect((await auth(request(app).post(`/api/campaigns/${campaignId}/transition`).send({ targetStatus: 'approved' }))).status).toBe(200);

    // 10. Another tenant cannot see, touch, or spend on this campaign.
    const stranger = await createTierAccount(app, 'Free');
    const peek = await request(app)
      .get(`/api/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${stranger.token}`)
      .set('X-Organization-Id', stranger.organizationId);
    expect([403, 404]).toContain(peek.status);
    const hijack = await request(app)
      .post(`/api/campaigns/${campaignId}/transition`)
      .set('Authorization', `Bearer ${stranger.token}`)
      .set('X-Organization-Id', stranger.organizationId)
      .send({ targetStatus: 'published' });
    expect([400, 403, 404]).toContain(hijack.status);
  });

  it('Free merchant: planning works, paid media is refused without spend', async () => {
    const free = await createTierAccount(app, 'Free');
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${free.token}`).set('X-Organization-Id', free.organizationId);

    const plan = await auth(request(app).post('/api/campaigns/from-text').send({ text: 'Diwali kurti sale' }));
    expect([200, 201]).toContain(plan.status);

    const before = CreditService.balance(free.organizationId, 'ai_call');
    const image = await auth(request(app).post('/api/media/image').send({ prompt: 'red kurti', tier: 'draft' }));
    expect(image.status).toBe(402);
    expect(fetchCalls).toBe(0);
    expect(CreditService.balance(free.organizationId, 'ai_call')).toBe(before);
  });
});
