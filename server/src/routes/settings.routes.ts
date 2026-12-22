import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { fxService } from '../services/fx.service.js';

const router = Router();

const DisplayCurrencySchema = z.object({
  currency: z.enum(['INR', 'USD']),
});

const UpsertRateSchema = z.object({
  base: z.string().length(3),
  quote: z.string().length(3),
  rate: z.number().positive().finite(),
  provider: z.string().min(2).max(60).optional(),
});

function ownerOrAdmin(req: Request): boolean {
  const role = (req as any).tenant?.role;
  return role === 'owner' || role === 'admin';
}

// GET /api/settings/display-currency (any authenticated member)
router.get(
  '/display-currency',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      res.json({ currency: fxService.getDisplayCurrency(req.organizationId!), organizationId: req.organizationId });
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// PUT /api/settings/display-currency (owner/admin: org-wide preference)
router.put(
  '/display-currency',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(DisplayCurrencySchema),
  async (req: Request, res: Response) => {
    try {
      if (!ownerOrAdmin(req)) {
        return res.status(403).json({
          error: `Role '${(req as any).tenant?.role}' cannot change the organization display currency. Required: owner, admin.`,
          correlationId: req.correlationId,
        });
      }
      const currency = fxService.setDisplayCurrency(req.organizationId!, req.user!.id, req.body.currency, req.correlationId);
      res.json({ currency, organizationId: req.organizationId });
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/fx/rates is mounted separately (public: rates carry no secrets).
export default router;
