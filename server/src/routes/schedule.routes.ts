import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { scheduleService } from '../services/schedule.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const ScheduleEventSchema = z.object({
  campaignId: z.string(),
  assetId: z.string(),
  channel: z.enum(['instagram', 'facebook', 'email', 'general']),
  scheduledTime: z.string(),
  title: z.string().optional(),
});

// GET /api/schedule/calendar
router.get('/calendar', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const events = await scheduleService.getCalendarEvents(req.organizationId!, startDate, endDate);
    res.json(events);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/schedule/events (Enforces asset approval & revision matching)
router.post(
  '/events',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ScheduleEventSchema),
  async (req: Request, res: Response) => {
    try {
      const job = await scheduleService.scheduleAsset(
        req.organizationId!,
        req.user!.id,
        req.body,
        req.correlationId
      );
      res.status(201).json(job);
    } catch (err: any) {
      const status = err.statusCode || (err.code === 'CONSENT_REQUIRED' ? 403 : 400);
      res.status(status).json({ error: err.message, code: err.code, correlationId: req.correlationId });
    }
  }
);

// POST /api/schedule/execute/:jobId (Pre-execution revalidation + immediate execution)
router.post(
  '/execute/:jobId',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const result = await scheduleService.executePublishingJob(
        req.organizationId!,
        req.params.jobId as string,
        req.user!.id,
        req.correlationId
      );
      res.json(result);
    } catch (err: any) {
      const status = err.statusCode || 400;
      const consentBlocked = typeof err.message === 'string' && err.message.includes('consent was withdrawn');
      res.status(consentBlocked ? 403 : status).json({ error: err.message, code: consentBlocked ? 'CONSENT_REQUIRED' : err.code, correlationId: req.correlationId });
    }
  }
);

export default router;
