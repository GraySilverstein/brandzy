/**
 * Customer-centric pricing engine.
 *
 * Order of operations:
 *   1. Normalize the merchant's stated needs (plus any authorized connected
 *      data) into concrete requirements.
 *   2. Check whether a standard plan already covers those requirements.
 *   3. Only when no standard plan covers them, assemble a tailored
 *      configuration from priced components.
 *   4. Validate the result deterministically before it is stored or displayed.
 *
 * Prices are never produced by the model, and internal cost-to-serve is never
 * part of the customer-facing explanation.
 */

import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import type { CanonicalBusinessContext } from '../engine/types.js';
import {
  AD_INTEGRATIONS,
  AI_NEED_FEATURES,
  FEATURE_LABELS,
  PLAN_FEATURES,
  SOCIAL_INTEGRATIONS,
  TAILORED_COMPONENTS,
  formatMinorUnits,
  planDefinition,
  planPriceMinorUnits,
} from './catalog.js';
import type {
  AssessmentInput,
  ConfigurationSummary,
  Currency,
  DerivedRequirements,
  FeatureId,
  InputSource,
  IntegrationId,
  PriceLine,
  PricingRecommendation,
  RecommendationReason,
  SourcedValue,
} from './types.js';

const PLAN_ORDER = ['starter', 'premium', 'enterprise'] as const;
type StandardPlanId = (typeof PLAN_ORDER)[number];

const PLAN_LABELS: Record<StandardPlanId, string> = {
  starter: 'Starter',
  premium: 'Premium',
  enterprise: 'Enterprise',
};

/** Human-readable labels for the requirement dimensions shown to the customer. */
const REQUIREMENT_LABELS: Record<string, string> = {
  campaign_volume: 'monthly campaign volume',
  channel_count: 'connected channels',
  ai_usage: 'expected AI usage',
  business_stage: 'business stage',
  integrations: 'requested integrations',
  brands: 'brands to manage',
};

export interface AssessOptions {
  /** Signed-in merchant. Anonymous assessments are allowed for the public
   *  pricing page but are never merged with tenant data. */
  organizationId?: string | null;
  actorUserId?: string | null;
  context?: CanonicalBusinessContext | null;
}

export class CustomerPricingEngine {
  /**
   * Normalize an assessment into requirements. Every derived value keeps its
   * provenance so the UI can distinguish declared numbers from connected data.
   */
  public deriveRequirements(
    input: AssessmentInput,
    context?: CanonicalBusinessContext | null
  ): { requirements: DerivedRequirements; sources: Record<string, InputSource> } {
    const sources: Record<string, InputSource> = {};

    const connectedProducts =
      context?.productsSummary && context.productsSummary.length > 0 ? context.productsSummary.length : null;
    const connectedChannels = this.connectedChannelsFrom(context);
    const connectedCampaigns =
      typeof context?.marketingSummary?.activeCampaignsCount === 'number'
        ? context.marketingSummary.activeCampaignsCount
        : null;

    const productCount = this.pick(input.productCount, connectedProducts, 'productCount', sources);
    const brandCount = this.pick(input.brandCount, null, 'brandCount', sources);

    let campaigns: number | null = this.pick(input.campaignsPerMonth, null, 'campaignsPerMonth', sources);
    if (campaigns === null && typeof input.publishingFrequencyPerWeek === 'number') {
      // One campaign flight is assumed to carry two publishing slots per week.
      campaigns = Math.max(1, Math.ceil(input.publishingFrequencyPerWeek / 2));
      sources.campaignsPerMonth = 'merchant_input';
    }
    if (campaigns === null && connectedCampaigns !== null) {
      campaigns = connectedCampaigns;
      sources.campaignsPerMonth = 'connected_source';
    }

    const declaredChannels = this.normalizeChannels(input);
    const integrations = this.normalizeIntegrations(input);
    const channelSet = new Set<string>(declaredChannels);
    // Only publishing destinations count against the connected-channel
    // allowance. A storefront (Shopify) or an analytics source is a data
    // source, not a channel the merchant publishes to.
    for (const integration of integrations) {
      if (SOCIAL_INTEGRATIONS.includes(integration) || integration === 'brevo') {
        channelSet.add(integration);
      }
    }
    let channelCount: number | null = channelSet.size > 0 ? channelSet.size : null;
    if (channelCount === null && connectedChannels !== null) {
      channelCount = connectedChannels;
      sources.channelCount = 'connected_source';
    } else if (channelCount !== null) {
      sources.channelCount = 'merchant_input';
    }

    const features = this.deriveFeatures({ ...input, integrations }, {
      campaigns,
      channels: channelCount,
      brands: brandCount,
      advertisingDeclared: input.advertising,
    });

    // Deterministic AI-action estimate. Documented so identical inputs always
    // produce the identical allowance requirement.
    const analyticalNeeds = features.filter((f) =>
      ['business_intelligence', 'performance_analytics'].includes(f)
    ).length;
    const aiActions =
      campaigns === null
        ? null
        : 60 +
          12 * campaigns +
          25 * analyticalNeeds +
          (input.aiNeeds?.length ?? 0) * 10 +
          (input.expectsHighAiUsage ? 600 : 0);

    return {
      requirements: {
        campaignsPerMonth: campaigns,
        connectedChannels: channelCount,
        aiActionsPerMonth: aiActions,
        features,
        integrations,
        advertising: Boolean(input.advertising) || integrations.some((i) => AD_INTEGRATIONS.includes(i)),
        emailMarketing: Boolean(input.emailMarketing) || integrations.includes('brevo'),
        brandCount,
      },
      sources,
    };
  }

