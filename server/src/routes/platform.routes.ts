import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { requirePlatformPermission, requireSuperAdmin } from '../middleware/platform-admin.js';
import { platformLimiter } from '../middleware/limits.js';
import { PlatformAdminService } from '../platform/platform-admin.service.js';
import {
  SystemAuditService,
  SYSTEM_AUDIT_CATEGORIES,
  SYSTEM_AUDIT_SEVERITIES,
  SYSTEM_AUDIT_STATUSES,
} from '../platform/system-audit.service.js';
import { AuditService } from '../services/audit.service.js';

/**
 * Platform administration API.
 *
 * Mounted at /api/platform, which no tenant route uses. Every handler below is
 * gated by `requirePlatformPermission` (an active `platform_admins` grant plus an
 * explicit permission row), never by a tenant role. Responses are marked
 * no-store because they carry global security data.
 */

const router = Router();

const QuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    cursor: z.string().max(200).optional(),
    action: z
      .string()
      .max(100)
      .regex(/^[A-Za-z0-9._:-]+$/, 'action must be a plain action name')
      .optional(),
    category: z.enum(SYSTEM_AUDIT_CATEGORIES).optional(),
    severity: z.enum(SYSTEM_AUDIT_SEVERITIES).optional(),
    status: z.enum(SYSTEM_AUDIT_STATUSES).optional(),
    source: z
      .string()
      .max(50)
      .regex(/^[A-Za-z0-9._:-]+$/, 'source must be a plain service name')
      .optional(),
    organizationId: z
      .string()
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, 'organizationId must be an identifier')
      .optional(),
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
  })
  .strict();

const ExportQuerySchema = QuerySchema.extend({
  format: z.enum(['json', 'csv']).default('json'),
});

const PurgeSchema = z
  .object({
    olderThanDays: z.coerce.number().int().min(1).max(3650),
    confirm: z.literal('PURGE'),
  })
  .strict();

function badRequest(req: Request, res: Response, message: string, code = 'INVALID_QUERY'): void {
  res.status(400).json({
    success: false,
    error: { code, message, correlationId: req.correlationId },
  });
}

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

/**
 * GET /api/platform/me
 * The caller's own platform grants. Not gated: a user learning that they do not
 * hold platform authority is not a disclosure, and it lets the UI hide the
 * operator surface without pretending hidden UI is a security control.
 */
router.get('/me', authenticateUser, (req: Request, res: Response) => {
  noStore(res);
  const record = PlatformAdminService.describe(req.user!.userId);
  res.json({
    success: true,
    platformAdmin: record?.status === 'active' ? record : null,
  });
});

