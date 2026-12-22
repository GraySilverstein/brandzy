import crypto from 'crypto';
import { getDb, runTransaction } from '../db/connection.js';
import type { BackgroundJob, JobType, JobStatus } from '../types/index.js';

export type JobHandler = (job: BackgroundJob) => Promise<Record<string, unknown> | void>;

export class QueueService {
  private static workerRunning = false;
  private static workerTimer: NodeJS.Timeout | null = null;
  private static handlers = new Map<JobType, JobHandler>();

  public static registerHandler(type: JobType, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  public static enqueue(
    organizationId: string,
    type: JobType,
    payload: Record<string, unknown>,
    options?: { maxAttempts?: number; delaySeconds?: number }
  ): string {
    const db = getDb();
    const id = crypto.randomUUID();
    const maxAttempts = options?.maxAttempts || 3;
    const delay = options?.delaySeconds || 0;
    const payloadJson = JSON.stringify(payload);

    db.prepare(
      `INSERT INTO background_jobs 
       (id, organization_id, type, payload_json, status, attempts, max_attempts, next_run_at)
       VALUES (?, ?, ?, ?, 'queued', 0, ?, datetime('now', '+' || ? || ' seconds'))`
    ).run(id, organizationId, type, payloadJson, maxAttempts, delay);

    return id;
  }

  /**
   * Claim the next available job. Bounded retries (F4): if the conditional
   * UPDATE loses a race to another worker, the next candidate is tried
   * instead of idling the tick with work available. At most CLAIM_ATTEMPTS
   * rows are examined per call — no unbounded loop.
   */
  private static readonly CLAIM_ATTEMPTS = 3;

  public static claimNextJob(workerId: string): BackgroundJob | null {
    const db = getDb();

    return runTransaction(db, () => {
      const seen: string[] = [];
      for (let attempt = 0; attempt < QueueService.CLAIM_ATTEMPTS; attempt++) {
        // Find candidate job, skipping rows already lost this call
        const row =
          seen.length === 0
            ? (db
                .prepare(
                  `SELECT id, organization_id, type, payload_json, status, attempts, max_attempts, next_run_at, locked_at, locked_by, last_error, result_json, created_at, updated_at
           FROM background_jobs
           WHERE status IN ('queued', 'failed')
             AND attempts < max_attempts
             AND next_run_at <= datetime('now')
             AND (locked_at IS NULL OR locked_at < datetime('now', '-5 minutes'))
           ORDER BY created_at ASC
           LIMIT 1`
                )
                .get() as any)
            : (db
                .prepare(
                  `SELECT id, organization_id, type, payload_json, status, attempts, max_attempts, next_run_at, locked_at, locked_by, last_error, result_json, created_at, updated_at
           FROM background_jobs
           WHERE status IN ('queued', 'failed')
             AND attempts < max_attempts
             AND next_run_at <= datetime('now')
             AND (locked_at IS NULL OR locked_at < datetime('now', '-5 minutes'))
             AND id NOT IN (${seen.map(() => '?').join(',')})
           ORDER BY created_at ASC
           LIMIT 1`
                )
                .get(...seen) as any);

        if (!row) return null;

        // Atomic claim: the UPDATE only succeeds if no other worker claimed the
        // row first (status/attempts/lock unchanged since SELECT). A lost race
        // tries the next candidate instead of double-executing or idling.
        const claimed = db.prepare(
          `UPDATE background_jobs
         SET status = 'processing',
             locked_at = datetime('now'),
             locked_by = ?,
             attempts = attempts + 1,
             updated_at = datetime('now')
         WHERE id = ?
           AND status = ?
           AND attempts = ?
           AND (locked_at IS NULL OR locked_at = ? OR locked_at < datetime('now', '-5 minutes'))`
        ).run(workerId, row.id, row.status, row.attempts, row.locked_at);

        if (claimed.changes === 1) {
          return QueueService.toBackgroundJob(row, workerId);
        }
        seen.push(row.id);
      }
      return null;
    });
  }

  private static toBackgroundJob(row: any, workerId: string): BackgroundJob {

      return {
        id: row.id,
        organization_id: row.organization_id,
        type: row.type as JobType,
        payload: JSON.parse(row.payload_json || '{}'),
        status: 'processing',
        attempts: row.attempts + 1,
        max_attempts: row.max_attempts,
        next_run_at: row.next_run_at,
        locked_at: new Date().toISOString(),
        locked_by: workerId,
        last_error: row.last_error,
        result: row.result_json ? JSON.parse(row.result_json) : undefined,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
  }

  public static completeJob(jobId: string, result?: Record<string, unknown>): void {
    const db = getDb();
    db.prepare(
      `UPDATE background_jobs
       SET status = 'completed',
           locked_at = NULL,
           locked_by = NULL,
           result_json = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(result ? JSON.stringify(result) : null, jobId);
  }

  public static failJob(jobId: string, error: string, retryable = true): void {
    const db = getDb();
    const job = db.prepare('SELECT attempts, max_attempts FROM background_jobs WHERE id = ?').get(jobId) as {
      attempts: number;
      max_attempts: number;
    } | undefined;

    if (!job) return;

    const willRetry = retryable && job.attempts < job.max_attempts;
    const nextStatus: JobStatus = willRetry ? 'failed' : 'failed';
    const backoffSec = Math.pow(2, job.attempts) * 15; // 30s, 60s, 120s exponential backoff

    db.prepare(
      `UPDATE background_jobs
       SET status = ?,
           last_error = ?,
           locked_at = NULL,
           locked_by = NULL,
           next_run_at = datetime('now', '+' || ? || ' seconds'),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextStatus, error, willRetry ? backoffSec : 0, jobId);
  }

  public static startWorker(workerId = `worker-${process.pid}`, pollIntervalMs = 3000): void {
    if (this.workerRunning) return;
    this.workerRunning = true;

    const tick = async () => {
      try {
        const job = this.claimNextJob(workerId);
        if (job) {
          const handler = this.handlers.get(job.type);
          if (!handler) {
            this.failJob(job.id, `No registered handler for job type: ${job.type}`, false);
          } else {
            try {
              const result = await handler(job);
              this.completeJob(job.id, result || undefined);
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              this.failJob(job.id, errMsg, true);
            }
          }
        }
      } catch (err) {
        console.error('[QUEUE_WORKER_ERROR]', err);
      }

      if (this.workerRunning) {
        this.workerTimer = setTimeout(tick, pollIntervalMs);
      }
    };

    tick();
  }

  public static stopWorker(): void {
    this.workerRunning = false;
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
  }
}