  /**
   * Assess a business and produce a deterministic, explainable recommendation.
   * Throws when the produced recommendation fails its own validation — a
   * mispriced quote must never reach a customer or the database.
   */
  public assess(input: AssessmentInput, options: AssessOptions = {}): PricingRecommendation {
    const currency: Currency = input.currency ?? this.currencyForContext(options.context);
    const context = options.context ?? null;
    const { requirements, sources } = this.deriveRequirements(input, context);

    const missingInformation: string[] = [];
    if (!input.businessStage) missingInformation.push('Business stage');
    if (requirements.campaignsPerMonth === null) missingInformation.push('Approximate campaigns per month');
    if (requirements.connectedChannels === null) missingInformation.push('Channels you publish to');
    if (!input.aiNeeds || input.aiNeeds.length === 0) missingInformation.push('What you want Brandzy to handle');

    const assumptions: string[] = [];
    if (requirements.aiActionsPerMonth !== null) {
      assumptions.push(
        'AI action allowance is estimated from your campaign volume and the capabilities you asked for; it is a planning estimate, not a measured usage figure.'
      );
    }
    if (requirements.campaignsPerMonth !== null && input.campaignsPerMonth == null && input.publishingFrequencyPerWeek != null) {
      assumptions.push('Monthly campaign volume was derived from your weekly publishing frequency (two publishing slots per campaign).');
    }

    let configuration: ConfigurationSummary;
    const reasons: RecommendationReason[] = [];

    if (currency === 'USD') {
      // International pricing is quote-based in the backend. Brandzy does not
      // invent a dollar price for a product that is not approved for sale.
      configuration = {
        kind: 'custom_quote',
        planId: null,
        name: 'Custom international quote',
        campaignsIncluded: null,
        channelsIncluded: null,
        aiActionsIncluded: null,
        includedFeatures: requirements.features,
        unsupportedFeatures: [],
        integrationsSupported: requirements.integrations,
        monthlyPriceMinorUnits: null,
        currency,
        priceLines: [],
        additionalUsageNote:
          'International pricing is quoted manually while the USD checkout is being approved. No card is charged and no USD amount is displayed as a firm price.',
      };
      reasons.push({
        requirement: 'billing_region',
        statement:
          'International customers receive a manual quote; Brandzy does not display an unapproved USD price as if it were available for purchase.',
      });
    } else if (requirements.campaignsPerMonth === null || requirements.connectedChannels === null) {
      configuration = {
        kind: 'insufficient_information',
        planId: null,
        name: 'Not enough information yet',
        campaignsIncluded: null,
        channelsIncluded: null,
        aiActionsIncluded: null,
        includedFeatures: [],
        unsupportedFeatures: [],
        integrationsSupported: requirements.integrations,
        monthlyPriceMinorUnits: null,
        currency,
        priceLines: [],
        additionalUsageNote: null,
      };
      reasons.push({
        requirement: 'missing_information',
        statement:
          'Brandzy cannot price a configuration responsibly until it knows your campaign volume and the channels you publish to.',
      });
    } else {
      const standard = this.selectStandardPlan(requirements, currency);
      if (standard) {
        configuration = standard.configuration;
        reasons.push(...standard.reasons);
      } else {
        configuration = this.buildTailoredConfiguration(requirements, currency);
        reasons.push(...this.tailoredReasons(requirements, configuration));
      }
    }

    const evidenceQuality: 'verified' | 'declared' | 'insufficient' =
      configuration.kind === 'insufficient_information'
        ? 'insufficient'
        : Object.values(sources).some((s) => s === 'connected_source')
          ? 'verified'
          : 'declared';

    const recommendation: PricingRecommendation = {
      id: `pq_${crypto.randomUUID()}`,
      currency,
      createdAt: new Date().toISOString(),
      configuration,
      reasons,
      assumptions,
      missingInformation,
      nextStep: this.nextStepFor(configuration),
      evidence: {
        quality: evidenceQuality,
        basedOn: Object.entries(sources).map(([field, source]) => ({ field, source })),
      },
      validation: { valid: true, issues: [] },
    };

    const validation = this.validate(recommendation, requirements);
    recommendation.validation = validation;
    if (!validation.valid) {
      throw new Error(`Pricing recommendation failed validation: ${validation.issues.join('; ')}`);
    }

    return recommendation;
  }

