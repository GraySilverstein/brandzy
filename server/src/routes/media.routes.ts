import { Router, type Response } from 'express';
import { z } from 'zod';
import { imageService } from '../services/image.service.js';
import { aiBudgetService } from '../services/ai-budget.service.js';
import { telemetryService } from '../services/telemetry.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const ImageSchema = z.object({
  prompt: z.string().min(1).max(2000),
  tier: z.enum(['draft', 'final']).optional(),
  size: z.string().max(20).optional(),
  referenceImages: z
    .array(z.object({ base64: z.string().max(15_000_000), mimeType: z.string().max(100), purpose: z.string().max(200) }))
    .max(4)
    .optional(),
  campaignId: z.string().max(120).optional(),
  idempotencyKey: z.string().max(120).optional(),
});

const BudgetSchema = z.object({
  monthlyUsdCap: z.number().min(0).max(100000).nullable().optional(),
  alertAtPct: z.number().min(1).max(100).optional(),
  intelligenceUsdCap: z.number().min(0).max(100000).nullable().optional(),
  mediaUsdCap: z.number().min(0).max(100000).nullable().optional(),
});

// POST /api/media/image — draft or final marketing image.
router.post(
  '/image',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('media_generate'),
  validateBody(ImageSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const out = await imageService.generate({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        prompt: req.body.prompt,
        tier: req.body.tier,
        size: req.body.size,
        referenceImages: req.body.referenceImages,
        campaignId: req.body.campaignId,
        idempotencyKey: req.body.idempotencyKey,
        correlationId: req.correlationId,
      });
      res.json({ success: true, image: out });
    } catch (err: any) {
      // Gateway errors carry their own status (402 budget, 409 duplicate);
      // provider-absence stays 501, everything else is a 400.
      const statusCode = typeof err?.statusCode === 'number' ? err.statusCode : null;
      const unavailable = /unavailable|missing/i.test(err?.message || '');
      const code = typeof err?.code === 'string' ? err.code : (unavailable ? 'MEDIA_PROVIDER_UNAVAILABLE' : 'MEDIA_IMAGE_FAILED');
      res.status(statusCode ?? (unavailable ? 501 : 400)).json({
        success: false,
        error: { code, message: err?.message || 'Image generation failed', correlationId: req.correlationId },
      });
    }
  }
);

// GET /api/media/usage — per-org spend accounting (calls, tokens, cost by feature/model).
router.get('/usage', authenticateUser, enforceTenantBoundary(), async (req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, organizationId: req.organizationId, usage: telemetryService.aiUsageSummary(req.organizationId!) });
});

// GET/PUT /api/media/budget — monthly caps (intelligence vs media) and alerts.
router.get('/budget', authenticateUser, enforceTenantBoundary(), async (req: AuthenticatedRequest, res: Response) => {
  res.json({
    success: true,
    budget: aiBudgetService.get(req.organizationId!),
    spend: aiBudgetService.monthSpend(req.organizationId!),
  });
});

router.put(
  '/budget',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(BudgetSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const budget = aiBudgetService.set(req.organizationId!, req.body, req.user!.id);
      res.json({ success: true, budget });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_BUDGET', message: err?.message || 'Invalid budget', correlationId: req.correlationId },
      });
    }
  }
);

export default router;
