import { z } from 'zod';

/**
 * Versioned Brandzy intelligence schemas (Gemini structured-output contracts).
 *
 * Every schema carries a literal schemaVersion so stored records stay
 * parseable across prompt/model upgrades. Zod validation is the final
 * authority before any record is stored — validation never implies the
 * underlying business facts are true (those are checked against the
 * evidence ledger and verified catalogue/store data by the caller).
 */

export const SCHEMA_VERSION = '2026-10-30' as const;
const version = z.literal(SCHEMA_VERSION);

export const BusinessAnalysisSchema = z.object({
  schemaVersion: version,
  businessName: z.string(),
  industry: z.string(),
  positioning: z.string(),
  strengths: z.array(z.string()).max(10),
  weaknesses: z.array(z.string()).max(10),
  opportunities: z.array(z.string()).max(10),
  risks: z.array(z.string()).max(10),
  confidence: z.number().min(0).max(1),
  evidenceGaps: z.array(z.string()),
});
export type BusinessAnalysis = z.infer<typeof BusinessAnalysisSchema>;

export const AudienceProfileSchema = z.object({
  schemaVersion: version,
  segments: z.array(z.object({
    name: z.string(),
    description: z.string(),
    motivation: z.string(),
    estimatedSize: z.string().nullable(),
  })).min(1).max(8),
  primarySegment: z.string(),
  confidence: z.number().min(0).max(1),
  evidenceGaps: z.array(z.string()),
});
export type AudienceProfile = z.infer<typeof AudienceProfileSchema>;

export const ProductAnalysisSchema = z.object({
  schemaVersion: version,
  productId: z.string(),
  productTitle: z.string(),
  valuePropositions: z.array(z.string()).max(8),
  idealAudiences: z.array(z.string()).max(5),
  contentAngles: z.array(z.string()).max(8),
  risks: z.array(z.string()),
  confidence: z.number().min(0).max(1),
});
export type ProductAnalysis = z.infer<typeof ProductAnalysisSchema>;

export const CampaignStrategySchema = z.object({
  schemaVersion: version,
  title: z.string(),
  objective: z.string(),
  targetAudiences: z.array(z.string()).max(5),
  messagingPillars: z.array(z.string()).max(6),
  channelRecommendations: z.array(z.object({
    channel: z.string(),
    rationale: z.string(),
    cadence: z.string(),
  })).max(6),
  budgetGuidance: z.string(),
  successMetrics: z.array(z.string()).max(8),
  assumptions: z.array(z.string()),
  risks: z.array(z.string()),
});
export type CampaignStrategy = z.infer<typeof CampaignStrategySchema>;

const SocialContentItemSchema = z.object({
  platform: z.enum(['instagram', 'facebook', 'tiktok']),
  contentType: z.string(),
  caption: z.string(),
  callToAction: z.string(),
  hashtags: z.array(z.string()).max(10),
});

export const CampaignProposalSchema = z.object({
  schemaVersion: version,
  campaignName: z.string(),
  objective: z.string(),
  targetAudience: z.array(z.object({
    name: z.string(),
    description: z.string(),
    motivation: z.string(),
  })).min(1).max(5),
  strategy: z.string(),
  content: z.array(SocialContentItemSchema).min(1).max(10),
  recommendedBudget: z.number().nonnegative().nullable(),
  budgetCurrency: z.string().length(3).nullable(),
  durationDays: z.number().int().positive(),
  successMetrics: z.array(z.string()).max(8),
  reasoning: z.string(),
});
export type CampaignProposal = z.infer<typeof CampaignProposalSchema>;

export const CreativeBriefSchema = z.object({
  schemaVersion: version,
  campaignName: z.string(),
  coreMessage: z.string(),
  tone: z.string(),
  mustInclude: z.array(z.string()).max(10),
  mustAvoid: z.array(z.string()).max(10),
  deliverables: z.array(z.object({
    channel: z.string(),
    format: z.string(),
    spec: z.string(),
  })).min(1).max(10),
});
export type CreativeBrief = z.infer<typeof CreativeBriefSchema>;

export const SocialContentSchema = z.object({
  schemaVersion: version,
  items: z.array(SocialContentItemSchema).min(1).max(10),
});
export type SocialContent = z.infer<typeof SocialContentSchema>;

export const PerformanceAnalysisSchema = z.object({
  schemaVersion: version,
  periodLabel: z.string(),
  headline: z.string(),
  summary: z.string(),
  metrics: z.array(z.object({ name: z.string(), value: z.string(), trend: z.enum(['up', 'down', 'flat', 'unknown']) })),
  insights: z.array(z.string()).max(10),
  recommendations: z.array(z.string()).max(10),
  evidenceConfidence: z.enum(['high', 'medium', 'low', 'speculative']),
  dataPointsUsed: z.number().int().nonnegative(),
});
export type PerformanceAnalysis = z.infer<typeof PerformanceAnalysisSchema>;

export const MarketingRecommendationSchema = z.object({
  schemaVersion: version,
  recommendations: z.array(z.object({
    title: z.string(),
    rationale: z.string(),
    expectedImpact: z.string(),
    effort: z.enum(['low', 'medium', 'high']),
    requiresApproval: z.boolean(),
  })).min(1).max(10),
  priorityOrder: z.array(z.number().int()),
});
export type MarketingRecommendation = z.infer<typeof MarketingRecommendationSchema>;

export const VideoStoryboardSchema = z.object({
  schemaVersion: version,
  productTitle: z.string(),
  scenes: z.array(z.object({
    shot: z.string(),
    angle: z.string(),
    action: z.string(),
    durationSec: z.number().min(1).max(8),
  })).min(1).max(8),
  aspectRatios: z.array(z.string()).default(['16:9', '9:16', '1:1']),
});
export type VideoStoryboard = z.infer<typeof VideoStoryboardSchema>;

export const DecisionTraceSchema = z.object({
  schemaVersion: version,
  decisionId: z.string(),
  taskKind: z.string(),
  modelUsed: z.string(),
  contextSummary: z.string(),
  recommendation: z.string(),
  rationale: z.string(),
  policiesEvaluated: z.array(z.string()),
  toolsInvoked: z.array(z.string()),
  requestedAction: z.string().nullable(),
  executionOutcome: z.string().nullable(),
  estimatedCostUsd: z.number().nonnegative().nullable(),
});
export type DecisionTrace = z.infer<typeof DecisionTraceSchema>;

export const INTELLIGENCE_SCHEMAS = {
  BusinessAnalysis: BusinessAnalysisSchema,
  AudienceProfile: AudienceProfileSchema,
  ProductAnalysis: ProductAnalysisSchema,
  CampaignStrategy: CampaignStrategySchema,
  CampaignProposal: CampaignProposalSchema,
  CreativeBrief: CreativeBriefSchema,
  SocialContent: SocialContentSchema,
  PerformanceAnalysis: PerformanceAnalysisSchema,
  MarketingRecommendation: MarketingRecommendationSchema,
  VideoStoryboard: VideoStoryboardSchema,
  DecisionTrace: DecisionTraceSchema,
} as const;

export type IntelligenceSchemaName = keyof typeof INTELLIGENCE_SCHEMAS;
