import { getDatabase } from '../db/connection.js';
import { businessJoinService } from '../engine/business-join.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';

/**
 * Cross-functional insights: deterministic detectors over the shared business
 * join, persisted as namespaced historical observations in merchant memory.
 *
 * Why memory and not a new table: the `insight:x:` namespace reuses the
 * kind machinery that already exists — idempotent refresh on identical
 * evidence (deduplication), supersede on changed detail (change detection
 * with preserved history), expiry, tenant isolation and audit events. The
 * analytics learning insights already use the sibling `insight:` namespace;
 * the `x:` infix (with a colon analytics slugs can never contain) keeps the
 * two families collision-free.
 *
 * Confidence is a documented rule, never a model guess: each detector states
 * its basis in the stored record. Unknowns are explicit: a detector that
 * lacks its inputs stays silent instead of inventing a finding.
 */

export type CrossInsightType =
  | 'spend_without_conversions'
  | 'advertised_out_of_stock'
  | 'unadvertised_in_stock'
  | 'margin_data_gap'
  | 'stale_telemetry';

export interface CrossInsight {
  type: CrossInsightType;
  title: string;
  detail: string;
  area: 'marketing' | 'catalogue' | 'measurement' | 'profitability';
  entityRefs: string[];
  evidenceRefs: string[];
  confidence: number;
  confidenceBasis: string;
  freshness: string;
  limitations: string;
  investigation: string;
  dedupKey: string;
}

const CONFIDENCE: Record<CrossInsightType, { value: number; basis: string }> = {
  spend_without_conversions: {
    value: 0.8,
    basis: 'Rule: measured spend above zero with zero attributed conversions on the same campaign. Association only; creative, audience and attribution windows are uncontrolled.',
  },
  advertised_out_of_stock: {
    value: 0.85,
    basis: 'Rule: a live campaign references a product whose catalogue state is out of stock or discontinued.',
  },
  unadvertised_in_stock: {
    value: 0.7,
    basis: 'Rule: in-stock inventory with no live campaign reference. An opportunity, not a problem; demand is unverified.',
  },
  margin_data_gap: {
    value: 0.9,
    basis: 'Rule: store revenue is measured but no product cost data exists, so margin is unavailable rather than estimated. Certainty applies to the gap, not to any margin figure.',
  },
  stale_telemetry: {
    value: 0.9,
    basis: 'Rule: the newest performance observation is older than the freshness window. Certainty applies to staleness, not to performance.',
  },
};

const STALE_AFTER_DAYS = 14;

function asEvidenceRefs(ids: string[]): string[] {
  return ids.filter((id) => typeof id === 'string' && id.length > 0).slice(0, 20);
}

