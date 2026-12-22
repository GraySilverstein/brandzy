import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { fxService } from '../services/fx.service.js';

const router = Router();

const UpsertRateSchema = z.object({
  base: z.string().length(3),
  quote: z.string().length(3),
  rate: z.number().positive().finite(),
  provider: z.string().min(2).max(60).optional(),
});

// GET /api/fx/rates — public. Rates carry no secrets, and the logged-out
// landing demo needs them to convert illustrative figures honestly.
router.get('/rates', async (_req: Request, res: Response) => {
  try {
    res.json({ rates: fxService.listRates() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/fx/rates — owner/admin only (audited operator configuration).
router.post(
  '/rates',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UpsertRateSchema),
  async (req: Request, res: Response) => {
    try {
      const role = (req as any).tenant?.role;
      if (role !== 'owner' && role !== 'admin') {
        return res.status(403).json({
          error: `Role '${role}' cannot configure exchange rates. Required: owner, admin.`,
          correlationId: req.correlationId,
        });
      }
      const rate = fxService.upsertRate(req.organizationId!, req.user!.id, req.body, req.correlationId);
      res.status(201).json(rate);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
