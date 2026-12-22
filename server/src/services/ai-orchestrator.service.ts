import { config } from '../config.js';
import type { AIProviderAdapter } from '../adapters/ai/ai-provider.interface.js';
import { DeterministicMockAIAdapter } from '../adapters/ai/deterministic-mock.adapter.js';
import { OpenAICompatibleAIAdapter } from '../adapters/ai/openai-compatible.adapter.js';
import { GeminiAIAdapter } from '../adapters/ai/gemini.adapter.js';
import { getDb } from '../db/connection.js';
import { AppError } from '../middleware/errorHandler.js';
import { estimateMediaCost } from '../ai/provider-catalog.js';
import { rateForModel } from '../economics/model-pricing.js';
import { aiBudgetService } from './ai-budget.service.js';
import { telemetryService } from './telemetry.service.js';
import { aiObservabilityService, type AiGenerationSummary, type AiTraceScope } from './ai-observability.service.js';
import { CreditService } from './credit.service.js';

function resolveModel(provider: string): string {
  if (config.AI_MODEL) return config.AI_MODEL;
  if (provider === 'gemini') return config.GEMINI_PRIMARY_MODEL;
  return 'gpt-4o-mini';
}

function resolveBaseUrl(provider: string): string {
  if (config.AI_BASE_URL) return config.AI_BASE_URL;
  return 'https://api.openai.com/v1';
}

/**
 * Effective provider: explicit AI_PROVIDER wins; 'auto' (default) prefers
 * Gemini when its server-side key exists, then OpenAI-compatible, else the
 * honestly-labeled deterministic mock. Mock is the last resort, never the
 * primary — but it is the only honest option without any provider key.
 */
export function resolveEffectiveProvider(): 'gemini' | 'openai' | 'mock' {
  if (config.AI_PROVIDER === 'gemini' || config.AI_PROVIDER === 'openai' || config.AI_PROVIDER === 'mock') {
    return config.AI_PROVIDER;
  }
  if (config.GEMINI_API_KEY) return 'gemini';
  if (config.AI_API_KEY) return 'openai';
  return 'mock';
}

export class AIOrchestratorService {
  private static adapterInstance: AIProviderAdapter | null = null;
  private static fallbackInstance: AIProviderAdapter | null = null;

  /**
   * Per-organization serialization for metered work. Budget enforcement is
   * a check-then-act read (telemetry spend) followed by a provider call and
   * an accounting write; without serialization, concurrent requests all
   * pass the check before any write lands and the cap overshoots. Holding
   * one org's lock from check through accounting makes overspend
   * impossible in this single-process deployment (node:sqlite has a single
   * writer anyway). Cross-tenant calls never share a lock. A future
   * multi-instance gateway would need a database advisory lock here instead.
   */
  private static orgLocks = new Map<string, Promise<void>>();

