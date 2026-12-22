import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import type { AuthenticatedRequest } from '../types/index.js';
import {
  listMembers,
  renameWorkspace,
  closeWorkspace,
  requireOwnerOrAdmin,
} from '../services/organization.service.js';

const router = Router();

const RenameSchema = z.object({
  name: z.string().min(2).max(120),
});

const CloseSchema = z.object({
  typedName: z.string().min(1),
  acknowledge: z.boolean(),
  removeMembers: z.boolean().optional().default(false),
});

/**
 * GET /api/organizations/current/members — owner/admin only.
 * Workspace membership and ownership information for Settings.
 */
router.get(
  '/current/members',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      requireOwnerOrAdmin(req.organizationId!, req.user!.id);
      res.json({ success: true, members: listMembers(req.organizationId!) });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: { code: err.code || 'MEMBERS_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * PATCH /api/organizations/current — owner/admin only. Renames the workspace.
 */
router.patch(
  '/current',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(RenameSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const org = renameWorkspace(req.organizationId!, req.user!.id, req.body.name, req.correlationId);
      res.json({ success: true, organization: org });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'WORKSPACE_RENAME_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * DELETE /api/organizations/current — owner only, separate from account
 * deletion and subscription cancellation. Requires the exact workspace name
 * plus explicit acknowledgement. Refuses while paid access is current and
 * while other members remain (unless their removal is confirmed).
 */
router.delete(
  '/current',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner']),
  validateBody(CloseSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await closeWorkspace(req.organizationId!, req.user!.id, req.body, req.correlationId);
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'WORKSPACE_CLOSE_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

export default router;
