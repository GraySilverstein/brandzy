/**
 * Brandzy Master Intelligence Engine Core Types
 * Defines data structures across the full operating loop:
 * Understand -> Investigate -> Discover -> Evaluate -> Prioritize -> Plan -> Approve -> Execute -> Verify -> Learn
 */

export type OperatingRegion = 'IN' | 'US' | 'EU' | 'GLOBAL';
export type CurrencyCode = 'INR' | 'USD';

export type ReliabilityLevel = 'high' | 'medium' | 'low' | 'unverified';
export type FactType = 'confirmed_fact' | 'inferred_fact' | 'working_assumption' | 'unresolved_question';
export type BusinessMaturity = 'early_stage' | 'growth' | 'scaling' | 'established';

export interface EvidenceRecord {
  id: string;
  organizationId: string;
  entityType: string;
  entityId: string;
  source: string;
  observationText: string;
  metrics?: Record<string, number | string>;
  confidence: number; // 0.0 - 1.0
  reliability: ReliabilityLevel;
  observedAt: string;
  freshnessExpiry?: string;
  contextVersion: number;
}

export interface BusinessFactEntry {
  id: string;
  category: 'identity' | 'product' | 'audience' | 'positioning' | 'competitor' | 'channel' | 'constraint' | 'margin' | 'operations';
  statement: string;
  factType: FactType;
  source: string;
  confidence: number;
  observedAt: string;
  contextVersion: number;
  evidenceRefId?: string;
}

export interface UserContextCorrection {
  id: string;
  organizationId: string;
  factId?: string;
  priorStatement: string;
  correctedStatement: string;
  userId: string;
  rationale?: string;
  createdAt: string;
}

export interface ActionPlan {
  id: string;
  organizationId: string;
  opportunityId: string;
  desiredOutcome: string;
  orderedActions: Array<{
    stepNumber: number;
    actionType: string;
    targetResource: string;
    description: string;
    payload: Record<string, any>;
    reversibility: 'instant_rollback' | 'manual_recovery' | 'irreversible';
    requiresApproval: boolean;
  }>;
  dependencies: string[];
  requiredIntegrations: string[];
  budgetConstraints: {
    maxSpend: number;
    currency: CurrencyCode;
  };
  expectedBenefits: {
    estimatedLift: string;
    confidence: number;
    uncertainty: number;
  };
  approvalRequirements: {
    required: boolean;
    minimumRole: string;
    reason: string;
  };
  risksAndRecovery: {
    riskSummary: string;
    recoveryStrategy: string;
    instantRollbackAvailable: boolean;
  };
  verificationRequirements: string[];
  status: 'draft' | 'awaiting_approval' | 'approved' | 'in_progress' | 'completed' | 'rejected';
  createdAt: string;
  updatedAt: string;
}

export class CyclicDependencyError extends Error {
  public cyclePath: string[];
  constructor(cyclePath: string[]) {
    super(`Cyclic dependency detected in task graph: ${cyclePath.join(' -> ')}`);
    this.name = 'CyclicDependencyError';
    this.cyclePath = cyclePath;
  }
}

export class InvalidTaskGraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTaskGraphError';
  }
}

export class StaleContextError extends Error {
  constructor(organizationId: string, providedVersion: number, currentVersion: number) {
    super(`Context version mismatch for org ${organizationId}: provided version ${providedVersion} is stale (current: ${currentVersion})`);
    this.name = 'StaleContextError';
  }
}

export class MarginFloorViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarginFloorViolationError';
  }
}

export class MissingCostInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingCostInputError';
  }
}