  private static async withOrgLock<T>(organizationId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.orgLocks.get(organizationId);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = (prev ?? Promise.resolve()).then(() => gate);
    this.orgLocks.set(organizationId, tail);
    if (prev) await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.orgLocks.get(organizationId) === tail) this.orgLocks.delete(organizationId);
    }
  }

  /**
   * A claimed job older than this is treated as orphaned (worker died
   * mid-flight): the next request with the same key takes it over instead
   * of failing forever. Successful jobs stay replayable indefinitely.
   */
  private static readonly CLAIM_TTL_MS = 15 * 60 * 1000;

  private static claimRow(organizationId: string, idempotencyKey: string): any {
    return (getDb() as any)
      .prepare(`SELECT status, result_json, estimated_cost_usd, updated_at FROM ai_generation_jobs WHERE organization_id = ? AND idempotency_key = ?`)
      .get(organizationId, idempotencyKey) as any;
  }

  private static claimAgeMs(updatedAt: unknown): number | null {
    const ms = Date.parse(String(updatedAt ?? '').replace(' ', 'T') + 'Z');
    return Number.isFinite(ms) ? Date.now() - ms : null;
  }

  /**
   * Stored result of a completed keyed generation, for idempotent replay
   * without touching credits or providers. Null when no completed job
   * exists (or its result was too large to snapshot) — the caller then
   * proceeds into the gateway, which enforces claim/in-flight rules.
   */
  public static findCompletedJob(
    organizationId: string,
    idempotencyKey: string
  ): { result: unknown; estimatedCostUsd: number | null } | null {
    try {
      const row = this.claimRow(organizationId, idempotencyKey);
      if (!row || row.status !== 'completed' || !row.result_json) return null;
      return { result: JSON.parse(row.result_json), estimatedCostUsd: row.estimated_cost_usd ?? null };
    } catch {
      return null;
    }
  }

  /**
   * Claim an idempotency key for this generation (must run inside the org
   * lock, fully synchronous). Rejects in-flight duplicates with 409 and
   * rejects replays whose result was too large to snapshot with 409.
   * Consumes the requested quota with the claim so one logical generation
   * costs quota exactly once; a failed quota check releases the claim.
   * Returns what was pre-consumed (for refund on failure) or null.
   */
  private static claimKeyedJob(input: {
    organizationId: string;
    kind: string;
    feature?: string;
    userId?: string;
    campaignId?: string;
    idempotencyKey?: string;
    consumeCredit?: { kind: 'ai_call' | 'video_credit'; amount: number; reason: string };
  }): { kind: 'ai_call' | 'video_credit'; amount: number } | null {
    const db = getDb();
    const key = input.idempotencyKey!;
    const existing = this.claimRow(input.organizationId, key);
    if (existing?.status === 'completed') {
      throw new AppError(409, 'GENERATION_ALREADY_COMPLETED', 'This idempotency key already completed, but its result was too large to replay. Use a new key.', { key });
    }
    if (existing?.status === 'started') {
      const age = this.claimAgeMs(existing.updated_at);
      if (age === null || age <= this.CLAIM_TTL_MS) {
        throw new AppError(409, 'GENERATION_IN_PROGRESS', 'An identical generation is already running for this idempotency key.', { key });
      }
      db.prepare(`DELETE FROM ai_generation_jobs WHERE organization_id = ? AND idempotency_key = ?`).run(input.organizationId, key);
    }
    const claimed = db
      .prepare(`INSERT OR IGNORE INTO ai_generation_jobs (organization_id, idempotency_key, status, kind, feature, user_id, campaign_id) VALUES (?, ?, 'started', ?, ?, ?, ?)`)
      .run(input.organizationId, key, input.kind, input.feature ?? input.kind, input.userId ?? null, input.campaignId ?? null) as unknown as { changes: number };
    if (claimed.changes === 0) {
      throw new AppError(409, 'GENERATION_IN_PROGRESS', 'An identical generation is already running for this idempotency key.', { key });
    }
    if (input.consumeCredit) {
      try {
        CreditService.consume(input.organizationId, input.consumeCredit.kind, input.consumeCredit.amount, input.consumeCredit.reason, input.userId);
      } catch (err) {
        db.prepare(`DELETE FROM ai_generation_jobs WHERE organization_id = ? AND idempotency_key = ?`).run(input.organizationId, key);
        throw err;
      }
      return { kind: input.consumeCredit.kind, amount: input.consumeCredit.amount };
    }
    return null;
  }

  /** Snapshot a completed keyed job; oversized results stay un-replayable. */
  private static completeKeyedJob(input: { organizationId: string; idempotencyKey?: string }, result: unknown, estimatedCostUsd: number | null): void {
    if (!input.idempotencyKey) return;
    try {
      let snapshot: string | null = null;
      try {
        const s = JSON.stringify(result);
        if (s && s.length <= 16384) snapshot = s;
      } catch {
        snapshot = null;
      }
      (getDb() as any)
        .prepare(`UPDATE ai_generation_jobs SET status = 'completed', result_json = ?, estimated_cost_usd = ?, updated_at = datetime('now') WHERE organization_id = ? AND idempotency_key = ?`)
        .run(snapshot, estimatedCostUsd, input.organizationId, input.idempotencyKey);
    } catch {
      // Best effort: accounting already recorded the spend below.
    }
  }

  /** Release a started claim and refund pre-consumed quota (both best effort). */
  private static releaseKeyedJob(
    input: { organizationId: string; userId?: string; idempotencyKey?: string },
    preConsumed: { kind: 'ai_call' | 'video_credit'; amount: number } | null
  ): void {
    if (!input.idempotencyKey) return;
    try {
      (getDb() as any)
        .prepare(`DELETE FROM ai_generation_jobs WHERE organization_id = ? AND idempotency_key = ? AND status = 'started'`)
        .run(input.organizationId, input.idempotencyKey);
    } catch {
      // Best effort: a stale claim expires via TTL takeover.
    }
    if (preConsumed) {
      try {
        CreditService.grant(input.organizationId, preConsumed.kind, preConsumed.amount, 'refund: keyed generation failed before completion', input.userId);
      } catch {
        // Best effort: operator can reconcile from ai_call.failed events.
      }
    }
  }

  private static buildAdapter(
    provider: string,
    apiKey: string | undefined,
    baseUrl: string | undefined,
    model: string | undefined
  ): AIProviderAdapter {
    if (provider === 'gemini') {
      const key = config.GEMINI_API_KEY || apiKey;
      if (!key) {
        throw new Error(
          `AI provider 'gemini' is configured but GEMINI_API_KEY is missing. Set the server-side key or switch to AI_PROVIDER=mock for deterministic offline behavior. refusing to silently present mock output as real AI.`
        );
      }
      return new GeminiAIAdapter(key, config.GEMINI_TIMEOUT_MS);
    }
    if (provider === 'openai') {
      if (!apiKey) {
        throw new Error(
          `AI provider 'openai' is configured but its API key is missing. Set the server-side key or switch to AI_PROVIDER=mock for deterministic offline behavior. refusing to silently present mock output as real AI.`
        );
      }
      return new OpenAICompatibleAIAdapter(
        apiKey,
        baseUrl || resolveBaseUrl(provider),
        model || resolveModel(provider),
        config.AI_TIMEOUT_MS,
        config.AI_MAX_RETRIES
      );
    }
    return new DeterministicMockAIAdapter();
  }

  public static getAdapter(): AIProviderAdapter {
    if (!this.adapterInstance) {
      this.adapterInstance = this.buildAdapter(resolveEffectiveProvider(), config.AI_API_KEY, config.AI_BASE_URL, config.AI_MODEL);
    }
    return this.adapterInstance;
  }

  /**
   * Optional fallback provider (e.g. primary gemini → fallback openai, or
   * primary openai → fallback mock for drills). Returns null when no
   * fallback is configured. Never auto-falls-back to mock unless the
   * operator explicitly configures `AI_FALLBACK_PROVIDER=mock`.
   */
  public static getFallbackAdapter(): AIProviderAdapter | null {
    const fallback = config.AI_FALLBACK_PROVIDER;
    if (!fallback || fallback === 'none') return null;
    if (!this.fallbackInstance) {
      this.fallbackInstance = this.buildAdapter(fallback, config.AI_FALLBACK_API_KEY, config.AI_FALLBACK_BASE_URL, config.AI_FALLBACK_MODEL);
    }
    return this.fallbackInstance;
  }

  public static setAdapter(adapter: AIProviderAdapter): void {
    this.adapterInstance = adapter;
  }

  /**
   * Metered AI invocation: records provider, model, prompt size, duration,
   * and outcome to telemetry. Never records prompt content (business data).
   * Token counts are NOT captured — the adapter interface does not surface
   * provider usage, so spend must be reconciled against the provider invoice.
   * Callers wrap their adapter call and always report, success or failure.
   */
  /** Per-org daily AI call counts (UTC date). Per-process memory; see config note. */
  private static dailyUsage = new Map<string, { date: string; count: number; tokens: number }>();

  /** Test-only: reset in-memory daily counters. */
  public static resetDailyUsage(): void {
    this.dailyUsage.clear();
  }

  public static getDailyUsage(organizationId: string): { date: string; count: number; tokens: number } {
    const today = new Date().toISOString().slice(0, 10);
    const entry = this.dailyUsage.get(organizationId);
    if (!entry || entry.date !== today) {
      const fresh = { date: today, count: 0, tokens: 0 };
      this.dailyUsage.set(organizationId, fresh);
      return fresh;
    }
    return entry;
  }

  /**
   * Routed, metered AI invocation with single fallback attempt.
   * `runWith` receives the selected adapter so the same call can be retried
   * on the fallback provider without the caller branching. Fallback fires
   * at most once, only for retryable provider errors, and only when the
   * operator configured one. Legacy `fn` callers always use the primary.
   */
  public static async meteredCall<T>(input: {
    organizationId: string;
    kind:
      | 'generateText'
      | 'generateStructured'
      | 'generateWithTools'
      | 'transcribeAudio'
      | 'synthesizeSpeech'
      | 'generateImage'
      | 'generateVideo';
    promptChars?: number;
    correlationId?: string;
    /** Cost dimensions: which product feature, user and campaign (if any) caused this spend. */
    feature?: string;
    userId?: string;
    campaignId?: string;
    /**
     * Caller-supplied idempotency key for the generation. The gateway
     * claims the key before spending quota or calling providers: a replay
     * returns the stored result, a concurrent duplicate is rejected, and
     * the completed event keeps its dedupe key so accounting cannot double
     * count a retried job.
     */
    idempotencyKey?: string;
    /**
     * Quota to consume atomically with the generation claim, before the
     * provider runs. Failed or duplicate-rejected jobs refund it, so one
     * logical generation costs quota exactly once. Omit for paths that
     * consume quota themselves (legacy) or spend nothing (mocks).
     */
    consumeCredit?: { kind: 'ai_call' | 'video_credit'; amount: number; reason: string };
    /**
     * Pre-generation cost estimate for the job asking admission. The budget
     * gate enforces spend + estimate against the cap, so a job that would
     * overshoot is refused before providers or quota are touched.
     */
    estimatedCostUsd?: number | null;
    fn?: () => Promise<T>;
    runWith?: (adapter: AIProviderAdapter) => Promise<T>;
    /**
     * Explicit adapter override (e.g. the Governance critic's Nemotron
     * adapter). Metering, credits, telemetry and Langfuse tracing stay in this
     * one path; only the provider is swapped. An explicit adapter never falls
     * back to the product's provider. `modelLabel` names the model in events
     * when the provider reports no usage of its own.
     */
    adapter?: AIProviderAdapter;
    modelLabel?: string;
  }): Promise<T> {
    // Spend guard: refuse new AI work once the org's daily budget is spent.
    const limit = config.AI_DAILY_CALL_LIMIT;
    if (limit > 0) {
      const usage = this.getDailyUsage(input.organizationId);
      if (usage.count >= limit) {
        throw new Error(
          `AI usage limit reached for today (${limit} calls). Quota resets at midnight UTC. ` +
          `Contact support to raise the limit.`
        );
      }
    }
    // One trace per AI task. Observability is optional: with Langfuse
    // unconfigured the scope is a pass-through and behaviour is unchanged.
    return aiObservabilityService.traceAiCall(
      {
        organizationId: input.organizationId,
        kind: input.kind,
        promptChars: input.promptChars,
        correlationId: input.correlationId,
      },
      (scope) => this.executeMetered(input, scope)
    );
  }

  private static async executeMetered<T>(
    input: {
      organizationId: string;
      kind:
        | 'generateText'
        | 'generateStructured'
        | 'generateWithTools'
        | 'transcribeAudio'
        | 'synthesizeSpeech'
        | 'generateImage'
        | 'generateVideo';
      promptChars?: number;
      correlationId?: string;
      feature?: string;
      userId?: string;
      campaignId?: string;
      idempotencyKey?: string;
      consumeCredit?: { kind: 'ai_call' | 'video_credit'; amount: number; reason: string };
      estimatedCostUsd?: number | null;
      fn?: () => Promise<T>;
      runWith?: (adapter: AIProviderAdapter) => Promise<T>;
      adapter?: AIProviderAdapter;
      modelLabel?: string;
    },
    scope: AiTraceScope
  ): Promise<T> {
    // Serialized per organization: the budget check, the provider call and
    // the accounting write are one critical section, so concurrent requests
    // cannot all pass the check before any spend is recorded (see withOrgLock).
    return this.withOrgLock(input.organizationId, async (): Promise<T> => {
    // Monthly budget enforcement: a breached cap blocks new metered work
    // with an explicit error before any provider is touched.
    const blocked = aiBudgetService.checkBlocked(input.organizationId, input.feature ?? input.kind, input.estimatedCostUsd ?? null);
    if (blocked) {
      throw new AppError(402, 'AI_BUDGET_EXCEEDED', `Monthly AI budget exceeded: ${blocked}`, {
        feature: input.feature ?? input.kind,
      });
    }
    // Idempotent replay: a completed job with this key returns its stored
    // result without spending quota or calling providers. Otherwise claim
    // the key now (synchronously — no awaits between check and insert, so
    // no two callers in this process can both claim it).
    let preConsumed: { kind: 'ai_call' | 'video_credit'; amount: number } | null = null;
    if (input.idempotencyKey) {
      const replay = AIOrchestratorService.findCompletedJob(input.organizationId, input.idempotencyKey);
      if (replay) return replay.result as T;
      preConsumed = AIOrchestratorService.claimKeyedJob(input);
    }
    const status = this.getProviderStatus();
    const started = Date.now();
    const execute = input.runWith || ((_adapter: AIProviderAdapter) => input.fn!());
    // Each provider attempt is its own generation observation, so a fallback
    // shows up as two steps in the trace instead of one anonymous call.
    const runProvider = (adapter: AIProviderAdapter) =>
      scope.generation(
        () => execute(adapter),
        () => this.summarizeAdapter(adapter)
      );
    let usedFallback = false;
    let activeAdapter = input.adapter ?? this.getAdapter();
    const providerLabel = (adapter: AIProviderAdapter) =>
      usedFallback ? `fallback:${config.AI_FALLBACK_PROVIDER}` : adapter.providerName;
    const modelLabel = (reported: { model?: string } | null) =>
      reported?.model || input.modelLabel || status.model;
    try {
      let result: T;
      try {
        result = await runProvider(activeAdapter);
      } catch (primaryErr: any) {
        const fallback = this.getFallbackAdapter();
        const retryable = primaryErr?.retryable !== false;
        // An explicit adapter is a deliberate choice, not a routing decision:
        // never swap it for a different provider behind the caller's back.
        if (input.adapter || !fallback || !retryable || !input.runWith) throw primaryErr;
        usedFallback = true;
        activeAdapter = fallback;
        result = await runProvider(fallback);
      }
      const reported = activeAdapter.getLastUsage?.() || null;
      const bucket = this.getDailyUsage(input.organizationId);
      bucket.count += 1;
      if (reported) bucket.tokens += reported.totalTokens;
      // Credit enforcement. Declared quota (consumeCredit) is the charge for
      // media/quota-declared work: keyed jobs paid it atomically with the
      // claim, unkeyed jobs pay it here after success. A declared ai_call
      // quota replaces the legacy per-call charge (one image costs one
      // ai_call, not two); a declared video quota rides alongside it.
      // Legacy path (no declared quota): only work actually done by a real
      // provider consumes 1 ai_call — mock executions are free drills.
      // Insufficient balance throws here, recorded as ai_call.failed below.
      const workedByMock = activeAdapter.providerName === 'deterministic-mock';
      const declaredAiCall = input.consumeCredit?.kind === 'ai_call' || preConsumed?.kind === 'ai_call';
      // Quota due after a successful run: the declared quota for unkeyed
      // jobs (keyed jobs already paid with the claim), plus the legacy
      // ai_call charge whenever real provider work ran and no declared
      // ai_call quota covers it.
      const quotaDue: Array<{ kind: 'ai_call' | 'video_credit'; amount: number; reason: string }> = [];
      if (input.consumeCredit && !preConsumed) quotaDue.push(input.consumeCredit);
      if (!workedByMock && !declaredAiCall) quotaDue.push({ kind: 'ai_call', amount: 1, reason: `ai_use:${input.kind}` });
      for (const due of quotaDue) {
        try {
          CreditService.consume(input.organizationId, due.kind, due.amount, due.reason, input.userId);
        } catch (creditErr: any) {
          telemetryService.recordEvent({
            organizationId: input.organizationId,
            eventName: 'ai_call.failed',
            correlationId: input.correlationId,
            outcome: input.kind,
            durationMs: Date.now() - started,
            metadata: { provider: providerLabel(activeAdapter), error: String(creditErr?.message || creditErr).slice(0, 200) },
          });
          throw creditErr;
        }
      }
      telemetryService.recordEvent({
        organizationId: input.organizationId,
        eventName: 'ai_call.completed',
        correlationId: input.correlationId,
        outcome: input.kind,
        durationMs: Date.now() - started,
        metadata: {
          provider: providerLabel(activeAdapter),
          model: modelLabel(reported),
          mock: status.mock && !usedFallback && !input.adapter,
          usedFallback,
          // NOTE: telemetry drops keys matching /prompt|token|.../ — these
          // aliases keep token accounting visible in operational events.
          inputChars: input.promptChars ?? 0,
          inputTokens: reported?.promptTokens ?? null,
          outputTokens: reported?.completionTokens ?? null,
          tokensTotal: reported?.totalTokens ?? null,
          thoughtTokens: reported?.thoughtTokens ?? null,
          feature: input.feature ?? input.kind,
          userId: input.userId ?? null,
          campaignId: input.campaignId ?? null,
          cachedTokens: reported?.cachedTokens ?? null,
          estimatedCostUsd: reported?.estimatedCostUsd ?? null,
          usageReported: Boolean(reported),
        },
        // Retried or interrupted jobs replaying the same key cannot
        // double-count one generation: INSERT OR IGNORE keeps the first.
        dedupeKey: input.idempotencyKey ? `ai_call:${input.organizationId}:${input.idempotencyKey}` : undefined,
      });
      // Trace-root outcome: what the task produced and how much it cost.
      scope.succeed({
        status: 'ok',
        provider: providerLabel(activeAdapter),
        model: modelLabel(reported),
        mock: workedByMock,
        usedFallback,
        durationMs: Date.now() - started,
        totalTokens: reported?.totalTokens ?? null,
        estimatedCostUsd: reported?.estimatedCostUsd ?? null,
      });
      if (input.idempotencyKey) {
        AIOrchestratorService.completeKeyedJob(input, result, reported?.estimatedCostUsd ?? null);
      }
      return result;
    } catch (err) {
      // Failed keyed jobs release their claim (a retry is allowed) and
      // refund pre-consumed quota; the failure is still recorded below.
      AIOrchestratorService.releaseKeyedJob(input, preConsumed);
      telemetryService.recordEvent({
        organizationId: input.organizationId,
        eventName: 'ai_call.failed',
        correlationId: input.correlationId,
        outcome: input.kind,
        durationMs: Date.now() - started,
        metadata: {
          provider: providerLabel(activeAdapter),
          model: modelLabel(null),
          mock: status.mock && !input.adapter,
          inputChars: input.promptChars ?? 0,
          feature: input.feature ?? input.kind,
          userId: input.userId ?? null,
          campaignId: input.campaignId ?? null,
          error: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
        },
      });
      scope.fail(err);
      throw err;
    }
    });
  }

  /** Token/cost/model facts for the generation observation of one attempt. */
  private static summarizeAdapter(adapter: AIProviderAdapter): AiGenerationSummary | null {
    const usage = adapter.getLastUsage?.() || null;
    if (!usage) return { provider: adapter.providerName };
    return {
      provider: adapter.providerName,
      model: usage.model,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      totalTokens: usage.totalTokens,
      cachedTokens: usage.cachedTokens ?? null,
      estimatedCostUsd: usage.estimatedCostUsd ?? null,
    };
  }

  public static resetAdapter(): void {
    this.adapterInstance = null;
    this.fallbackInstance = null;
  }

  /**
   * Pre-generation cost estimate for operator approval and budget display.
   *
   * Media estimates come from observed catalog rates; text estimates from
   * projected tokens via planning rates. A null return means "cannot
   * estimate" — callers that require an estimate must refuse to proceed
   * rather than spend blind. Never a charge: provider invoices govern.
   */
  public static estimateGenerationCost(input: {
    kind: 'generateText' | 'generateStructured' | 'generateWithTools' | 'transcribeAudio' | 'synthesizeSpeech' | 'generateImage' | 'generateVideo';
    model?: string;
    mediaEntry?: 'image_premium' | 'image_budget' | 'video_preferred' | 'video_alternative';
    mediaUnits?: number;
    projectedInputTokens?: number;
    projectedOutputTokens?: number;
  }): number | null {
    if (input.kind === 'generateImage' || input.kind === 'generateVideo') {
      if (!input.mediaEntry || !input.mediaUnits) return null;
      return estimateMediaCost(input.mediaEntry, input.mediaUnits);
    }
    if (
      input.projectedInputTokens === undefined &&
      input.projectedOutputTokens === undefined
    ) {
      return null;
    }
    const rate = rateForModel(input.model);
    const inTok = Math.max(0, Math.floor(input.projectedInputTokens ?? 0));
    const outTok = Math.max(0, Math.floor(input.projectedOutputTokens ?? 0));
    return Math.round((((inTok / 1000) * rate.inputPer1kUsd + (outTok / 1000) * rate.outputPer1kUsd) * 1_000_000)) / 1_000_000;
  }

  /**
   * Provider transparency for UIs and health checks. Never exposes the key.
   * Callers use `mock: true` to label deterministic output honestly.
   */
  public static getProviderStatus(): {
    provider: string;
    model: string;
    configured: boolean;
    mock: boolean;
    baseUrlConfigured: boolean;
  } {
    const effective = resolveEffectiveProvider();
    const mock = effective === 'mock';
    return {
      provider: mock ? 'deterministic-mock' : effective,
      model: mock ? 'deterministic-mock' : resolveModel(effective),
      configured: Boolean(config.GEMINI_API_KEY || config.AI_API_KEY),
      mock,
      baseUrlConfigured: Boolean(config.AI_BASE_URL),
    };
  }

  /**
   * Assemble tenant-scoped context strictly from active confirmed facts and verified product records
   */
  public static assembleBusinessContext(organizationId: string): {
    profileContext: string;
    confirmedFacts: string[];
    assumptions: string[];
    topProducts: string[];
  } {
    const db = getDb();

    const profile = db
      .prepare(
        `SELECT business_name, industry, mission, brand_voice, positioning, target_audience, budget_constraints, preferred_channels
         FROM business_profiles
         WHERE organization_id = ?
         ORDER BY version DESC LIMIT 1`
      )
      .get(organizationId) as any;

    const facts = db
      .prepare(
        `SELECT category, statement, fact_type, confidence
         FROM business_facts
         WHERE organization_id = ? AND is_active = 1
         ORDER BY confidence DESC`
      )
      .all(organizationId) as Array<{
      category: string;
      statement: string;
      fact_type: string;
      confidence: number;
    }>;

    const products = db
      .prepare(
        `SELECT title, category, price, currency, availability_status
         FROM products
         WHERE organization_id = ? AND availability_status = 'in_stock'
         LIMIT 10`
      )
      .all(organizationId) as Array<{
      title: string;
      category: string;
      price: number;
      currency: string;
      availability_status: string;
    }>;

    const confirmed = facts.filter((f) => f.fact_type === 'confirmed_fact').map((f) => `[${f.category.toUpperCase()}]: ${f.statement}`);
    const assumptions = facts.filter((f) => f.fact_type === 'working_assumption').map((f) => `[${f.category.toUpperCase()}]: ${f.statement} (Confidence: ${f.confidence * 100}%)`);
    const productSummaries = products.map((p) => `${p.title} (${p.category}) - ${p.currency} ${p.price}`);

    const profileContext = profile
      ? `Business Name: ${profile.business_name}
Industry: ${profile.industry || 'General Commerce'}
Mission: ${profile.mission || 'N/A'}
Brand Voice: ${profile.brand_voice || 'Clear, professional, and authentic'}
Positioning: ${profile.positioning || 'Quality and growth-oriented'}
Target Audience: ${profile.target_audience || 'Growing businesses and consumers'}
Budget Constraints: ${profile.budget_constraints || 'Strict ROI-driven spending'}`
      : 'No canonical profile created yet.';

    return {
      profileContext,
      confirmedFacts: confirmed,
      assumptions,
      topProducts: productSummaries,
    };
  }

  public static async generateCreativeCopy(
    organizationId: string,
    options: {
      campaignName: string;
      channel: string;
      assetType: string;
      targetAudience: string;
      customContext?: string;
    }
  ) {
    const context = this.assembleBusinessContext(organizationId);

    const prompt = `
Generate marketing creative copy for:
Campaign: ${options.campaignName}
Channel: ${options.channel}
Type: ${options.assetType}
Target Audience: ${options.targetAudience}

Grounding Context:
${context.profileContext}
Confirmed Facts:
${context.confirmedFacts.slice(0, 5).join('\n')}
Featured Products:
${context.topProducts.slice(0, 3).join('\n')}
Additional Context:
${options.customContext || 'Highlight customer value and quality'}

Strict rules: use ONLY the context above. Do not invent products, prices, reviews, or performance numbers. If context is missing, say so in the copy brief rather than fabricating it.
`;

    const generated = await AIOrchestratorService.meteredCall({
      organizationId,
      kind: 'generateText',
      promptChars: prompt.length,
      runWith: (adapter) => adapter.generateText(prompt, { maxTokens: 400 }),
    });

    const headline = `${options.campaignName} - Experience Excellence`;
    const callToAction = options.channel === 'email' ? 'Claim Your Offer' : 'Shop Now';
    const hashtags = options.channel === 'instagram' ? ['#Brandzy', '#Premium', '#QualityCraft'] : [];

    return {
      primaryCopy: generated,
      headline,
      callToAction,
      hashtags,
      modelUsed: AIOrchestratorService.getProviderStatus().provider,
    };
  }
}

export const aiOrchestratorService = AIOrchestratorService;