export class CrossInsightService {
  /**
   * Runs every deterministic detector for a tenant. Silent when inputs are
   * missing: no data yields no insights, never a fabricated finding.
   */
  public detect(organizationId: string): CrossInsight[] {
    const join = businessJoinService.join(organizationId);
    const out: CrossInsight[] = [];

    for (const campaign of join.spendWithoutConversions) {
      out.push({
        type: 'spend_without_conversions',
        title: `“${campaign.name}” is spending without attributed conversions`,
        // Currency symbol deliberately omitted: advertising telemetry is
        // ingested in the connected account's currency, which is not always
        // the store currency. The number is exact; the symbol would not be.
        detail: `Measured spend ${campaign.spend.toFixed(2)} (ad-account currency) with 0 attributed conversions. Revenue attributed: ${campaign.revenue.toFixed(2)}.`,
        area: 'marketing',
        entityRefs: [`campaign:${campaign.id}`],
        evidenceRefs: asEvidenceRefs([`campaign:${campaign.id}`]),
        confidence: CONFIDENCE.spend_without_conversions.value,
        confidenceBasis: CONFIDENCE.spend_without_conversions.basis,
        freshness: 'Current observation window.',
        limitations: 'Attribution windows and view-through effects are not modelled; check the ad platform before pausing.',
        investigation: 'Compare landing-page conversion and checkout completion for the advertised products.',
        dedupKey: `insight:x:spend_without_conversions:${campaign.id}`,
      });
    }

    for (const entry of join.advertisedOutOfStock) {
      out.push({
        type: 'advertised_out_of_stock',
        title: `“${entry.product.title}” is advertised but not buyable`,
        detail: `Live campaigns (${entry.campaigns.join(', ') || 'unnamed'}) reference a product whose state is ${entry.product.availability} with ${entry.product.inventory} units on hand.`,
        area: 'catalogue',
        entityRefs: [`product:${entry.product.id}`],
        evidenceRefs: asEvidenceRefs([`product:${entry.product.id}`]),
        confidence: CONFIDENCE.advertised_out_of_stock.value,
        confidenceBasis: CONFIDENCE.advertised_out_of_stock.basis,
        freshness: 'Current catalogue and campaign state.',
        limitations: 'Inventory sync delays can briefly misstate stock; confirm in the store before pausing campaigns.',
        investigation: 'Restock the product or remove it from live campaign product sets.',
        dedupKey: `insight:x:advertised_out_of_stock:${entry.product.id}`,
      });
    }

    for (const product of join.unadvertisedInStock.slice(0, 3)) {
      out.push({
        type: 'unadvertised_in_stock',
        title: `“${product.title}” is in stock with no campaign behind it`,
        detail: `${product.inventory} units on hand, priced at ${product.price} ${product.currency}, with no live campaign reference.`,
        area: 'catalogue',
        entityRefs: [`product:${product.id}`],
        evidenceRefs: asEvidenceRefs([`product:${product.id}`]),
        confidence: CONFIDENCE.unadvertised_in_stock.value,
        confidenceBasis: CONFIDENCE.unadvertised_in_stock.basis,
        freshness: 'Current catalogue and campaign state.',
        limitations: 'No demand signal exists for this product; a campaign is a test, not a guarantee.',
        investigation: 'Consider a small-budget creative test if margin data supports it.',
        dedupKey: `insight:x:unadvertised_in_stock:${product.id}`,
      });
    }

    // Margin is never inferred from price. When store revenue is measured but
    // no cost basis exists anywhere, the honest finding is the gap itself.
    if ((join.orders?.revenue ?? 0) > 0 || join.telemetry.revenue > 0) {
      out.push({
        type: 'margin_data_gap',
        title: 'Margin cannot be assessed: no product cost data',
        detail: `Measured revenue exists (store ${(join.orders?.currency ? `${join.orders.currency} ` : '')}${(join.orders?.revenue ?? 0).toFixed(2)}, attributed telemetry ${join.telemetry.revenue.toFixed(2)}) but no cost basis was supplied, so contribution margin is unavailable rather than estimated.`,
        area: 'profitability',
        entityRefs: [],
        evidenceRefs: [],
        confidence: CONFIDENCE.margin_data_gap.value,
        confidenceBasis: CONFIDENCE.margin_data_gap.basis,
        freshness: 'Current revenue state.',
        limitations: 'This insight describes missing data, not business performance.',
        investigation: 'Record per-product costs (or connect a cost feed) to unlock margin defence.',
        dedupKey: 'insight:x:margin_data_gap:tenant',
      });
    }

    const latest = this.latestObservationAt(organizationId);
    if (latest) {
      const ageDays = (Date.now() - Date.parse(latest)) / 86400000;
      if (Number.isFinite(ageDays) && ageDays > STALE_AFTER_DAYS) {
        out.push({
          type: 'stale_telemetry',
          title: 'Performance telemetry is stale',
          detail: `The newest performance observation is from ${latest} (${Math.floor(ageDays)} days ago), older than the ${STALE_AFTER_DAYS}-day freshness window.`,
          area: 'measurement',
          entityRefs: [],
          evidenceRefs: [],
          confidence: CONFIDENCE.stale_telemetry.value,
          confidenceBasis: CONFIDENCE.stale_telemetry.basis,
          freshness: `Stale: newest observation ${latest}.`,
          limitations: 'Conclusions drawn from this telemetry may no longer describe the business.',
          investigation: 'Reconnect the ad platforms or confirm scheduled syncs are running.',
          dedupKey: 'insight:x:stale_telemetry:tenant',
        });
      }
    }

    return out;
  }

  private latestObservationAt(organizationId: string): string | null {
    try {
      const row = getDatabase()
        .prepare(
          `SELECT MAX(retrieved_at) AS latest FROM analytics_observations WHERE organization_id = ?`
        )
        .get(organizationId) as { latest: string | null };
      return row?.latest || null;
    } catch {
      return null;
    }
  }

  /**
   * Persists detected insights through merchant memory. Identical evidence
   * refreshes the existing row (deduplication); changed detail supersedes it
   * (change detection with preserved history). Returns counts, never throws
   * for an empty detection set.
   */
  public persist(
    organizationId: string,
    insights: CrossInsight[],
    actorUserId?: string
  ): { persisted: number; refreshed: number } {
    let persisted = 0;
    let refreshed = 0;
    for (const insight of insights) {
      const statement = [
        `Cross-functional insight (${insight.type}, ${insight.area}): ${insight.title}`,
        insight.detail,
        `Confidence ${(insight.confidence * 100).toFixed(0)}%: ${insight.confidenceBasis}`,
        `Freshness: ${insight.freshness}`,
        `Limitations: ${insight.limitations}`,
        `Suggested investigation: ${insight.investigation}`,
        'Deterministic detector output over verified records; interpretations stay labelled and re-measure before acting.',
      ].join('\n');
      const existing = merchantMemoryService
        .list(organizationId, { kinds: ['historical_observation'], limit: 500 })
        .find((m) => m.key === insight.dedupKey);
      const record = merchantMemoryService.remember({
        organizationId,
        kind: 'historical_observation',
        key: insight.dedupKey,
        statement,
        source: 'insight_engine',
        evidenceRefIds: insight.evidenceRefs,
        confidence: insight.confidence,
        createdBy: actorUserId || 'insight_engine',
      });
      if (existing && existing.id === record.id) refreshed += 1;
      else persisted += 1;
    }
    return { persisted, refreshed };
  }

  /** Latest active cross-functional insights for dashboard consumption. */
  public listActive(organizationId: string, limit = 5): Array<{ key: string; title: string; statement: string; confidence: number; updatedAt: string }> {
    return merchantMemoryService
      .list(organizationId, { kinds: ['historical_observation'], limit: 200 })
      .filter((m) => m.key.startsWith('insight:x:'))
      .slice(0, Math.min(Math.max(limit, 1), 20))
      .map((m) => ({
        key: m.key,
        title: m.statement.split('\n')[0] || m.key,
        statement: m.statement,
        confidence: m.confidence,
        updatedAt: m.updatedAt,
      }));
  }
}

export const crossInsightService = new CrossInsightService();