export interface CanonicalBusinessContext {
  organizationId: string;
  version: number;
  businessName: string;
  industry: string;
  businessModel: string;
  operatingRegion: OperatingRegion;
  currency: CurrencyCode;
  taxContext: {
    gstRegistered: boolean;
    taxRate: number;
    notes?: string;
  };
  maturityStage: BusinessMaturity;
  operatingConstraints: {
    weeklyTimeHours: number;
    staffCount: number;
    maxMonthlyAdBudget: number;
    minimumTargetGrossMargin: number;
  };
  revenueObjectives: {
    targetGrowthPct: number;
    focusMarginPct: number;
  };
  enabledCapabilities: string[];
  facts: BusinessFactEntry[];
  activeConflicts: Array<{
    conflictId: string;
    factA: string;
    factB: string;
    reason: string;
    resolutionStatus: 'unresolved' | 'resolved' | 'overridden';
  }>;
  unresolvedQuestions: Array<{
    questionId: string;
    question: string;
    materiality: 'high' | 'medium' | 'low';
    whyImportant: string;
  }>;
  productsSummary: Array<{
    id: string;
    title: string;
    price: number;
    currency: string;
    inventory: number;
    marginPct?: number;
    status: string;
    /** Units sold, counted from ingested order line items. Absent when unknown. */
    unitsSold?: number;
    /** Revenue attributed to this product from ingested orders. Absent when unknown. */
    revenue?: number;
    /** How the performance fields were derived, or why they are absent. */
    performanceSource?: string;
  }>;
  connectedPlatforms?: Array<{
    platform: string;
    identifier: string;
    status: 'connected' | 'unconnected' | 'error';
    metadata?: Record<string, any>;
  }>;
  audienceSegments?: Array<{
    segmentId: string;
    name: string;
    criteria: string;
    /** Counted from orders, never estimated. Absent when the data cannot support it. */
    sizeEstimate?: number;
    /** The table/derivation the segment was counted from. */
    derivedFrom?: string;
    /** True only when sizeEstimate is an actual count of merchant data. */
    measured?: boolean;
  }>;
  marketingSummary?: {
    activeCampaignsCount: number;
    primaryChannels: string[];
    monthlySpendToDate: number;
  };
  userCorrections?: UserContextCorrection[];
  /**
   * Per-source availability, freshness and completeness. Every entry states
   * whether the source is connected, merely credentialled, unavailable, or
   * absent — the context never implies a source it cannot read.
   */
  sources?: SourceSnapshot[];
  /** Measured metrics from any source, bounded and time-windowed. */
  metrics?: ContextMetric[];
  /** How much of the required business picture is actually present. */
  dataCompleteness?: DataCompleteness;
  /**
   * Fields that were filled with a default because the merchant has not
   * supplied them. Listed explicitly so downstream reasoning never treats a
   * default as a verified business fact.
   */
  assumedDefaults?: string[];
  createdAt: string;
}

export interface SourceSnapshot {
  connectorId: string;
  category: string;
  status: 'connected' | 'not_connected' | 'requires_credentials' | 'unavailable' | 'error';
  lastSyncAt?: string;
  freshnessHours?: number;
  metricsAvailable: number;
  permissions: string[];
  completeness: 'complete' | 'partial' | 'missing';
  note?: string;
}

export interface ContextMetric {
  source: string;
  metric: string;
  value: number;
  unit: string;
  windowStart: string;
  windowEnd: string;
  reliability: ReliabilityLevel;
  entityType?: string;
}

export interface DataCompleteness {
  requiredSignals: string[];
  observedSignals: string[];
  missingSignals: string[];
  score: number;
  statement: string;
}

export interface IntentUnderstanding {
  objective: string;
  relevantEntities: Array<{ type: string; id: string; name?: string }>;
  requiredEvidenceTypes: string[];
  applicableCapabilities: string[];
  constraints: {
    budgetFloor?: number;
    budgetCeiling?: number;
    deadline?: string;
    allowedChannels?: string[];
    excludedChannels?: string[];
  };
  expectedOutput: string;
  approvalRequired: boolean;
  successCriteria: string[];
}

export interface TaskDefinition {
  taskId: string;
  specialistName: string;
  layer: string;
  prerequisites: string[]; // taskIds that must complete before this runs
  inputs: Record<string, any>;
  contextVersion: number;
  timeoutMs: number;
  retryPolicy: {
    maxAttempts: number;
    backoffMs: number;
  };
  estimatedCostMinorUnits: number;
}

export interface SpecialistFinding {
  title: string;
  statement: string;
  findingType: 'observation' | 'trend' | 'anomaly' | 'constraint_violation' | 'opportunity';
  evidenceRefs: string[];
  confidence: number;
  assumptions: string[];
  uncertaintyNotes?: string;
}

export interface SpecialistResult {
  specialistName: string;
  status: 'completed' | 'failed' | 'skipped';
  findings: SpecialistFinding[];
  evidenceRefs: string[];
  assumptions: string[];
  unresolvedQuestions: string[];
  proposedActions: Array<{
    actionType: string;
    targetResource: string;
    description: string;
    payload: Record<string, any>;
    estimatedImpact?: string;
    reversibility: 'instant_rollback' | 'manual_recovery' | 'irreversible';
  }>;
  executionTimeMs: number;
  error?: string;
}

