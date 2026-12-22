/**
 * Web-research evidence intelligence routes.
 *
 * Guard chain (never weakened): authenticateUser → enforceTenantBoundary →
 * requireOperationalAccess('research_run') → ResearchService tier/budget gates.
 * Competitor discovery is additionally restricted to premium/enterprise plans
 * inside the service, so a direct API call from Free/Starter cannot unlock it.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { researchService } from '../research/research.service.js';
import { isTavilyConfigured } from '../research/tavily.client.js';

const router = Router();

const runSchema = z.object({
  purpose: z.string().min(8).max(500),
  queries: z.array(z.string().min(3).max(300)).max(5).optional(),
  subject: z.string().min(2).max(200).optional(),
  subjectDomains: z.array(z.string().min(3).max(253)).max(5).optional(),
});

// POST /api/research/run — plan queries, retrieve, evaluate, synthesize.
router.post(
  '/run',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('research_run'),
  async (req: Request, res: Response) => {
    try {
      const parsed = runSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: { code: 'INVALID_RESEARCH_REQUEST', message: 'purpose (8–500 chars) is required; up to 5 explicit queries.', correlationId: (req as any).correlationId },
        });
        return;
      }
      const outcome = await researchService.start({
        organizationId: req.organizationId!,
        userId: (req as any).user.userId,
        purpose: parsed.data.purpose,
        queries: parsed.data.queries,
        subject: parsed.data.subject,
        subjectDomains: parsed.data.subjectDomains,
        correlationId: (req as any).correlationId,
      });
      const status = outcome.status === 'completed' || outcome.status === 'duplicate' ? 200
        : outcome.blockCode === 'RESEARCH_PROVIDER_UNCONFIGURED' ? 503
        : 403;
      res.status(status).json({ success: outcome.status === 'completed' || outcome.status === 'duplicate', ...outcome });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'RESEARCH_FAILED', message: err?.message || 'Research run failed', correlationId: (req as any).correlationId },
      });
    }
  }
);

// GET /api/research/runs/:id — fetch a persisted run (tenant-scoped).
router.get(
  '/runs/:id',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('research_run'),
  async (req: Request, res: Response) => {
    try {
      const run = researchService.getRun(req.organizationId!, String(req.params.id));
      if (!run) {
        res.status(404).json({
          success: false,
          error: { code: 'RESEARCH_RUN_NOT_FOUND', message: 'Research run not found in this workspace.', correlationId: (req as any).correlationId },
        });
        return;
      }
      res.json({ success: true, run });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'RESEARCH_FETCH_FAILED', message: err?.message || 'Could not fetch research run', correlationId: (req as any).correlationId },
      });
    }
  }
);

// GET /api/research/status — provider configuration without leaking secrets.
router.get('/status', authenticateUser, async (_req: Request, res: Response) => {
  res.json({ success: true, provider: 'tavily', configured: isTavilyConfigured() });
});

export default router;
