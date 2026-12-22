import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import type { CanonicalBusinessContext } from '../engine/types.js';

/**
 * Contextual Shopify affiliate foundation.
 *
 * Deliberately narrow. This is not an advertising surface: there is exactly
 * one programme (Shopify), a referral is produced only when the merchant's own
 * recorded situation makes an e-commerce platform relevant, and it is
 * suppressed the moment it stops being relevant or the merchant hides it.
 *
 * Honesty rules enforced here:
 *  - A link is emitted only from operator-configured programme values. Without
 *    them the offer is reported as `programme_not_configured` and no URL is
 *    invented.
 *  - A merchant who already runs an online store (Shopify or another
 *    platform) is never shown a "start selling online" offer.
 *  - Every offer carries the disclosure text; there is no display path that
 *    omits it.
 *  - Referral tracking is a separate revenue stream, stored in its own table
 *    and never counted as subscription revenue.
 */

export interface AffiliateOffer {
  provider: 'shopify';
  offerKey: string;
  state: 'available' | 'suppressed' | 'not_relevant' | 'programme_not_configured';
  headline: string;
  relevanceReasons: string[];
  evidenceRefIds: string[];
  disclosure: string;
  /** Only present when the operator configured a real programme link. */
  url?: string;
  programmeUrl?: string;
  revenueStream: 'affiliate';
  trackingId?: string;
}

const STOREFRONT_PROVIDERS = ['shopify', 'woocommerce', 'bigcommerce', 'wix', 'squarespace', 'etsy', 'magento'];

/**
 * Only operator-configured https URLs are ever emitted to the browser.
 * Anything else (empty, http, javascript:, data:, protocol-relative) is
 * treated as unconfigured so no unsafe or fabricated link can be shown.
 */
