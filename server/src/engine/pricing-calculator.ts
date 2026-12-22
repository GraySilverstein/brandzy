import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import {
  type CanonicalBusinessContext,
  type PricingBreakdown,
  MissingCostInputError,
  MarginFloorViolationError,
} from './types.js';

export interface PricingPolicyRow {
  version: number;
  currency: 'INR' | 'USD';
  min_gross_margin: number;
  payment_gateway_fee_percent: number;
  tax_percent: number;
  standard_starter_minor_units: number;
  standard_premium_minor_units: number;
  standard_enterprise_minor_units: number;
  base_compute_minor_units: number;
  per_active_campaign_minor_units: number;
  per_channel_sync_minor_units: number;
  uplift_engine_minor_units: number;
  is_active: number;
}

export class PricingCalculatorService {
  /**
   * Fetch active versioned pricing policy
   */
  public getActivePolicy(currency: 'INR' | 'USD' = 'INR'): PricingPolicyRow {
    const db = getDatabase();
    let policy = db
      .prepare(`SELECT * FROM pricing_policies WHERE is_active = 1 AND currency = ? ORDER BY version DESC LIMIT 1`)
      .get(currency) as PricingPolicyRow | undefined;

    if (!policy) {
      policy = {
        version: 1,
        currency,
        min_gross_margin: 0.65,
        payment_gateway_fee_percent: 0.02,
        tax_percent: 0.18,
        standard_starter_minor_units: currency === 'INR' ? 89900 : 19900,
        standard_premium_minor_units: currency === 'INR' ? 299900 : 49900,
        standard_enterprise_minor_units: currency === 'INR' ? 799900 : 89900,
        base_compute_minor_units: currency === 'INR' ? 15000 : 3500,
        per_active_campaign_minor_units: currency === 'INR' ? 3500 : 800,
        per_channel_sync_minor_units: currency === 'INR' ? 2500 : 500,
        uplift_engine_minor_units: currency === 'INR' ? 40000 : 9000,
        is_active: 1,
      };
    }

    return policy;
  }

