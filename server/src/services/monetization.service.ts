import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { CreditService } from './credit.service.js';
import { canonicalContextService } from '../engine/canonical-context.service.js';
import { affiliateService } from '../intelligence/affiliate.service.js';

export type SubscriptionPlanId = 'starter' | 'premium' | 'enterprise' | 'studio';
export type CurrencyCode = 'INR' | 'USD';

/**
 * Pricing lifecycle status (F7). 'approved' = sellable now. 'legacy-review' =
 * preserved for existing customers but flagged for pricing research (no new
 * international checkout may rely on it). 'pending-validation' =
 * defined but NOT sellable until unit economics are validated.
 */
export type PricingStatus = 'approved' | 'legacy-review' | 'pending-validation' | 'pending-approval';

export interface PlanConfig {
  planId: SubscriptionPlanId;
  name: string;
  currency: CurrencyCode;
  amountMinorUnits: number; // e.g. 89900 for ₹899, 299900 for ₹2,999
  pricingStatus: PricingStatus;
  activeCampaignLimit: number;
  connectedChannelsLimit: number;
  automatedUpliftEnabled: boolean;
  /** Monthly Motion Studio video credits bundled with the plan. */
  motionCreditsIncluded: number;
  /** Monthly AI call allowance. Initial defaults — pending unit-economics validation. */
  aiCallsIncluded: number;
}

export interface AddonConfig {
  addonId: string;
  name: string;
  currency: CurrencyCode;
  amountMinorUnits: number;
  pricingStatus: PricingStatus;
  motionCreditsIncluded: number;
}

export const ADDON_DEFINITIONS: Record<CurrencyCode, Record<string, AddonConfig>> = {
  INR: {
    motion_starter: {
      addonId: 'motion_starter',
      name: 'Motion Studio Starter Add-on',
      currency: 'INR',
      amountMinorUnits: 60000, // ₹600 / month
      pricingStatus: 'pending-validation',
      motionCreditsIncluded: 5,
    },
  },
  USD: {
    motion_starter: {
      addonId: 'motion_starter',
      name: 'Motion Studio Starter Add-on',
      currency: 'USD',
      amountMinorUnits: 0,
      pricingStatus: 'pending-approval',
      motionCreditsIncluded: 5,
    },
  },
};

export const PLAN_DEFINITIONS: Record<CurrencyCode, Record<SubscriptionPlanId, PlanConfig>> = {
  INR: {
    starter: {
      planId: 'starter',
      name: 'Brandzy Starter (India)',
      currency: 'INR',
      amountMinorUnits: 89900, // ₹899 / month
      pricingStatus: 'approved',
      activeCampaignLimit: 3,
      connectedChannelsLimit: 2,
      automatedUpliftEnabled: false,
      motionCreditsIncluded: 0,
      aiCallsIncluded: 200,
    },
    premium: {
      planId: 'premium',
      name: 'Brandzy Premium (India)',
      currency: 'INR',
      amountMinorUnits: 299900, // ₹2,999 / month
      pricingStatus: 'approved',
      activeCampaignLimit: 25,
      connectedChannelsLimit: 6,
      automatedUpliftEnabled: true,
      motionCreditsIncluded: 5,
      aiCallsIncluded: 2000,
    },
    enterprise: {
      planId: 'enterprise',
      name: 'Brandzy Enterprise',
      currency: 'INR',
      amountMinorUnits: 799900, // ₹7,999 / month
      pricingStatus: 'approved',
      activeCampaignLimit: 100,
      connectedChannelsLimit: 20,
      automatedUpliftEnabled: true,
      motionCreditsIncluded: 20,
      aiCallsIncluded: 10000,
    },
    studio: {
      planId: 'studio',
      name: 'Brandzy Studio (India)',
      currency: 'INR',
      amountMinorUnits: 599900, // ₹5,999 / month — PROPOSED, pending cost validation
      pricingStatus: 'pending-validation',
      activeCampaignLimit: 100,
      connectedChannelsLimit: 20,
      automatedUpliftEnabled: true,
      motionCreditsIncluded: 30,
      aiCallsIncluded: 10000,
    },
  },
  USD: {
    starter: {
      planId: 'starter',
      name: 'Brandzy Starter',
      currency: 'USD',
      amountMinorUnits: 19900, // $199 / month — legacy, pending pricing research
      pricingStatus: 'legacy-review',
      activeCampaignLimit: 3,
      connectedChannelsLimit: 2,
      automatedUpliftEnabled: false,
      motionCreditsIncluded: 0,
      aiCallsIncluded: 200,
    },
    premium: {
      planId: 'premium',
      name: 'Brandzy Premium',
      currency: 'USD',
      amountMinorUnits: 49900, // $499 / month — legacy, pending pricing research
      pricingStatus: 'legacy-review',
      activeCampaignLimit: 25,
      connectedChannelsLimit: 6,
      automatedUpliftEnabled: true,
      motionCreditsIncluded: 5,
      aiCallsIncluded: 2000,
    },
    enterprise: {
      planId: 'enterprise',
      name: 'Brandzy Enterprise',
      currency: 'USD',
      amountMinorUnits: 89900, // $899 / month — legacy, pending pricing research (see F7)
      pricingStatus: 'legacy-review',
      activeCampaignLimit: 100,
      connectedChannelsLimit: 20,
      automatedUpliftEnabled: true,
      motionCreditsIncluded: 20,
      aiCallsIncluded: 10000,
    },
    studio: {
      planId: 'studio',
      name: 'Brandzy Studio',
      currency: 'USD',
      amountMinorUnits: 0, // NOT PRICED — international pricing custom/unapproved
      pricingStatus: 'pending-approval',
      activeCampaignLimit: 100,
      connectedChannelsLimit: 20,
      automatedUpliftEnabled: true,
      motionCreditsIncluded: 30,
      aiCallsIncluded: 10000,
    },
  },
};

