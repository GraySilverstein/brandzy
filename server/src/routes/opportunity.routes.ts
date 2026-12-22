import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { opportunityService } from '../services/opportunity.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const ProposeActionSchema = z.object({
  actionType: z.string().min(2),
  targetResource: z.string().min(1),
  payload: z.record(z.string(), z.any()).default({}),
  rollbackSupported: z.boolean().default(false),
});

// GET /api/opportunities
router.get('/', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const status = req.query.status as string | undefined;
    const opps = opportunityService.listOpportunities(req.organizationId!, status);
    res.json(opps);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/opportunities/scan (Run cross-domain scan across inventory, marketing, and governance)
router.post('/scan', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const opps = await opportunityService.scanForOpportunities(req.organizationId!);
    res.json({ scanned: true, opportunitiesCount: opps.length, opportunities: opps });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/opportunities/:id/actions/propose
router.post(
  '/:id/actions/propose',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ProposeActionSchema),
  async (req: Request, res: Response) => {
    try {
      const action = opportunityService.proposeAction(
        req.organizationId!,
        req.params.id as string,
        req.body.actionType,
        req.body.targetResource,
        req.body.payload,
        req.body.rollbackSupported
      );
      res.status(201).json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/opportunities/actions/:actionId/validate
router.post(
  '/actions/:actionId/validate',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const action = opportunityService.validateAction(req.organizationId!, req.params.actionId as string);
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/opportunities/actions/:actionId/authorize
router.post(
  '/actions/:actionId/authorize',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const action = opportunityService.authorizeAction(
        req.organizationId!,
        req.params.actionId as string,
        req.user!.id
      );
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/opportunities/actions/:actionId/execute
router.post(
  '/actions/:actionId/execute',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const action = await opportunityService.executeAndVerifyAction(
        req.organizationId!,
        req.params.actionId as string
      );
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

export default router;
