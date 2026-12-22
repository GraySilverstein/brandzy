import { getDatabase } from '../../db/connection.js';
import { QueueService } from '../../services/queue.service.js';
import { entitlementService } from '../../services/entitlements.service.js';
import { merchantMemoryService } from '../../memory/merchant-memory.service.js';
import { auditService } from '../../services/audit.service.js';
import { situationReasoningService } from './situation.service.js';
import type { BackgroundJob } from '../../types/index.js';

/**
 * Scheduled business scans (`trigger: 'scheduled_scan'`).
 *
 * The scan itself is the same deterministic pipeline as an interactive
 * investigation; this module only answers "when" and "for whom". Rules:
 *
 *  1. At most one pending scan job per organisation. A second request while
 *     one is queued or processing returns the existing job instead of
 *     enqueueing a duplicate — concurrent scans can never double-spend.
 *  2. The worker always derives the tenant from the job row, never from the
 *     payload, so a forged payload cannot move a scan across tenants.
 *  3. The entitlement gate is re-evaluated inside the worker. A scan
 *     requested when access was valid but executed after payment lapsed or
 *     consent was withdrawn is skipped and recorded — never run.
 *  4. Scans never call a model (`narrative: 'off'`). Scheduled work must not
 *     burn credits or depend on a provider being up at 3am.
 *  5. Every run — success, skip or failure — leaves a history record, so an
 *     operator can see what the scheduler did and why without guessing.
 *  6. Recurrence is chained from completed runs, not from a timer process:
 *     if the worker dies mid-scan the job row survives and `requestScan`
 *     (or the next operator/API tick) recovers by enqueueing again. No
 *     orphaned in-memory timer is the schedule of record.
 */

export const SCAN_JOB_TYPE = 'reasoning_scheduled_scan' as const;

const MAX_INTERVAL_HOURS = 24 * 31;
const MIN_INTERVAL_HOURS = 1;

export interface ScanRequest {
  organizationId: string;
  actorUserId?: string;
  correlationId?: string;
  windowDays?: number;
  /** Repeat every N hours. Omitted = one-off scan. */
  intervalHours?: number;
}

export interface ScanReceipt {
  jobId: string;
  deduped: boolean;
  status: string;
  organizationId: string;
}

function pendingScanJob(
  organizationId: string,
  excludeJobId?: string
): { id: string; status: string } | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT id, status FROM background_jobs
       WHERE organization_id = ? AND type = ?
         AND status IN ('queued', 'processing')
         AND (? IS NULL OR id != ?)
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(organizationId, SCAN_JOB_TYPE, excludeJobId ?? null, excludeJobId ?? null) as
    | { id: string; status: string }
    | undefined;
  return row ?? null;
}

export function requestScan(input: ScanRequest): ScanReceipt {
  const intervalHours = input.intervalHours ?? null;
  if (intervalHours !== null && (!Number.isFinite(intervalHours) || intervalHours < MIN_INTERVAL_HOURS || intervalHours > MAX_INTERVAL_HOURS)) {
    throw new Error(`intervalHours must be between ${MIN_INTERVAL_HOURS} and ${MAX_INTERVAL_HOURS} when set.`);
  }
  const existing = pendingScanJob(input.organizationId);
  if (existing) {
    return { jobId: existing.id, deduped: true, status: existing.status, organizationId: input.organizationId };
  }
  const windowDays = input.windowDays ?? 28;
  const jobId = QueueService.enqueue(
    input.organizationId,
    SCAN_JOB_TYPE as never,
    {
      windowDays,
      intervalHours,
      narrative: 'off',
      requestedBy: input.actorUserId ?? null,
      correlationId: input.correlationId ?? null,
      requestedAt: new Date().toISOString(),
    },
    { maxAttempts: 3 }
  );
  auditService.log({
    organizationId: input.organizationId,
    userId: input.actorUserId,
    action: 'intelligence.scan_requested',
    entityType: 'background_job',
    entityId: jobId,
    correlationId: input.correlationId,
    details: { windowDays, intervalHours },
  });
  return { jobId, deduped: false, status: 'queued', organizationId: input.organizationId };
}

function recordRun(input: {
  organizationId: string;
  outcome: 'completed' | 'skipped' | 'failed';
  summary: string;
  actorUserId?: string;
  correlationId?: string;
}): void {
  merchantMemoryService.remember({
    organizationId: input.organizationId,
    kind: 'historical_observation',
    key: `scan_run:${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}:${input.outcome}`.slice(0, 110),
    statement: `Scheduled scan ${input.outcome}: ${input.summary}`.slice(0, 2000),
    source: 'scan_scheduler',
    confidence: input.outcome === 'completed' ? 0.9 : 0.5,
    expiresInHours: 24 * 90,
    createdBy: input.actorUserId || 'scan_scheduler',
  });
  auditService.log({
    organizationId: input.organizationId,
    userId: input.actorUserId,
    action: `intelligence.scan_${input.outcome}`,
    entityType: 'situation',
    entityId: 'scheduled_scan',
    correlationId: input.correlationId,
    details: { summary: input.summary.slice(0, 500) },
  });
}

