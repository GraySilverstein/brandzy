import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';

const router = Router();

/**
 * Decision ledger (Business Brain decision intelligence).
 *
 * Decisions are merchant-owned records with expectations; measured outcomes
 * arrive later and never rewrite the original row. Every route is
 * tenant-scoped; writes require an owner or admin.
 */

const RecordDecisionSchema = z.object({
  key: z.string().min(2).max(64).regex(/^[a-z0-9][a-z0-9_-]{1,60}$/i, 'Decision key must be a short slug.'),
  decision: z.string().min(3).max(2000),
  objective: z.string().max(1000).optional(),
  rationale: z.string().max(2000).optional(),
  alternatives: z.array(z.string().max(500)).max(10).optional(),
  expectedOutcome: z.string().max(1000).optional(),
  expectedBy: z.string().max(120).optional(),
});

const RecordOutcomeSchema = z.object({
  actualOutcome: z.string().min(3).max(2000),
  metExpectation: z.enum(['met', 'partially_met', 'not_met', 'inconclusive']),
  measuredAt: z.string().max(40).optional(),
});

// GET /api/decisions - recorded decisions plus the ones awaiting follow-up.
router.get('/', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const organizationId = req.organizationId!;
    res.json({
      organizationId,
      decisions: merchantMemoryService.decisions(organizationId),
      pendingFollowUps: merchantMemoryService.pendingDecisionFollowUps(organizationId),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/decisions/pending - decisions with no measured outcome yet.
router.get('/pending', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json({
      organizationId: req.organizationId,
      pendingFollowUps: merchantMemoryService.pendingDecisionFollowUps(req.organizationId!),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/decisions - record a decision with its expectation.
router.post(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(RecordDecisionSchema),
  (req: Request, res: Response) => {
    try {
      const record = merchantMemoryService.recordDecision({
        organizationId: req.organizationId!,
        key: req.body.key,
        decision: req.body.decision,
        objective: req.body.objective,
        rationale: req.body.rationale,
        alternatives: req.body.alternatives,
        expectedOutcome: req.body.expectedOutcome,
        expectedBy: req.body.expectedBy,
        actorUserId: (req as any).user?.userId,
      });
      res.status(201).json(record);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/decisions/:key - a decision with its history and any measured outcome.
router.get('/:key', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const organizationId = req.organizationId!;
    const key = `decision:${String(req.params.key).toLowerCase()}`;
    const decision = merchantMemoryService.decisions(organizationId).find((m) => m.key === key);
    if (!decision) {
      res.status(404).json({ error: 'Decision not found for this business.' });
      return;
    }
    const outcome = merchantMemoryService
      .list(organizationId, { kinds: ['historical_observation'] })
      .find((m) => m.key === `${key}:outcome`) || null;
    res.json({
      decision,
      history: merchantMemoryService.history(organizationId, decision.id),
      outcome,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/decisions/:key/outcome - record the measured outcome; the original is never rewritten.
router.post(
  '/:key/outcome',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(RecordOutcomeSchema),
  (req: Request, res: Response) => {
    try {
      const { decision, followUp } = merchantMemoryService.recordDecisionOutcome({
        organizationId: req.organizationId!,
        key: String(req.params.key),
        actualOutcome: req.body.actualOutcome,
        metExpectation: req.body.metExpectation,
        measuredAt: req.body.measuredAt,
        actorUserId: (req as any).user?.userId,
      });
      res.status(201).json({ decision, outcome: followUp });
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
