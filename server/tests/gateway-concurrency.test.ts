import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import type { AIProviderAdapter } from '../src/adapters/ai/ai-provider.interface.js';
import { AIOrchestratorService } from '../src/services/ai-orchestrator.service.js';
import { CreditService } from '../src/services/credit.service.js';
import { aiBudgetService } from '../src/services/ai-budget.service.js';
import { createLabTenant } from './helpers/reasoning-lab.js';

/**
 * Gateway concurrency and financial safety.
 *
 * Proves the two guarantees the milestone requires: (1) concurrent metered
 * calls cannot overspend a monthly budget — the check, provider run and
 * accounting write are one per-organization critical section, and the cap is
 * enforced against spend + the job's pre-generation estimate; (2) one
 * logical generation runs the provider exactly once — concurrent or retried
 * duplicates replay the stored result, failures release the claim and refund
 * quota so a retry is allowed.
 */

class ProbeAdapter implements AIProviderAdapter {
  readonly providerName = 'concurrency-probe';
  calls = 0;
  constructor(
    private cost: number,
    private delayMs = 0
  ) {}
  getLastUsage() {
    return {
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
      model: 'probe-model',
      estimatedCostUsd: this.cost,
    };
  }
  async generateText(): Promise<string> {
    throw new Error('use runWith');
  }
  async generateStructured(): Promise<never> {
    throw new Error('not used');
  }
  async transcribeAudio(): Promise<never> {
    throw new Error('not used');
  }
  async run(): Promise<string> {
    this.calls += 1;
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    return `probe-result-${this.calls}`;
  }
}