/** GET /api/platform/system-audit */
router.get(
  '/system-audit',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('system_audit.read'),
  (req: Request, res: Response) => {
    const parsed = QuerySchema.safeParse(req.query);
    if (!parsed.success) {
      badRequest(req, res, parsed.error.issues[0]?.message ?? 'Invalid query');
      return;
    }
    try {
      const page = SystemAuditService.list(parsed.data);
      noStore(res);
      res.json({ success: true, ...page });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: { code: err.code || 'AUDIT_QUERY_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * GET /api/platform/system-audit/signals
 * Real, counted security monitoring over a bounded window. Counts only — no
 * event content — so the monitoring panel can never be a payload-leak path.
 */
router.get(
  '/system-audit/signals',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('system_audit.read'),
  (req: Request, res: Response) => {
    const windowHours = Number(req.query.windowHours);
    noStore(res);
    res.json({
      success: true,
      ...SystemAuditService.signals(Number.isFinite(windowHours) ? windowHours : 24),
    });
  }
);

/** GET /api/platform/system-audit/stats */
router.get(
  '/system-audit/stats',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('system_audit.read'),
  (_req: Request, res: Response) => {
    noStore(res);
    res.json({ success: true, ...SystemAuditService.stats() });
  }
);

/** GET /api/platform/system-audit/export — audited, bounded, sanitized */
router.get(
  '/system-audit/export',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('system_audit.export'),
  (req: Request, res: Response) => {
    const parsed = ExportQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      badRequest(req, res, parsed.error.issues[0]?.message ?? 'Invalid query');
      return;
    }
    const { format, ...query } = parsed.data;
    try {
      const result = SystemAuditService.export(query, format);
      PlatformAdminService.recordAccess({
        actorUserId: req.user!.userId,
        actorPermission: 'system_audit.export',
        action: 'system_audit.export',
        target: format,
        outcome: 'allowed',
        correlationId: req.correlationId ?? null,
        ipAddress: (req.ip || '').slice(0, 64) || null,
        details: { rowCount: result.rowCount, filters: Object.keys(query).filter((k) => (query as any)[k] !== undefined) },
      });
      noStore(res);
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.send(result.body);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: { code: err.code || 'AUDIT_EXPORT_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * POST /api/platform/system-audit/retention/purge
 * Bounded, floor-guarded, audited. There is no route that deletes a chosen row.
 */
router.post(
  '/system-audit/retention/purge',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('system_audit.retention.manage'),
  (req: Request, res: Response) => {
    const parsed = PurgeSchema.safeParse(req.body);
    if (!parsed.success) {
      badRequest(req, res, 'Body must be { olderThanDays: number, confirm: "PURGE" }', 'INVALID_BODY');
      return;
    }
    try {
      const result = SystemAuditService.purge(parsed.data.olderThanDays);
      PlatformAdminService.recordAccess({
        actorUserId: req.user!.userId,
        actorPermission: 'system_audit.retention.manage',
        action: 'system_audit.retention.purge',
        target: `${parsed.data.olderThanDays}d`,
        outcome: 'allowed',
        correlationId: req.correlationId ?? null,
        ipAddress: (req.ip || '').slice(0, 64) || null,
        details: { deleted: result.deleted, olderThanDays: parsed.data.olderThanDays },
      });
      AuditService.logSystemEvent({
        action: 'system_audit.retention.purged',
        entityType: 'system_audit_events',
        entityId: `${parsed.data.olderThanDays}d`,
        actorUserId: req.user!.userId,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        source: 'platform-admin',
        details: { deleted: result.deleted, olderThanDays: parsed.data.olderThanDays },
      });
      noStore(res);
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: { code: err.code || 'AUDIT_PURGE_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/** GET /api/platform/admin-audit — who read or administered what */
router.get(
  '/admin-audit',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('platform.security.read'),
  (req: Request, res: Response) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    noStore(res);
    res.json({ success: true, entries: PlatformAdminService.recentAccessLog(limit) });
  }
);

/**
 * POST /api/platform/users/:userId/sessions/revoke
 * Incident response: end every session for a user. Cannot grant anything.
 */
router.post(
  '/users/:userId/sessions/revoke',
  platformLimiter,
  authenticateUser,
  requirePlatformPermission('platform.sessions.revoke'),
  (req: Request, res: Response) => {
    const userId = String(req.params.userId || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) {
      badRequest(req, res, 'userId is not a valid identifier', 'INVALID_PARAM');
      return;
    }
    const revoked = PlatformAdminService.revokeUserSessions(userId);
    PlatformAdminService.recordAccess({
      actorUserId: req.user!.userId,
      actorPermission: 'platform.sessions.revoke',
      action: 'platform.sessions.revoke',
      target: userId,
      outcome: 'allowed',
      correlationId: req.correlationId ?? null,
      ipAddress: (req.ip || '').slice(0, 64) || null,
      details: { revoked },
    });
    AuditService.logSystemEvent({
      action: 'platform.sessions.revoked',
      entityType: 'user',
      entityId: userId,
      actorUserId: req.user!.userId,
      correlationId: req.correlationId,
      ipAddress: req.ip,
      source: 'platform-admin',
      details: { revoked },
    });
    noStore(res);
    res.json({ success: true, revoked });
  }
);

/**
 * Stage 8 super-admin observability — read-only aggregations behind
 * `requireSuperAdmin` (the `platform.security.read` grant). No write-back:
 * the kill-switch toggle requires a DB-backed settings table (non-goal).
 */

/** GET /api/platform/health — tenant health + kill-switch status */
router.get('/health', platformLimiter, authenticateUser, requireSuperAdmin, (req: Request, res: Response) => {
  try {
    noStore(res);
    res.json({
      success: true,
      tenants: PlatformAdminService.getTenantHealth(),
      killSwitch: PlatformAdminService.getKillSwitchStatus(),
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: { code: 'PLATFORM_HEALTH_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

/** GET /api/platform/audits — global cross-tenant audit feed */
router.get('/audits', platformLimiter, authenticateUser, requireSuperAdmin, (req: Request, res: Response) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const organizationId = req.query.organizationId ? String(req.query.organizationId) : undefined;
    noStore(res);
    res.json({
      success: true,
      events: PlatformAdminService.getGlobalAuditFeed(limit, organizationId),
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: { code: 'PLATFORM_AUDIT_FEED_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

/** GET /api/platform/usage — API token burn by organization/provider/feature */
router.get('/usage', platformLimiter, authenticateUser, requireSuperAdmin, (req: Request, res: Response) => {
  try {
    noStore(res);
    res.json({ success: true, usage: PlatformAdminService.getApiUsageMetrics() });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: { code: 'PLATFORM_USAGE_FAILED', message: err.message, correlationId: req.correlationId },
    });
  }
});

export default router;
