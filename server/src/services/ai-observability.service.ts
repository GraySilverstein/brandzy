import { propagateAttributes, startActiveObservation, startObservation } from '@langfuse/tracing';
import { type LangfuseSpan } from '@langfuse/tracing';
import { isLangfuseConfigured, isTracingEnabled, langfuseBaseUrl } from '../observability/langfuse.js';
import { redactForTelemetry } from './error-reporter.service.js';
import { recordCost } from '../economics/cost-telemetry.service.js';
import { estimateCostMinorUnits } from '../economics/model-pricing.js';

/**
 * AI observability for Brandzy' Gemini calls, built on the official Langfuse
 * JS/TS SDK (v6) instead of hand-rolled ingestion posts.
 *
 * Trace shape for one AI task:
 *   ai-<kind>                      span   — one trace per AI task
 *     └─ <kind>                    generation — the provider call, with model,
 *                                    token usage, cost and latency
 *
 * Stable, verb-first names (`ai-generateStructured`, `generateStructured`) keep
 * dashboards and future LLM-as-a-judge evaluators working across model swaps;
 * run-specific values (tenant, correlation id) live in metadata, never in names.
 *
 * What is sent: task kind, provider, model, prompt size, token counts, estimated
 * cost, latency, success/error message, organization id and correlation id.
 * What is never sent: prompts, completions, catalogues, customer records or any
 * personal data. Merchant context stays inside Brandzy.
 */

export interface AiTraceContext {
  organizationId: string;
  /** Adapter task kind, e.g. generateStructured. Used for stable span names. */
  kind: string;
  promptChars?: number;
  correlationId?: string | null;
}

export interface AiGenerationSummary {
  model?: string | null;
  provider?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  cachedTokens?: number | null;
  estimatedCostUsd?: number | null;
}

/** Handed to the metered call so each provider attempt becomes its own generation. */
export interface AiTraceScope {
  /**
   * Wrap one provider attempt. Records status, model, tokens and cost, and
   * never changes the result or the error the caller sees.
   */
  generation<T>(run: () => Promise<T>, summarize?: (result: T) => AiGenerationSummary | null): Promise<T>;
  /** Attach the task-level outcome to the trace root. */
  succeed(output: Record<string, unknown>): void;
  fail(error: unknown): void;
}

function usageDetails(summary: AiGenerationSummary | null): Record<string, number> | undefined {
  if (!summary) return undefined;
  const details: Record<string, number> = {};
  if (typeof summary.promptTokens === 'number') details.input = summary.promptTokens;
  if (typeof summary.completionTokens === 'number') details.output = summary.completionTokens;
  if (typeof summary.totalTokens === 'number') details.total = summary.totalTokens;
  if (typeof summary.cachedTokens === 'number') details.cached = summary.cachedTokens;
  return Object.keys(details).length > 0 ? details : undefined;
}

function costDetails(summary: AiGenerationSummary | null): Record<string, number> | undefined {
  if (!summary || typeof summary.estimatedCostUsd !== 'number' || summary.estimatedCostUsd < 0) return undefined;
  return { total: summary.estimatedCostUsd };
}

/**
 * Provider errors are free text and end up in `statusMessage`, which the span
 * processor's `mask` does not cover (it only rewrites input/output/metadata).
 * They are redacted here so an error mentioning an address or a key never
 * leaves the process. The original error object is still thrown to the caller
 * untouched.
 */
function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactForTelemetry(raw, 300);
}

/** Trace metadata shared by the root span and every generation. */
function traceMetadata(ctx: AiTraceContext): Record<string, unknown> {
  const meta: Record<string, unknown> = { organizationId: ctx.organizationId };
  if (ctx.correlationId) meta.correlationId = ctx.correlationId;
  if (typeof ctx.promptChars === 'number') meta.promptChars = ctx.promptChars;
  return meta;
}

/**
 * Records one generation attempt's real consumption in `cost_telemetry`.
 * Provider and model come from the adapter that actually ran, so an
 * OpenRouter creative call is attributed to `openrouter`, not to the
 * product's default provider.
 */
function recordGenerationCost(ctx: AiTraceContext, summary: AiGenerationSummary | null): void {
  try {
    recordCost({
      organizationId: ctx.organizationId,
      feature: ctx.kind,
      provider: summary?.provider ?? null,
      model: summary?.model ?? null,
      inputTokens: summary?.promptTokens ?? 0,
      outputTokens: summary?.completionTokens ?? 0,
      cachedTokens: summary?.cachedTokens ?? 0,
      costMinorUnits: estimateCostMinorUnits({
        model: summary?.model ?? null,
        inputTokens: summary?.promptTokens ?? 0,
        outputTokens: summary?.completionTokens ?? 0,
        estimatedCostUsd: summary?.estimatedCostUsd ?? null,
      }),
      currency: 'USD',
      requestId: ctx.correlationId ?? null,
    });
  } catch {
    /* telemetry must never break generation */
  }
}

/**
 * Scope used when Langfuse is not configured: the call still gets metered.
 * Local cost telemetry is consumption accounting, not observability — it must
 * not silently disappear because no tracing backend is wired.
 */
