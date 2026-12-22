/**
 * Deterministic pricing catalogue.
 *
 * Everything a price is derived from lives here or in PLAN_DEFINITIONS. The AI
 * layer never sees or produces these numbers as authority: it receives the
 * computed price and may only explain it.
 */

import { PLAN_DEFINITIONS, type SubscriptionPlanId } from '../services/monetization.service.js';
import type { AiNeed, Currency, FeatureId, IntegrationId } from './types.js';

export const FEATURE_LABELS: Record<FeatureId, string> = {
  business_context: 'Canonical business profile & memory',
  marketing_strategy: 'Marketing strategy generation',
  campaign_planning: 'Campaign planning',
  content_generation: 'Content generation',
  multi_channel_calendar: 'Multi-channel calendar',
  publishing_schedule: 'Scheduled publishing with owner approval',
  performance_analytics: 'Performance analytics',
  business_intelligence: 'Multi-source business intelligence',
  automated_uplift: 'Automated storefront uplift',
  multi_brand_workspaces: 'Multi-brand workspaces',
  motion_studio: 'Motion Studio video credits',
};

export const INTEGRATION_LABELS: Record<IntegrationId, string> = {
  shopify: 'Shopify',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  meta_ads: 'Meta Ads',
  google_ads: 'Google Ads',
  brevo: 'Brevo email',
  website_analytics: 'Website analytics',
};

export const PLAN_FEATURES: Record<'starter' | 'premium' | 'enterprise', FeatureId[]> = {
  starter: ['business_context', 'marketing_strategy', 'campaign_planning', 'content_generation', 'performance_analytics'],
  premium: [
    'business_context',
    'marketing_strategy',
    'campaign_planning',
    'content_generation',
    'multi_channel_calendar',
    'publishing_schedule',
    'performance_analytics',
    'business_intelligence',
    'automated_uplift',
    'motion_studio',
  ],
  enterprise: [
    'business_context',
    'marketing_strategy',
    'campaign_planning',
    'content_generation',
    'multi_channel_calendar',
    'publishing_schedule',
    'performance_analytics',
    'business_intelligence',
    'automated_uplift',
    'motion_studio',
    'multi_brand_workspaces',
  ],
};

/** Social channels counted against a plan's connected-channel allowance. */
export const SOCIAL_INTEGRATIONS: IntegrationId[] = ['instagram', 'facebook', 'tiktok'];
/** Advertising integrations. */
export const AD_INTEGRATIONS: IntegrationId[] = ['meta_ads', 'google_ads'];
/** Analytics/measurement integrations. */
export const ANALYTICS_INTEGRATIONS: IntegrationId[] = ['website_analytics', 'brevo'];

/** Map an explicit capability request onto the platform feature that delivers it. */
export const AI_NEED_FEATURES: Record<AiNeed, FeatureId[]> = {
  content_generation: ['content_generation'],
  marketing_strategy: ['marketing_strategy'],
  campaign_planning: ['campaign_planning'],
  product_descriptions: ['content_generation'],
  audience_analysis: ['business_intelligence'],
  performance_analysis: ['performance_analytics'],
  business_intelligence: ['business_intelligence'],
  motion_studio: ['motion_studio'],
};

/**
 * Tailored-configuration components (INR minor units).
 *
 * A tailored configuration is only ever assembled when the merchant's
 * requirements exceed every standard plan. It is priced as the Enterprise
 * baseline plus measured overage blocks, so a customer who could use a standard
 * plan is never quoted a bespoke price instead.
 */
export const TAILORED_COMPONENTS = {
  INR: {
    enterpriseBase: 799900,
    campaignsPerBlock: 25,
    campaignBlockMinorUnits: 150000,
    channelMinorUnits: 29900,
    aiActionsPerBlock: 5000,
    aiBlockMinorUnits: 100000,
  },
} as const;

export function planPriceMinorUnits(planId: 'starter' | 'premium' | 'enterprise', currency: Currency): number | null {
  const definition = PLAN_DEFINITIONS[currency][planId as SubscriptionPlanId];
  if (!definition) return null;
  // Only plans the backend marks 'approved' are sellable. International rows
  // are legacy/quote-only and must not be presented as a firm price.
  if (definition.pricingStatus !== 'approved') return null;
  return definition.amountMinorUnits;
}

export function planDefinition(planId: 'starter' | 'premium' | 'enterprise', currency: Currency) {
  return PLAN_DEFINITIONS[currency][planId as SubscriptionPlanId] ?? null;
}

/**
 * Currency symbols for every store currency Brandzy can mirror. A shop's
 * currency is whatever Shopify reports (`getShopCurrency`), so formatting
 * cannot assume INR/USD; an unknown but valid ISO code renders as
 * `CODE 1,234.56` rather than being silently symbolised as dollars.
 */
const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  GBP: '£',
  EUR: '€',
  AUD: 'A$',
  CAD: 'C$',
  SGD: 'S$',
  NZD: 'NZ$',
  JPY: '¥',
  AED: 'AED ',
  SAR: 'SAR ',
};

export function formatMinorUnits(amountMinorUnits: number, currency: string): string {
  const code = (currency || '').toUpperCase();
  const symbol = CURRENCY_SYMBOLS[code] ?? (code ? `${code} ` : '');
  const major = amountMinorUnits / 100;
  const rendered = major.toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: Number.isInteger(major) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${symbol}${rendered}`;
}