export class MonetizationService {
  /**
   * Reads the organization subscription.
   *
   * A plan is never persisted by a read. Previously this method inserted an
   * 'active' Starter subscription for any organization that did not have one,
   * which silently granted free entitlements to every tenant and made
   * `hasPaidSubscription` meaningless. When no subscription row exists we
   * return a clearly provisional, non-persisted Starter descriptor so callers
   * can still display pricing while `is_paid` is false.
   */
  public getSubscription(organizationId: string) {
    const db = getDatabase();
    const sub = db
      .prepare(`SELECT * FROM subscriptions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(organizationId) as any;

    if (!sub) {
      const plan = PLAN_DEFINITIONS.INR.starter;
      return {
        id: null,
        organization_id: organizationId,
        plan_id: plan.planId,
        currency: plan.currency,
        amount_minor_units: plan.amountMinorUnits,
        interval: 'monthly',
        status: 'unpaid',
        active_campaign_limit: plan.activeCampaignLimit,
        connected_channels_limit: plan.connectedChannelsLimit,
        automated_uplift_enabled: false,
        current_period_start: null,
        current_period_end: null,
        payment_verified_at: null,
        source_order_id: null,
        is_provisional: true,
        is_paid: false,
        cancel_at_period_end: false,
        cancelled_at: null,
        created_at: null,
        updated_at: null,
        formatted_price: `${plan.currency === 'INR' ? '₹' : '$'}${(plan.amountMinorUnits / 100).toFixed(0)}`,
      };
    }

    const periodCurrent = new Date(sub.current_period_end).getTime() > Date.now();
    const statusActive = sub.status === 'active' || sub.status === 'trialing';

    // End-of-period cancellation never revokes access early: status stays
    // 'active' with is_paid true until current_period_end passes, at which
    // point periodCurrent lapses the entitlement naturally. No cron needed.
    const cancelScheduled = Number(sub.cancel_at_period_end ?? 0) === 1;
    return {
      ...sub,
      automated_uplift_enabled: Boolean(sub.automated_uplift_enabled),
      is_provisional: false,
      is_paid: statusActive && periodCurrent && Boolean(sub.payment_verified_at),
      cancel_at_period_end: cancelScheduled,
      cancelled_at: sub.cancelled_at ?? null,
      formatted_price: `${sub.currency === 'INR' ? '₹' : '$'}${(sub.amount_minor_units / 100).toFixed(0)}`,
    };
  }

  /**
   * Server-Side Entitlement Check
   */
  public checkEntitlement(
    organizationId: string,
    feature: 'create_campaign' | 'connect_channel' | 'automated_uplift'
  ): { allowed: boolean; reason?: string; currentCount?: number; limit?: number } {
    const sub = this.getSubscription(organizationId);
    const db = getDatabase();

    if (feature === 'create_campaign') {
      const activeCount = db
        .prepare(`SELECT COUNT(*) as count FROM campaigns WHERE organization_id = ? AND lifecycle_status IN ('review', 'approved', 'scheduled', 'publishing', 'published')`)
        .get(organizationId) as { count: number };

      if (activeCount.count >= sub.active_campaign_limit) {
        return {
          allowed: false,
          currentCount: activeCount.count,
          limit: sub.active_campaign_limit,
          reason: `Active campaign limit of ${sub.active_campaign_limit} reached on the ${sub.plan_id.toUpperCase()} plan. Upgrade to Premium for expanded capacity.`,
        };
      }
      return { allowed: true, currentCount: activeCount.count, limit: sub.active_campaign_limit };
    }

    if (feature === 'automated_uplift') {
      if (!sub.automated_uplift_enabled) {
        return {
          allowed: false,
          reason: `Automated storefront Uplift execution requires the Premium plan (₹2,999/mo). Upgrade to unlock automated store optimization.`,
        };
      }
      return { allowed: true };
    }

    return { allowed: true };
  }

  /**
   * Upgrade or modify organization subscription
   */
  public updateSubscriptionPlan(
    organizationId: string,
    planId: SubscriptionPlanId,
    currency: CurrencyCode = 'INR',
    provenance?: { sourceOrderId?: string; paymentVerifiedAt?: string }
  ) {
    const plan = PLAN_DEFINITIONS[currency][planId];
    if (!plan) throw new Error(`Invalid plan or currency: ${planId} / ${currency}`);
    // Only 'approved' plans may be activated. Legacy-review USD rows remain
    // readable for historic records; international pricing is custom/unapproved.
    if (plan.pricingStatus !== 'approved') {
      throw new Error(`Plan ${planId} (${currency}) is not available for activation yet.`);
    }

    const db = getDatabase();
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const paymentVerifiedAt = provenance?.paymentVerifiedAt || new Date().toISOString();

    const existing = db
      .prepare(`SELECT id FROM subscriptions WHERE organization_id = ?`)
      .get(organizationId) as { id: string } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE subscriptions
         SET plan_id = ?, currency = ?, amount_minor_units = ?,
             active_campaign_limit = ?, connected_channels_limit = ?,
             automated_uplift_enabled = ?, current_period_end = ?, updated_at = datetime('now'),
             status = 'active', payment_verified_at = ?, source_order_id = ?
         WHERE id = ?`
      ).run(
        plan.planId,
        plan.currency,
        plan.amountMinorUnits,
        plan.activeCampaignLimit,
        plan.connectedChannelsLimit,
        plan.automatedUpliftEnabled ? 1 : 0,
        periodEnd,
        paymentVerifiedAt,
        provenance?.sourceOrderId || null,
        existing.id
      );
    } else {
      const id = `sub_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO subscriptions (
          id, organization_id, plan_id, currency, amount_minor_units,
          interval, status, active_campaign_limit, connected_channels_limit,
          automated_uplift_enabled, current_period_end, payment_verified_at, source_order_id
        ) VALUES (?, ?, ?, ?, ?, 'monthly', 'active', ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        organizationId,
        plan.planId,
        plan.currency,
        plan.amountMinorUnits,
        plan.activeCampaignLimit,
        plan.connectedChannelsLimit,
        plan.automatedUpliftEnabled ? 1 : 0,
        periodEnd,
        paymentVerifiedAt,
        provenance?.sourceOrderId || null
      );
    }

    // Monthly allowance grants ride on the verified payment that activated
    // the plan. Grants are additive ledger entries, never balance overwrites.
    CreditService.grant(organizationId, 'ai_call', plan.aiCallsIncluded, `plan_allowance:${plan.planId}`, undefined, provenance?.sourceOrderId);
    if (plan.motionCreditsIncluded > 0) {
      CreditService.grant(organizationId, 'video_credit', plan.motionCreditsIncluded, `plan_allowance:${plan.planId}`, undefined, provenance?.sourceOrderId);
    }

    auditService.log({
      organizationId,
      action: 'subscription.plan_updated',
      entityType: 'subscription',
      entityId: organizationId,
      details: {
        planId,
        currency,
        amountMinorUnits: plan.amountMinorUnits,
        sourceOrderId: provenance?.sourceOrderId,
        paymentVerifiedAt,
        aiCallsGranted: plan.aiCallsIncluded,
        videoCreditsGranted: plan.motionCreditsIncluded,
      },
    });

    return this.getSubscription(organizationId);
  }

  /**
   * SEPARATION OF INTELLIGENCE AND MONETIZATION
   *
   * Deprecated compatibility shim over the canonical affiliate service
   * (`affiliateService.evaluate` + `GET /api/affiliate`). This method never
   * invents a referral link: a referral is returned only when the operator
   * configured an approved tracking URL and the merchant genuinely qualifies.
   * New consumers must use `GET /api/affiliate` directly.
   */
  public evaluateShopifyReferral(organizationId: string): {
    recommended: boolean;
    reasoning?: string;
    referralDetails?: any;
    deprecated?: string;
  } {
    const db = getDatabase();

    // Check if store already has active Shopify integration
    const existingShopify = db
      .prepare(`SELECT id FROM integrations WHERE organization_id = ? AND provider = 'shopify' AND status = 'active'`)
      .get(organizationId);

    if (existingShopify) {
      // Already has Shopify! NEVER recommend a duplicate store to earn a commission.
      return {
        recommended: false,
        reasoning: 'Storefront already connected to Shopify. No referral needed.',
        deprecated: 'GET /api/affiliate',
      };
    }

    // Delegate relevance, disclosure, suppression and link emission to the
    // canonical affiliate service so this endpoint cannot drift into
    // inventing its own URLs or eligibility rules.
    let context;
    try {
      context = canonicalContextService.getContext(organizationId);
    } catch {
      return {
        recommended: false,
        reasoning: 'Affiliate eligibility is currently unavailable. No referral is shown.',
        deprecated: 'GET /api/affiliate',
      };
    }

    const offer = affiliateService.evaluate(organizationId, context);
    if (offer.state !== 'available' || !offer.url) {
      return {
        recommended: false,
        reasoning:
          offer.relevanceReasons[0] ||
          'No approved affiliate programme applies to this business right now. No referral is shown.',
        referralDetails: {
          provider: 'shopify',
          disclosedTerms: offer.disclosure,
          state: offer.state,
        },
        deprecated: 'GET /api/affiliate',
      };
    }

    return {
      recommended: true,
      reasoning:
        offer.relevanceReasons[0] ||
        'This business demonstrates operational need for a dedicated online storefront.',
      referralDetails: {
        id: offer.trackingId,
        provider: 'shopify',
        disclosedTerms: offer.disclosure,
        referralUrl: offer.url,
      },
      deprecated: 'GET /api/affiliate',
    };
  }

  /**
   * Evaluates custom domain need
   */
  public evaluateDomainReferral(organizationId: string, suggestedDomain: string): {
    recommended: boolean;
    reasoning?: string;
    referralDetails?: any;
  } {
    // Validate domain format
    const isValidDomain = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,61}[a-zA-Z0-9]\.[a-zA-Z]{2,}$/.test(suggestedDomain);
    if (!isValidDomain) {
      return { recommended: false, reasoning: 'Invalid domain syntax' };
    }

    const terms =
      'Transparent Referral Disclosure: Brandzy partners with accredited domain registrars and may earn a referral fee if you register a domain through this link. Domain registration is optional.';
    const referralUrl = `https://domains.google.com/registrar/search?searchTerm=${encodeURIComponent(suggestedDomain)}&utm_source=brandzy_operator`;

    return {
      recommended: true,
      reasoning: `Establishing a dedicated custom domain (${suggestedDomain}) reinforces customer trust and enables professional branded email dispatches.`,
      referralDetails: {
        provider: 'domain_registrar',
        suggestedDomain,
        disclosedTerms: terms,
        referralUrl,
      },
    };
  }
}

export const monetizationService = new MonetizationService();