/**
 * Queue-worker handler. Reads the tenant from the job row; the payload only
 * carries parameters. Returns a summary for the job result row.
 */
export async function runScheduledScan(job: BackgroundJob): Promise<Record<string, unknown>> {
  const organizationId = job.organization_id;
  const payload = (job.payload ?? {}) as {
    windowDays?: number;
    intervalHours?: number | null;
    requestedBy?: string | null;
    correlationId?: string | null;
  };
  const actorUserId = payload.requestedBy ?? undefined;

  const gate = entitlementService.evaluate(organizationId, 'intelligence_run');
  if (!gate.allowed) {
    const reason = gate.blockers.map((b) => `${b.code}: ${b.message}`).join(' | ');
    recordRun({
      organizationId,
      outcome: 'skipped',
      summary: `Scan skipped — access not permitted at execution time. ${reason}`,
      actorUserId,
      correlationId: payload.correlationId ?? undefined,
    });
    chainNext(job.id, organizationId, payload, actorUserId);
    return { status: 'skipped', blockers: gate.blockers.map((b) => b.code) };
  }

  try {
    const investigation = await situationReasoningService.investigate({
      organizationId,
      trigger: 'scheduled_scan',
      windowDays: payload.windowDays ?? 28,
      narrative: 'off',
      persist: true,
      actorUserId,
      correlationId: payload.correlationId ?? undefined,
    });
    recordRun({
      organizationId,
      outcome: 'completed',
      summary: `key=${investigation.key} primary=${investigation.primaryHypothesis?.archetype ?? 'none'} quiet=${investigation.quiet}`,
      actorUserId,
      correlationId: payload.correlationId ?? undefined,
    });
    chainNext(job.id, organizationId, payload, actorUserId);
    return {
      status: 'completed',
      key: investigation.key,
      primary: investigation.primaryHypothesis?.archetype ?? null,
      quiet: investigation.quiet,
    };
  } catch (err: any) {
    recordRun({
      organizationId,
      outcome: 'failed',
      summary: `Scan failed: ${String(err?.message ?? err).slice(0, 300)}`,
      actorUserId,
      correlationId: payload.correlationId ?? undefined,
    });
    throw err;
  }
}

/** Chain the next recurrence only from a finished run — never from a timer. */
function chainNext(
  currentJobId: string,
  organizationId: string,
  payload: { intervalHours?: number | null; windowDays?: number },
  actorUserId?: string
): void {
  const intervalHours = payload.intervalHours ?? null;
  if (!intervalHours) return;
  // The run being chained from is still 'processing' in its row; exclude it
  // so the scheduler does not mistake itself for a duplicate.
  if (pendingScanJob(organizationId, currentJobId)) return;
  QueueService.enqueue(
    organizationId,
    SCAN_JOB_TYPE as never,
    { windowDays: payload.windowDays ?? 28, intervalHours, narrative: 'off', requestedBy: actorUserId ?? null },
    { delaySeconds: Math.round(intervalHours * 3600) }
  );
}

/** Operator/API-visible history: recent scan jobs plus recorded run outcomes. */
export function scanHistory(
  organizationId: string,
  limit = 20
): {
  jobs: Array<{ id: string; status: string; createdAt: string; result?: unknown }>;
  runs: Array<{ key: string; statement: string; updatedAt: string }>;
} {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT id, status, created_at, result_json FROM background_jobs
       WHERE organization_id = ? AND type = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(organizationId, SCAN_JOB_TYPE, Math.min(Math.max(limit, 1), 50)) as Array<{
    id: string;
    status: string;
    created_at: string;
    result_json: string | null;
  }>;
  const runs = merchantMemoryService
    .list(organizationId, { kinds: ['historical_observation'], limit: 500 })
    .filter((m) => m.key.startsWith('scan_run:'))
    .slice(0, Math.min(Math.max(limit, 1), 50))
    .map((m) => ({ key: m.key, statement: m.statement, updatedAt: m.updatedAt }));
  return {
    jobs: rows.map((r) => ({
      id: r.id,
      status: r.status,
      createdAt: r.created_at,
      result: r.result_json ? (JSON.parse(r.result_json) as unknown) : undefined,
    })),
    runs,
  };
}