export interface ReconciledPicture {
  traceId: string;
  contextVersion: number;
  validatedFindings: SpecialistFinding[];
  deduplicatedActions: Array<{
    actionType: string;
    targetResource: string;
    description: string;
    payload: Record<string, any>;
    originatingSpecialists: string[];
    confidence: number;
    evidenceRefs: string[];
    reversibility: string;
  }>;
  detectedConflicts: Array<{
    specialistA: string;
    specialistB: string;
    issue: string;
    resolution: string;
  }>;
  unresolvedQuestions: string[];
  unsupportedClaimsRemoved: string[];
  isFullyReconciled: boolean;
}

export interface UnifiedOpportunity {
  id: string;
  organizationId: string;
  category: 'inventory_visibility' | 'creative_coverage' | 'conversion_rate_optimization' | 'channel_expansion' | 'storefront_readiness' | 'margin_defense';
  title: string;
  description: string;
  affectedEntities: Array<{ type: string; id: string; name?: string }>;
  evidence: {
    observations: string[];
    metrics?: Record<string, number | string>;
    source: string;
    freshnessScore?: number;
  };
  reasoning: string;
  assumptions: string[];
  confidence: number; // 0.0 - 1.0
  urgency: number; // 1.0 - 2.0
  costEffort: number; // 1.0 - 3.0
  riskFactor: number; // 0.1 - 1.0
  priorityScore: number;
  scoreBreakdown: {
    impactWeight: number;
    confidenceWeight: number;
    urgencyWeight: number;
    effortPenalty: number;
    riskPenalty: number;
    calculatedScore: number;
  };
  recommendedAction: {
    actionType: string;
    targetResource: string;
    previewDescription: string;
    payload: Record<string, any>;
    rollbackSupported: boolean;
    reversibility: 'instant_rollback' | 'manual_recovery' | 'irreversible';
  };
  requiredPermissions: string[];
  requiresHumanApproval: boolean;
  status: 'discovered' | 'prioritized' | 'in_progress' | 'completed' | 'dismissed' | 'conflicted';
  expectedImpactRange?: {
    min: number;
    max: number;
    metric: string;
    currency?: string;
  };
  dependencies?: string[];
  risks?: string[];
  successCriteria?: string[];
  verificationMethod?: string;
}

export type DecisionOutcomeType = 'recommend_action' | 'request_missing_info' | 'defer_or_reject';

export interface DecisionResult {
  outcome: DecisionOutcomeType;
  selectedOpportunityId?: string;
  reasoning: string;
  governingConstraintsChecked: {
    budgetCompliant: boolean;
    marginCompliant: boolean;
    entitlementsPermitted: boolean;
    integrationAuthorized: boolean;
    humanApprovalEnforced: boolean;
  };
  actionProposal?: {
    actionType: string;
    targetResource: string;
    payload: Record<string, any>;
    approvalRequired: boolean;
    verificationMethod: string;
    rollbackPlan?: string;
  };
  actionPlan?: ActionPlan;
  missingQuestionsToAsk?: string[];
  rejectionReason?: string;
}

export interface PricingBreakdown {
  policyVersion: number;
  contextVersion: number;
  currency: CurrencyCode;
  essentialCapabilities: string[];
  optionalCapabilities: string[];
  deferredCapabilities: string[];
  irrelevantCapabilities: string[];
  costInputs: {
    baseComputeMinorUnits: number;
    campaignComputeMinorUnits: number;
    channelComputeMinorUnits: number;
    upliftComputeMinorUnits: number;
    totalCostToServeMinorUnits: number;
  };
  marginRule: {
    targetGrossMargin: number; // e.g. 0.65
    minSustainablePriceMinorUnits: number; // Cost / (1 - Margin)
  };
  feeAndTax: {
    gatewayFeePercent: number; // 0.02
    taxPercent: number; // 0.18
  };
  recommendedPriceMinorUnits: number;
  standardPlansComparison: {
    starter: {
      priceMinorUnits: number;
      capabilitiesDifference: string[];
      isRecommended: boolean;
    };
    premium: {
      priceMinorUnits: number;
      capabilitiesDifference: string[];
      isRecommended: boolean;
    };
  };
  explanation: string;
}

export interface OutcomeEvaluationRecord {
  id: string;
  organizationId: string;
  actionId: string;
  baselineMetrics: Record<string, number>;
  observedMetrics: Record<string, number>;
  timeWindow: {
    start: string;
    end: string;
  };
  attributionUncertainty: number; // e.g. 0.15 = 15% uncertainty
  correlationVsCausationNotes: string;
  successCriteriaMet: boolean;
  costConsumedMinorUnits: number;
  strategicTakeaways: string[];
}
