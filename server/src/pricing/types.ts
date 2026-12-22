/**
 * Customer-centric pricing types.
 *
 * Brandzy Dynamic Pricing answers one question: which configuration does THIS
 * customer's business actually need, and what does that cost? Internal cost to
 * serve and margin floors are deliberately absent from every customer-facing
 * field here — they exist only as internal safeguards in `pricing-calculator.ts`
 * and must never explain a recommendation.
 */

import { z } from 'zod';

export type Currency = 'INR' | 'USD';

export const BUSINESS_STAGES = ['just_starting', 'early_stage', 'growing_brand', 'established', 'enterprise'] as const;
export type BusinessStage = (typeof BUSINESS_STAGES)[number];

/** Capabilities a merchant can ask for. Each maps to a real Brandzy feature. */
export const AI_NEEDS = [
  'content_generation',
  'marketing_strategy',
  'campaign_planning',
  'product_descriptions',
  'audience_analysis',
  'performance_analysis',
  'business_intelligence',
  'motion_studio',
] as const;
export type AiNeed = (typeof AI_NEEDS)[number];

/** Sources a merchant can connect. Values match the connector registry ids. */
export const INTEGRATION_IDS = [
  'shopify',
  'instagram',
  'facebook',
  'tiktok',
  'meta_ads',
  'google_ads',
  'brevo',
  'website_analytics',
] as const;
export type IntegrationId = (typeof INTEGRATION_IDS)[number];

export const FEATURE_IDS = [
  'business_context',
  'marketing_strategy',
  'campaign_planning',
  'content_generation',
  'multi_channel_calendar',
  'publishing_schedule',
  'performance_analytics',
  'business_intelligence',
  'automated_uplift',
  'multi_brand_workspaces',
  'motion_studio',
] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];

/** Provenance of a single assessment input, so the UI can label it honestly. */
export type InputSource = 'merchant_input' | 'connected_source' | 'unknown';

export interface SourcedValue<T> {
  value: T | null;
  source: InputSource;
}

const nullableCount = z.number().int().min(0).max(1_000_000).nullable().optional();

/** Request body for POST /api/pricing/assess. Every field is optional: absent
 *  data is reported as missing, never guessed. */
export const AssessmentInputSchema = z.object({
  currency: z.enum(['INR', 'USD']).optional(),
  businessStage: z.enum(BUSINESS_STAGES).nullable().optional(),
  productCount: nullableCount,
  monthlyOrderCount: nullableCount,
  brandCount: nullableCount,
  campaignsPerMonth: nullableCount,
  publishingFrequencyPerWeek: nullableCount,
  channels: z.array(z.string().min(1).max(40)).max(20).nullable().optional(),
  integrations: z.array(z.enum(INTEGRATION_IDS)).max(20).nullable().optional(),
  advertising: z.boolean().nullable().optional(),
  emailMarketing: z.boolean().nullable().optional(),
  aiNeeds: z.array(z.enum(AI_NEEDS)).max(20).nullable().optional(),
  expectsHighAiUsage: z.boolean().nullable().optional(),
  businessName: z.string().max(120).optional(),
  includeExplanation: z.boolean().optional(),
});

export type AssessmentInput = z.infer<typeof AssessmentInputSchema>;

/** Normalized needs derived from the assessment. Deterministic: identical
 *  inputs always produce identical requirements and therefore identical price. */
export interface DerivedRequirements {
  campaignsPerMonth: number | null;
  connectedChannels: number | null;
  aiActionsPerMonth: number | null;
  features: FeatureId[];
  integrations: IntegrationId[];
  advertising: boolean;
  emailMarketing: boolean;
  brandCount: number | null;
}

export interface PriceLine {
  id: string;
  label: string;
  amountMinorUnits: number;
}

export interface ConfigurationSummary {
  kind: 'standard_plan' | 'tailored_configuration' | 'custom_quote' | 'insufficient_information';
  planId: 'starter' | 'premium' | 'enterprise' | null;
  name: string;
  campaignsIncluded: number | null;
  channelsIncluded: number | null;
  aiActionsIncluded: number | null;
  includedFeatures: FeatureId[];
  unsupportedFeatures: FeatureId[];
  integrationsSupported: IntegrationId[];
  monthlyPriceMinorUnits: number | null;
  currency: Currency;
  priceLines: PriceLine[];
  additionalUsageNote: string | null;
}

export interface RecommendationReason {
  /** Which requirement drove this statement ('campaign_volume', ...). */
  requirement: string;
  statement: string;
}

export interface RecommendationEvidence {
  /** 'verified' = computed from connected, authorized sources.
   *  'declared' = supplied by the merchant in this assessment.
   *  'insufficient' = not enough information to price responsibly. */
  quality: 'verified' | 'declared' | 'insufficient';
  basedOn: Array<{ field: string; source: InputSource }>;
}

export interface PricingRecommendation {
  id: string;
  currency: Currency;
  createdAt: string;
  configuration: ConfigurationSummary;
  reasons: RecommendationReason[];
  assumptions: string[];
  missingInformation: string[];
  nextStep: string;
  evidence: RecommendationEvidence;
  /** Deterministic validation result; never a model-generated score. */
  validation: { valid: boolean; issues: string[] };
}

export interface PricingExplanation {
  headline: string;
  summary: string;
  whyThisFits: string[];
  source: 'gemini' | 'deterministic';
  /** False when the model was unavailable and the server wrote the copy. */
  modelGenerated: boolean;
}

export const PricingExplanationSchema = z.object({
  headline: z.string().min(3).max(120),
  summary: z.string().min(10).max(600),
  whyThisFits: z.array(z.string().min(3).max(240)).min(1).max(6),
});
