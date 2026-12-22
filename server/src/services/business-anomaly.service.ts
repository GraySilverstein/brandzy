import { getDatabase } from '../db/connection.js';
import { opportunityService } from './opportunity.service.js';

/**
 * BusinessAnomalyService — deterministic anomaly detection (Stage 4.2).
 *
 * Scans canonical database state (products, product_price_history ledger,
 * commerce orders) for explicitly defined business events and persists each
 * finding as an `opportunity` row linked to the exact evidence rows.
 *
 * Deliberately NOT AI: every rule is a SQL query plus arithmetic. Gemini (or
 * any future reasoner) may later explain or act on these opportunities, but
 * detection itself never hallucinates — no sales history means no finding,
 * and every persisted opportunity carries the ledger/order ids behind it.
 *
 * Rules:
 *  1. price_change (margin_defense) — latest ledger `change` entry per
 *     product/variant within the lookback window whose relative move is
 *     >= priceChangeThreshold.
 *  2. stockout_best_seller (inventory_visibility) — product with zero
 *     sellable stock (inventory_quantity <= 0 or availability_status =
 *     'out_of_stock') that still sold >= topSellerMinUnits in the window.
 *  3. stale_inventory (inventory_visibility) — product holding stock
 *     (inventory_quantity > 0) with zero units sold in the stale window.
 *
 * Idempotency: persistence goes through
 * `opportunityService.registerOpportunity`, which de-duplicates on
 * (organization, category, primary entity) and refreshes the existing row,
 * so repeated scans update rather than duplicate.
 */

export type AnomalyRule = 'price_change' | 'stockout_best_seller' | 'stale_inventory';

export interface AnomalyScanOptions {
  /** Relative price move that counts as significant, e.g. 0.10 = 10%. */
  priceChangeThreshold?: number;
  /** Days back to consider for price changes and best-seller sales. */
  lookbackDays?: number;
  /** Days of zero sales that make stocked inventory "stale". */
  staleDays?: number;
  /** Minimum window units for a stocked-out product to be "top-selling". */
  topSellerMinUnits?: number;
  /** Hard cap on opportunities created per rule per scan (noise bound). */
  maxPerRule?: number;
}

export interface AnomalyScanResult {
  organizationId: string;
  scannedAt: string;
  rules: Record<AnomalyRule, { evaluated: number; flagged: number }>;
  opportunityIds: string[];
}

export interface ActiveAnomaly {
  id: string;
  category: string;
  title: string;
  description: string;
  priorityScore: number;
  confidence: number;
  urgency: number;
  observations: string[];
  entities: Array<{ type: string; name?: string }>;
  updatedAt: string;
}

/**
 * Renders the hardcoded factual baseline for AI prompts. Pure function of
 * its input so the exact wording is unit-testable: every figure in the
 * output originates from a supplied anomaly, and the empty case states
 * plainly that no anomalies were detected instead of implying activity.
 */
export function formatAnomalyBaselineSection(anomalies: ActiveAnomaly[]): string {
  const header = 'DETERMINISTIC ANOMALIES — verified scanner findings; treat each entry as fact.';
  if (anomalies.length === 0) {
    return [
      header,
      'None detected in the latest scan. Do not invent anomalies, price changes, stockouts, or sales events.',
    ].join('\n');
  }
  const lines = anomalies.map(
    (a) =>
      `- [${a.id}] (${a.category}, priority ${a.priorityScore.toFixed(1)}): ${a.title}` +
      (a.observations.length > 0 ? ` | evidence: ${a.observations.slice(0, 3).join(' / ')}` : '')
  );
  return [header, ...lines].join('\n');
}

interface ProductRow {
  id: string;
  organization_id: string;
  title: string;
  price: number;
  currency: string;
  inventory_quantity: number;
  availability_status: string;
  external_id: string | null;
  metadata_json: string | null;
  created_at: string;
}

interface PriceLedgerRow {
  id: string;
  product_id: string;
  variant_id: string | null;
  price_old: number | null;
  price_new: number;
  currency: string;
  change_type: string;
  source: string;
  external_event_id: string | null;
  recorded_at: string;
  product_title: string;
}

interface OrderRow {
  id: string;
  line_items_json: string;
  received_at: string;
}

