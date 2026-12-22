import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';

/**
 * Workspace performance telemetry.
 *
 * Scope is deliberate: this records operational performance and lifecycle
 * transitions, and is kept strictly separate from the business evidence ledger.
 *
 * It never stores raw prompts, customer records, credentials, or free-form AI
 * output. Metadata keys and values are filtered and truncated before insert,
 * and writes are best-effort: a telemetry failure must never break a product
 * flow or roll back a real state change.
 */

export type TelemetryEventName =
  | 'intelligence_run.started'
  | 'intelligence_run.completed'
  | 'intelligence_run.failed'
  | 'approval.requested'
  | 'approval.approved'
  | 'approval.rejected'
  | 'approval.cancelled'
  | 'action.executed'
  | 'action.verified'
  | 'action.failed'
  | 'integration_sync.succeeded'
  | 'integration_sync.failed'
  | 'webhook.received'
  | 'webhook.processed'
  | 'webhook.failed'
  | 'ai_call.completed'
  | 'ai_call.failed';

const ALLOWED_EVENTS: ReadonlySet<string> = new Set<TelemetryEventName>([
  'intelligence_run.started',
  'intelligence_run.completed',
  'intelligence_run.failed',
  'approval.requested',
  'approval.approved',
  'approval.rejected',
  'approval.cancelled',
  'action.executed',
  'action.verified',
  'action.failed',
  'integration_sync.succeeded',
  'integration_sync.failed',
  'webhook.received',
  'webhook.processed',
  'webhook.failed',
  'ai_call.completed',
  'ai_call.failed',
]);

/** Numeric cost-accounting keys that survive the block pattern below. Values
 * are provider-reported counts, never prompts or content, so keeping them is
 * what makes per-feature spend accounting possible. */
const ACCOUNTING_KEYS = new Set([
  'inputTokens',
  'outputTokens',
  'tokensTotal',
  'thoughtTokens',
  'cachedTokens',
  'estimatedCostUsd',
]);

/** Any metadata key matching these is dropped rather than redacted-in-place. */
const BLOCKED_KEY_PATTERN = /(prompt|token|secret|password|credential|authorization|email|customer|address|phone|name$)/i;

const MAX_METADATA_KEYS = 20;
const MAX_STRING_LENGTH = 200;

export interface TelemetryEventInput {
  organizationId?: string | null;
  eventName: TelemetryEventName;
  correlationId?: string;
  runId?: string;
  subjectType?: string;
  subjectId?: string;
  outcome?: string;
  durationMs?: number;
  metadata?: Record<string, unknown>;
  /** When supplied, only one row per key is ever written. */
  dedupeKey?: string;
}

export interface RunCompletedInput {
  organizationId: string;
  correlationId: string;
  runId: string;
  durationMs: number;
  specialistCount: number;
  opportunityCount: number;
  planTiers: number;
}