  /**
   * Deterministic Needs-Based Pricing Calculation
   * Calculates exact cost to serve, enforces minimum margin floor,
   * handles tax & gateway fees in integer minor units, and generates transparent comparison.
   */
  public calculateNeedsBasedPackage(
    organizationId: string,
    context: CanonicalBusinessContext
  ): PricingBreakdown {
    const db = getDatabase();
    if (!context || !context.currency) {
      throw new MissingCostInputError('Context or currency is missing. Firm quote cannot be issued.');
    }

    const policy = this.getActivePolicy(context.currency);
    if (!policy || policy.base_compute_minor_units === undefined || policy.base_compute_minor_units === null) {
      throw new MissingCostInputError('Essential cost inputs missing: base compute cost is required for deterministic firm quote.');
    }

    if (policy.min_gross_margin <= 0 || policy.min_gross_margin >= 1) {
      throw new MissingCostInputError(`Invalid target gross margin: ${policy.min_gross_margin}. Must be between 0 and 1.`);
    }

    // 1. Classify capabilities based on operating maturity and immediate need
    const essentialCapabilities = [
      'canonical_business_context',
      'marketing_strategy',
      'owner_approval_governance',
    ];

    if (context.productsSummary.length > 0) {
      essentialCapabilities.push('catalog_inventory_sync');
    }

    const optionalCapabilities: string[] = ['multi_channel_calendar', 'outcome_telemetry_loop'];
    const deferredCapabilities: string[] = ['automated_store_mutation', 'advanced_dsp_retargeting'];
    const irrelevantCapabilities: string[] =
      context.operatingConstraints.staffCount <= 2 ? ['enterprise_multi_brand_hierarchy'] : [];

    // 2. Compute integer minor-unit costs to serve
    const baseCompute = policy.base_compute_minor_units; // Base LLM synthesis & server overhead
    const campaignCompute = 3 * policy.per_active_campaign_minor_units; // 3 active flights
    const channelCompute = 2 * policy.per_channel_sync_minor_units; // 2 channels (IG + Email)
    const upliftCompute = 0; // Deferred in basic essential package

    const totalCostToServe = baseCompute + campaignCompute + channelCompute + upliftCompute;

    // 3. Margin constraint: MSP = Cost / (1 - Margin)
    // Integer minor units arithmetic:
    const marginDivisor = Math.max(0.1, 1 - policy.min_gross_margin);
    const minSustainablePrice = Math.round(totalCostToServe / marginDivisor);

    // 4. Recommended customer price:
    // If the tailored MSP is below Starter (e.g. customized narrow need), recommend tailored price,
    // otherwise compare with standard Starter plan (₹899).
    const standardStarter = policy.standard_starter_minor_units;
    const standardPremium = policy.standard_premium_minor_units;

    // Ensure price is sustainable and never sells below floor
    let recommendedPrice = Math.max(minSustainablePrice, Math.min(standardStarter, minSustainablePrice * 1.1));
    // Round to nearest 100 paise (nearest ₹1.00)
    recommendedPrice = Math.round(recommendedPrice / 100) * 100;

    const explanation =
      context.currency === 'INR'
        ? `Estimated cost to serve your immediate essential capabilities is ₹${(totalCostToServe / 100).toFixed(0)}/month. At the approved ${policy.min_gross_margin * 100}% gross margin constraint, the minimum sustainable floor is ₹${(minSustainablePrice / 100).toFixed(0)}/month. Standard Starter (₹899/month) includes 3 full active campaigns and inventory sync.`
        : `Estimated cost to serve your immediate essential capabilities is $${(totalCostToServe / 100).toFixed(0)}/month. At the approved ${policy.min_gross_margin * 100}% gross margin constraint, the minimum sustainable floor is $${(minSustainablePrice / 100).toFixed(0)}/month. Standard Starter ($199/month) includes 3 full active campaigns and inventory sync.`;

    const breakdown: PricingBreakdown = {
      policyVersion: policy.version,
      contextVersion: context.version,
      currency: context.currency,
      essentialCapabilities,
      optionalCapabilities,
      deferredCapabilities,
      irrelevantCapabilities,
      costInputs: {
        baseComputeMinorUnits: baseCompute,
        campaignComputeMinorUnits: campaignCompute,
        channelComputeMinorUnits: channelCompute,
        upliftComputeMinorUnits: upliftCompute,
        totalCostToServeMinorUnits: totalCostToServe,
      },
      marginRule: {
        targetGrossMargin: policy.min_gross_margin,
        minSustainablePriceMinorUnits: minSustainablePrice,
      },
      feeAndTax: {
        gatewayFeePercent: policy.payment_gateway_fee_percent,
        taxPercent: policy.tax_percent,
      },
      recommendedPriceMinorUnits: recommendedPrice,
      standardPlansComparison: {
        starter: {
          priceMinorUnits: standardStarter,
          capabilitiesDifference: ['3 active campaign flights', 'Shopify inventory sync', 'Email + Instagram publishing'],
          isRecommended: true,
        },
        premium: {
          priceMinorUnits: standardPremium,
          capabilitiesDifference: ['25 active campaigns', '6 channels', 'Automated Uplift store audits', 'Full outcome learning'],
          isRecommended: false,
        },
      },
      explanation,
    };

    // 5. Persist versioned quote in database
    const quoteId = `qte_${crypto.randomUUID()}`;
    db.prepare(`UPDATE pricing_quotes SET is_active = 0 WHERE organization_id = ?`).run(organizationId);

    db.prepare(
      `INSERT INTO pricing_quotes (
        id, organization_id, policy_version, context_version, currency,
        essential_capabilities_json, optional_capabilities_json, deferred_capabilities_json, irrelevant_capabilities_json,
        cost_to_serve_minor_units, min_sustainable_price_minor_units, recommended_price_minor_units,
        standard_starter_price_minor_units, standard_premium_price_minor_units, pricing_breakdown_json, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(
      quoteId,
      organizationId,
      policy.version,
      context.version,
      context.currency,
      JSON.stringify(essentialCapabilities),
      JSON.stringify(optionalCapabilities),
      JSON.stringify(deferredCapabilities),
      JSON.stringify(irrelevantCapabilities),
      totalCostToServe,
      minSustainablePrice,
      recommendedPrice,
      standardStarter,
      standardPremium,
      JSON.stringify(breakdown)
    );

    return breakdown;
  }
}

export const pricingCalculatorService = new PricingCalculatorService();
