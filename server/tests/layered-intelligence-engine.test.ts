import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { masterIntelligenceEngine } from '../src/engine/master-intelligence-engine.js';
import { taskPlannerService } from '../src/engine/task-planner.js';
import {
  CyclicDependencyError,
  InvalidTaskGraphError,
  MissingCostInputError,
  type TaskDefinition,
} from '../src/engine/types.js';
import { getDatabase } from '../src/db/connection.js';
import { establishPaidAccess } from './helpers/paid-access.js';

describe('Layered Intelligence Engine Architecture & Invariants', () => {
  let app: any;
  let orgId: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `layered_intel_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Layered Operator',
        organizationName: 'Aura Botanicals Lab',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    expect(res.status).toBe(201);
    orgId = res.body.organization.id;
    token = res.body.token;

    // The intelligence run endpoint is gated on verified payment + consent.
    await establishPaidAccess(app, token, orgId, [
      'ai_strategy_generation',
      'marketing_planning',
    ]);
    userId = res.body.user.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('Layer 1 & 4: Task Planner, DAG Validation & Cycle Rejection', () => {
    it('1. Rejects cyclic dependency graphs with CyclicDependencyError', () => {
      const cyclicTasks: TaskDefinition[] = [
        {
          taskId: 'task_A',
          specialistName: 'SpecialistA',
          layer: 'layer_1',
          prerequisites: ['task_B'],
          inputs: {},
          contextVersion: 1,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
        {
          taskId: 'task_B',
          specialistName: 'SpecialistB',
          layer: 'layer_2',
          prerequisites: ['task_A'],
          inputs: {},
          contextVersion: 1,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
      ];

      expect(() => taskPlannerService.validateGraph(cyclicTasks)).toThrow(CyclicDependencyError);
      expect(() => taskPlannerService.computeExecutionTiers(cyclicTasks)).toThrow(CyclicDependencyError);
    });

    it('2. Rejects graphs with non-existent prerequisite references', () => {
      const invalidTasks: TaskDefinition[] = [
        {
          taskId: 'task_Orphan',
          specialistName: 'OrphanSpecialist',
          layer: 'layer_1',
          prerequisites: ['task_NonExistent'],
          inputs: {},
          contextVersion: 1,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
      ];

      expect(() => taskPlannerService.validateGraph(invalidTasks)).toThrow(InvalidTaskGraphError);
    });

    it('3. Computes topological tiers correctly with dependent tasks waiting for prerequisites', () => {
      const validTasks: TaskDefinition[] = [
        {
          taskId: 'task_Root1',
          specialistName: 'RootSpecialist1',
          layer: 'tier_0',
          prerequisites: [],
          inputs: {},
          contextVersion: 1,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
        {
          taskId: 'task_Root2',
          specialistName: 'RootSpecialist2',
          layer: 'tier_0',
          prerequisites: [],
          inputs: {},
          contextVersion: 1,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
        {
          taskId: 'task_Dependent',
          specialistName: 'DependentSpecialist',
          layer: 'tier_1',
          prerequisites: ['task_Root1', 'task_Root2'],
          inputs: {},
          contextVersion: 1,
          timeoutMs: 5000,
          retryPolicy: { maxAttempts: 1, backoffMs: 100 },
          estimatedCostMinorUnits: 100,
        },
      ];

      const tiers = taskPlannerService.computeExecutionTiers(validTasks);
      expect(tiers.length).toBe(2);
      expect(tiers[0].map((t) => t.taskId)).toEqual(['task_Root1', 'task_Root2']);
      expect(tiers[1].map((t) => t.taskId)).toEqual(['task_Dependent']);
    });
  });

  describe('Layer 2 & 3: Context Versioning, User Corrections & Stale Detection', () => {
    it('4. User context corrections update facts and increment context version with provenance', async () => {
      // 1. Initial context version
      const initialCtx = masterIntelligenceEngine.canonicalContext.getContext(orgId);
      const initialVersion = initialCtx.version;

      // 2. Submit user correction via API
      const res = await request(app)
        .post('/api/intelligence/context/corrections')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          priorStatement: 'Assumed weekly capacity is 10 hours',
          correctedStatement: 'Verified weekly capacity is 18 hours per dedicated operator',
          rationale: 'Founder updated actual operating time allocation',
        });

      expect(res.status).toBe(201);
      expect(res.body.correctedStatement).toContain('18 hours');
      expect(res.body.userId).toBe(userId);

      // 3. Context version must have incremented
      const updatedCtx = masterIntelligenceEngine.canonicalContext.getContext(orgId);
      expect(updatedCtx.version).toBeGreaterThan(initialVersion);
      expect(updatedCtx.userCorrections).toBeDefined();
      expect(updatedCtx.userCorrections!.length).toBeGreaterThan(0);
      expect(updatedCtx.userCorrections![0].correctedStatement).toContain('18 hours');

      // 4. Stale context check returns true for prior version
      expect(masterIntelligenceEngine.canonicalContext.isContextStale(orgId, initialVersion)).toBe(true);
      expect(masterIntelligenceEngine.canonicalContext.isContextStale(orgId, updatedCtx.version)).toBe(false);
    });

    it('5. Reconciliation filters out claims with stale or non-existent evidence references', () => {
      const context = masterIntelligenceEngine.canonicalContext.getContext(orgId);
      const staleRef = 'evi_non_existent_fake_id';

      const reconciled = masterIntelligenceEngine.reconciliation.reconcile(orgId, 'trc_evidence_filter_test', context, {
        BusinessAnalyst: {
          specialistName: 'BusinessAnalyst',
          status: 'completed',
          findings: [
            {
              title: 'Unsupported Claim with Dead Reference',
              statement: 'Claims 500% surge based on fabricated record',
              findingType: 'observation',
              evidenceRefs: [staleRef],
              confidence: 0.99,
              assumptions: [],
            },
            {
              title: 'Well-Grounded Heuristic Finding',
              statement: 'Identifies standard margin threshold defense',
              findingType: 'observation',
              evidenceRefs: [],
              confidence: 0.85,
              assumptions: [],
            },
          ],
          evidenceRefs: [staleRef],
          assumptions: [],
          unresolvedQuestions: [],
          proposedActions: [],
          executionTimeMs: 10,
        },
      });

      // Unsupported claim must be stripped out
      expect(reconciled.unsupportedClaimsRemoved.length).toBeGreaterThan(0);
      expect(reconciled.unsupportedClaimsRemoved[0]).toContain('Unsupported Claim with Dead Reference');
      expect(reconciled.validatedFindings.some((f) => f.title === 'Unsupported Claim with Dead Reference')).toBe(false);
      expect(reconciled.validatedFindings.some((f) => f.title === 'Well-Grounded Heuristic Finding')).toBe(true);
    });
  });

  describe('Layer 5: Orchestration Bounded Concurrency & Cancellation', () => {
    it('6. Enforces bounded concurrency in execution pool', async () => {
      let activeConcurrentWorkers = 0;
      let peakConcurrency = 0;

      const items = [1, 2, 3, 4, 5, 6, 7, 8];
      const concurrencyLimit = 3;

      const orchestrator = (masterIntelligenceEngine as any).orchestrator;
      await orchestrator.runWithConcurrencyLimit(items, concurrencyLimit, async (item: number) => {
        activeConcurrentWorkers++;
        peakConcurrency = Math.max(peakConcurrency, activeConcurrentWorkers);
        await new Promise((r) => setTimeout(r, 20));
        activeConcurrentWorkers--;
        return item * 2;
      });

      expect(peakConcurrency).toBeLessThanOrEqual(concurrencyLimit);
      expect(peakConcurrency).toBeGreaterThan(1);
    });

    it('7. Supports graceful cancellation via AbortSignal', async () => {
      const context = masterIntelligenceEngine.canonicalContext.getContext(orgId);
      const intent = masterIntelligenceEngine.requestUnderstanding.parseRequest('Test cancellation', context);
      const controller = new AbortController();

      const mockTiers: TaskDefinition[][] = [
        [
          {
            taskId: 'task_Quick',
            specialistName: 'BusinessAnalyst',
            layer: 'tier_0',
            prerequisites: [],
            inputs: {},
            contextVersion: context.version,
            timeoutMs: 5000,
            retryPolicy: { maxAttempts: 1, backoffMs: 100 },
            estimatedCostMinorUnits: 100,
          },
        ],
        [
          {
            taskId: 'task_CancelledTier',
            specialistName: 'CommerceAnalyst',
            layer: 'tier_1',
            prerequisites: ['task_Quick'],
            inputs: {},
            contextVersion: context.version,
            timeoutMs: 5000,
            retryPolicy: { maxAttempts: 1, backoffMs: 100 },
            estimatedCostMinorUnits: 100,
          },
        ],
      ];

      // Abort before tier 1
      controller.abort();

      const orchestrator = (masterIntelligenceEngine as any).orchestrator;
      const { taskResults } = await orchestrator.executeTiers(
        orgId,
        'corr_cancellation_test',
        context,
        intent,
        mockTiers,
        { signal: controller.signal }
      );

      // Tasks in cancelled execution should not proceed normally
      expect(taskResults['CommerceAnalyst']).toBeUndefined();
    });
  });

  describe('Layer 8: Action Plan Generation & Retrieval', () => {
    let generatedPlanId: string;
    let sharedOpportunityId: string;

    it('8. Decision optimizer generates structured, ordered ActionPlan for validated opportunities', async () => {
      const context = masterIntelligenceEngine.canonicalContext.getContext(orgId);
      const opps = masterIntelligenceEngine.opportunityIntelligence.synthesizeOpportunities(orgId, context, {
        traceId: 'trc_plan_generation',
        contextVersion: context.version,
        validatedFindings: [],
        deduplicatedActions: [
          {
            actionType: 'schedule_campaign_flight',
            targetResource: 'campaigns/retargeting_flight_01',
            description: 'Deploy 42-Day Regimen Onboarding Sequence',
            payload: { channel: 'email', audience: 'Replenishment Cohort', budget: 4500 },
            originatingSpecialists: ['MarketingStrategist'],
            confidence: 0.94,
            evidenceRefs: [],
            reversibility: 'instant_rollback',
          },
        ],
        detectedConflicts: [],
        unresolvedQuestions: [],
        unsupportedClaimsRemoved: [],
        isFullyReconciled: true,
      });

      expect(opps.length).toBeGreaterThan(0);
      sharedOpportunityId = opps[0].id;
      const decision = masterIntelligenceEngine.decisionOptimizer.evaluateDecision(orgId, context, opps[0]);

      expect(decision.outcome).toBe('recommend_action');
      expect(decision.actionPlan).toBeDefined();

      const plan = decision.actionPlan!;
      generatedPlanId = plan.id;
      expect(plan.desiredOutcome).toContain('campaigns/retargeting_flight_01');
      expect(plan.orderedActions.length).toBe(1);
      expect(plan.orderedActions[0].stepNumber).toBe(1);
      expect(plan.orderedActions[0].requiresApproval).toBe(true);
      expect(plan.risksAndRecovery.instantRollbackAvailable).toBe(true);
      expect(plan.verificationRequirements).toContain('Audit log record creation');
    });

    it('9. Retrieves generated action plans via API', async () => {
      const resList = await request(app)
        .get('/api/intelligence/plans')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(resList.status).toBe(200);
      expect(Array.isArray(resList.body)).toBe(true);
      expect(resList.body.some((p: any) => p.id === generatedPlanId)).toBe(true);

      const resSingle = await request(app)
        .get(`/api/intelligence/plans/${generatedPlanId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(resSingle.status).toBe(200);
      expect(resSingle.body.id).toBe(generatedPlanId);
      expect(resSingle.body.status).toBe('draft');
    });

    it('10. Owner can explicitly reject a proposed action with structured reason', async () => {
      // 1. Propose action using existing valid opportunity
      const propRes = await request(app)
        .post('/api/intelligence/actions/propose')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          opportunityId: sharedOpportunityId,
          actionType: 'channel_budget_increase',
          targetResource: 'budget/meta_ads',
          payload: { increaseAmount: 25000 },
        });

      expect(propRes.status).toBe(201);
      const actionToRejectId = propRes.body.id;

      // 2. Reject action
      const rejRes = await request(app)
        .post(`/api/intelligence/actions/${actionToRejectId}/reject`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({ reason: 'Monthly budget already committed to print collateral' });

      expect(rejRes.status).toBe(200);
      expect(rejRes.body.status).toBe('failed');
      expect(rejRes.body.errorDetails).toBe('Monthly budget already committed to print collateral');

      // 3. Rejected action cannot be authorized or executed
      const unauthExec = await request(app)
        .post(`/api/intelligence/actions/${actionToRejectId}/execute`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(unauthExec.status).toBe(403);
    });
  });

  describe('Layer 10: Pricing Safety & Missing Cost Input Guardrails', () => {
    it('11. Rejects firm quote calculation when essential cost inputs or context are missing', () => {
      expect(() => {
        masterIntelligenceEngine.pricingCalculator.calculateNeedsBasedPackage(orgId, null as any);
      }).toThrow(MissingCostInputError);

      expect(() => {
        masterIntelligenceEngine.pricingCalculator.calculateNeedsBasedPackage(orgId, { currency: null } as any);
      }).toThrow(MissingCostInputError);
    });
  });

  describe('Trace Status & Execution Transparency API', () => {
    it('12. Stores execution trace metadata and specialist results accessible via API', async () => {
      const loopRes = await request(app)
        .post('/api/intelligence/run')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({ userPrompt: 'Run audit and provide action proposals' });

      expect(loopRes.status).toBe(200);
      const traceId = loopRes.body.traceId;
      expect(traceId).toBeDefined();

      // Query run status via GET /runs/:traceId
      const traceRes = await request(app)
        .get(`/api/intelligence/runs/${traceId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(traceRes.status).toBe(200);
      expect(traceRes.body.id).toBe(traceId);
      expect(traceRes.body.status).toBe('completed');
      expect(traceRes.body.executionTimeMs).toBeGreaterThan(0);

      // Query specialist findings via GET /runs/:traceId/findings
      const findingsRes = await request(app)
        .get(`/api/intelligence/runs/${traceId}/findings`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(findingsRes.status).toBe(200);
      expect(Array.isArray(findingsRes.body)).toBe(true);
      expect(findingsRes.body.length).toBeGreaterThan(0);
      expect(findingsRes.body.some((r: any) => r.specialistName === 'BusinessAnalyst')).toBe(true);
    });
  });
});