  /** Persist a recommendation for the merchant (or anonymously, without tenant data). */
  public record(
    recommendation: PricingRecommendation,
    input: AssessmentInput,
    options: AssessOptions = {}
  ): PricingRecommendation {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO pricing_assessments (
        id, organization_id, actor_user_id, currency, kind, plan_id,
        price_minor_units, requirements_json, recommendation_json, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'presented')`
    ).run(
      recommendation.id,
      options.organizationId ?? null,
      options.actorUserId ?? null,
      recommendation.currency,
      recommendation.configuration.kind,
      recommendation.configuration.planId,
      recommendation.configuration.monthlyPriceMinorUnits,
      JSON.stringify(input),
      JSON.stringify(recommendation)
    );
    return recommendation;
  }

  public get(organizationId: string, id: string): PricingRecommendation | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT recommendation_json FROM pricing_assessments
         WHERE id = ? AND organization_id = ?`
      )
      .get(id, organizationId) as { recommendation_json: string } | undefined;
    return row ? (JSON.parse(row.recommendation_json) as PricingRecommendation) : null;
  }

  public latest(organizationId: string): { recommendation: PricingRecommendation; status: string; createdAt: string } | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT recommendation_json, status, created_at FROM pricing_assessments
         WHERE organization_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(organizationId) as { recommendation_json: string; status: string; created_at: string } | undefined;
    if (!row) return null;
    return {
      recommendation: JSON.parse(row.recommendation_json) as PricingRecommendation,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  /**
   * Record the merchant's explicit decision. No subscription is created here:
   * activation still goes through the verified payment path.
   */
  public recordDecision(
    organizationId: string,
    id: string,
    decision: 'accepted' | 'dismissed',
    actorUserId: string | null
  ): { status: string; planId: string | null } {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT plan_id, status FROM pricing_assessments WHERE id = ? AND organization_id = ?`
      )
      .get(id, organizationId) as { plan_id: string | null; status: string } | undefined;
    if (!row) {
      const error: any = new Error('Pricing assessment not found for this organization.');
      error.statusCode = 404;
      throw error;
    }
    db.prepare(
      `UPDATE pricing_assessments
         SET status = ?, decided_by = ?, decided_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ? AND organization_id = ?`
    ).run(decision, actorUserId, id, organizationId);
    return { status: decision, planId: row.plan_id };
  }

  /**
   * Deterministic validation. Every rule is checkable without a model:
   * the price must equal the approved catalogue price (standard plans) or the
   * exact sum of its priced lines (tailored), never a rounded guess.
   */
  public validate(
    recommendation: PricingRecommendation,
    requirements: DerivedRequirements
  ): { valid: boolean; issues: string[] } {
    const issues: string[] = [];
    const { configuration } = recommendation;

    if (configuration.currency !== recommendation.currency) {
      issues.push('Configuration currency does not match recommendation currency.');
    }

    if (configuration.kind === 'standard_plan') {
      if (!configuration.planId) {
        issues.push('A standard-plan recommendation must name its plan.');
      } else {
        const catalogue = planPriceMinorUnits(configuration.planId, recommendation.currency);
        if (catalogue === null) {
          issues.push(`Plan ${configuration.planId} is not approved for sale in ${recommendation.currency}.`);
        } else if (configuration.monthlyPriceMinorUnits !== catalogue) {
          issues.push(
            `Quoted price ${String(configuration.monthlyPriceMinorUnits)} does not match the approved catalogue price ${catalogue}.`
          );
        }
        const planFeatures = PLAN_FEATURES[configuration.planId];
        for (const feature of requirements.features) {
          if (!planFeatures.includes(feature)) {
            issues.push(`Required capability '${feature}' is not included in ${configuration.planId}.`);
          }
        }
      }
    }

    if (configuration.kind === 'tailored_configuration') {
      const sum = configuration.priceLines.reduce((total, line) => total + line.amountMinorUnits, 0);
      if (sum !== configuration.monthlyPriceMinorUnits) {
        issues.push('Tailored price does not equal the sum of its priced line items.');
      }
      const base = TAILORED_COMPONENTS.INR.enterpriseBase;
      if (typeof configuration.monthlyPriceMinorUnits === 'number' && configuration.monthlyPriceMinorUnits < base) {
        issues.push('A tailored configuration cannot be priced below the Enterprise baseline.');
      }
      if (configuration.priceLines.some((line) => line.amountMinorUnits <= 0)) {
        issues.push('Every priced line must be a positive amount.');
      }
    }

    if (configuration.kind === 'insufficient_information' || configuration.kind === 'custom_quote') {
      if (configuration.monthlyPriceMinorUnits !== null) {
        issues.push('No price may be shown without an approved configuration.');
      }
      if (configuration.priceLines.length > 0) {
        issues.push('A recommendation without a price must not carry priced lines.');
      }
    }

    if (recommendation.reasons.length === 0) {
      issues.push('A recommendation must state at least one requirement-driven reason.');
    }

    return { valid: issues.length === 0, issues };
  }

  // ---------------------------------------------------------------------------
  // Selection and construction
  // ---------------------------------------------------------------------------

  private selectStandardPlan(
    requirements: DerivedRequirements,
    currency: Currency
  ): { configuration: ConfigurationSummary; reasons: RecommendationReason[] } | null {
    const missing: string[] = [];

    for (const planId of PLAN_ORDER) {
      const definition = planDefinition(planId, currency);
      if (!definition || definition.pricingStatus !== 'approved') continue;
      const price = planPriceMinorUnits(planId, currency);
      if (price === null) continue;

      const campaignLimit = definition.activeCampaignLimit;
      const channelLimit = definition.connectedChannelsLimit;
      const aiLimit = definition.aiCallsIncluded;
      const features = PLAN_FEATURES[planId];

      if ((requirements.campaignsPerMonth ?? 0) > campaignLimit) {
        missing.push(
          `${PLAN_LABELS[planId]} allows ${campaignLimit} active campaigns, below your ${requirements.campaignsPerMonth} per month.`
        );
        continue;
      }
      if ((requirements.connectedChannels ?? 0) > channelLimit) {
        missing.push(
          `${PLAN_LABELS[planId]} supports ${channelLimit} connected channels, below your ${requirements.connectedChannels}.`
        );
        continue;
      }
      if ((requirements.aiActionsPerMonth ?? 0) > aiLimit) {
        missing.push(
          `${PLAN_LABELS[planId]} includes ${aiLimit.toLocaleString('en-IN')} AI actions per month, below the ~${requirements.aiActionsPerMonth?.toLocaleString('en-IN')} your plan needs.`
        );
        continue;
      }
      const missingFeatures = requirements.features.filter((f) => !features.includes(f));
      if (missingFeatures.length > 0) {
        missing.push(
          `${PLAN_LABELS[planId]} does not include ${missingFeatures.map((f) => FEATURE_LABELS[f]).join(', ')}.`
        );
        continue;
      }

      const priceLines: PriceLine[] = [
        {
          id: `plan_${planId}`,
          label: `${PLAN_LABELS[planId]} — up to ${campaignLimit} active campaigns, ${channelLimit} channels, ${aiLimit.toLocaleString('en-IN')} AI actions per month`,
          amountMinorUnits: price,
        },
      ];

      const needsMotion = features.includes('motion_studio') && requirements.features.includes('motion_studio');
      const configuration: ConfigurationSummary = {
        kind: 'standard_plan',
        planId,
        name: `${PLAN_LABELS[planId]} configuration`,
        campaignsIncluded: campaignLimit,
        channelsIncluded: channelLimit,
        aiActionsIncluded: aiLimit,
        includedFeatures: features,
        unsupportedFeatures: [],
        integrationsSupported: requirements.integrations,
        monthlyPriceMinorUnits: price,
        currency,
        priceLines,
        additionalUsageNote: needsMotion
          ? `${definition.motionCreditsIncluded} Motion Studio video credits are included each month; additional credits are billed separately.`
          : 'Work beyond the included allowances is not purchased automatically — Brandzy asks before anything extra is charged.',
      };

      const reasons: RecommendationReason[] = [
        {
          requirement: 'campaign_volume',
          statement: `Your ${requirements.campaignsPerMonth} campaigns per month fit inside ${PLAN_LABELS[planId]}'s allowance of ${campaignLimit}.`,
        },
        {
          requirement: 'channel_count',
          statement: `You work across ${requirements.connectedChannels} connected channel${requirements.connectedChannels === 1 ? '' : 's'}; ${PLAN_LABELS[planId]} supports ${channelLimit}.`,
        },
      ];
      if (requirements.aiActionsPerMonth !== null) {
        reasons.push({
          requirement: 'ai_usage',
          statement: `Your expected AI usage of roughly ${requirements.aiActionsPerMonth.toLocaleString('en-IN')} actions per month is within the ${aiLimit.toLocaleString('en-IN')} included.`,
        });
      }
      if (requirements.features.length > 0) {
        reasons.push({
          requirement: 'capabilities',
          statement: `Every capability you asked for is included: ${requirements.features.map((f) => FEATURE_LABELS[f]).join(', ')}.`,
        });
      }
      if (missing.length > 0) {
        reasons.push({
          requirement: 'plan_comparison',
          statement: `Brandzy did not recommend the smaller option because ${missing[0]}`,
        });
      }

      return { configuration, reasons };
    }

    return null;
  }

  private buildTailoredConfiguration(
    requirements: DerivedRequirements,
    currency: Currency
  ): ConfigurationSummary {
    if (currency !== 'INR') {
      // Unreachable in practice (USD returns a custom quote first), but never
      // invent an international price if that guard is ever removed.
      return {
        kind: 'custom_quote',
        planId: null,
        name: 'Custom international quote',
        campaignsIncluded: null,
        channelsIncluded: null,
        aiActionsIncluded: null,
        includedFeatures: requirements.features,
        unsupportedFeatures: [],
        integrationsSupported: requirements.integrations,
        monthlyPriceMinorUnits: null,
        currency,
        priceLines: [],
        additionalUsageNote: null,
      };
    }

    const components = TAILORED_COMPONENTS.INR;
    const enterprise = planDefinition('enterprise', 'INR')!;
    const priceLines: PriceLine[] = [
      {
        id: 'enterprise_base',
        label: `Enterprise platform — ${enterprise.activeCampaignLimit} active campaigns, ${enterprise.connectedChannelsLimit} channels, ${enterprise.aiCallsIncluded.toLocaleString('en-IN')} AI actions`,
        amountMinorUnits: components.enterpriseBase,
      },
    ];

    const campaigns = requirements.campaignsPerMonth ?? 0;
    const channels = requirements.connectedChannels ?? 0;
    const aiActions = requirements.aiActionsPerMonth ?? 0;

    if (campaigns > enterprise.activeCampaignLimit) {
      const blocks = Math.ceil((campaigns - enterprise.activeCampaignLimit) / components.campaignsPerBlock);
      priceLines.push({
        id: 'campaign_overage',
        label: `Campaign capacity +${blocks * components.campaignsPerBlock} active campaigns`,
        amountMinorUnits: blocks * components.campaignBlockMinorUnits,
      });
    }
    if (channels > enterprise.connectedChannelsLimit) {
      const extra = channels - enterprise.connectedChannelsLimit;
      priceLines.push({
        id: 'channel_overage',
        label: `Additional connected channels (${extra})`,
        amountMinorUnits: extra * components.channelMinorUnits,
      });
    }
    if (aiActions > enterprise.aiCallsIncluded) {
      const blocks = Math.ceil((aiActions - enterprise.aiCallsIncluded) / components.aiActionsPerBlock);
      priceLines.push({
        id: 'ai_overage',
        label: `AI capacity +${(blocks * components.aiActionsPerBlock).toLocaleString('en-IN')} actions per month`,
        amountMinorUnits: blocks * components.aiBlockMinorUnits,
      });
    }
    const total = priceLines.reduce((sum, line) => sum + line.amountMinorUnits, 0);

    return {
      kind: 'tailored_configuration',
      planId: 'enterprise',
      name: 'Tailored enterprise configuration',
      campaignsIncluded: Math.max(campaigns, enterprise.activeCampaignLimit),
      channelsIncluded: Math.max(channels, enterprise.connectedChannelsLimit),
      aiActionsIncluded: Math.max(aiActions, enterprise.aiCallsIncluded),
      includedFeatures: PLAN_FEATURES.enterprise,
      unsupportedFeatures: requirements.features.filter((f) => !PLAN_FEATURES.enterprise.includes(f)),
      integrationsSupported: requirements.integrations,
      monthlyPriceMinorUnits: total,
      currency,
      priceLines,
      additionalUsageNote:
        'This tailored configuration is quoted from published capacity components. Every line above is billed as listed; nothing is charged automatically.',
    };
  }

  private tailoredReasons(
    requirements: DerivedRequirements,
    configuration: ConfigurationSummary
  ): RecommendationReason[] {
    const reasons: RecommendationReason[] = [
      {
        requirement: 'campaign_volume',
        statement: `Your requirements exceed every standard plan, so Brandzy built a configuration sized to ${configuration.campaignsIncluded} campaigns, ${configuration.channelsIncluded} channels and ${configuration.aiActionsIncluded?.toLocaleString('en-IN')} AI actions per month.`,
      },
    ];
    for (const line of configuration.priceLines) {
      reasons.push({
        requirement: `component:${line.id}`,
        statement: `${line.label}: ${formatMinorUnits(line.amountMinorUnits, configuration.currency)} per month.`,
      });
    }
    return reasons;
  }

  private nextStepFor(configuration: ConfigurationSummary): string {
    switch (configuration.kind) {
      case 'standard_plan':
        return 'Review what is included, then confirm this plan. Activating a paid plan always requires an explicit payment step.';
      case 'tailored_configuration':
        return 'Review the component breakdown and confirm the tailored configuration. Nothing is charged until you approve it.';
      case 'custom_quote':
        return 'Share your business details with the Brandzy team to receive a written quote for international billing.';
      default:
        return 'Add your campaign volume and channels to receive a priced recommendation.';
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private pick(
    declared: number | null | undefined,
    connected: number | null,
    field: string,
    sources: Record<string, InputSource>
  ): number | null {
    if (typeof declared === 'number' && Number.isFinite(declared)) {
      sources[field] = 'merchant_input';
      return declared;
    }
    if (connected !== null) {
      sources[field] = 'connected_source';
      return connected;
    }
    sources[field] = 'unknown';
    return null;
  }

  private normalizeChannels(input: AssessmentInput): string[] {
    const declared = (input.channels ?? [])
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);
    return Array.from(new Set(declared));
  }

  private normalizeIntegrations(input: AssessmentInput): IntegrationId[] {
    return Array.from(new Set(input.integrations ?? []));
  }

  private connectedChannelsFrom(context?: CanonicalBusinessContext | null): number | null {
    if (!context) return null;
    const connected = (context.connectedPlatforms ?? []).filter((p) => p.status === 'connected');
    const primary = context.marketingSummary?.primaryChannels ?? [];
    const count = new Set([
      ...connected.map((p) => p.platform.toLowerCase()),
      ...primary.map((c) => c.toLowerCase()),
    ]).size;
    return count > 0 ? count : null;
  }

  private deriveFeatures(
    input: AssessmentInput & { integrations?: IntegrationId[] },
    derived: { campaigns: number | null; channels: number | null; brands: number | null; advertisingDeclared?: boolean | null }
  ): FeatureId[] {
    const features = new Set<FeatureId>(['business_context']);

    for (const need of input.aiNeeds ?? []) {
      for (const feature of AI_NEED_FEATURES[need]) features.add(feature);
    }

    if (features.size === 1) {
      // No explicit capability request: every business still gets planning and
      // strategy, and content generation is the default use of Brandzy.
      features.add('marketing_strategy');
      features.add('content_generation');
    }
    if ((derived.campaigns ?? 0) > 0) features.add('campaign_planning');
    if ((derived.channels ?? 0) > 1) features.add('multi_channel_calendar');

    const integrations = input.integrations ?? [];
    if (
      derived.advertisingDeclared ||
      integrations.some((i) => AD_INTEGRATIONS.includes(i)) ||
      integrations.length > 1
    ) {
      features.add('performance_analytics');
    }
    if (input.aiNeeds?.includes('performance_analysis')) features.add('performance_analytics');
    // Multi-source intelligence is required only when the merchant asks for it
    // or genuinely runs a multi-source stack. Owning a Shopify store alone is
    // not a reason to move someone onto a larger plan.
    if (input.aiNeeds?.includes('business_intelligence') || integrations.length >= 3) {
      features.add('business_intelligence');
    }
    // Automated storefront uplift is an advertising-driven capability.
    if (integrations.some((i) => AD_INTEGRATIONS.includes(i))) {
      features.add('automated_uplift');
    }
    if ((derived.brands ?? 1) > 1) features.add('multi_brand_workspaces');

    return Array.from(features);
  }

  private currencyForContext(context?: CanonicalBusinessContext | null): Currency {
    const currency = context?.currency;
    return currency === 'USD' ? 'USD' : 'INR';
  }
}

export const customerPricingEngine = new CustomerPricingEngine();
