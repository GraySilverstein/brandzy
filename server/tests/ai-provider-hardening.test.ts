import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { z } from 'zod';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { OpenAICompatibleAIAdapter, AIProviderError } from '../src/adapters/ai/openai-compatible.adapter.js';
import { AIOrchestratorService } from '../src/services/ai-orchestrator.service.js';

const TinySchema = z.object({ hello: z.string() });

function mockFetchOnce(handler: (url: string, init: any) => any) {
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (url: any, init: any) => handler(String(url), init));
  return spy;
}

describe('Grounded AI provider hardening (no silent mock-as-real)', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let otherOrgId: string;
  let otherToken: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app).post('/api/auth/register').send({
      email: `aiprovider_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'AI Owner',
      organizationName: 'Provider Test Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    token = res.body.token;
    orgId = res.body.organization.id;

    const other = await request(app).post('/api/auth/register').send({
      email: `aiprovider_other_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Other Owner',
      organizationName: 'Other Provider Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    otherToken = other.body.token;
    otherOrgId = other.body.organization.id;

    // Org A context must never leak into Org B.
    await request(app).put('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId)
      .send({ businessName: 'Provider Test Co', targetAudience: 'Women 25-45 clean skincare' });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    AIOrchestratorService.resetAdapter();
  });

  it('throws (never falls back) on authentication failure', async () => {
    mockFetchOnce(() => new Response(JSON.stringify({ error: 'bad key' }), { status: 401 }));
    const adapter = new OpenAICompatibleAIAdapter('bad-key', 'https://unit.test/v1', 'unit-model', 2000, 0);
    await expect(adapter.generateText('hello')).rejects.toMatchObject({ name: 'AIProviderError', statusCode: 502 });
  });

  it('throws on rate-limit exhaustion instead of returning mock text', async () => {
    mockFetchOnce(() => new Response('limited', { status: 429 }));
    const adapter = new OpenAICompatibleAIAdapter('k', 'https://unit.test/v1', 'unit-model', 2000, 0);
    await expect(adapter.generateText('hello')).rejects.toMatchObject({ statusCode: 502 });
  });

  it('throws on malformed JSON for structured output', async () => {
    mockFetchOnce(() => new Response(JSON.stringify({ choices: [{ message: { content: 'not-json{{{' } }] }), { status: 200 }));
    const adapter = new OpenAICompatibleAIAdapter('k', 'https://unit.test/v1', 'unit-model', 2000, 0);
    await expect(adapter.generateStructured('return json', TinySchema)).rejects.toMatchObject({ name: 'AIProviderError' });
  });

  it('throws on schema validation failure (never persists invalid plans)', async () => {
    mockFetchOnce(() => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ wrong: 1 }) } }] }), { status: 200 }));
    const adapter = new OpenAICompatibleAIAdapter('k', 'https://unit.test/v1', 'unit-model', 2000, 0);
    await expect(adapter.generateStructured('return json', TinySchema)).rejects.toMatchObject({ name: 'AIProviderError' });
  });

  it('assembles strictly tenant-scoped context (no cross-org leakage)', async () => {
    const ctxA = AIOrchestratorService.assembleBusinessContext(orgId);
    const ctxB = AIOrchestratorService.assembleBusinessContext(otherOrgId);
    expect(ctxA.profileContext).toMatch(/Provider Test Co/);
    expect(ctxB.profileContext).not.toMatch(/Provider Test Co/);
  });

  it('exposes honest provider status without leaking keys', async () => {
    const res = await request(app).get('/api/intelligence/provider-status')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);
    expect(res.status).toBe(200);
    expect(res.body.mock).toBe(true);
    expect(res.body.provider).toBe('deterministic-mock');
    expect(JSON.stringify(res.body).toLowerCase()).not.toMatch(/sk-|api_key|bearer/);
  });

  it('missing evidence is marked as assumption in from-text drafts, never fabricated', async () => {
    // Other org has no products on file.
    const res = await request(app).post('/api/campaigns/from-text')
      .set('Authorization', `Bearer ${otherToken}`).set('X-Organization-Id', otherOrgId)
      .send({ text: 'Create an Instagram campaign for our best-selling serum with 5000 rupee budget' });
    // May clarify or draft depending on profile completeness; either way no fake productIds.
    if (res.body.status === 'draft_created') {
      expect(res.body.plan.productIds).toEqual([]);
      expect(JSON.stringify(res.body.plan.assumptions).toLowerCase()).toMatch(/catalogue|product|no.*stock|in-stock/);
    } else {
      expect(res.body.status).toBe('needs_clarification');
    }
  });

  it('failed provider calls surface as 502, never as successful AI runs', async () => {
    // Force the singleton to a failing real adapter, then hit a provider-backed route.
    const failing = new OpenAICompatibleAIAdapter('bad-key', 'https://unit.test/v1', 'unit-model', 1500, 0);
    mockFetchOnce(() => new Response('nope', { status: 401 }));
    AIOrchestratorService.setAdapter(failing as any);
    const res = await request(app).post('/api/strategies/generate')
      .set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({});
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body).toLowerCase()).toMatch(/auth|provider|api key|failed/);
  });
});