function meteringOnlyScope(ctx: AiTraceContext): AiTraceScope {
  return {
    generation: async <T>(run: () => Promise<T>, summarize?: (result: T) => AiGenerationSummary | null): Promise<T> => {
      const result = await run();
      recordGenerationCost(ctx, summarize ? summarize(result) : null);
      return result;
    },
    succeed: () => {},
    fail: () => {},
  };
}

class AiObservabilityService {
  /** Reported to operators/UI; never implies traces are actually delivered. */
  public getStatus(): { langfuse: { configured: boolean; host: string | null } } {
    const configured = isLangfuseConfigured();
    return {
      langfuse: { configured, host: configured ? langfuseBaseUrl() : null },
    };
  }

  /** True when spans would actually be exported (credentials + non-test env). */
  public isTracing(): boolean {
    return isTracingEnabled();
  }

  /**
   * Wrap one tool execution as a child observation of the active trace.
   *
   * Called from inside `traceAiCall`, so the observation nests under the task
   * span instead of starting a second trace. Arguments are summarised by the
   * caller (never the raw business payload) and share the same redaction rules.
   */
  public async spanTool<T>(
    name: string,
    input: Record<string, unknown>,
    run: () => Promise<T>,
    summarize?: (result: T) => Record<string, unknown>
  ): Promise<T> {
    if (!isTracingEnabled()) return run();
    return startActiveObservation(
      `tool.${name}`,
      async (span: LangfuseSpan) => {
        span.update({ input, metadata: { tool: name } });
        try {
          const result = await run();
          span.update({ level: 'DEFAULT', output: summarize ? summarize(result) : { status: 'ok' } });
          return result;
        } catch (error) {
          span.update({ level: 'ERROR', statusMessage: errorMessage(error), output: { status: 'error' } });
          throw error;
        }
      },
      { asType: 'span' }
    );
  }

  /**
   * Run one AI task inside a trace. Disabled tracing simply runs the task.
   * The callback's return value and thrown errors are passed through untouched.
   */
  public async traceAiCall<T>(ctx: AiTraceContext, fn: (scope: AiTraceScope) => Promise<T>): Promise<T> {
    if (!isTracingEnabled()) return fn(meteringOnlyScope(ctx));

    // Failures are captured instead of thrown out of the observation callback,
    // so the SDK never writes the raw provider message into the OpenTelemetry
    // span status. We set a redacted statusMessage ourselves and rethrow the
    // original error below, which keeps both the privacy guarantee and the
    // caller's error contract intact.
    let failure: unknown;
    let failed = false;

    // Trace-level attributes go through propagateAttributes so every span in
    // the task inherits them: the Users view can then attribute AI spend to a
    // merchant (the tenant is the cost unit here — Brandzy has no end-user
    // account inside an organization), tags make per-feature dashboards
    // filterable (`brandzy` + the task kind) without relying on span names, and
    // the correlation id becomes the session so the several AI tasks belonging
    // to one request (context build, reasoning, validation) replay in order.
    const outcome = await propagateAttributes(
      {
        userId: ctx.organizationId,
        sessionId: ctx.correlationId ?? undefined,
        tags: ['brandzy', `ai-${ctx.kind}`],
        traceName: `ai-${ctx.kind}`,
      },
      () =>
        startActiveObservation(
          `ai-${ctx.kind}`,
          async (span: LangfuseSpan) => {
            span.update({
              input: { task: ctx.kind, promptChars: ctx.promptChars ?? null },
              metadata: traceMetadata(ctx),
            });

            const scope: AiTraceScope = {
              generation: async (run, summarize) => {
                const generation = startObservation(
                  ctx.kind,
                  {
                    input: { task: ctx.kind, promptChars: ctx.promptChars ?? null },
                    metadata: traceMetadata(ctx),
                  },
                  { asType: 'generation' }
                );
                try {
                  const result = await run();
                  const summary = summarize ? summarize(result) : null;
                  generation.update({
                    level: 'DEFAULT',
                    model: summary?.model ?? undefined,
                    usageDetails: usageDetails(summary),
                    costDetails: costDetails(summary),
                    metadata: { ...traceMetadata(ctx), provider: summary?.provider ?? 'unknown' },
                    output: { status: 'ok' },
                  });
                  // Actual consumption telemetry (local, never customer content).
                  recordGenerationCost(ctx, summary);
                  return result;
                } catch (error) {
                  generation.update({
                    level: 'ERROR',
                    statusMessage: errorMessage(error),
                    output: { status: 'error' },
                  });
                  throw error;
                } finally {
                  generation.end();
                }
              },
              succeed: (output) => span.update({ output, level: 'DEFAULT' }),
              fail: (error) =>
                span.update({ level: 'ERROR', statusMessage: errorMessage(error), output: { status: 'error' } }),
            };

            try {
              const result = await fn(scope);
              span.update({ output: { status: 'ok' } });
              return result;
            } catch (error) {
              failed = true;
              failure = error;
              span.update({
                level: 'ERROR',
                statusMessage: errorMessage(error),
                output: { status: 'error' },
              });
              return undefined;
            }
          },
          { asType: 'span' }
        )
    );

    if (failed) throw failure;
    return outcome as T;
  }
}

export const aiObservabilityService = new AiObservabilityService();
