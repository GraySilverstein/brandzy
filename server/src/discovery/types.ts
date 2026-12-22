import { z } from 'zod';

/**
 * Business Discovery domain contracts.
 *
 * The backend is authoritative: input shape, scoring, evidence labelling, report
 * structure and versioning are defined here. The AI provider may only add
 * qualitative narrative (see discovery/ai.ts); it never produces the score, the
 * facts or the roadmap.
 */

export const DISCOVERY_TYPES = ['idea', 'business'] as const;
export type DiscoveryType = (typeof DISCOVERY_TYPES)[number];

export const IDEA_GOALS = [
  'validate_demand',
  'sustainable_business',
  'launch_product',
  'initial_customers',
  'investment_ready',
  'new_markets',
  'scalable_company',
] as const;

export const BUSINESS_GOALS = [
  'revenue_growth',
  'profitability',
  'customer_acquisition',
  'market_expansion',
  'brand_positioning',
  'marketing_efficiency',
  'customer_retention',
  'operational_automation',
  'new_products',
  'financial_visibility',
  'governance_compliance',
  'scalable_growth',
] as const;

export const GOAL_LABELS: Record<string, string> = {
  validate_demand: 'Validate demand',
  sustainable_business: 'Build a sustainable business',
  launch_product: 'Launch a first product',
  initial_customers: 'Acquire initial customers',
  investment_ready: 'Prepare for investment',
  new_markets: 'Expand into new markets',
  scalable_company: 'Build a scalable company',
  revenue_growth: 'Grow revenue',
  profitability: 'Improve profitability',
  customer_acquisition: 'Acquire customers efficiently',
  market_expansion: 'Expand into new markets',
  brand_positioning: 'Sharpen brand positioning',
  marketing_efficiency: 'Improve marketing efficiency',
  customer_retention: 'Improve customer retention',
  operational_automation: 'Automate operations',
  new_products: 'Launch new products',
  financial_visibility: 'Gain financial visibility',
  governance_compliance: 'Strengthen governance and compliance',
  scalable_growth: 'Scale without proportional cost',
};

const shortText = (max: number) => z.string().trim().max(max).default('');
const longText = (max: number) => z.string().trim().max(max).default('');

export const IdeaAnswersSchema = z
  .object({
    idea: longText(4000),
    problem: longText(4000),
    customers: longText(4000),
    industry: shortText(200),
    stage: z.enum(['exploring', 'idea', 'prototype', 'early_revenue', 'operating']).default('exploring'),
    resources: longText(2000),
    budget: shortText(200),
    experience: longText(2000),
    location: shortText(200),
    openToIdeas: z.boolean().default(false),
  })
  .strict();

export const BusinessAnswersSchema = z
  .object({
    name: shortText(200),
    industry: shortText(200),
    location: shortText(200),
    markets: shortText(400),
    website: shortText(400),
    products: longText(3000),
    model: shortText(400),
    customers: longText(3000),
    stage: z.enum(['pre_launch', 'early', 'growing', 'established', 'scaling']).default('early'),
    marketingChannels: z.array(z.string().trim().max(60)).max(12).default([]),
    salesChannels: z.array(z.string().trim().max(60)).max(12).default([]),
    challenges: longText(4000),
    performance: longText(3000),
    teamSize: shortText(60),
    horizon: shortText(60),
  })
  .strict();

export const AssessmentRequestSchema = z
  .object({
    type: z.enum(DISCOVERY_TYPES),
    answers: z.record(z.string(), z.unknown()).default({}),
    goals: z.array(z.string().trim().max(60)).max(8).default([]),
    customGoal: shortText(300),
    horizon: shortText(60),
    consent: z.literal(true),
  })
  .strict();

export const ClaimBasisSchema = z.enum([
  'user_input',
  'connected_data',
  'verified_external',
  'model_reasoning',
  'estimate',
  'unknown',
]);
export type ClaimBasis = z.infer<typeof ClaimBasisSchema>;

/**
 * How every finding must describe its information basis. Two values that mean
 * the same thing to a reader (`model_reasoning` and `estimate`) are kept apart
 * in the data so an operator can tell a derived judgement from a rough one, but
 * both are presented as "hypothesis" — never as a verified fact.
 */
export const PROVENANCE: Record<ClaimBasis, { label: string; detail: string }> = {
  user_input: {
    label: 'User-provided',
    detail: 'Supplied by you in this assessment.',
  },
  connected_data: {
    label: 'Connected platform data',
    detail: 'Read from a business platform you authorised Brandzy to connect.',
  },
  verified_external: {
    label: 'Verified external',
    detail: 'Cited from a verified external source recorded in the regulatory library.',
  },
  model_reasoning: {
    label: 'AI / expert hypothesis',
    detail: 'Derived by Brandzy from what you supplied. Not a verified fact.',
  },
  estimate: {
    label: 'AI / expert hypothesis',
    detail: 'A bounded judgement, not a measurement.',
  },
  unknown: {
    label: 'Unknown or unavailable',
    detail: 'No evidence was available, so nothing was asserted.',
  },
};

