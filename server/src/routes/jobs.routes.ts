import { Router, type Response } from 'express';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { getDb } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

function sanitize(row: any) {
  // Payloads can contain correlation IDs and shop domains — operational, not
  // secret — but access tokens and raw credentials must never be stored in
  // job payloads or returned here. Drop any suspicious key defensively.
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json || '{}');
  } catch {
    payload = {};
  }
  for (const k of Object.keys(payload)) {
    if (/token|secret|password|credential/i.test(k)) delete (payload as any)[k];
  }
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    terminal: row.status === 'completed' || row.status === 'cancelled' || (row.status === 'failed' && row.attempts >= row.max_attempts),
    nextRunAt: row.next_run_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    payload,
  };
}

/**
 * GET /api/jobs?status=failed&limit=50
 * Tenant-scoped, owner/admin only. Failed jobs stay inspectable here instead
 * of silently disappearing from the system.
 */
router.get(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
      const allowed = ['queued', 'processing', 'completed', 'failed', 'cancelled'];
      let rows: any[];
      if (status && allowed.includes(status)) {
        rows = db
          .prepare(
            `SELECT * FROM background_jobs WHERE organization_id = ? AND status = ? ORDER BY updated_at DESC LIMIT ?`
          )
          .all(req.organizationId!, status, limit) as any[];
      } else {
        rows = db
          .prepare(`SELECT * FROM background_jobs WHERE organization_id = ? ORDER BY updated_at DESC LIMIT ?`)
          .all(req.organizationId!, limit) as any[];
      }
      res.json({ success: true, jobs: rows.map(sanitize) });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'JOBS_LIST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * POST /api/jobs/:id/retry — operator recovery (F6).
 * Owner/admin only. Only jobs in a non-active state ('failed' or
 * 'cancelled') may be retried; queued/processing/completed jobs return 409
 * so a retry can never duplicate active work. The retry resets the attempt
 * counter and re-queues immediately; the previous error is preserved in
 * `last_error` history via the audit log entry recording who retried it.
 */
router.post(
  '/:id/retry',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const row = db
        .prepare(`SELECT id, status, attempts FROM background_jobs WHERE organization_id = ? AND id = ?`)
        .get(req.organizationId!, req.params.id as string) as
        | { id: string; status: string; attempts: number }
        | undefined;
      if (!row) {
        res.status(404).json({
          success: false,
          error: { code: 'JOB_NOT_FOUND', message: 'Job not found for this organization.', correlationId: req.correlationId },
        });
        return;
      }
      if (row.status === 'queued' || row.status === 'processing') {
        res.status(409).json({
          success: false,
          error: {
            code: 'JOB_ALREADY_ACTIVE',
            message: `Job is '${row.status}' and cannot be retried while active.`,
            correlationId: req.correlationId,
          },
        });
        return;
      }
      if (row.status === 'completed') {
        res.status(409).json({
          success: false,
          error: {
            code: 'JOB_ALREADY_FINAL',
            message: 'Completed jobs are never re-executed. Enqueue new work instead.',
            correlationId: req.correlationId,
          },
        });
        return;
      }
      db.prepare(
        `UPDATE background_jobs
         SET status = 'queued', attempts = 0, locked_at = NULL, locked_by = NULL,
             next_run_at = datetime('now'), updated_at = datetime('now')
         WHERE organization_id = ? AND id = ?`
      ).run(req.organizationId!, row.id);
      auditService.log({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        action: 'job.retried',
        entityType: 'background_job',
        entityId: row.id,
        correlationId: req.correlationId,
        details: { previousStatus: row.status, previousAttempts: row.attempts },
      });
      const updated = db
        .prepare(`SELECT * FROM background_jobs WHERE organization_id = ? AND id = ?`)
        .get(req.organizationId!, row.id) as any;
      res.json({ success: true, retried: true, job: sanitize(updated) });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'JOB_RETRY_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/** GET /api/jobs/:id — single job detail, same tenant, same role gate. */
router.get(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const row = db
        .prepare(`SELECT * FROM background_jobs WHERE organization_id = ? AND id = ?`)
        .get(req.organizationId!, req.params.id as string) as any;
      if (!row) {
        res.status(404).json({
          success: false,
          error: { code: 'JOB_NOT_FOUND', message: 'Job not found for this organization.', correlationId: req.correlationId },
        });
        return;
      }
      res.json({ success: true, job: sanitize(row) });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'JOB_FETCH_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

export default router;
