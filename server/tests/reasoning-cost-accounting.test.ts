import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import type { AIProviderAdapter } from '../src/adapters/ai/ai-provider.interface.js';
import { AIOrchestratorService } from '../src/services/ai-orchestrator.service.js';
import { CreditService } from '../src/services/credit.service.js';
import { telemetryService } from '../src/services/telemetry.service.js';
import { situationReasoningService } from '../src/intelligence/reasoning/situation.service.js';
import {
  CURRENT,
  PREVIOUS,
  createLabTenant,
  seedOrders,
  seedTelemetry,
} from './helpers/reasoning-lab.js';

/** Per-feature cost accounting: every metered call carries its feature, user
 * and campaign labels, and the summary reads them back per organization. */

class CountingAdapter implements AIProviderAdapter {
  readonly providerName = 'test-cost-adapter';
  getLastUsage() {
    return {
      promptTokens: 100,
      completionTokens: 40,
      totalTokens: 140,
      model: 'test-cost-model',
      estimatedCostUsd: 0.00042,
    };
  }
  async generateText(): Promise<string> {
    return 'Completed orders moved from 100 to 70 while clicks held steady near 8000, and the gap between traffic and purchases is now the open question.';
  }
  async generateStructured(): Promise<never> {
    throw new Error('not used');
  }
  async transcribeAudio(): Promise<never> {
    throw new Error('not used');
  }
}

const priorProvider = config.AI_PROVIDER;

describe('AI cost accounting', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
    (config as any).AI_PROVIDER = priorProvider;
    AIOrchestratorService.resetAdapter();
  });

  afterEach(() => {
    AIOrchestratorService.resetAdapter();
    (config as any).AI_PROVIDER = priorProvider;
  });

  it('attributes a reasoning narrative to its feature, user and model', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'costattr');
    seedOrders(db, t.organizationId, { window: PREVIOUS, count: 100, price: 60 });
    seedOrders(db, t.organizationId, { window: CURRENT, count: 70, price: 60 });
    seedTelemetry(db, t.organizationId, {
      window: PREVIOUS,
      spend: 4000,
      clicks: 8000,
      conversions: 160,
      revenue: 9600,
    });
    seedTelemetry(db, t.organizationId, {
      window: CURRENT,
      spend: 6000,
      clicks: 8200,
      conversions: 95,
      revenue: 8000,
    });
    CreditService.grant(t.organizationId, 'ai_call', 5, 'test: cost accounting');

    (config as any).AI_PROVIDER = 'openai';
    AIOrchestratorService.setAdapter(new CountingAdapter());

    const result = await situationReasoningService.investigate({
      organizationId: t.organizationId,
      question: 'Why did orders fall?',
      windowStart: CURRENT.start,
      windowEnd: CURRENT.end,
      narrative: 'on',
      persist: false,
      actorUserId: t.userId,
    });
    expect(result.metrics.providerCalls).toBe(1);

    const summary = telemetryService.aiUsageSummary(t.organizationId, 24);
    expect(summary.calls).toBe(1);
    expect(summary.tokensTotal).toBe(140);
    expect(summary.estimatedCostUsd).toBeCloseTo(0.00042, 8);
    expect(summary.byFeature['reasoning_narrative']?.calls).toBe(1);
    expect(summary.byModel['test-cost-model']?.calls).toBe(1);
    expect(summary.byUser[t.userId]?.calls).toBe(1);
  });

  it('keeps intelligence spend separate from media spend by feature label', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'costsplit');
    CreditService.grant(t.organizationId, 'ai_call', 5, 'test: cost accounting');
    (config as any).AI_PROVIDER = 'openai';
    AIOrchestratorService.setAdapter(new CountingAdapter());

    await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateText',
      feature: 'media_image_premium',
      campaignId: 'cmp_test',
      userId: t.userId,
      runWith: (adapter) => adapter.generateText('draft'),
    });
    await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateText',
      feature: 'reasoning_narrative',
      userId: t.userId,
      runWith: (adapter) => adapter.generateText('narrate'),
    });

    const summary = telemetryService.aiUsageSummary(t.organizationId, 24);
    expect(summary.calls).toBe(2);
    expect(summary.byFeature['media_image_premium']?.calls).toBe(1);
    expect(summary.byFeature['reasoning_narrative']?.calls).toBe(1);
    // Tenant isolation: another org sees none of this spend.
    const other = createLabTenant(db, 'costother');
    expect(telemetryService.aiUsageSummary(other.organizationId, 24).calls).toBe(0);
  });
});
