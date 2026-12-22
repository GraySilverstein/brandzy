import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { canonicalContextService } from '../engine/canonical-context.service.js';
import { affiliateService } from '../intelligence/affiliate.service.js';

const router = Router();

/**
 * Contextual Shopify affiliate referral — optional, merchant-controlled and
 * deliberately separate from Brandzy's subscription revenue.
 *
 * These routes never invent eligibility, a commission or a link: without an
 * operator-configured programme the offer reports `programme_not_configured`
 * and carries no URL.
 */

router.get('/', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const context = canonicalContextService.getContext(req.organizationId!);
    res.json({
      organizationId: req.organizationId,
      offer: affiliateService.evaluate(req.organizationId!, context),
      activity: affiliateService.summary(req.organizationId!),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

router.post(
  '/suppress',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  (req: Request, res: Response) => {
    affiliateService.suppress(req.organizationId!, (req as any).user?.userId || 'unknown');
    res.json({ suppressed: true, provider: 'shopify' });
  }
);

router.post(
  '/resume',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  (req: Request, res: Response) => {
    affiliateService.resume(req.organizationId!, (req as any).user?.userId || 'unknown');
    res.json({ suppressed: false, provider: 'shopify' });
  }
);

router.post(
  '/referrals/:id/click',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  validateBody(z.object({}).optional().default({})),
  (req: Request, res: Response) => {
    affiliateService.recordClick(req.organizationId!, String(req.params.id));
    res.json({ recorded: true, note: 'A click is not a conversion; commission is only known from the programme.' });
  }
);

export default router;
