import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { getModel, listModels, estimateCostUsd } from '../src/services/gemini-registry.js';
import { GeminiAIAdapter } from '../src/adapters/ai/gemini.adapter.js';
import { DeterministicMockAIAdapter } from '../src/adapters/ai/deterministic-mock.adapter.js';
import { ToolGatewayService } from '../src/services/tool-gateway.service.js';
import { chatService } from '../src/services/chat.service.js';
import { resolveEffectiveProvider } from '../src/services/ai-orchestrator.service.js';
import { establishPaidAccess } from './helpers/paid-access.js';

describe('Gemini Intelligence, Tool Gateway, Conversations & FluxLines', () => {
  let app: Express;
  let token: string;
  let orgId: string;
  let userId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    const res = await request(app).post('/api/auth/register').send({
      email: `gemini_${Date.now()}@brandzy.ai`,
      password: 'Password123!',
      fullName: 'Gemini Operator',
      organizationId: undefined,
      organizationName: 'Gemini Test Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(res.status).toBe(201);
    token = res.body.token;
    orgId = res.body.organization.id;
    userId = res.body.user.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  const auth = (req: any) => req.set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId);

  describe('model registry', () => {
    it('exposes five tasks with capabilities, limits, and pricing', () => {
      const models = listModels();
      expect(models.map((m) => m.task).sort()).toEqual(['live', 'primary', 'reasoning', 'transcription', 'tts']);
      for (const m of models) {
        expect(m.modelId.length).toBeGreaterThan(0);
        expect(m.capabilities.length).toBeGreaterThan(0);
        expect(typeof m.inputPerMTokUsd).toBe('number');
      }
    });

    it('estimates cost from usage, never from nothing', () => {
      expect(estimateCostUsd('primary', 1000, 500)).toBeCloseTo((1000 * 0.3 + 500 * 2.5) / 1_000_000, 10);
      expect(estimateCostUsd('primary', null, 500)).toBeNull();
      expect(estimateCostUsd('primary', 1000, undefined)).toBeNull();
    });

    it('resolves the effective provider honestly without keys (mock last resort)', () => {
      // Test env has no provider keys: effective provider must be mock,
      // and the mock must be explicitly labeled — never "gemini".
      expect(resolveEffectiveProvider()).toBe('mock');
    });
  });

  describe('gemini adapter', () => {
    it('refuses to construct without a key (fail closed, never mock)', () => {
      expect(() => new GeminiAIAdapter('')).toThrow(/GEMINI_API_KEY is missing/);
    });

    it('mock adapter answers generateWithTools deterministically with zero calls', async () => {
      const mock = new DeterministicMockAIAdapter();
      const out = await mock.generateWithTools!('hello', [{ name: 'get_business_profile', description: '', parameters: {} }]);
      expect(out.text.length).toBeGreaterThan(0);
      expect(out.toolCalls).toEqual([]);
    });

    it('getModel returns the configured primary model id', () => {
      expect(getModel('primary').modelId.length).toBeGreaterThan(0);
    });
  });

  describe('tool gateway', () => {
    it('rejects unknown tools without executing anything', async () => {
      await expect(
        ToolGatewayService.execute({ organizationId: orgId, userId, correlationId: 't' }, { name: 'drop_database', args: {} }, 'owner')
      ).rejects.toThrow(/Unknown tool/);
    });

    it('rejects invalid arguments before touching services', async () => {
      await expect(
        ToolGatewayService.execute({ organizationId: orgId, userId, correlationId: 't' }, { name: 'get_product_details', args: {} }, 'owner')
      ).rejects.toThrow(/Invalid arguments/);
    });

    it('enforces caller roles (viewer cannot draft campaigns)', async () => {
      await expect(
        ToolGatewayService.execute(
          { organizationId: orgId, userId, correlationId: 't' },
          { name: 'create_campaign_draft', args: { name: 'X', objective: 'Y enough length here' } },
          'viewer'
        )
      ).rejects.toThrow(/may not invoke/);
    });

    it('executes read tools against real tenant data', async () => {
      const out = await ToolGatewayService.execute(
        { organizationId: orgId, userId, correlationId: 't' },
        { name: 'get_business_profile', args: {} },
        'owner'
      );
      expect((out as any).ok).toBe(true);
    });

    it('returns tool-level failures as data, not crashes', async () => {
      const out = await ToolGatewayService.execute(
        { organizationId: orgId, userId, correlationId: 't' },
        { name: 'get_product_details', args: { productId: 'missing' } },
        'owner'
      );
      expect((out as any).ok).toBe(false);
      expect((out as any).error.length).toBeGreaterThan(0);
    });
  });

  describe('conversations API', () => {
    it('requires authentication', async () => {
      const res = await request(app).get('/api/conversations');
      expect(res.status).toBe(401);
    });

    it('lists empty history for a new org', async () => {
      const res = await auth(request(app).get('/api/conversations'));
      expect(res.status).toBe(200);
      expect(res.body.conversations).toEqual([]);
    });

    it('blocks chat before payment (402)', async () => {
      const res = await auth(request(app).post('/api/conversations/chat').send({ message: 'hello' }));
      expect(res.status).toBe(402);
    });

    it('runs a grounded mock turn after paid access, and persists history', async () => {
      await establishPaidAccess(app, token, orgId, ['ai_strategy_generation', 'marketing_planning']);
      const res = await auth(request(app).post('/api/conversations/chat').send({ message: 'What should I promote this weekend?' }));
      expect(res.status).toBe(200);
      expect(res.body.reply.length).toBeGreaterThan(0);
      expect(res.body.conversationId).toMatch(/^conv_/);
      expect(res.body.decisionTrace.schemaVersion).toBe('2026-10-30');
      expect(res.body.decisionTrace.policiesEvaluated).toContain('tool-risk-gating');
      expect(res.body.decisionTrace.modelUsed).toBe('deterministic-mock');
      expect(res.body.decisionTrace.estimatedCostUsd).toBeNull();

      const hist = await auth(request(app).get('/api/conversations'));
      expect(hist.body.conversations.length).toBe(1);

      const msgs = await auth(request(app).get(`/api/conversations/${res.body.conversationId}/messages`));
      expect(msgs.body.messages.length).toBe(2);
      expect(msgs.body.messages[0].role).toBe('user');
      expect(msgs.body.messages[1].role).toBe('assistant');
    });

    it('streams SSE with a terminal done event', async () => {
      await establishPaidAccess(app, token, orgId, ['ai_strategy_generation', 'marketing_planning']);
      const res = await auth(
        request(app).post('/api/conversations/chat').send({ message: 'stream please', stream: true })
      );
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.text).toContain('"done":true');
    });

    it('rejects unsupported languages without spending AI calls', async () => {
      await establishPaidAccess(app, token, orgId, ['ai_strategy_generation', 'marketing_planning']);
      const res = await auth(request(app).post('/api/conversations/chat').send({ message: 'hi', language: 'xx-unknown' }));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UNSUPPORTED_LANGUAGE');
    });

    it('deletes its own conversation and 404s otherwise', async () => {
      await establishPaidAccess(app, token, orgId, ['ai_strategy_generation', 'marketing_planning']);
      const created = await auth(request(app).post('/api/conversations/chat').send({ message: 'please delete this conversation' }));
      expect(created.status).toBe(200);
      const id: string = created.body.conversationId;
      expect(id).toMatch(/^conv_/);
      const del = await auth(request(app).delete(`/api/conversations/${id}`));
      expect(del.body.deleted).toBe(true);
      const gone = await auth(request(app).get('/api/conversations'));
      expect(gone.body.conversations.map((c: any) => c.id)).not.toContain(id);
      const missing = await auth(request(app).delete('/api/conversations/conv_missing'));
      expect(missing.status).toBe(404);
    });
  });

  describe('voice preferences + TTS honesty', () => {
    it('returns INR-first defaults with all 13 language options', async () => {
      const langs = await auth(request(app).get('/api/conversations/voice/languages'));
      expect(langs.body.languages.length).toBe(13);
      const prefs = await auth(request(app).get('/api/conversations/voice/preferences'));
      expect(prefs.body.preferences.inputLanguage).toBe('en-IN');
      expect(prefs.body.preferences.ttsEnabled).toBe(false);
    });

    it('rejects unsupported languages and voices', async () => {
      const bad = await auth(request(app).put('/api/conversations/voice/preferences').send({ inputLanguage: 'xx' }));
      expect(bad.status).toBe(400);
      const badVoice = await auth(request(app).put('/api/conversations/voice/preferences').send({ ttsVoice: 'Robot' }));
      expect(badVoice.status).toBe(400);
    });

    it('persists valid preferences org-wide', async () => {
      const res = await auth(
        request(app).put('/api/conversations/voice/preferences').send({ inputLanguage: 'hi', responseLanguage: 'te', ttsEnabled: true, ttsVoice: 'Puck' })
      );
      expect(res.status).toBe(200);
      expect(res.body.preferences.inputLanguage).toBe('hi');
      expect(res.body.preferences.responseLanguage).toBe('te');
      const again = await auth(request(app).get('/api/conversations/voice/preferences'));
      expect(again.body.preferences.ttsVoice).toBe('Puck');
    });

    it('TTS fails closed without a speech model (501, no fake audio)', async () => {
      // voice_synthesis gate: payment ✓ (starter) + voice_processing consent needed.
      await request(app).post('/api/privacy/consent').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId)
        .send({ purpose: 'voice_processing', consentNoticeVersion: 'test-v1' });
      const res = await auth(request(app).post('/api/conversations/voice/synthesize').send({ text: 'Hello' }));
      expect(res.status).toBe(501);
      expect(res.body.error.code).toBe('TTS_FAILED');
    });

    it('live-token fails closed without Live configuration (501)', async () => {
      const res = await auth(request(app).post('/api/conversations/voice/live-token').send({}));
      expect(res.status).toBe(501);
      expect(res.body.error.code).toBe('LIVE_UNAVAILABLE');
    });
  });

  describe('chat service validation', () => {
    it('rejects empty messages and foreign conversations', async () => {
      await expect(chatService.sendMessage(orgId, userId, { message: '   ', callerRole: 'owner' })).rejects.toThrow(/empty/);
      await expect(
        chatService.sendMessage(orgId, userId, { message: 'hi', conversationId: 'conv_nope', callerRole: 'owner' })
      ).rejects.toThrow(/not found/);
    });
  });

  describe('FluxLines source integrity', () => {
    const root = path.resolve(__dirname, '../../src/components');
    it('ships the complete ported component with original shaders', () => {
      const src = fs.readFileSync(path.join(root, 'FluxLines.tsx'), 'utf8');
      expect(src).toContain('#version 300 es');
      expect(src).toContain('uReveal');
      expect(src).toContain('uSwirl');
      expect(src).toContain("prefers-reduced-motion");
      expect(src).toContain("WEBGL_lose_context");
      expect(src).toContain('DavidHDev/react-bits');
      expect(src).toContain("flowDirection?: 'up' | 'down' | 'left' | 'right'");
      // User-supplied usage pattern props must exist.
      for (const prop of ['mouseInteraction', 'clickSwirl', 'rimWidth', 'lineWidth', 'glow']) {
        expect(src).toContain(prop);
      }
      const css = fs.readFileSync(path.join(root, 'FluxLines.css'), 'utf8');
      expect(css).toContain('.flux-lines-canvas');
    });

    it('mounts one shared backdrop in landing and workspace modes', () => {
      const appSrc = fs.readFileSync(path.resolve(__dirname, '../../src/App.tsx'), 'utf8');
      expect(appSrc).toContain('<TalosBackdrop mode="landing" />');
      expect(appSrc).toContain('<TalosBackdrop mode="workspace" />');
      const backdrop = fs.readFileSync(path.join(root, 'TalosBackdrop.tsx'), 'utf8');
      expect(backdrop).toContain('position');
      expect(backdrop).toContain('pointerEvents');
      expect(backdrop).toContain("'fixed'");
      expect(backdrop).toContain('workspace');
    });
  });

  it('records no cross-tenant leakage in stored messages', () => {
    const rows = getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM conversation_messages WHERE organization_id != ?`)
      .get(orgId) as { c: number };
    expect(rows.c).toBe(0);
  });
});
