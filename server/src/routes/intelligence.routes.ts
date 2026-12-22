import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { masterIntelligenceEngine } from '../engine/master-intelligence-engine.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { getDatabase } from '../db/connection.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import { telemetryService } from '../services/telemetry.service.js';
import { customerPricingEngine } from '../pricing/engine.js';
import { situationReasoningService } from '../intelligence/reasoning/situation.service.js';
import { requestScan, scanHistory } from '../intelligence/reasoning/scan-scheduler.service.js';
import { crossInsightService } from '../intelligence/insight.service.js';
import { commandIntentService } from '../services/command-intent.service.js';

const router = Router();

// GET /api/intelligence/provider-status - honest AI provider transparency (no keys).
router.get(
  '/provider-status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const { AIOrchestratorService } = await import('../services/ai-orchestrator.service.js');
      res.json({ ...AIOrchestratorService.getProviderStatus(), organizationId: req.organizationId });
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

const RunIntelligenceSchema = z.object({
  userPrompt: z.string().min(3).default('Formulate comprehensive business and marketing growth plan'),
});

const RegisterFactSchema = z.object({
  category: z.enum(['identity', 'product', 'audience', 'positioning', 'competitor', 'channel', 'constraint', 'margin', 'operations']),
  statement: z.string().min(3),
  factType: z.enum(['confirmed_fact', 'inferred_fact', 'working_assumption', 'unresolved_question']),
  source: z.string().default('user_input'),
  confidence: z.number().min(0).max(1).default(1.0),
  evidenceRefId: z.string().optional(),
});

const UserCorrectionSchema = z.object({
  factId: z.string().optional(),
  priorStatement: z.string().min(2),
  correctedStatement: z.string().min(2),
  rationale: z.string().optional(),
});

const ProposeActionSchema = z.object({
  opportunityId: z.string().min(1),
  actionType: z.string().min(2),
  targetResource: z.string().min(1),
  payload: z.record(z.string(), z.any()).default({}),
  idempotencyKey: z.string().optional(),
  rollbackSupported: z.boolean().default(false),
  rollbackData: z.record(z.string(), z.any()).optional(),
});

const PrepareCommandSchema = z.object({
  command: z.string().min(2).max(1000),
});

const RejectActionSchema = z.object({
  reason: z.string().optional(),
});

const EvaluateOutcomeSchema = z.object({
  actionId: z.string().min(1),
  baselineMetrics: z.record(z.string(), z.number()),
  observedMetrics: z.record(z.string(), z.number()),
  timeWindowStart: z.string(),
  timeWindowEnd: z.string(),
  attributionUncertainty: z.number().min(0).max(1).default(0.2),
  costConsumedMinorUnits: z.number().default(0),
  notes: z.string().optional(),
});

// POST /api/intelligence/run - Master Operating Loop Execution
//
// Gated: this processes a specific business's operational data, so it requires
// a backend-verified payment and the matching consent purposes first.
router.post(
  '/run',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('intelligence_run'),
  validateBody(RunIntelligenceSchema),
  async (req: Request, res: Response) => {
    try {
      // The engine records its own run lifecycle telemetry, so this handler does
      // not duplicate it.
      const result = await masterIntelligenceEngine.runIntelligenceLoop(
        req.organizationId!,
        req.body.userPrompt,
        req.correlationId || `corr_${Date.now()}`
      );
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/intelligence/context - Canonical Shared Business Context
router.get('/context', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const ctx = masterIntelligenceEngine.canonicalContext.getContext(req.organizationId!);
    res.json(ctx);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/intelligence/context/facts - Register fact with provenance
router.post(
  '/context/facts',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(RegisterFactSchema),
  async (req: Request, res: Response) => {
    try {
      const fact = masterIntelligenceEngine.canonicalContext.registerFact(req.organizationId!, req.body);
      res.status(201).json(fact);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/intelligence/pricing/calculate - Customer-centric configuration quote
//
// This used to return a cost-to-serve calculation with the internal margin floor.
// That is an operator safeguard, not a customer recommendation: the response is
// now the requirement-driven configuration from the deterministic pricing engine.
router.post(
  '/pricing/calculate',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const context = masterIntelligenceEngine.canonicalContext.getContext(req.organizationId!);
      const input = { ...(req.body ?? {}), currency: (req.body?.currency ?? context.currency) as 'INR' | 'USD' };
      const recommendation = customerPricingEngine.assess(input, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id ?? null,
        context,
      });
      customerPricingEngine.record(recommendation, input, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id ?? null,
      });
      res.json(recommendation);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: { code: err.code || 'INTELLIGENCE_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/actions/propose - Propose governed consequential action
router.post(
  '/actions/propose',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ProposeActionSchema),
  async (req: Request, res: Response) => {
    try {
      const action = masterIntelligenceEngine.governedExecution.proposeAction({
        organizationId: req.organizationId!,
        opportunityId: req.body.opportunityId,
        actionType: req.body.actionType,
        targetResource: req.body.targetResource,
        payload: req.body.payload,
        idempotencyKey: req.body.idempotencyKey,
        rollbackSupported: req.body.rollbackSupported,
        rollbackData: req.body.rollbackData,
      });
      res.status(201).json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/commands/prepare - Interpret a spoken/text command into
// a governed action awaiting owner approval (Stage 10).
//
// The transcript comes from POST /api/voice/transcribe (Sarvam). This route
// never executes anything: it parses the intent with the reasoning provider,
// resolves the product against the tenant's own synced catalogue and leaves
// the action in `awaiting_approval`.
router.post(
  '/commands/prepare',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('intelligence_run'),
  validateBody(PrepareCommandSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await commandIntentService.prepareActionFromCommand({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        command: req.body.command,
        correlationId: req.correlationId,
      });
      res.status(201).json({ success: true, ...result });
    } catch (err: any) {
      const status = err?.statusCode || 400;
      res.status(status).json({
        success: false,
        error: { code: err?.code || 'COMMAND_PREPARE_FAILED', message: err?.message || 'Command could not be prepared', details: err?.details, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/actions/:actionId/validate
router.post(
  '/actions/:actionId/validate',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const action = masterIntelligenceEngine.governedExecution.validateAction(
        req.organizationId!,
        req.params.actionId as string
      );
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/actions/:actionId/authorize - Human owner approval gate
router.post(
  '/actions/:actionId/authorize',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const actionId = req.params.actionId as string;
      const action = masterIntelligenceEngine.governedExecution.authorizeAction(
        req.organizationId!,
        actionId,
        req.user!.id
      );
      // A click on "approve" is authorization, not execution. This event only
      // records that authorization succeeded.
      telemetryService.recordApproval({
        organizationId: req.organizationId!,
        correlationId: req.correlationId,
        actionId,
        outcome: 'approved',
      });
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/actions/:actionId/execute - Execute and verify state
router.post(
  '/actions/:actionId/execute',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const actionId = req.params.actionId as string;
      const action = await masterIntelligenceEngine.governedExecution.executeAndVerifyAction(
        req.organizationId!,
        actionId,
        req.correlationId
      );
      telemetryService.recordExecution({
        organizationId: req.organizationId!,
        correlationId: req.correlationId,
        actionId,
        status: action.status,
        verified: action.status === 'verified',
      });
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/actions/:actionId/rollback - Rollback executed action
router.post(
  '/actions/:actionId/rollback',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const action = await masterIntelligenceEngine.governedExecution.rollbackAction(
        req.organizationId!,
        req.params.actionId as string,
        req.user!.id,
        req.correlationId
      );
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/intelligence/outcomes/evaluate - Outcome evaluation & attribution discipline
router.post(
  '/outcomes/evaluate',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(EvaluateOutcomeSchema),
  async (req: Request, res: Response) => {
    try {
      const evaluation = masterIntelligenceEngine.outcomeLearning.evaluateOutcome({
        organizationId: req.organizationId!,
        actionId: req.body.actionId,
        baselineMetrics: req.body.baselineMetrics,
        observedMetrics: req.body.observedMetrics,
        timeWindowStart: req.body.timeWindowStart,
        timeWindowEnd: req.body.timeWindowEnd,
        attributionUncertainty: req.body.attributionUncertainty,
        costConsumedMinorUnits: req.body.costConsumedMinorUnits,
        notes: req.body.notes,
      });
      res.status(201).json(evaluation);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/intelligence/runs/:traceId - Trace Status & Execution Metadata
router.get('/runs/:traceId', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    const trace = db
      .prepare(`SELECT * FROM intelligence_traces WHERE organization_id = ? AND id = ?`)
      .get(req.organizationId!, String(req.params.traceId)) as any;

    if (!trace) {
      res.status(404).json({ error: 'Trace not found', correlationId: req.correlationId });
      return;
    }

    res.json({
      id: trace.id,
      organizationId: trace.organization_id,
      correlationId: trace.correlation_id,
      userRequest: trace.user_request,
      intentObjective: trace.intent_objective,
      targetEntities: JSON.parse(trace.target_entities_json || '[]'),
      selectedSpecialists: JSON.parse(trace.selected_specialists_json || '[]'),
      dependencyGraph: JSON.parse(trace.dependency_graph_json || '[]'),
      status: trace.status,
      contextVersion: trace.context_version,
      executionTimeMs: trace.execution_time_ms,
      createdAt: trace.created_at,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/intelligence/runs/:traceId/findings - Individual specialist findings
router.get('/runs/:traceId/findings', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    const rows = db
      .prepare(`SELECT * FROM intelligence_task_results WHERE organization_id = ? AND trace_id = ?`)
      .all(req.organizationId!, String(req.params.traceId)) as any[];

    res.json(
      rows.map((r) => ({
        id: r.id,
        traceId: r.trace_id,
        specialistName: r.specialist_name,
        layer: r.layer,
        status: r.status,
        findings: JSON.parse(r.findings_json || '[]'),
        evidenceRefs: JSON.parse(r.evidence_refs_json || '[]'),
        assumptions: JSON.parse(r.assumptions_json || '[]'),
        uncertaintyNotes: r.uncertainty_notes,
        proposedActions: JSON.parse(r.proposed_actions_json || '[]'),
        executionTimeMs: r.execution_time_ms,
        error: r.error_message,
        createdAt: r.created_at,
      }))
    );
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/intelligence/context/corrections - Register user context correction
router.post(
  '/context/corrections',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UserCorrectionSchema),
  async (req: Request, res: Response) => {
    try {
      const correction = masterIntelligenceEngine.canonicalContext.recordUserCorrection({
        organizationId: req.organizationId!,
        factId: req.body.factId,
        priorStatement: req.body.priorStatement,
        correctedStatement: req.body.correctedStatement,
        userId: req.user!.id,
        rationale: req.body.rationale,
      });
      res.status(201).json(correction);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/intelligence/opportunities - List active opportunities
router.get('/opportunities', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT id FROM opportunities WHERE organization_id = ? AND status != 'dismissed' ORDER BY priority_score DESC`
      )
      .all(req.organizationId!) as any[];

    const opps = rows
      .map((r) => masterIntelligenceEngine.opportunityIntelligence.getOpportunityById(req.organizationId!, r.id))
      .filter(Boolean);

    res.json(opps);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/intelligence/opportunities/:opportunityId - Single opportunity details
router.get('/opportunities/:opportunityId', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const opp = masterIntelligenceEngine.opportunityIntelligence.getOpportunityById(
      req.organizationId!,
      req.params.opportunityId as string
    );
    if (!opp) {
      res.status(404).json({ error: 'Opportunity not found', correlationId: req.correlationId });
      return;
    }
    res.json(opp);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/intelligence/plans - List generated action plans
router.get('/plans', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const plans = masterIntelligenceEngine.decisionOptimizer.listActionPlans(req.organizationId!);
    res.json(plans);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/intelligence/plans/:planId - Retrieve single action plan
router.get('/plans/:planId', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const plan = masterIntelligenceEngine.decisionOptimizer.getActionPlanById(
      req.organizationId!,
      req.params.planId as string
    );
    if (!plan) {
      res.status(404).json({ error: 'Action plan not found', correlationId: req.correlationId });
      return;
    }
    res.json(plan);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/intelligence/actions/:actionId - Single action details
router.get('/actions/:actionId', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const action = masterIntelligenceEngine.governedExecution.getActionById(
      req.organizationId!,
      req.params.actionId as string
    );
    if (!action) {
      res.status(404).json({ error: 'Action not found', correlationId: req.correlationId });
      return;
    }
    res.json(action);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/intelligence/actions/:actionId/reject - Reject action (Human decision)
router.post(
  '/actions/:actionId/reject',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(RejectActionSchema),
  async (req: Request, res: Response) => {
    try {
      const actionId = req.params.actionId as string;
      const action = masterIntelligenceEngine.governedExecution.rejectAction(
        req.organizationId!,
        actionId,
        req.user!.id,
        req.body.reason
      );
      telemetryService.recordApproval({
        organizationId: req.organizationId!,
        correlationId: req.correlationId,
        actionId,
        outcome: 'rejected',
      });
      res.json(action);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'ACTION_REQUEST_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// GET /api/intelligence/outcomes
router.get('/outcomes', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const list = masterIntelligenceEngine.outcomeLearning.listEvaluations(req.organizationId!);
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/intelligence/insights - active cross-functional insights.
// Reads only: nothing is generated here, so a page load cannot invent findings.
router.get('/insights', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const limit = Number.parseInt(String(req.query.limit || '10'), 10);
    res.json({
      organizationId: req.organizationId,
      insights: crossInsightService.listActive(req.organizationId!, Number.isFinite(limit) ? limit : 10),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/intelligence/insights/refresh - run the deterministic detectors and
// persist their output. An explicit merchant action; detectors stay silent when
// their inputs are missing, and identical evidence refreshes instead of
// duplicating. Interpretation only: no records, metrics or spend are mutated.
router.post(
  '/insights/refresh',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const detected = crossInsightService.detect(req.organizationId!);
      const result = crossInsightService.persist(req.organizationId!, detected, req.user?.id);
      res.json({
        organizationId: req.organizationId,
        detected: detected.length,
        ...result,
        insights: crossInsightService.listActive(req.organizationId!, 10),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/intelligence/evidence
router.get('/evidence', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const evidenceIds = ((req.query.evidenceIds as string) || '').split(',').filter(Boolean);
    const explanation = masterIntelligenceEngine.evidenceLedger.explainEvidenceForRecommendation(
      req.organizationId!,
      evidenceIds
    );
    res.json(explanation);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// ---------------------------------------------------------------------------
// Business situation reasoning (Stage A–F).
//
// Reading a situation is a query; generating one is an explicit action that
// writes a memory record, so the write paths require a role. Nothing here can
// approve a decision, spend money or publish anything: the proposal is advice
// until a human records a decision in the existing decision ledger.
// ---------------------------------------------------------------------------

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

const InvestigateSchema = z.object({
  question: z.string().max(500).optional(),
  windowStart: IsoDate.optional(),
  windowEnd: IsoDate.optional(),
  windowDays: z.number().int().min(7).max(90).optional(),
  narrative: z.enum(['auto', 'off', 'on']).optional(),
  trigger: z.enum(['question', 'scheduled_scan', 'outcome_measurement', 'decision_review']).optional(),
});

const SituationDecisionSchema = z.object({
  key: z.string().min(2).max(64).regex(/^[a-z0-9][a-z0-9_-]{1,60}$/i, 'Decision key must be a short slug.'),
  decision: z.string().min(3).max(2000),
  objective: z.string().max(1000).optional(),
  rationale: z.string().max(2000).optional(),
  alternatives: z.array(z.string().max(500)).max(10).optional(),
  expectedOutcome: z.string().max(1000).optional(),
  expectedBy: z.string().max(120).optional(),
});

// POST /api/intelligence/investigate - bounded cross-functional investigation.
router.post(
  '/investigate',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin', 'marketer']),
  validateBody(InvestigateSchema),
  async (req: Request, res: Response) => {
    try {
      const investigation = await situationReasoningService.investigate({
        organizationId: req.organizationId!,
        question: req.body.question,
        windowStart: req.body.windowStart,
        windowEnd: req.body.windowEnd,
        windowDays: req.body.windowDays,
        narrative: req.body.narrative,
        trigger: req.body.trigger,
        actorUserId: req.user?.id,
        correlationId: req.correlationId,
      });
      res.json(investigation);
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/intelligence/situations - persisted situation summaries.
router.get('/situations', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const limit = Number.parseInt(String(req.query.limit || '10'), 10);
    res.json({
      organizationId: req.organizationId,
      situations: situationReasoningService.listSituations(
        req.organizationId!,
        Number.isFinite(limit) ? limit : 10
      ),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/intelligence/situations/decision - the owner records what they
// decided. This is the only path from a proposal to a decision, it is audited,
// and it writes to the existing decision ledger so the outcome can be measured.
router.post(
  '/situations/decision',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(SituationDecisionSchema),
  (req: Request, res: Response) => {
    try {
      const record = situationReasoningService.recordDecision({
        organizationId: req.organizationId!,
        key: req.body.key,
        decision: req.body.decision,
        objective: req.body.objective,
        rationale: req.body.rationale,
        alternatives: req.body.alternatives,
        expectedOutcome: req.body.expectedOutcome,
        expectedBy: req.body.expectedBy,
        actorUserId: req.user?.id,
      });
      res.status(201).json(record);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

const ScanRequestSchema = z.object({
  windowDays: z.number().int().min(7).max(90).optional(),
  intervalHours: z.number().min(1).max(24 * 31).optional(),
});

// POST /api/intelligence/scans - request a scheduled business scan.
// Idempotent per organisation: a pending scan is returned, never duplicated.
// Owner/admin only; the worker re-checks the entitlement gate at execution.
router.post(
  '/scans',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(ScanRequestSchema),
  async (req: Request, res: Response) => {
    try {
      const receipt = requestScan({
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        correlationId: req.correlationId,
        windowDays: req.body.windowDays,
        intervalHours: req.body.intervalHours,
      });
      res.status(receipt.deduped ? 200 : 202).json(receipt);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/intelligence/scans - scan jobs plus recorded run history.
router.get('/scans', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const limit = Number.parseInt(String(req.query.limit || '20'), 10);
    res.json({
      organizationId: req.organizationId,
      ...scanHistory(req.organizationId!, Number.isFinite(limit) ? limit : 20),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

export default router;
