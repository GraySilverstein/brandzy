import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { growthBriefService } from '../services/growth-brief.service.js';

/**
 * Growth Brief API — the versioned, evidence-backed intelligence artifact.
 *
 * Guard chain: authenticateUser → enforceTenantBoundary on every route.
 * The request path only inserts a 'generating' row and enqueues a worker;
 * generation is asynchronous so the dashboard never blocks. Reads are
 * tenant-scoped by construction (organization from the session), so an
 * unknown id is a 404, never a cross-tenant leak.
 */
const router = Router();

const requestSchema = z.object({
  reason: z.string().min(1).max(120).optional(),
  clientKey: z.string().min(1).max(120).optional(),
});

// GET /api/brief — latest Brief (any status) + version history.
router.get(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const brief = growthBriefService.getLatest(req.organizationId!);
      const versions = growthBriefService.listVersions(req.organizationId!);
      res.json({ success: true, brief, versions });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'BRIEF_READ_FAILED', message: 'The Growth Brief could not be read.', correlationId: (req as any).correlationId },
      });
    }
  }
);

// POST /api/brief — request a (re)generation. Idempotent via clientKey and
// via replay of a fresh 'generating' row: duplicates never double-enqueue.
router.post(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const parsed = requestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: { code: 'INVALID_BRIEF_REQUEST', message: 'reason and clientKey are optional strings (max 120 chars).', correlationId: (req as any).correlationId },
        });
        return;
      }
      const { brief, duplicate } = growthBriefService.requestBrief(
        req.organizationId!,
        (req as any).user.userId,
        { reason: parsed.data.reason, clientKey: parsed.data.clientKey }
      );
      res.status(duplicate ? 200 : 201).json({ success: true, brief, duplicate });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'BRIEF_REQUEST_FAILED', message: 'The Growth Brief could not be requested.', correlationId: (req as any).correlationId },
      });
    }
  }
);

// GET /api/brief/:id — one immutable version (404 when unknown or foreign).
router.get(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const brief = growthBriefService.getById(req.organizationId!, String(req.params.id));
      if (!brief) {
        res.status(404).json({
          success: false,
          error: { code: 'BRIEF_NOT_FOUND', message: 'No such Growth Brief for this workspace.', correlationId: (req as any).correlationId },
        });
        return;
      }
      res.json({ success: true, brief });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'BRIEF_READ_FAILED', message: 'The Growth Brief could not be read.', correlationId: (req as any).correlationId },
      });
    }
  }
);

export default router;