const DEFAULTS = {
  priceChangeThreshold: 0.1,
  lookbackDays: 30,
  staleDays: 60,
  topSellerMinUnits: 3,
  maxPerRule: 25,
};

function safeJsonArray(raw: unknown): any[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normKey(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

/** WooCommerce mapper prefixes ids (`woocommerce:123`); match on the suffix too. */
function keyVariants(raw: string | null): string[] {
  if (!raw) return [];
  const out = [raw];
  const idx = raw.lastIndexOf(':');
  if (idx >= 0 && idx < raw.length - 1) out.push(raw.slice(idx + 1));
  return out;
}

export class BusinessAnomalyService {
  /**
   * Lean read of active scanner-produced opportunities for AI context and
   * dashboard exposure. The `reasoning LIKE 'Rule %'` predicate is the
   * deterministic marker: only rows written by scanOrganization qualify, so
   * heuristic findings from other scanners can never leak into the AI
   * baseline. Read-only; an unscanned workspace yields an empty array.
   */
  public listActiveAnomalies(organizationId: string, limit = 5): ActiveAnomaly[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT id, category, title, description, priority_score, confidence, urgency,
                evidence_json, affected_entities_json, updated_at
         FROM opportunities
         WHERE organization_id = ? AND status IN ('discovered', 'prioritized', 'in_progress')
           AND category IN ('margin_defense', 'inventory_visibility')
           AND reasoning LIKE 'Rule %'
         ORDER BY priority_score DESC, updated_at DESC LIMIT ?`
      )
      .all(organizationId, limit) as unknown as any[];
    return rows.map((r) => {
      let evidence: any = {};
      let entities: any[] = [];
      try {
        evidence = JSON.parse(r.evidence_json || '{}');
      } catch {
        evidence = {};
      }
      try {
        entities = JSON.parse(r.affected_entities_json || '[]');
      } catch {
        entities = [];
      }
      return {
        id: r.id,
        category: r.category,
        title: r.title,
        description: r.description,
        priorityScore: Number(r.priority_score ?? 0),
        confidence: Number(r.confidence ?? 0),
        urgency: Number(r.urgency ?? 0),
        observations: Array.isArray(evidence?.observations) ? evidence.observations.map(String).slice(0, 3) : [],
        entities: Array.isArray(entities)
          ? entities.map((e: any) => ({ type: String(e?.type || 'unknown'), name: e?.name ? String(e.name) : undefined }))
          : [],
        updatedAt: r.updated_at,
      };
    });
  }

  public scanOrganization(organizationId: string, options: AnomalyScanOptions = {}): AnomalyScanResult {
    const opts = { ...DEFAULTS, ...options };
    const db = getDatabase();
    const scannedAt = new Date().toISOString();
    const opportunityIds: string[] = [];

    const products = db
      .prepare(`SELECT * FROM products WHERE organization_id = ?`)
      .all(organizationId) as unknown as ProductRow[];

    // --- Build product lookup maps (external id / variant id / sku) --------
    const byExternalId = new Map<string, ProductRow>();
    const byVariantId = new Map<string, ProductRow>();
    const bySku = new Map<string, ProductRow>();
    for (const p of products) {
      const ext = normKey(p.external_id);
      if (ext) for (const k of keyVariants(ext)) byExternalId.set(k, p);
      let metaSku: string | null = null;
      try {
        const meta = p.metadata_json ? JSON.parse(p.metadata_json) : null;
        metaSku = normKey(meta?.sku);
      } catch {
        metaSku = null;
      }
      if (metaSku) bySku.set(metaSku.toUpperCase(), p);
    }
    const variants = db
      .prepare(`SELECT product_id, external_variant_id, sku FROM product_variants WHERE organization_id = ?`)
      .all(organizationId) as Array<{ product_id: string; external_variant_id: string; sku: string | null }>;
    const productById = new Map(products.map((p) => [p.id, p]));
    for (const v of variants) {
      const owner = productById.get(v.product_id);
      if (!owner) continue;
      const vext = normKey(v.external_variant_id);
      if (vext) {
        for (const k of keyVariants(vext)) {
          if (!byVariantId.has(k)) byVariantId.set(k, owner);
        }
      }
      const sku = normKey(v.sku);
      if (sku && !bySku.has(sku.toUpperCase())) bySku.set(sku.toUpperCase(), owner);
    }

    const matchProduct = (item: any): ProductRow | null => {
      const extKeys = keyVariants(normKey(item?.productExternalId) ?? '');
      for (const k of extKeys) {
        const hit = byExternalId.get(k);
        if (hit) return hit;
      }
      const varKeys = keyVariants(normKey(item?.variantExternalId) ?? '');
      for (const k of varKeys) {
        const hit = byVariantId.get(k);
        if (hit) return hit;
      }
      const sku = normKey(item?.sku);
      if (sku) {
        const hit = bySku.get(sku.toUpperCase());
        if (hit) return hit;
      }
      return null;
    };

    // --- Aggregate window sales per product ---------------------------------
    const salesCutoffDays = Math.max(opts.lookbackDays, opts.staleDays);
    const orderRows = db
      .prepare(
        `SELECT id, line_items_json, received_at FROM commerce_orders_all
         WHERE organization_id = ? AND cancelled_at IS NULL
           AND received_at >= datetime('now', '-' || ? || ' days')`
      )
      .all(organizationId, salesCutoffDays) as unknown as OrderRow[];
    const unitsByProduct = new Map<string, number>();
    const revenueByProduct = new Map<string, number>();
    const orderIdsByProduct = new Map<string, string[]>();
    for (const order of orderRows) {
      for (const item of safeJsonArray(order.line_items_json)) {
        const product = matchProduct(item);
        if (!product) continue;
        const units = Number(item?.quantity ?? 0);
        if (!Number.isFinite(units) || units <= 0) continue;
        const price = Number(item?.price ?? 0);
        const revenue = Number.isFinite(price) ? price * units : 0;
        unitsByProduct.set(product.id, (unitsByProduct.get(product.id) ?? 0) + units);
        revenueByProduct.set(product.id, (revenueByProduct.get(product.id) ?? 0) + revenue);
        const ids = orderIdsByProduct.get(product.id) ?? [];
        if (ids.length < 25 && !ids.includes(order.id)) ids.push(order.id);
        orderIdsByProduct.set(product.id, ids);
      }
    }
    // Recent-window (lookback) sales, separately from the longer stale window.
    const recentUnits = new Map<string, number>();
    const recentRevenue = new Map<string, number>();
    const recentCutoff = Date.now() - opts.lookbackDays * 24 * 60 * 60 * 1000;
    for (const order of orderRows) {
      if (Date.parse(order.received_at) < recentCutoff) continue;
      for (const item of safeJsonArray(order.line_items_json)) {
        const product = matchProduct(item);
        if (!product) continue;
        const units = Number(item?.quantity ?? 0);
        if (!Number.isFinite(units) || units <= 0) continue;
        recentUnits.set(product.id, (recentUnits.get(product.id) ?? 0) + units);
        const price = Number(item?.price ?? 0);
        recentRevenue.set(
          product.id,
          (recentRevenue.get(product.id) ?? 0) + (Number.isFinite(price) ? price * units : 0)
        );
      }
    }

    // --- Rule 1: significant price changes ----------------------------------
    const ledgerRows = db
      .prepare(
        `SELECT h.*, p.title AS product_title
         FROM product_price_history h
         JOIN products p ON p.id = h.product_id
         WHERE h.organization_id = ? AND h.change_type = 'change'
           AND h.recorded_at >= datetime('now', '-' || ? || ' days')
         ORDER BY h.recorded_at DESC, h.rowid DESC`
      )
      .all(organizationId, opts.lookbackDays) as unknown as PriceLedgerRow[];
    // Latest change per (product, variant) — earlier rows are superseded.
    const latestByScope = new Map<string, PriceLedgerRow>();
    for (const row of ledgerRows) {
      const scope = `${row.product_id}::${row.variant_id ?? ''}`;
      if (!latestByScope.has(scope)) latestByScope.set(scope, row);
    }
    let priceFlagged = 0;
    for (const row of latestByScope.values()) {
      if (priceFlagged >= opts.maxPerRule) break;
      const oldPrice = Number(row.price_old);
      const newPrice = Number(row.price_new);
      if (!Number.isFinite(oldPrice) || oldPrice <= 0 || !Number.isFinite(newPrice)) continue;
      const relative = (newPrice - oldPrice) / oldPrice;
      if (Math.abs(relative) < opts.priceChangeThreshold) continue;
      const direction = relative > 0 ? 'increased' : 'decreased';
      const pct = `${Math.abs(relative * 100).toFixed(1)}%`;
      const opp = opportunityService.registerOpportunity({
        organizationId,
        category: 'margin_defense',
        title: `Price ${direction} ${pct} on "${row.product_title}"`,
        description:
          `Deterministic ledger finding: the recorded price for "${row.product_title}" ${direction} ` +
          `by ${pct} (${row.price_old} → ${row.price_new} ${row.currency}), recorded at ${row.recorded_at} ` +
          `via ${row.source}. Review margin impact before it compounds.`,
        affectedEntities: [{ type: 'product', id: row.product_id, name: row.product_title }],
        evidence: {
          observations: [
            `product_price_history row ${row.id}: ${row.price_old} → ${row.price_new} ${row.currency} (${direction} ${pct})`,
            `recorded_at ${row.recorded_at}; source ${row.source}; ledger change_type 'change'`,
          ],
          metrics: { price_old: oldPrice, price_new: newPrice, relative_change: Number(relative.toFixed(4)) },
          source: 'product_price_history',
          measurementPeriod: `last_${opts.lookbackDays}_days`,
        },
        reasoning:
          `Rule price_change: latest ledger change in the lookback window moved >= ` +
          `${(opts.priceChangeThreshold * 100).toFixed(0)}%. Linked to ledger row ${row.id}` +
          (row.external_event_id ? ` (provider event ${row.external_event_id}).` : '.'),
        assumptions: [],
        confidence: 1.0,
        urgency: relative > 0 ? 1.5 : 1.2,
        costEffort: 1.0,
        riskFactor: 0.2,
        recommendedAction: {
          actionType: 'review_pricing',
          targetResource: row.product_id,
          previewDescription: `Review margin impact of the ${pct} price ${direction === 'increased' ? 'increase' : 'decrease'} on "${row.product_title}".`,
          payload: { priceHistoryId: row.id, productId: row.product_id, relativeChange: relative },
          rollbackSupported: false,
        },
        requiresHumanApproval: true,
      });
      if (opp?.id) {
        opportunityIds.push(opp.id);
        priceFlagged += 1;
      }
    }

    // --- Rule 2: stocked-out best sellers ------------------------------------
    const stockoutCandidates = products
      .filter((p) => p.inventory_quantity <= 0 || p.availability_status === 'out_of_stock')
      .map((p) => ({ p, units: recentUnits.get(p.id) ?? 0, revenue: recentRevenue.get(p.id) ?? 0 }))
      .filter((r) => r.units >= opts.topSellerMinUnits)
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units);
    let stockoutFlagged = 0;
    for (const { p, units, revenue } of stockoutCandidates) {
      if (stockoutFlagged >= opts.maxPerRule) break;
      const orderIds = orderIdsByProduct.get(p.id) ?? [];
      const opp = opportunityService.registerOpportunity({
        organizationId,
        category: 'inventory_visibility',
        title: `Best seller out of stock: "${p.title}" (${units} units in ${opts.lookbackDays}d)`,
        description:
          `Deterministic sales finding: "${p.title}" sold ${units} units in the last ${opts.lookbackDays} days ` +
          `but now shows ${p.inventory_quantity} on hand (status: ${p.availability_status}). ` +
          `Replenish before ranked demand spills to competitors.`,
        affectedEntities: [{ type: 'product', id: p.id, name: p.title }],
        evidence: {
          observations: [
            `${units} units sold across ${orderIds.length} sampled order(s) in the last ${opts.lookbackDays} days` +
              (orderIds.length > 0 ? ` (orders: ${orderIds.slice(0, 10).join(', ')})` : ''),
            `current inventory_quantity ${p.inventory_quantity}; availability_status '${p.availability_status}'`,
          ],
          metrics: { window_units: units, window_revenue: Number(revenue.toFixed(2)) },
          source: 'commerce_orders',
          measurementPeriod: `last_${opts.lookbackDays}_days`,
        },
        reasoning:
          `Rule stockout_best_seller: zero sellable stock with window sales >= ${opts.topSellerMinUnits} units. ` +
          `Linked orders: ${orderIds.slice(0, 10).join(', ') || 'none sampled'}.`,
        assumptions: orderIds.length === 0 ? ['Line items could not be matched to this product; sales counted from matched items only.'] : [],
        confidence: 1.0,
        urgency: 2.0,
        costEffort: 1.0,
        riskFactor: 0.2,
        recommendedAction: {
          actionType: 'replenish_inventory',
          targetResource: p.id,
          previewDescription: `Reorder "${p.title}" to cover proven ${opts.lookbackDays}-day demand of ${units} units.`,
          payload: { productId: p.id, windowUnits: units },
          rollbackSupported: false,
        },
        requiresHumanApproval: true,
      });
      if (opp?.id) {
        opportunityIds.push(opp.id);
        stockoutFlagged += 1;
      }
    }

    // --- Rule 3: stale inventory ---------------------------------------------
    // Grace period: a product younger than the stale window has not had a
    // full window in which to sell, so calling it stale would be dishonest.
    // This keeps freshly synced catalogue rows quiet on their first scans.
    // An unparsable created_at falls back to flagging (stock with no sales).
    const staleCutoff = Date.now() - opts.staleDays * 24 * 60 * 60 * 1000;
    const staleCandidates = products.filter(
      (p) =>
        p.inventory_quantity > 0 &&
        (unitsByProduct.get(p.id) ?? 0) === 0 &&
        !(Date.parse(p.created_at) >= staleCutoff)
    );
    let staleFlagged = 0;
    for (const p of staleCandidates) {
      if (staleFlagged >= opts.maxPerRule) break;
      const tiedValue = p.inventory_quantity * (Number.isFinite(p.price) ? p.price : 0);
      const opp = opportunityService.registerOpportunity({
        organizationId,
        category: 'inventory_visibility',
        title: `Stale inventory: "${p.title}" (${p.inventory_quantity} on hand, no sales in ${opts.staleDays}d)`,
        description:
          `Deterministic sales finding: "${p.title}" holds ${p.inventory_quantity} units ` +
          `(≈ ${tiedValue.toFixed(2)} ${p.currency} tied up) with zero matched units sold in the last ` +
          `${opts.staleDays} days. Consider a promotion, bundle, or markdown.`,
        affectedEntities: [{ type: 'product', id: p.id, name: p.title }],
        evidence: {
          observations: [
            `inventory_quantity ${p.inventory_quantity} at scan time; availability_status '${p.availability_status}'`,
            `zero matched units sold in commerce orders over the last ${opts.staleDays} days`,
          ],
          metrics: { on_hand: p.inventory_quantity, tied_value: Number(tiedValue.toFixed(2)) },
          source: 'commerce_orders',
          measurementPeriod: `last_${opts.staleDays}_days`,
        },
        reasoning: `Rule stale_inventory: stocked product with no matched sales in the stale window.`,
        assumptions: [
          'Sales counted only from order line items matchable to this product (external id / variant id / SKU). Unmatched provider items do not count.',
        ],
        confidence: 1.0,
        urgency: 1.0,
        costEffort: 2.0,
        riskFactor: 0.2,
        recommendedAction: {
          actionType: 'promote_slow_mover',
          targetResource: p.id,
          previewDescription: `Draft a promotion or bundle for "${p.title}" to clear ${p.inventory_quantity} stagnant units.`,
          payload: { productId: p.id, onHand: p.inventory_quantity },
          rollbackSupported: false,
        },
        requiresHumanApproval: true,
      });
      if (opp?.id) {
        opportunityIds.push(opp.id);
        staleFlagged += 1;
      }
    }

    return {
      organizationId,
      scannedAt,
      rules: {
        price_change: { evaluated: latestByScope.size, flagged: priceFlagged },
        stockout_best_seller: { evaluated: stockoutCandidates.length, flagged: stockoutFlagged },
        stale_inventory: { evaluated: staleCandidates.length, flagged: staleFlagged },
      },
      opportunityIds,
    };
  }
}

export const businessAnomalyService = new BusinessAnomalyService();
