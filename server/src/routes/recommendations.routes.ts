import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { canonicalContextService } from '../engine/canonical-context.service.js';
import { evidenceLedgerService } from '../engine/evidence-ledger.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';
import { geminiIntelligenceService } from '../intelligence/gemini-intelligence.service.js';
import { recommendationService, RecommendationError } from '../intelligence/recommendation.service.js';
import { learningLoopService } from '../intelligence/learning-loop.service.js';
import { growthBriefService } from '../services/growth-brief.service.js';

const router = Router();

/**
 * Evidence-backed business intelligence.
 *
 * Flow: context + memory + evidence -> Gemini -> deterministic validation ->
 * stored recommendation -> merchant approval -> campaign link -> measured
 * outcome. Every mutation of business state is a merchant action; the model
 * only ever produces a draft.
 */

const AnalyzeSchema = z.object({
  objective: z.string().min(3).max(300).optional(),
});

const DecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(300).optional(),
});

const CampaignLinkSchema = z.object({ campaignId: z.string().min(1).max(120) });

const DeferSchema = z.object({
  reason: z.string().min(3).max(500),
  revisitAt: z.string().max(30).optional(),
  note: z.string().max(300).optional(),
});

const OutcomeSchema = z.object({
  campaignId: z.string().max(120).optional(),
  measurement: z
    .object({
      metric: z.string().min(1).max(80),
      value: z.number(),
      unit: z.string().max(20).default(''),
      target: z.number().optional(),
      direction: z.enum(['increase', 'decrease']).default('increase'),
      windowDays: z.number().int().min(1).max(365).optional(),
    })
    .optional(),
  notes: z.string().max(600).optional(),
  outcomeEvaluationId: z.string().max(120).optional(),
});

router.post(
  '/analyze',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  requireOperationalAccess('intelligence_run'),
  validateBody(AnalyzeSchema),
  async (req: Request, res: Response) => {
    try {
      const organizationId = req.organizationId!;
      const context = canonicalContextService.getContext(organizationId);
      const memory = merchantMemoryService.digest(organizationId);
      const objective =
        req.body.objective ||
        context.facts.find((f) => f.category === 'identity')?.statement ||
        'Grow revenue from existing products without degrading margin.';

      const analysis = await geminiIntelligenceService.analyze({
        organizationId,
        context,
        memory,
        objective,
        correlationId: req.correlationId,
      });

      if (analysis.status !== 'ok' || !analysis.validation) {
        // Nothing is stored: an unavailable provider or a context without
        // evidence must not look like a recommendation.
        res.status(analysis.status === 'provider_error' ? 502 : 200).json({
          status: analysis.status,
          explanation: analysis.explanation,
          missingInformation: analysis.missingInformation,
          provider: analysis.provider,
          model: analysis.model,
          mock: analysis.mock,
          evidenceUsed: analysis.evidenceUsed.length,
        });
        return;
      }

      const stored = recommendationService.record({
        organizationId,
        analysis,
        objective,
        actorUserId: (req as any).user?.userId,
        traceId: req.correlationId,
      });

      res.status(stored ? 201 : 200).json({
        status: stored ? 'stored' : 'no_actionable_result',
        provider: analysis.provider,
        model: analysis.model,
        mock: analysis.mock,
        explanation: analysis.explanation,
        validation: {
          status: analysis.validation.status,
          findings: analysis.validation.findings,
          evidenceQuality: analysis.validation.evidenceQuality,
          rejectedStrategies: analysis.validation.rejectedStrategyCount,
          removedChannels: analysis.validation.removedChannels,
        },
        availableChannels: analysis.availableChannels,
        unavailableChannels: analysis.unavailableChannels,
        missingInformation: analysis.missingInformation,
        recommendation: stored,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

router.get('/', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  res.json({
    organizationId: req.organizationId,
    recommendations: recommendationService.list(req.organizationId!, Number(req.query.limit) || 25),
    learning: learningLoopService.summary(req.organizationId!),
  });
});

router.get('/learning-summary', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  res.json(learningLoopService.summary(req.organizationId!));
});

router.get('/:id', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  const recommendation = recommendationService.get(req.organizationId!, String(req.params.id));
  if (!recommendation) {
    res.status(404).json({ error: 'Recommendation not found for this business.' });
    return;
  }
  res.json({
    recommendation,
    lifecycle: recommendationService.lifecycle(req.organizationId!, recommendation.id).derivedState,
    outcomes: learningLoopService.forRecommendation(req.organizationId!, recommendation.id),
    // Evidence attribution: what was observed, from where, and how fresh it is.
    evidence: evidenceLedgerService.explainEvidenceForRecommendation(
      req.organizationId!,
      recommendation.evidenceRefIds
    ),
  });
});

router.post(
  '/:id/decision',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(DecisionSchema),
  (req: Request, res: Response) => {
    try {
      const recommendation = recommendationService.decide({
        organizationId: req.organizationId!,
        id: String(req.params.id),
        decision: req.body.decision,
        actorUserId: (req as any).user?.userId,
        note: req.body.note,
      });
      res.json(recommendation);
    } catch (err: any) {
      const status = err instanceof RecommendationError && err.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json({ error: err.message, code: err?.code, correlationId: req.correlationId });
    }
  }
);

router.get('/:id/lifecycle', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json(recommendationService.lifecycle(req.organizationId!, String(req.params.id)));
  } catch (err: any) {
    const status = err instanceof RecommendationError && err.code === 'NOT_FOUND' ? 404 : 400;
    res.status(status).json({ error: err.message, code: err?.code, correlationId: req.correlationId });
  }
});