/** The four Brandzy pillars a recommendation can draw on. */
export const PILLARS = [
  'business_intelligence',
  'marketing_intelligence',
  'performance_intelligence',
  'governance_compliance',
] as const;
export type Pillar = (typeof PILLARS)[number];

export const PILLAR_LABELS: Record<Pillar, string> = {
  business_intelligence: 'Business Intelligence',
  marketing_intelligence: 'Marketing Intelligence',
  performance_intelligence: 'Performance Intelligence',
  governance_compliance: 'Governance & Compliance',
};

/**
 * A recommendation always names the gap it addresses and the pillars it draws
 * on, so the report cannot recommend a capability the assessment did not find a
 * gap for.
 */
export const RecommendationSchema = z.object({
  id: z.string().max(60),
  text: z.string().max(400),
  addresses: z.string().max(200),
  pillars: z.array(z.enum(PILLARS)).min(1).max(4),
  provenance: ClaimBasisSchema,
  measure: z.string().max(200).optional(),
});
export type Recommendation = z.infer<typeof RecommendationSchema>;

export const REPORT_BANDS = ['strong', 'developing', 'thin', 'unverified'] as const;
export type ReportBand = (typeof REPORT_BANDS)[number];

export const EvidenceSchema = z.object({
  /** A short statement the reader can act on. */
  claim: z.string().max(400),
  /** Where it came from. `unknown` is a first-class, honest value. */
  basis: ClaimBasisSchema,
  note: z.string().max(240).optional(),
});

export const DimensionSchema = z.object({
  key: z.string().max(60),
  label: z.string().max(120),
  score: z.number().min(0).max(100),
  band: z.enum(REPORT_BANDS),
  why: z.string().max(400),
  basis: ClaimBasisSchema,
});

export const ReportSectionSchema = z.object({
  id: z.string().max(60),
  title: z.string().max(160),
  narrative: z.string().max(2000),
  evidence: z.array(EvidenceSchema).max(8),
});

/**
 * Governance block. Produced from Brandzy's stored regulatory library, never from
 * a model: a citation exists only when an operator verified the source and the
 * provision. An empty list is the honest answer, not a placeholder for one.
 */
export const ObligationClassSchema = z.enum([
  'legal_obligation',
  'guidance',
  'industry_standard',
  'platform_policy',
  'undetermined',
]);
export type ObligationClass = z.infer<typeof ObligationClassSchema>;

export const ApplicabilitySchema = z.enum(['applies', 'does_not_apply', 'unknown']);
export type Applicability = z.infer<typeof ApplicabilitySchema>;

export const GovernanceCitationSchema = z.object({
  /** Stored identifiers, so a citation can be traced back to its evidence. */
  sourceId: z.string().max(80).optional(),
  provisionId: z.string().max(80).optional(),
  sourceTitle: z.string().max(240),
  issuingAuthority: z.string().max(160),
  kind: z.enum(['legislation', 'guidance', 'industry_standard', 'platform_policy']),
  obligationClass: ObligationClassSchema,
  jurisdiction: z.string().max(120).optional(),
  sectionRef: z.string().max(120),
  clauseRef: z.string().max(120).nullable().optional(),
  excerpt: z.string().max(1200).nullable().optional(),
  isDirectQuotation: z.boolean(),
  officialSourceUrl: z.string().max(400).nullable().optional(),
  retrievedAt: z.string().max(60).nullable().optional(),
  /** Evidence state at generation time; historical reports keep this. */
  sourceStatus: z.string().max(40).optional(),
  provisionStatus: z.string().max(40).optional(),
  effectiveFrom: z.string().max(60).nullable().optional(),
  expiryDate: z.string().max(60).nullable().optional(),
  verifiedAt: z.string().max(60).nullable().optional(),
  limitations: z.array(z.string().max(240)).max(4).optional(),
});
export type GovernanceCitation = z.infer<typeof GovernanceCitationSchema>;