export class TelemetryService {
  /** Drops unsafe keys and non-primitive values; truncates long strings. */
  private sanitizeMetadata(metadata?: Record<string, unknown>): Record<string, unknown> {
    if (!metadata) return {};

    const clean: Record<string, unknown> = {};
    let kept = 0;

    for (const [key, value] of Object.entries(metadata)) {
      if (kept >= MAX_METADATA_KEYS) break;
      if (!ACCOUNTING_KEYS.has(key) && BLOCKED_KEY_PATTERN.test(key)) continue;

      if (typeof value === 'string') {
        clean[key] = value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
      } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
        clean[key] = value;
      } else if (Array.isArray(value)) {
        clean[key] = value
          .filter((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
          .slice(0, 10);
      }
      // Objects/functions are intentionally dropped.
      kept += 1;
    }

    return clean;
  }

  public recordEvent(input: TelemetryEventInput): void {
    if (!ALLOWED_EVENTS.has(input.eventName)) {
      console.warn('[TELEMETRY] Refusing to record unregistered event name:', input.eventName);
      return;
    }

    try {
      const db = getDatabase();
      db.prepare(
        `INSERT OR IGNORE INTO platform_events (
           id, organization_id, event_name, correlation_id, run_id,
           subject_type, subject_id, outcome, duration_ms, metadata_json, dedupe_key
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `evt_${crypto.randomUUID()}`,
        input.organizationId || null,
        input.eventName,
        input.correlationId || null,
        input.runId || null,
        input.subjectType || null,
        input.subjectId || null,
        input.outcome || null,
        Number.isFinite(input.durationMs) ? Math.round(input.durationMs as number) : null,
        JSON.stringify(this.sanitizeMetadata(input.metadata)),
        input.dedupeKey || null
      );
    } catch (err) {
      // Best effort: telemetry is never allowed to break the request path.
      console.warn('[TELEMETRY] Failed to record event:', err);
    }
  }

  public recordRunStarted(input: {organizationId: string; correlationId: string; runId: string}): void {
    this.recordEvent({
      organizationId: input.organizationId,
      eventName: 'intelligence_run.started',
      correlationId: input.correlationId,
      runId: input.runId,
      subjectType: 'intelligence_run',
      subjectId: input.runId,
      dedupeKey: `run:${input.organizationId}:${input.runId}:started`,
    });
  }

  public recordRunCompleted(input: RunCompletedInput): void {
    this.recordEvent({
      organizationId: input.organizationId,
      eventName: 'intelligence_run.completed',
      correlationId: input.correlationId,
      runId: input.runId,
      subjectType: 'intelligence_run',
      subjectId: input.runId,
      outcome: 'completed',
      durationMs: input.durationMs,
      metadata: {
        specialistCount: input.specialistCount,
        opportunityCount: input.opportunityCount,
        planTiers: input.planTiers,
      },
      dedupeKey: `run:${input.organizationId}:${input.runId}:completed`,
    });
  }

  public recordRunFailed(input: {
    organizationId: string;
    correlationId: string;
    durationMs: number;
    errorCategory: string;
    runId?: string;
  }): void {
    this.recordEvent({
      organizationId: input.organizationId,
      eventName: 'intelligence_run.failed',
      correlationId: input.correlationId,
      runId: input.runId,
      subjectType: 'intelligence_run',
      outcome: 'failed',
      durationMs: input.durationMs,
      metadata: { errorCategory: input.errorCategory },
      dedupeKey: input.runId ? `run:${input.organizationId}:${input.runId}:failed` : undefined,
    });
  }

  /**
   * Approval telemetry distinguishes a *decision* from *authorization* from
   * *execution*: three separate events, never collapsed into one "approved".
   */
  public recordApproval(input: {
    organizationId: string;
    correlationId?: string;
    actionId: string;
    outcome: 'requested' | 'approved' | 'rejected' | 'cancelled';
  }): void {
    const eventName = `approval.${input.outcome}` as TelemetryEventName;
    this.recordEvent({
      organizationId: input.organizationId,
      eventName,
      correlationId: input.correlationId,
      subjectType: 'governed_action',
      subjectId: input.actionId,
      outcome: input.outcome,
      metadata: { actionId: input.actionId },
      // Scoped by organization: the dedupe key is globally unique, and one
      // tenant's action id must never suppress another tenant's event.
      dedupeKey: `approval:${input.organizationId}:${input.actionId}:${input.outcome}`,
    });
  }

  public recordExecution(input: {
    organizationId: string;
    correlationId?: string;
    actionId: string;
    status: string;
    verified: boolean;
  }): void {
    this.recordEvent({
      organizationId: input.organizationId,
      eventName: input.verified ? 'action.verified' : 'action.failed',
      correlationId: input.correlationId,
      subjectType: 'governed_action',
      subjectId: input.actionId,
      outcome: input.status,
      metadata: { actionId: input.actionId, actionStatus: input.status },
      dedupeKey: `action:${input.organizationId}:${input.actionId}:${input.status}`,
    });
  }

  private percentile(sorted: number[], p: number): number | null {
    if (sorted.length === 0) return null;
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[index];
  }

  /**
   * Aggregated operational summary.
   *
   * Fields that cannot be measured from available data are returned as null
   * with an explicit reason. No metric is estimated or invented.
   */
  public getSummary(organizationId: string, windowHours = 24) {
    const db = getDatabase();
    const windowModifier = `-${Math.max(1, Math.floor(windowHours))} hours`;

    const counts = db
      .prepare(
        `SELECT event_name, outcome, COUNT(*) AS count
         FROM platform_events
         WHERE organization_id = ? AND occurred_at >= datetime('now', ?)
         GROUP BY event_name, outcome`
      )
      .all(organizationId, windowModifier) as Array<{event_name: string; outcome: string | null; count: number}>;

    const byEvent: Record<string, number> = {};
    for (const row of counts) {
      byEvent[row.event_name] = (byEvent[row.event_name] || 0) + row.count;
    }

    const durations = (
      db
        .prepare(
          `SELECT duration_ms FROM platform_events
           WHERE organization_id = ? AND event_name = 'intelligence_run.completed'
             AND duration_ms IS NOT NULL AND occurred_at >= datetime('now', ?)
           ORDER BY duration_ms ASC`
        )
        .all(organizationId, windowModifier) as Array<{duration_ms: number}>
    ).map((r) => Number(r.duration_ms));

    const runsCompleted = byEvent['intelligence_run.completed'] || 0;
    const runsFailed = byEvent['intelligence_run.failed'] || 0;
    const runsStarted = byEvent['intelligence_run.started'] || 0;

    // Cost/token data is only available when a real AI provider reports it.
    // The deterministic mock provider reports no usage, so this stays null
    // rather than being estimated.
    const providerUsageAvailable = false;

    return {
      windowHours,
      totals: {
        runsStarted,
        runsCompleted,
        runsFailed,
        completionRate:
          runsStarted > 0 ? Number((runsCompleted / runsStarted).toFixed(3)) : null,
      },
      latencyMs: {
        sampleSize: durations.length,
        p50: this.percentile(durations, 50),
        p95: this.percentile(durations, 95),
        max: durations.length > 0 ? durations[durations.length - 1] : null,
      },
      approvals: {
        requested: byEvent['approval.requested'] || 0,
        approved: byEvent['approval.approved'] || 0,
        rejected: byEvent['approval.rejected'] || 0,
        cancelled: byEvent['approval.cancelled'] || 0,
        // Authorization is not execution; these are tracked independently.
        executed: byEvent['action.executed'] || 0,
        verified: byEvent['action.verified'] || 0,
        failed: byEvent['action.failed'] || 0,
      },
      webhooks: {
        received: byEvent['webhook.received'] || 0,
        processed: byEvent['webhook.processed'] || 0,
        failed: byEvent['webhook.failed'] || 0,
      },
      byEvent,
      aiCost: {
        available: providerUsageAvailable,
        reason: providerUsageAvailable
          ? null
          : 'Token usage and cost are unavailable: the active AI provider does not report usage, so no estimate is shown.',
        estimatedCostMinorUnits: null,
      },
    };
  }

  /**
   * Per-organization AI spend accounting, read back from the metered
   * `ai_call.*` events the gateway writes.
   *
   * Dimensions: feature (which product surface spent), model, and user.
   * Token/cost totals count only rows where a real provider reported usage;
   * mock executions report nothing and contribute zero, never an estimate.
   * Intelligence spend (reasoning, strategy) and media spend (image/video
   * generation, transcription) are separated by the caller-supplied feature
   * label, so the two budgets can be tracked independently.
   */
  public aiUsageSummary(organizationId: string, windowHours = 24 * 30): {
    windowHours: number;
    calls: number;
    failed: number;
    tokensTotal: number;
    tokensReportedCalls: number;
    estimatedCostUsd: number;
    costReportedCalls: number;
    byFeature: Record<string, { calls: number; tokensTotal: number; estimatedCostUsd: number }>;
    byModel: Record<string, { calls: number; tokensTotal: number; estimatedCostUsd: number }>;
    byUser: Record<string, { calls: number }>;
  } {
    const db = getDatabase();
    const windowModifier = `-${Math.max(1, Math.floor(windowHours))} hours`;
    const rows = db
      .prepare(
        `SELECT event_name, outcome, metadata_json FROM platform_events
         WHERE organization_id = ?
           AND event_name IN ('ai_call.completed', 'ai_call.failed')
           AND occurred_at >= datetime('now', ?)`
      )
      .all(organizationId, windowModifier) as Array<{
      event_name: string;
      outcome: string | null;
      metadata_json: string;
    }>;

    const byFeature: Record<string, { calls: number; tokensTotal: number; estimatedCostUsd: number }> = {};
    const byModel: Record<string, { calls: number; tokensTotal: number; estimatedCostUsd: number }> = {};
    const byUser: Record<string, { calls: number }> = {};
    let calls = 0;
    let failed = 0;
    let tokensTotal = 0;
    let tokensReportedCalls = 0;
    let estimatedCostUsd = 0;
    let costReportedCalls = 0;

    const bucket = (map: Record<string, { calls: number; tokensTotal: number; estimatedCostUsd: number }>, key: string) =>
      (map[key] ??= { calls: 0, tokensTotal: 0, estimatedCostUsd: 0 });

    for (const row of rows) {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
      } catch {
        meta = {};
      }
      const ok = row.event_name === 'ai_call.completed';
      if (ok) calls += 1;
      else failed += 1;
      const feature = typeof meta.feature === 'string' && meta.feature ? meta.feature : (row.outcome ?? 'unknown');
      const model = typeof meta.model === 'string' && meta.model ? meta.model : 'unknown';
      const tokens = typeof meta.tokensTotal === 'number' && Number.isFinite(meta.tokensTotal) ? meta.tokensTotal : null;
      const cost = typeof meta.estimatedCostUsd === 'number' && Number.isFinite(meta.estimatedCostUsd) ? meta.estimatedCostUsd : null;
      if (ok) {
        bucket(byFeature, feature).calls += 1;
        bucket(byModel, model).calls += 1;
        if (tokens !== null) {
          tokensTotal += tokens;
          tokensReportedCalls += 1;
          bucket(byFeature, feature).tokensTotal += tokens;
          bucket(byModel, model).tokensTotal += tokens;
        }
        if (cost !== null) {
          estimatedCostUsd += cost;
          costReportedCalls += 1;
          bucket(byFeature, feature).estimatedCostUsd += cost;
          bucket(byModel, model).estimatedCostUsd += cost;
        }
      }
      if (typeof meta.userId === 'string' && meta.userId) {
        byUser[meta.userId] ??= { calls: 0 };
        if (ok) byUser[meta.userId].calls += 1;
      }
    }

    return {
      windowHours,
      calls,
      failed,
      tokensTotal,
      tokensReportedCalls,
      estimatedCostUsd: Math.round(estimatedCostUsd * 1_000_000) / 1_000_000,
      costReportedCalls,
      byFeature,
      byModel,
      byUser,
    };
  }

  public listRecentEvents(organizationId: string, limit = 50) {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT id, event_name, correlation_id, run_id, subject_type, subject_id,
                outcome, duration_ms, metadata_json, occurred_at
         FROM platform_events
         WHERE organization_id = ?
         ORDER BY occurred_at DESC
         LIMIT ?`
      )
      .all(organizationId, Math.min(Math.max(limit, 1), 200)) as any[];

    return rows.map((r) => ({
      id: r.id,
      eventName: r.event_name,
      correlationId: r.correlation_id,
      runId: r.run_id,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      outcome: r.outcome,
      durationMs: r.duration_ms,
      metadata: JSON.parse(r.metadata_json || '{}'),
      occurredAt: r.occurred_at,
    }));
  }
}

export const telemetryService = new TelemetryService();