export function isSafeAffiliateUrl(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export class AffiliateService {
  public evaluate(organizationId: string, context: CanonicalBusinessContext): AffiliateOffer {
    const db = getDatabase();
    const suppressed = db
      .prepare(`SELECT 1 FROM affiliate_suppressions WHERE organization_id = ? AND provider = 'shopify'`)
      .get(organizationId);

    const disclosure = config.SHOPIFY_AFFILIATE_DISCLOSURE;
    const relevance = this.assessRelevance(organizationId, context);

    if (suppressed) {
      return {
        provider: 'shopify',
        offerKey: 'shopify_adoption',
        state: 'suppressed',
        headline: 'You have hidden Shopify suggestions for this business.',
        relevanceReasons: ['The merchant suppressed this referral. It will not be shown again until re-enabled.'],
        evidenceRefIds: [],
        disclosure,
        revenueStream: 'affiliate',
      };
    }

    if (!relevance.relevant) {
      return {
        provider: 'shopify',
        offerKey: 'shopify_adoption',
        state: 'not_relevant',
        headline: 'No e-commerce referral applies to this business.',
        relevanceReasons: relevance.reasons,
        evidenceRefIds: relevance.evidenceRefIds,
        disclosure,
        revenueStream: 'affiliate',
      };
    }

    if (!config.SHOPIFY_AFFILIATE_ENABLED || !isSafeAffiliateUrl(config.SHOPIFY_AFFILIATE_TRACKING_URL)) {
      return {
        provider: 'shopify',
        offerKey: 'shopify_adoption',
        state: 'programme_not_configured',
        headline: 'An online storefront could help this business.',
        relevanceReasons: relevance.reasons,
        evidenceRefIds: relevance.evidenceRefIds,
        disclosure,
        programmeUrl: config.SHOPIFY_AFFILIATE_PROGRAM_URL,
        revenueStream: 'affiliate',
      };
    }

    const trackingId = `aff_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO affiliate_referrals (
        id, organization_id, provider, offer_key, disclosure, status, reason_json, revenue_stream
      ) VALUES (?, ?, 'shopify', 'shopify_adoption', ?, 'shown', ?, 'affiliate')`
    ).run(trackingId, organizationId, disclosure, JSON.stringify(relevance.reasons));

    return {
      provider: 'shopify',
      offerKey: 'shopify_adoption',
      state: 'available',
      headline: 'An online storefront could help this business.',
      relevanceReasons: relevance.reasons,
      evidenceRefIds: relevance.evidenceRefIds,
      disclosure,
      url: config.SHOPIFY_AFFILIATE_TRACKING_URL!.trim(),
      programmeUrl: config.SHOPIFY_AFFILIATE_PROGRAM_URL,
      revenueStream: 'affiliate',
      trackingId,
    };
  }

  /** Merchant hides all referrals for this business. */
  public suppress(organizationId: string, actorUserId: string): void {
    getDatabase()
      .prepare(
        `INSERT INTO affiliate_suppressions (organization_id, provider, suppressed_by)
         VALUES (?, 'shopify', ?)
         ON CONFLICT(organization_id, provider) DO UPDATE SET suppressed_by = excluded.suppressed_by, suppressed_at = datetime('now')`
      )
      .run(organizationId, actorUserId);

    auditService.log({
      organizationId,
      userId: actorUserId,
      action: 'affiliate.suppressed',
      entityType: 'affiliate_suppression',
      entityId: 'shopify',
      details: { provider: 'shopify' },
    });
  }

  public resume(organizationId: string, actorUserId: string): void {
    getDatabase()
      .prepare(`DELETE FROM affiliate_suppressions WHERE organization_id = ? AND provider = 'shopify'`)
      .run(organizationId);

    auditService.log({
      organizationId,
      userId: actorUserId,
      action: 'affiliate.resumed',
      entityType: 'affiliate_suppression',
      entityId: 'shopify',
      details: { provider: 'shopify' },
    });
  }

  /** Records a click on a previously shown referral (merchant action). */
  public recordClick(organizationId: string, referralId: string): void {
    getDatabase()
      .prepare(
        `UPDATE affiliate_referrals SET status = 'clicked', updated_at = datetime('now')
         WHERE id = ? AND organization_id = ? AND status = 'shown'`
      )
      .run(referralId, organizationId);
  }

  /** Referral ledger, kept separate from subscription revenue reporting. */
  public summary(organizationId: string): {
    shown: number;
    clicked: number;
    revenueStream: 'affiliate';
    statement: string;
  } {
    const rows = getDatabase()
      .prepare(
        `SELECT status, COUNT(*) AS cnt FROM affiliate_referrals
         WHERE organization_id = ? GROUP BY status`
      )
      .all(organizationId) as Array<{ status: string; cnt: number }>;
    const count = (s: string) => Number(rows.find((r) => r.status === s)?.cnt ?? 0);

    return {
      shown: rows.reduce((sum, r) => sum + Number(r.cnt), 0),
      clicked: count('clicked'),
      revenueStream: 'affiliate',
      statement:
        'Referral activity is tracked separately from subscription revenue. Commission is only earned if the merchant signs up through a configured programme link; Brandzy never infers a conversion from a click.',
    };
  }

  /**
   * Relevance is derived from recorded business facts, not from a commission
   * target. A merchant already selling online gets no offer at all.
   */
  private assessRelevance(
    organizationId: string,
    context: CanonicalBusinessContext
  ): { relevant: boolean; reasons: string[]; evidenceRefIds: string[] } {
    const db = getDatabase();
    const integrations = db
      .prepare(`SELECT provider, status FROM integrations WHERE organization_id = ?`)
      .all(organizationId) as Array<{ provider: string; status: string }>;

    const activePlatforms = integrations
      .filter((i) => STOREFRONT_PROVIDERS.includes(String(i.provider).toLowerCase()) && i.status === 'active')
      .map((i) => String(i.provider).toLowerCase());

    const connectedSources = (context.sources || []).filter((s) => s.status === 'connected').map((s) => s.connectorId);
    const hasStorefrontSource = connectedSources.some((c) => STOREFRONT_PROVIDERS.includes(c));

    if (activePlatforms.length > 0 || hasStorefrontSource) {
      return {
        relevant: false,
        reasons: [
          `This business already sells online (${Array.from(new Set([...activePlatforms, ...connectedSources.filter((c) => STOREFRONT_PROVIDERS.includes(c))])).join(
            ', '
          )}). Recommending another e-commerce platform would not serve the merchant.`,
        ],
        evidenceRefIds: [],
      };
    }

    const reasons: string[] = [];
    const evidenceIds: string[] = [];

    const productCount = context.productsSummary.length;
    if (productCount > 0) {
      reasons.push(
        `${productCount} product${productCount === 1 ? '' : 's'} are recorded for this business, but no online storefront is connected.`
      );
    }

    const catalogueEvidence = db
      .prepare(
        `SELECT id FROM evidence_records WHERE organization_id = ? AND source IN ('shopify', 'catalogue', 'manual_import', 'user_input')
         ORDER BY observed_at DESC LIMIT 3`
      )
      .all(organizationId) as Array<{ id: string }>;
    evidenceIds.push(...catalogueEvidence.map((r) => r.id));

    const isPhysicalRetail = /retail|bakery|cafe|restaurant|craft|apparel|boutique|grocery|furniture|jewel/i.test(
      `${context.industry} ${context.businessModel} ${context.facts.find((f) => f.category === 'identity')?.statement || ''}`
    );
    if (isPhysicalRetail) {
      reasons.push(`The recorded business type ("${context.industry}") commonly benefits from a transactional storefront.`);
    }

    if (reasons.length === 0) {
      return {
        relevant: false,
        reasons: ['There is not enough recorded information about how this business sells to justify any platform referral.'],
        evidenceRefIds: [],
      };
    }

    return { relevant: true, reasons, evidenceRefIds: evidenceIds };
  }
}

export const affiliateService = new AffiliateService();
