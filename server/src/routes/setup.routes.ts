import { Router, Request, Response } from 'express';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { SetupIntelligenceService } from '../setup/setup-intelligence.service.js';

/**
 * Setup Intelligence API.
 *
 * A read-only view over what Brandzy actually holds for the tenant: the
 * business profile, connected sources, ingested records and the payment gate.
 * It never writes, never invents, and never reports an integration count as
 * onboarding progress. Every route derives the tenant from the session.
 */
const router = Router();

// GET /api/setup/state — the full setup picture for this workspace.
router.get('/state', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json({ setup: SetupIntelligenceService.state(req.organizationId!) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Setup state could not be read', correlationId: req.correlationId });
  }
});

export default router;