router.post(
  '/:id/defer',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(DeferSchema),
  (req: Request, res: Response) => {
    try {
      const recommendation = recommendationService.defer({
        organizationId: req.organizationId!,
        id: String(req.params.id),
        actorUserId: (req as any).user?.userId,
        reason: req.body.reason,
        revisitAt: req.body.revisitAt,
        note: req.body.note,
      });
      res.json(recommendation);
    } catch (err: any) {
      const status = err instanceof RecommendationError && err.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json({ error: err.message, code: err?.code, correlationId: req.correlationId });
    }
  }
);

router.post(
  '/:id/campaign',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  validateBody(CampaignLinkSchema),
  (req: Request, res: Response) => {
    try {
      const result = recommendationService.linkCampaign({
        organizationId: req.organizationId!,
        id: String(req.params.id),
        campaignId: req.body.campaignId,
        actorUserId: (req as any).user?.userId,
      });
      res.status(201).json(result);
    } catch (err: any) {
      const status = err instanceof RecommendationError && err.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json({ error: err.message, code: err?.code, correlationId: req.correlationId });
    }
  }
);

router.post(
  '/:id/draft-campaign',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  async (req: Request, res: Response) => {
    // One merchant action: approved recommendation -> draft campaign +
    // link + pending outcome. The draft stays a draft: scheduling and
    // publishing still require the normal approval pipeline. The Brief
    // version current at draft time is pinned as lineage when one exists.
    try {
      let briefVersion: number | undefined;
      try {
        const latest = growthBriefService.getLatest(req.organizationId!);
        if (latest && latest.status === 'ready') briefVersion = latest.version;
      } catch {
        briefVersion = undefined;
      }
      const result = await recommendationService.createDraftCampaign({
        organizationId: req.organizationId!,
        id: String(req.params.id),
        actorUserId: (req as any).user?.userId,
        briefVersion,
      });
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err: any) {
      const status = err instanceof RecommendationError && err.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json({ error: err.message, code: err?.code, correlationId: req.correlationId });
    }
  }
);

router.post(
  '/:id/outcome',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(OutcomeSchema),
  (req: Request, res: Response) => {
    try {
      const outcome = learningLoopService.recordOutcome({
        organizationId: req.organizationId!,
        recommendationId: String(req.params.id),
        campaignId: req.body.campaignId,
        measurement: req.body.measurement,
        notes: req.body.notes,
        outcomeEvaluationId: req.body.outcomeEvaluationId,
        actorUserId: (req as any).user?.userId,
      });
      res.status(201).json(outcome);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
