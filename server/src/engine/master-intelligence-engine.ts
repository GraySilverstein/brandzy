import { canonicalContextService } from './canonical-context.service.js';
import { evidenceLedgerService } from './evidence-ledger.service.js';
import { requestUnderstandingService } from './request-understanding.js';
import { taskPlannerService } from './task-planner.js';
import { ParallelOrchestrator } from './parallel-orchestrator.js';
import { reconciliationEngine } from './reconciliation-engine.js';
import { opportunityIntelligenceService } from './opportunity-intelligence.js';
import { decisionOptimizer } from './decision-optimizer.js';
import { governedExecutionService } from './governed-execution.service.js';
import { registerDefaultActionExecutors } from './action-executors.js';
import { pricingCalculatorService } from './pricing-calculator.js';
import { outcomeLearningService } from './outcome-learning.service.js';
import { telemetryService } from '../services/telemetry.service.js';

// Import all 11 specialists
import { BusinessAnalystSpecialist } from './specialists/business-analyst.specialist.js';
import { CustomerAudienceSpecialist } from './specialists/customer-audience.specialist.js';
import { CommerceAnalystSpecialist } from './specialists/commerce-analyst.specialist.js';
import { RiskPolicySpecialist } from './specialists/risk-policy.specialist.js';
import { MarketingStrategistSpecialist } from './specialists/marketing-strategist.specialist.js';
import { OpportunityDetectorSpecialist } from './specialists/opportunity-detector.specialist.js';
import { PricingPackagingSpecialist } from './specialists/pricing-packaging.specialist.js';
import { ResourceBudgetSpecialist } from './specialists/resource-budget.specialist.js';
import { ContentIntelligenceSpecialist } from './specialists/content-intelligence.specialist.js';
import { CampaignPerformanceSpecialist } from './specialists/campaign-performance.specialist.js';
import { MeasurementAnalystSpecialist } from './specialists/measurement-analyst.specialist.js';

import type {
  CanonicalBusinessContext,
  DecisionResult,
  IntentUnderstanding,
  ReconciledPicture,
  SpecialistResult,
  UnifiedOpportunity,
  PricingBreakdown,
} from './types.js';

export class MasterIntelligenceEngine {
  private orchestrator: ParallelOrchestrator;
  private allSpecialists = [
    new BusinessAnalystSpecialist(),
    new CustomerAudienceSpecialist(),
    new CommerceAnalystSpecialist(),
    new RiskPolicySpecialist(),
    new MarketingStrategistSpecialist(),
    new OpportunityDetectorSpecialist(),
    new PricingPackagingSpecialist(),
    new ResourceBudgetSpecialist(),
    new ContentIntelligenceSpecialist(),
    new CampaignPerformanceSpecialist(),
    new MeasurementAnalystSpecialist(),
  ];

  constructor() {
    this.orchestrator = new ParallelOrchestrator(this.allSpecialists);
    // Register the real execution handlers once, so the governed action
    // lifecycle can actually execute and verify instead of simulating.
    registerDefaultActionExecutors(governedExecutionService);
  }

  /**
   * Complete Operating Loop:
   * Understand -> Investigate -> Discover -> Evaluate -> Prioritize -> Plan -> (Approve -> Execute -> Verify -> Learn)
   */
  public async runIntelligenceLoop(
    organizationId: string,
    userPrompt: string,
    correlationId: string = `corr_${Date.now()}`
  ): Promise<{
    intent: IntentUnderstanding;
    context: CanonicalBusinessContext;
    traceId: string;
    specialistResults: Record<string, SpecialistResult>;
    executionTiers: string[][];
    reconciled: ReconciledPicture;
    opportunities: UnifiedOpportunity[];
    decisions: DecisionResult[];
    pricingQuote: PricingBreakdown;
    durationMs: number;
  }> {
    const startTime = Date.now();

    // Telemetry is keyed by correlation ID until the trace exists, so a run that
    // fails during planning is still visible as started-then-failed.
    telemetryService.recordRunStarted({
      organizationId,
      correlationId,
      runId: correlationId,
    });

    try {
      // 1. Understand: Intent Understanding Layer
      const context = canonicalContextService.getContext(organizationId);
      const intent = requestUnderstandingService.parseRequest(userPrompt, context);

      // 2. Investigate & Task Planning: DAG with topological tiers
      const plan = taskPlannerService.planTaskGraph(context, intent, this.allSpecialists);

      // 3. Parallel Execution: Run independent specialist tiers concurrently
      const { traceId, taskResults } = await this.orchestrator.executeTiers(
        organizationId,
        correlationId,
        context,
        intent,
        plan.executionTiers
      );

      // 4. Evaluate: Reconciliation Engine
      const reconciled = reconciliationEngine.reconcile(organizationId, traceId, context, taskResults);

      // 5. Prioritize: Common Opportunity Intelligence Model
      const opportunities = opportunityIntelligenceService.synthesizeOpportunities(
        organizationId,
        context,
        reconciled
      );

      // 6. Plan: Deterministic Decision Optimizer
      const decisions: DecisionResult[] = opportunities.map((opp) =>
        decisionOptimizer.evaluateDecision(organizationId, context, opp)
      );

      // 7. Pricing & Package Recommendation: Needs-based pricing calculator
      const pricingQuote = pricingCalculatorService.calculateNeedsBasedPackage(organizationId, context);

      const durationMs = Date.now() - startTime;

      telemetryService.recordRunCompleted({
        organizationId,
        correlationId,
        runId: traceId,
        durationMs,
        specialistCount: Object.keys(taskResults || {}).length,
        opportunityCount: opportunities.length,
        planTiers: plan.executionTiers.length,
      });

      return {
        intent,
        context,
        traceId,
        specialistResults: taskResults,
        executionTiers: plan.executionTiers.map((tier) => tier.map((t) => t.specialistName)),
        reconciled,
        opportunities,
        decisions,
        pricingQuote,
        durationMs,
      };
    } catch (err: any) {
      telemetryService.recordRunFailed({
        organizationId,
        correlationId,
        durationMs: Date.now() - startTime,
        errorCategory: err?.name || 'unknown',
        runId: correlationId,
      });
      throw err;
    }
  }

  public get canonicalContext() {
    return canonicalContextService;
  }

  public get evidenceLedger() {
    return evidenceLedgerService;
  }

  public get requestUnderstanding() {
    return requestUnderstandingService;
  }

  public get taskPlanner() {
    return taskPlannerService;
  }

  public get reconciliation() {
    return reconciliationEngine;
  }

  public get opportunityIntelligence() {
    return opportunityIntelligenceService;
  }

  public get decisionOptimizer() {
    return decisionOptimizer;
  }

  public get pricingCalculator() {
    return pricingCalculatorService;
  }

  public get governedExecution() {
    return governedExecutionService;
  }

  public get outcomeLearning() {
    return outcomeLearningService;
  }
}

export const masterIntelligenceEngine = new MasterIntelligenceEngine();
