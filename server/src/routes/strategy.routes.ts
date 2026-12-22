import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { StrategyService } from '../services/strategy.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const GenerateStrategySchema = z.object({
  customInstructions: z.string().optional(),
});

const UpdateStatusSchema = z.object({
  status: z.enum(['draft', 'review', 'approved', 'active', 'archived']),
});

// GET /api/strategies
router.get('/', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const strategies = StrategyService.listStrategies(req.organizationId!);
    res.json(strategies);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/strategies/generate
router.post(
  '/generate',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(GenerateStrategySchema),
  async (req: Request, res: Response) => {
    try {
      const strategy = await StrategyService.generateStrategy(
        req.organizationId!,
        req.user!.id,
        req.body.customInstructions
      );
      res.status(201).json(strategy);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/strategies/:id
router.get('/:id', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const strategy = StrategyService.getStrategy(req.organizationId!, req.params.id as string);
    res.json(strategy);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// PUT /api/strategies/:id/status
router.put(
  '/:id/status',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UpdateStatusSchema),
  async (req: Request, res: Response) => {
    try {
      const updated = StrategyService.updateStrategyStatus(
        req.organizationId!,
        req.user!.id,
        req.params.id as string,
        req.body.status
      );
      res.json(updated);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
