import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { regulatoryLibraryService } from '../governance/regulatory-library.service.js';
import { governanceAssessmentService } from '../governance/assessment.service.js';
import { governanceCriticService } from '../governance/critic/critic.service.js';
import { FINDING_STATUSES } from '../governance/types.js';

/**
 * Governance & Compliance API.
 *
 * Jurisdiction is India only in this phase. Every route is authenticated and
 * tenant-scoped; organizationId always comes from the verified session, never
 * from the request body. Library administration (verifying sources, storing
 * provisions) is restricted to owner/admin roles within a tenant.
 */
const router = Router();

const DeclarationSchema = z
  .object({
    operatesInIndia: z.boolean().optional(),
    ecommerce: z.boolean().optional(),
    packagedGoods: z.boolean().optional(),
    collectsPersonalData: z.boolean().optional(),
    channels: z.array(z.string().max(40)).max(20).optional(),
    involvesEndorsement: z.boolean().optional(),
    sendsCommercialMessages: z.boolean().optional(),
  })
  .optional();

const RunAssessmentSchema = z.object({
  checkKey: z.string().min(1).max(80),
  activityType: z.string().min(1).max(60).optional(),
  activityRef: z.string().max(200).nullable().optional(),
  examinedText: z.string().max(20000).nullable().optional(),
  declaration: DeclarationSchema,
});

const ReviewSchema = z.object({
  decision: z.enum(['accepted', 'challenged', 'corrected', 'needs_legal_review']),
  newStatus: z.enum(FINDING_STATUSES as unknown as [string, ...string[]]).optional(),
  note: z.string().max(2000).optional(),
});

function fail(res: Response, req: Request, err: any, fallback = 500) {
  res.status(err?.statusCode || fallback).json({ error: err?.message || 'Governance request failed', correlationId: req.correlationId });
}

// GET /api/governance/overview — dashboard summary for the signed-in tenant.
router.get('/overview', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    res.json(governanceAssessmentService.summary(req.organizationId!));
  } catch (err: any) {
    fail(res, req, err);
  }
});

// GET /api/governance/checks — catalogue plus what each one still needs.
router.get('/checks', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const checks = regulatoryLibraryService.listChecks().map((check) => ({
      ...check,
      coverage: regulatoryLibraryService.coverageForCheck(check.key),
      citableProvisionCount: regulatoryLibraryService.citableProvisionsForCheck(check.key).provisions.length,
    }));
    res.json({ jurisdiction: 'IN', checks });
  } catch (err: any) {
    fail(res, req, err);
  }
});

// GET /api/governance/library — regulatory source registry + provisions.
router.get('/library', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const sources = regulatoryLibraryService.listSources().map((source) => ({
      ...source,
      provisions: regulatoryLibraryService.listProvisions(source.id),
    }));
    res.json({
      jurisdiction: 'IN',
      sources,
      readOnly: true,
      disclaimer:
        'Sources marked pending_retrieval have not been retrieved or verified. Brandzy does not cite them until a platform operator records the official URL, retrieval date and verification rationale. Source and provision verification is a platform operation; it is not available inside a tenant workspace.',
    });
  } catch (err: any) {
    fail(res, req, err);
  }
});

/**
 * Regulatory evidence mutations are deliberately absent from every tenant
 * route. Tenant ownership and tenant administrator roles do not verify sources,
 * store provisions or change a status; that would let a customer turn a
 * convenient document into "legal evidence" for their own workspace. The only
 * path is /api/platform/governance, gated by an explicit platform permission
 * and recorded against an operator identity.
 */
const evidenceOperationDenied = (req: Request, res: Response): void => {
  res.status(403).json({
    success: false,
    error: {
      code: 'PLATFORM_OPERATION_REQUIRED',
      message:
        'Regulatory source and provision verification is a platform operation. Tenant roles cannot verify or alter evidence.',
      correlationId: req.correlationId,
    },
  });
};

router.post('/sources/:id/verify', authenticateUser, enforceTenantBoundary(), evidenceOperationDenied);
router.post('/sources/:id/provisions', authenticateUser, enforceTenantBoundary(), evidenceOperationDenied);

// POST /api/governance/assessments — screen supplied business content.
router.post(
  '/assessments',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(RunAssessmentSchema),
  (req: Request, res: Response) => {
    try {
      const finding = governanceAssessmentService.runAssessment(req.organizationId!, req.user!.id, req.body);
      res.status(201).json(finding);
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

// GET /api/governance/assessments — tenant-scoped history.
router.get('/assessments', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    res.json(governanceAssessmentService.listAssessments(req.organizationId!, limit));
  } catch (err: any) {
    fail(res, req, err);
  }
});

// GET /api/governance/assessments/:id — one finding with both evidence sides.
router.get('/assessments/:id', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const finding = governanceAssessmentService.getAssessment(req.organizationId!, req.params.id as string);
    if (!finding) return res.status(404).json({ error: 'Assessment not found', correlationId: req.correlationId });
    res.json(finding);
  } catch (err: any) {
    fail(res, req, err);
  }
});

// POST /api/governance/assessments/:id/review — human decision, history preserved.
router.post(
  '/assessments/:id/review',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ReviewSchema),
  (req: Request, res: Response) => {
    try {
      const finding = governanceAssessmentService.review(
        req.organizationId!,
        req.user!.id,
        req.params.id as string,
        req.body
      );
      res.json(finding);
    } catch (err: any) {
      fail(res, req, err, 422);
    }
  }
);

// ---------------------------------------------------------------------------
// Independent critic (Nemotron via OpenRouter).
//
// The critic is advisory. It never writes a finding: its output is an
// append-only criticism record plus a Brandzy-calculated reconciliation that a
// human can act on. Running one spends AI credit, so it is restricted to
// owner/admin members of the tenant and rate limited per organization.
// ---------------------------------------------------------------------------

// GET /api/governance/critic/status — whether the critic is configured.
router.get('/critic/status', authenticateUser, enforceTenantBoundary(), (_req: Request, res: Response) => {
  res.json(governanceCriticService.status());
});

// POST /api/governance/assessments/:id/critic — run one independent review.
router.post(
  '/assessments/:id/critic',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const run = await governanceCriticService.run({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        assessmentId: req.params.id as string,
        correlationId: req.correlationId,
      });
      res.status(201).json(run);
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({
        error: err?.message || 'Critic review failed',
        code: err?.code,
        correlationId: req.correlationId,
      });
    }
  }
);

// GET /api/governance/assessments/:id/critic — recorded critic runs.
router.get('/assessments/:id/critic', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const finding = governanceAssessmentService.getAssessment(req.organizationId!, req.params.id as string);
    if (!finding) return res.status(404).json({ error: 'Assessment not found', correlationId: req.correlationId });
    const limit = Math.min(Number(req.query.limit) || 20, 50);
    res.json({
      assessmentId: finding.id,
      deterministicStatus: finding.status,
      runs: governanceCriticService.listRuns(req.organizationId!, finding.id, limit),
    });
  } catch (err: any) {
    fail(res, req, err);
  }
});

// GET /api/governance/critic-runs/:runId — one run with its reconciliation.
router.get('/critic-runs/:runId', authenticateUser, enforceTenantBoundary(), (req: Request, res: Response) => {
  try {
    const run = governanceCriticService.getRun(req.organizationId!, req.params.runId as string);
    if (!run) return res.status(404).json({ error: 'Critic run not found', correlationId: req.correlationId });
    res.json(run);
  } catch (err: any) {
    fail(res, req, err);
  }
});

export default router;
