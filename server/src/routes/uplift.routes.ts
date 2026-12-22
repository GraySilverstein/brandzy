import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { upliftService } from '../services/uplift.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';

const router = Router();

const RunAuditSchema = z.object({
  storeUrl: z.string().url(),
});

// GET /api/uplift/audits
router.get('/audits', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const audits = await upliftService.listAudits(req.organizationId!);
    res.json(audits);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/uplift/audits
// Storefront analysis fetches and analyses a business's own site, so it is an
// operational data-processing action: payment and consent come first.
router.post(
  '/audits',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('storefront_audit'),
  validateBody(RunAuditSchema),
  async (req: Request, res: Response) => {
    try {
      const audit = await upliftService.runStoreAudit(
        req.organizationId!,
        req.body.storeUrl,
        req.user!.id,
        req.correlationId
      );
      res.status(201).json(audit);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/uplift/audits/:id
router.get('/audits/:id', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const audit = await upliftService.getAuditById(req.organizationId!, req.params.id as string);
    if (!audit) {
      return res.status(404).json({ error: 'Store audit not found', correlationId: req.correlationId });
    }
    res.json(audit);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/uplift/proposals/:id/apply (Prerequisite DAG enforcement)
router.post(
  '/proposals/:id/apply',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const result = await upliftService.applyProposal(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.correlationId
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/uplift/proposals/:id/rollback
router.post(
  '/proposals/:id/rollback',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const result = await upliftService.rollbackProposal(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.correlationId
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
