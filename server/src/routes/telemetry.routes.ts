import { Router, type Response } from 'express';
import { telemetryService } from '../services/telemetry.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

/**
 * GET /api/telemetry/summary?windowHours=24
 *
 * Operational performance for the active workspace. Restricted to owners and
 * admins. AI cost is reported as unavailable unless a provider actually reports
 * usage; it is never estimated.
 */
router.get(
  '/summary',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const windowHours = Math.min(Math.max(Number(req.query.windowHours) || 24, 1), 24 * 30);
      res.json({
        success: true,
        organizationId: req.organizationId,
        ...telemetryService.getSummary(req.organizationId!, windowHours),
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'TELEMETRY_SUMMARY_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * GET /api/telemetry/events?limit=50
 * Recent privacy-filtered operational events, newest first.
 */
router.get(
  '/events',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const limit = Number(req.query.limit) || 50;
      res.json({
        success: true,
        events: telemetryService.listRecentEvents(req.organizationId!, limit),
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'TELEMETRY_EVENTS_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

export default router;