describe('AI gateway concurrency and financial safety', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('concurrent requests cannot overspend a monthly cap', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'budgetrace');
    CreditService.grant(t.organizationId, 'ai_call', 50, 'test: budget race');
    // Cap $1.00, actual cost $0.30, estimate $0.25: spend + estimate blocks
    // the 4th job, so exactly 3 succeed and spend stays under the cap.
    aiBudgetService.set(t.organizationId, { monthlyUsdCap: 1.0 });
    const probe = new ProbeAdapter(0.3, 20);

    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        AIOrchestratorService.meteredCall({
          organizationId: t.organizationId,
          kind: 'generateText',
          feature: 'concurrency_probe',
          userId: t.userId,
          estimatedCostUsd: 0.25,
          adapter: probe,
          runWith: () => probe.run(),
        })
          .then((result) => ({ ok: true as const, result }))
          .catch((err: any) => ({ ok: false as const, code: err?.code as string }))
      )
    );

    const succeeded = attempts.filter((a) => a.ok);
    const blocked = attempts.filter((a) => !a.ok);
    expect(succeeded.length).toBe(3);
    expect(blocked.length).toBe(7);
    expect(blocked.every((b) => !b.ok && (b as any).code === 'AI_BUDGET_EXCEEDED')).toBe(true);
    // Accounting records provider-reported actuals, never the estimates.
    expect(aiBudgetService.monthSpend(t.organizationId).total).toBeCloseTo(0.9, 6);
  });

  it('budgets are per-organization and shared across its users', async () => {
    const db = getDatabase();
    const capped = createLabTenant(db, 'budgetcapped');
    const free = createLabTenant(db, 'budgetfree');
    CreditService.grant(capped.organizationId, 'ai_call', 50, 'test: budget race');
    CreditService.grant(free.organizationId, 'ai_call', 50, 'test: budget race');
    aiBudgetService.set(capped.organizationId, { monthlyUsdCap: 0.5 });
    const probe = new ProbeAdapter(0.3);

    // Two different users of the same org share one budget: first spends,
    // second is refused.
    const first = await AIOrchestratorService.meteredCall({
      organizationId: capped.organizationId,
      kind: 'generateText',
      feature: 'concurrency_probe',
      userId: capped.userId,
      estimatedCostUsd: 0.25,
      adapter: probe,
      runWith: () => probe.run(),
    });
    expect(first).toMatch(/probe-result-/);
    await expect(
      AIOrchestratorService.meteredCall({
        organizationId: capped.organizationId,
        kind: 'generateText',
        feature: 'concurrency_probe',
        userId: `other_${capped.userId}`,
        estimatedCostUsd: 0.25,
        adapter: probe,
        runWith: () => probe.run(),
      })
    ).rejects.toMatchObject({ code: 'AI_BUDGET_EXCEEDED' });

    // A different organization with no cap is unaffected.
    const other = await AIOrchestratorService.meteredCall({
      organizationId: free.organizationId,
      kind: 'generateText',
      feature: 'concurrency_probe',
      userId: free.userId,
      adapter: probe,
      runWith: () => probe.run(),
    });
    expect(other).toMatch(/probe-result-/);
  });

  it('concurrent duplicates run the provider once and share the result', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'idemconcurrent');
    CreditService.grant(t.organizationId, 'ai_call', 5, 'test: idempotency');
    const probe = new ProbeAdapter(0.05, 30);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        AIOrchestratorService.meteredCall({
          organizationId: t.organizationId,
          kind: 'generateImage',
          feature: 'media_image_budget',
          userId: t.userId,
          idempotencyKey: 'race-key-1',
          consumeCredit: { kind: 'ai_call', amount: 1, reason: 'test: race' },
          adapter: probe,
          runWith: () => probe.run(),
        })
      )
    );

    expect(new Set(results).size).toBe(1);
    expect(probe.calls).toBe(1);
    // One quota unit for one logical generation, one accounting event.
    expect(CreditService.balance(t.organizationId, 'ai_call')).toBe(4);
    const rows = db
      .prepare(`SELECT COUNT(*) AS n FROM platform_events WHERE organization_id = ? AND event_name = 'ai_call.completed'`)
      .get(t.organizationId) as { n: number };
    expect(rows.n).toBe(1);
  });

  it('sequential replay returns the stored result without new spend', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'idemreplay');
    CreditService.grant(t.organizationId, 'ai_call', 5, 'test: idempotency');
    const probe = new ProbeAdapter(0.05);

    const first = await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateImage',
      feature: 'media_image_budget',
      userId: t.userId,
      idempotencyKey: 'replay-key-1',
      consumeCredit: { kind: 'ai_call', amount: 1, reason: 'test: replay' },
      adapter: probe,
      runWith: () => probe.run(),
    });
    const second = await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateImage',
      feature: 'media_image_budget',
      userId: t.userId,
      idempotencyKey: 'replay-key-1',
      consumeCredit: { kind: 'ai_call', amount: 1, reason: 'test: replay' },
      adapter: probe,
      runWith: () => probe.run(),
    });

    expect(second).toBe(first);
    expect(probe.calls).toBe(1);
    expect(CreditService.balance(t.organizationId, 'ai_call')).toBe(4);
  });

  it('failed jobs refund quota, release the claim, and allow retry', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'idemretry');
    CreditService.grant(t.organizationId, 'ai_call', 2, 'test: idempotency');
    const probe = new ProbeAdapter(0.05);
    let failNext = true;

    await expect(
      AIOrchestratorService.meteredCall({
        organizationId: t.organizationId,
        kind: 'generateImage',
        feature: 'media_image_budget',
        userId: t.userId,
        idempotencyKey: 'retry-key-1',
        consumeCredit: { kind: 'ai_call', amount: 1, reason: 'test: retry' },
        adapter: probe,
        runWith: async () => {
          if (failNext) {
            failNext = false;
            throw new Error('provider blew up');
          }
          return probe.run();
        },
      })
    ).rejects.toThrow('provider blew up');

    // Quota refunded, claim released, failure recorded.
    expect(CreditService.balance(t.organizationId, 'ai_call')).toBe(2);
    const failed = db
      .prepare(`SELECT COUNT(*) AS n FROM platform_events WHERE organization_id = ? AND event_name = 'ai_call.failed'`)
      .get(t.organizationId) as { n: number };
    expect(failed.n).toBe(1);

    const retried = await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateImage',
      feature: 'media_image_budget',
      userId: t.userId,
      idempotencyKey: 'retry-key-1',
      consumeCredit: { kind: 'ai_call', amount: 1, reason: 'test: retry' },
      adapter: probe,
      runWith: () => probe.run(),
    });
    expect(retried).toMatch(/probe-result-/);
    expect(CreditService.balance(t.organizationId, 'ai_call')).toBe(1);
  });

  it('a fresh in-flight claim rejects duplicates; a stale claim is taken over', async () => {
    const db = getDatabase();
    const t = createLabTenant(db, 'idemstale');
    CreditService.grant(t.organizationId, 'ai_call', 5, 'test: idempotency');
    const probe = new ProbeAdapter(0.05);

    // Another worker holds a fresh claim: duplicate is rejected, nothing runs.
    db.prepare(
      `INSERT INTO ai_generation_jobs (organization_id, idempotency_key, status, kind, feature) VALUES (?, ?, 'started', 'generateImage', 'media_image_budget')`
    ).run(t.organizationId, 'held-key');
    await expect(
      AIOrchestratorService.meteredCall({
        organizationId: t.organizationId,
        kind: 'generateImage',
        feature: 'media_image_budget',
        userId: t.userId,
        idempotencyKey: 'held-key',
        adapter: probe,
        runWith: () => probe.run(),
      })
    ).rejects.toMatchObject({ code: 'GENERATION_IN_PROGRESS' });
    expect(probe.calls).toBe(0);
    expect(CreditService.balance(t.organizationId, 'ai_call')).toBe(5);

    // A stale claim (worker died an hour ago) is taken over and completes.
    db.prepare(
      `INSERT INTO ai_generation_jobs (organization_id, idempotency_key, status, kind, feature, created_at, updated_at) VALUES (?, ?, 'started', 'generateImage', 'media_image_budget', datetime('now', '-1 hour'), datetime('now', '-1 hour'))`
    ).run(t.organizationId, 'stale-key');
    const out = await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateImage',
      feature: 'media_image_budget',
      userId: t.userId,
      idempotencyKey: 'stale-key',
      consumeCredit: { kind: 'ai_call', amount: 1, reason: 'test: stale' },
      adapter: probe,
      runWith: () => probe.run(),
    });
    expect(out).toMatch(/probe-result-/);
    expect(CreditService.balance(t.organizationId, 'ai_call')).toBe(4);
  });
});
