import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { analyticsService } from '../services/analytics.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const ObservationSchema = z.object({
  source: z.enum(['shopify', 'instagram', 'facebook', 'google_ads']),
  metricName: z.string().min(1),
  value: z.number(),
  unit: z.string(),
  timeWindowStart: z.string(),
  timeWindowEnd: z.string(),
  campaignId: z.string().optional(),
  assetId: z.string().optional(),
  productId: z.string().optional(),
});

// POST /api/analytics/observations
router.post(
  '/observations',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ObservationSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await analyticsService.recordObservation(
        req.organizationId!,
        req.body,
        req.correlationId
      );
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/analytics/summary
router.get('/summary', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const summary = await analyticsService.getPerformanceSummary(req.organizationId!, {
      campaignId: req.query.campaignId as string | undefined,
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
    });
    res.json(summary);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/analytics/insights
router.get('/insights', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const insights = await analyticsService.generateLearningInsights(
      req.organizationId!,
      req.query.campaignId as string | undefined
    );
    // Persist evidence-backed insights (never the zero-data notice) as
    // namespaced memory so they survive across sessions with history.
    // Idempotent: unchanged evidence refreshes in place, never duplicates.
    try {
      await analyticsService.persistLearningInsights(
        req.organizationId!,
        insights,
        (req as any).user?.userId
      );
    } catch {
      // Insight history must never break the read path.
    }
    res.json(insights);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

export default router;
