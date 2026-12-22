import { Router, type Request, type Response } from 'express';
import { DashboardService } from '../services/dashboard.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';

const router = Router();

// GET /api/dashboard/summary?startDate&endDate&campaignId — tenant-isolated, read-only
router.get('/summary', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const summary = await DashboardService.getSummary(req.organizationId!, {
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
      campaignId: req.query.campaignId as string | undefined,
    });
    res.json({ success: true, ...summary });
  } catch (err: any) {
    res.status(500).json({ success: false, error: { code: 'DASHBOARD_FAILED', message: err?.message || 'Dashboard failed', correlationId: (req as any).correlationId } });
  }
});

// GET /api/dashboard/revenue-series?startDate&endDate&granularity
router.get('/revenue-series', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const g = String(req.query.granularity || 'day');
    const granularity = g === 'week' || g === 'month' ? g : 'day';
    const series = await DashboardService.getRevenueSeries(req.organizationId!, {
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
      granularity: granularity as any,
    });
    res.json({ success: true, ...series });
  } catch (err: any) {
    res.status(500).json({ success: false, error: { code: 'DASHBOARD_SERIES_FAILED', message: err?.message || 'Series failed', correlationId: (req as any).correlationId } });
  }
});

export default router;