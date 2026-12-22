import { Router, type Response } from 'express';
import { z } from 'zod';
import { websiteService } from '../services/website.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const CaptureSchema = z.object({
  url: z.string().min(8, 'url is required'),
});

// GET /api/intel/website/status
router.get(
  '/status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    res.json({ success: true, ...websiteService.status() });
  }
);

// POST /api/intel/website/capture
router.post(
  '/capture',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('website_capture'),
  validateBody(CaptureSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await websiteService.capture(
        req.organizationId!,
        req.user!.id,
        req.body.url,
        fetch,
        req.correlationId
      );
      res.json({ success: true, capture: result });
    } catch (err: any) {
      const msg = err?.message || 'Website capture failed';
      const status = /private|credentials|valid|resolv/i.test(msg) ? 400 : /unavailable|not set|missing/i.test(msg) ? 501 : 502;
      res.status(status).json({
        success: false,
        error: { code: 'WEBSITE_CAPTURE_FAILED', message: msg, correlationId: req.correlationId },
      });
    }
  }
);

export default router;