export const GovernanceCheckViewSchema = z.object({
  key: z.string().max(80),
  title: z.string().max(200),
  category: z.string().max(80),
  description: z.string().max(600),
  evidenceRequired: z.string().max(400),
  applicability: ApplicabilitySchema,
  applicabilityReason: z.string().max(300),
  status: z.enum(['citation_available', 'insufficient_evidence']),
  citations: z.array(GovernanceCitationSchema).max(4),
  /** Why evidence is missing, when it is. Never a substitute for a citation. */
  note: z.string().max(600).optional(),
  /**
   * Explicit evidence state: availability, verification status of both layers,
   * effective period and stated limitations. A caller can therefore never read
   * "no citation" as "compliant" or "non-compliant".
   */
  evidence: z
    .object({
      availability: z.enum(['verified_citation', 'insufficient_evidence']),
      sourceStatus: z.string().max(40).nullable(),
      provisionStatus: z.string().max(40).nullable(),
      effectiveFrom: z.string().max(60).nullable(),
      expiryDate: z.string().max(60).nullable(),
      limitations: z.array(z.string().max(240)).max(6),
    })
    .optional(),
});
export type GovernanceCheckView = z.infer<typeof GovernanceCheckViewSchema>;

export const GovernanceBlockSchema = z.object({
  jurisdiction: z.string().max(120),
  assessedByTalos: z.boolean(),
  checks: z.array(GovernanceCheckViewSchema).max(12),
  note: z.string().max(800),
});
export type GovernanceBlock = z.infer<typeof GovernanceBlockSchema>;

/**
 * Where the assessment's information came from. `dataRetrieved` stays false
 * unless a connected source actually returned data for this assessment — the
 * report must never imply an integration was read when it was not.
 */
export const SourceUsageSchema = z.object({
  manualInput: z.boolean(),
  dataRetrieved: z.boolean(),
  connected: z
    .array(
      z.object({
        connectorId: z.string().max(60),
        name: z.string().max(120),
        status: z.enum(['connected', 'degraded', 'error', 'not_connected', 'unavailable']),
        lastSyncAt: z.string().max(60).nullable(),
        recordsIngested: z.number().int().min(0).nullable(),
        usedInThisAssessment: z.literal(false),
      })
    )
    .max(12),
  note: z.string().max(600),
});
export type SourceUsage = z.infer<typeof SourceUsageSchema>;

export const DiscoveryReportSchema = z.object({
  version: z.number().int().min(1),
  type: z.enum(DISCOVERY_TYPES),
  generatedAt: z.string(),
  headline: z.string().max(400),
  summary: z.string().max(1600),
  score: z.object({
    overall: z.number().min(0).max(100),
    band: z.enum(REPORT_BANDS),
    confidence: z.enum(['low', 'moderate', 'high']),
    dimensions: z.array(DimensionSchema).min(1).max(14),
  }),
  currentState: z.object({
    summary: z.string().max(1600),
    strengths: z.array(z.string().max(400)).max(10),
    gaps: z.array(z.string().max(400)).max(10),
  }),
  desiredState: z.object({
    summary: z.string().max(1200),
    goals: z.array(z.string().max(160)).max(10),
    horizon: z.string().max(120),
  }),
  sections: z.array(ReportSectionSchema).min(1).max(12),
  opportunities: z.array(z.string().max(400)).max(10),
  risks: z.array(z.string().max(400)).max(10),
  assumptions: z.array(z.string().max(400)).max(10),
  unknowns: z.array(z.string().max(400)).max(10),
  validationExperiments: z.array(z.string().max(500)).max(10),
  roadmap: z.object({
    d30: z.array(z.string().max(400)).max(6),
    d60: z.array(z.string().max(400)).max(6),
    d90: z.array(z.string().max(400)).max(6),
    short: z.array(z.string().max(400)).max(6),
    medium: z.array(z.string().max(400)).max(6),
    long: z.array(z.string().max(400)).max(6),
  }),
  kpis: z.array(z.string().max(300)).max(10),
  capabilities: z.array(z.object({ name: z.string().max(120), why: z.string().max(400) })).max(8),
  /**
   * Pillar-mapped recommendations, each naming the gap it addresses. Optional
   * for backward compatibility: reports stored before this field existed stay
   * readable, and they simply have no recommendation list.
   */
  recommendations: z.array(RecommendationSchema).max(8).optional(),
  /** Present on every report generated from this version onwards. */
  governance: GovernanceBlockSchema.optional(),
  sourceUsage: SourceUsageSchema.optional(),
  provider: z.object({
    name: z.string().max(60),
    model: z.string().max(120).nullable(),
    aiUsed: z.boolean(),
  }),
  disclaimer: z.string().max(600),
});

export type DiscoveryReport = z.infer<typeof DiscoveryReportSchema>;
export type ReportSection = z.infer<typeof ReportSectionSchema>;
export type Dimension = z.infer<typeof DimensionSchema>;

/** AI enrichment is narrative-only and strictly bounded. */
export const NarrativeEnrichmentSchema = z
  .object({
    headline: z.string().min(8).max(240).optional(),
    summary: z.string().min(40).max(1200).optional(),
    sections: z
      .array(
        z.object({
          id: z.string().max(60),
          narrative: z.string().min(40).max(1600),
        })
      )
      .max(8)
      .optional(),
    experiments: z.array(z.string().min(12).max(320)).max(5).optional(),
  })
  .strict();

