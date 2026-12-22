import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import { AIOrchestratorService } from '../src/services/ai-orchestrator.service.js';
import { AIProviderError } from '../src/adapters/ai/openai-compatible.adapter.js';
import { DeterministicMockAIAdapter } from '../src/adapters/ai/deterministic-mock.adapter.js';
import { getDatabase } from '../src/db/connection.js';

/**
 * Provider routing + single-fallback-attempt tests.
 * Fallback fires at most once, only for retryable errors, and only when the
 * operator configured one. No silent degradation to mock.
 */
describe('AI provider routing and fallback', () => {
  let app: Express;
  let orgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;
    // Real org: platform_events.organization_id is a foreign key.
    const reg = await request(app).post('/api/auth/register').send({
      email: `ai_routing_${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'AI Router',
      organizationName: `AI Routing Org ${Date.now()}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    orgId = reg.body.organization.id;
    AIOrchestratorService.resetDailyUsage();
    AIOrchestratorService.resetAdapter();
  });

  afterAll(() => {
    AIOrchestratorService.resetAdapter();
    AIOrchestratorService.resetDailyUsage();
    (config as any).AI_FALLBACK_PROVIDER = 'none';
    cleanupTestDatabase();
  });

  it('uses the primary adapter when it succeeds (no fallback configured)', async () => {
    (config as any).AI_FALLBACK_PROVIDER = 'none';
    AIOrchestratorService.resetAdapter();
    const out = await AIOrchestratorService.meteredCall({
      organizationId: orgId,
      kind: 'generateText',
      runWith: (adapter) => adapter.generateText('hello'),
    });
    expect(typeof out).toBe('string');
    expect(AIOrchestratorService.getFallbackAdapter()).toBeNull();
  });

  it('fails closed with no fallback when the primary throws', async () => {
    (config as any).AI_FALLBACK_PROVIDER = 'none';
    AIOrchestratorService.setAdapter({
      providerName: 'failing-primary',
      generateText: async () => {
        throw new AIProviderError('primary down', { statusCode: 502, retryable: true });
      },
      generateStructured: async () => {
        throw new AIProviderError('primary down', { statusCode: 502, retryable: true });
      },
      transcribeAudio: async () => {
        throw new AIProviderError('primary down', { statusCode: 502, retryable: true });
      },
    } as any);
    await expect(
      AIOrchestratorService.meteredCall({
        organizationId: orgId,
        kind: 'generateText',
        runWith: (adapter) => adapter.generateText('hello'),
      })
    ).rejects.toThrow('primary down');
    AIOrchestratorService.resetAdapter();
  });

  it('retries once on the fallback for retryable errors and records it', async () => {
    (config as any).AI_FALLBACK_PROVIDER = 'mock';
    // Fallback to mock still consumes a real credit on success path? No:
    // mock is free. But the primary here is failing before any adapter use;
    // usedFallback executes the mock adapter, which is free. Grant cover anyway.
    const { CreditService } = await import('../src/services/credit.service.js');
    CreditService.grant(orgId, 'ai_call', 10, 'test-grant');
    AIOrchestratorService.resetAdapter();
    AIOrchestratorService.setAdapter({
      providerName: 'failing-primary',
      generateText: async () => {
        throw new AIProviderError('primary down', { statusCode: 502, retryable: true });
      },
      generateStructured: async () => {
        throw new AIProviderError('primary down', { statusCode: 502, retryable: true });
      },
      transcribeAudio: async () => {
        throw new AIProviderError('primary down', { statusCode: 502, retryable: true });
      },
    } as any);
    const out = await AIOrchestratorService.meteredCall({
      organizationId: orgId,
      kind: 'generateText',
      correlationId: 'fallback-probe',
      runWith: (adapter) => adapter.generateText('fallback should answer'),
    });
    expect(typeof out).toBe('string');
    expect((AIOrchestratorService.getFallbackAdapter() as any)?.providerName).toBe(
      new DeterministicMockAIAdapter().providerName
    );
    // Telemetry recorded the fallback path (provider prefixed, not silent).
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT metadata_json FROM platform_events WHERE organization_id = ? AND event_name = 'ai_call.completed' AND correlation_id = 'fallback-probe'`
      )
      .get(orgId) as any;
    const meta = JSON.parse(row.metadata_json);
    expect(meta.usedFallback).toBe(true);
    expect(String(meta.provider)).toMatch(/^fallback:/);
    AIOrchestratorService.resetAdapter();
    (config as any).AI_FALLBACK_PROVIDER = 'none';
  });

  it('does not fall back for non-retryable errors', async () => {
    (config as any).AI_FALLBACK_PROVIDER = 'mock';
    AIOrchestratorService.resetAdapter();
    AIOrchestratorService.setAdapter({
      providerName: 'auth-broken-primary',
      generateText: async () => {
        throw new AIProviderError('bad key', { statusCode: 502, retryable: false });
      },
      generateStructured: async () => {
        throw new AIProviderError('bad key', { statusCode: 502, retryable: false });
      },
      transcribeAudio: async () => {
        throw new AIProviderError('bad key', { statusCode: 502, retryable: false });
      },
    } as any);
    await expect(
      AIOrchestratorService.meteredCall({
        organizationId: orgId,
        kind: 'generateText',
        runWith: (adapter) => adapter.generateText('hello'),
      })
    ).rejects.toThrow('bad key');
    AIOrchestratorService.resetAdapter();
    (config as any).AI_FALLBACK_PROVIDER = 'none';
  });
});