export type NarrativeEnrichment = z.infer<typeof NarrativeEnrichmentSchema>;

export const AssessmentViewSchema = z.object({
  id: z.string(),
  type: z.enum(DISCOVERY_TYPES),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  organizationId: z.string().nullable(),
  latestReport: DiscoveryReportSchema.nullable(),
  reportCount: z.number().int(),
  expiresAt: z.string().nullable(),
});
export type AssessmentView = z.infer<typeof AssessmentViewSchema>;

/**
 * Objective measurement is optional and never fabricated. A target without a
 * recorded baseline is rejected: the starting point has to come from the user.
 */
const measurementValue = z.string().trim().max(120);

const objectivePillars = z.array(z.enum(PILLARS)).max(4).default([]);

export const ObjectiveInputSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    detail: z.string().trim().max(1200).optional(),
    horizon: z.string().trim().max(60).optional(),
    metric: z.string().trim().max(200).optional(),
    assessmentId: z.string().trim().max(80).optional(),
    baselineValue: measurementValue.optional(),
    targetValue: measurementValue.optional(),
    unit: z.string().trim().max(40).optional(),
    deadline: z.string().trim().max(40).optional(),
    ownerUserId: z.string().trim().max(80).optional(),
    evidence: z.string().trim().max(2000).optional(),
    pillars: objectivePillars,
  })
  .strict();

export const ObjectiveUpdateSchema = z
  .object({
    status: z.enum(['active', 'achieved', 'archived']).optional(),
    title: z.string().trim().min(3).max(200).optional(),
    detail: z.string().trim().max(1200).optional(),
    metric: z.string().trim().max(200).optional(),
    horizon: z.string().trim().max(60).optional(),
    baselineValue: measurementValue.nullable().optional(),
    targetValue: measurementValue.nullable().optional(),
    unit: z.string().trim().max(40).nullable().optional(),
    deadline: z.string().trim().max(40).nullable().optional(),
    ownerUserId: z.string().trim().max(80).nullable().optional(),
    evidence: z.string().trim().max(2000).nullable().optional(),
    pillars: objectivePillars.optional(),
  })
  .strict();

/**
 * One reading of an objective. `progress` is completion percentage; `value` is
 * whatever the objective actually measures (orders, revenue, interviews), and
 * both are supplied by the user — Brandzy reads no metric on its own.
 */
export const ObjectiveProgressInputSchema = z
  .object({
    progress: z.number().int().min(0).max(100),
    value: measurementValue.optional(),
    note: z.string().trim().max(600).optional(),
    evidence: z.string().trim().max(1000).optional(),
  })
  .strict();

export interface DiscoveryObjective {
  id: string;
  organizationId: string;
  assessmentId: string | null;
  title: string;
  detail: string | null;
  horizon: string | null;
  metric: string | null;
  status: 'active' | 'achieved' | 'archived';
  baselineValue: string | null;
  targetValue: string | null;
  unit: string | null;
  deadline: string | null;
  ownerUserId: string | null;
  progress: number;
  evidence: string | null;
  pillars: string[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveProgressEntry {
  id: string;
  objectiveId: string;
  progress: number;
  value: string | null;
  note: string | null;
  evidence: string | null;
  recordedBy: string | null;
  recordedAt: string;
}

/**
 * Continuous intelligence: how one report compares with another. Every value
 * is derived from stored reports; nothing is extrapolated.
 */
export interface AssessmentComparison {
  base: { assessmentId: string; version: number; generatedAt: string; overall: number; band: string };
  compare: { assessmentId: string; version: number; generatedAt: string; overall: number; band: string };
  overallDelta: number;
  dimensions: Array<{ key: string; label: string; from: number; to: number; delta: number }>;
  risksAdded: string[];
  risksResolved: string[];
  opportunitiesAdded: string[];
  opportunitiesResolved: string[];
  governance: { citationsGained: string[]; citationsLost: string[] };
  /** Same provision cited by both reports with different stored text. */
  evidenceConflicts: string[];
  objectives: { total: number; active: number; achieved: number; averageProgress: number };
  note: string;
}

export interface DiscoveryInsights {
  assessments: Array<{ id: string; type: string; createdAt: string; latestOverall: number; reportCount: number }>;
  trend: Array<{ assessmentId: string; version: number; generatedAt: string; overall: number }>;
  objectives: {
    total: number;
    active: number;
    achieved: number;
    averageProgress: number;
    withBaseline: number;
    overdue: number;
  };
  note: string;
}
