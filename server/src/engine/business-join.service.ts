import { getDatabase } from '../db/connection.js';

/**
 * Cross-functional business join.
 *
 * A read-only, tenant-scoped join across the three canonical record systems
 * Brandzy already owns: products (catalogue), campaigns (execution) and
 * analytics_observations (measured telemetry). No new store, no graph
 * database, no inferred relationships: every relationship below is a direct
 * consequence of stored keys (product_ids_json, campaign_id, metric sums).
 * Missing data yields an explicit unknown, never a fabricated link.
 */

export interface ProductGist {
  id: string;
  title: string;
  price: number;
  currency: string;
  inventory: number;
  availability: string;
}

export interface CampaignGist {
  id: string;
  name: string;
  status: string;
  productIds: string[];
  spend: number;
  revenue: number;
  conversions: number;
}

export interface OrderSummary {
  count: number;
  revenue: number;
  currency: string | null;
  averageOrderValue: number | null;
  /** Pseudonymous repeat rate: customers (one-way refs, never PII) with >1 non-cancelled order. */
  repeatCustomerRate: number | null;
  repeatCustomers: number;
  distinctCustomers: number;
}

export interface BusinessJoin {
  organizationId: string;
  productCount: number;
  campaignCount: number;
  observationCount: number;
  telemetry: { spend: number; revenue: number; conversions: number; impressions: number; clicks: number };
  /** Store orders (provider mirrors, non-cancelled). Null when no order rows exist. */
  orders: OrderSummary | null;
  unadvertisedInStock: ProductGist[];
  advertisedOutOfStock: Array<{ product: ProductGist; campaigns: string[] }>;
  spendWithoutConversions: CampaignGist[];
  hasData: boolean;
  unknowns: string[];
}

function parseIds(json: string | null): string[] {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export class BusinessJoinService {
  public join(organizationId: string): BusinessJoin {
    const db = getDatabase();
    const unknowns: string[] = [];

    let products: ProductGist[] = [];
    try {
      const rows = db
        .prepare(
          `SELECT id, title, price, currency, inventory_quantity, availability_status
           FROM products WHERE organization_id = ? ORDER BY title ASC LIMIT 200`
        )
        .all(organizationId) as any[];
      products = rows.map((r) => ({
        id: r.id,
        title: r.title,
        price: Number(r.price) || 0,
        currency: r.currency || 'USD',
        inventory: Number(r.inventory_quantity) || 0,
        availability: r.availability_status || 'in_stock',
      }));
    } catch {
      unknowns.push('product catalogue');
    }

    let campaignRows: any[] = [];
    try {
      campaignRows = db
        .prepare(
          `SELECT id, name, lifecycle_status, product_ids_json
           FROM campaigns WHERE organization_id = ? ORDER BY created_at DESC LIMIT 200`
        )
        .all(organizationId) as any[];
    } catch {
      unknowns.push('campaign history');
    }

    let telemetry = { spend: 0, revenue: 0, conversions: 0, impressions: 0, clicks: 0 };
    let observationCount = 0;
    try {
      const rows = db
        .prepare(
          `SELECT metric_name, SUM(value) AS total, COUNT(*) AS cnt
           FROM analytics_observations WHERE organization_id = ? GROUP BY metric_name`
        )
        .all(organizationId) as Array<{ metric_name: string; total: number; cnt: number }>;
      for (const r of rows) {
        observationCount += Number(r.cnt) || 0;
        if (r.metric_name === 'spend') telemetry.spend = Number(r.total) || 0;
        else if (r.metric_name === 'revenue') telemetry.revenue = Number(r.total) || 0;
        else if (r.metric_name === 'conversions') telemetry.conversions = Number(r.total) || 0;
        else if (r.metric_name === 'impressions') telemetry.impressions = Number(r.total) || 0;
        else if (r.metric_name === 'clicks') telemetry.clicks = Number(r.total) || 0;
      }
    } catch {
      unknowns.push('performance telemetry');
    }

    // Per-campaign attribution from observation rows that carry a campaign_id.
    const perCampaign = new Map<string, { spend: number; revenue: number; conversions: number }>();
    try {
      const rows = db
        .prepare(
          `SELECT campaign_id, metric_name, SUM(value) AS total
           FROM analytics_observations
           WHERE organization_id = ? AND campaign_id IS NOT NULL
           GROUP BY campaign_id, metric_name`
        )
        .all(organizationId) as Array<{ campaign_id: string; metric_name: string; total: number }>;
      for (const r of rows) {
        const cur = perCampaign.get(r.campaign_id) || { spend: 0, revenue: 0, conversions: 0 };
        if (r.metric_name === 'spend') cur.spend = Number(r.total) || 0;
        else if (r.metric_name === 'revenue') cur.revenue = Number(r.total) || 0;
        else if (r.metric_name === 'conversions') cur.conversions = Number(r.total) || 0;
        perCampaign.set(r.campaign_id, cur);
      }
    } catch {
      unknowns.push('campaign attribution');
    }

    // Store orders from the unified provider mirror (commerce + provider
    // orders). Cancelled rows are excluded from every figure. customer_ref is
    // a one-way provider hash, so repeat purchase rate is measurable without
    // ever reading customer PII. Missing entirely -> unknown, never zeroed.
    let orders: OrderSummary | null = null;
    try {
      const agg = db
        .prepare(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_price), 0) AS revenue
           FROM commerce_orders_all
           WHERE organization_id = ? AND cancelled_at IS NULL`
        )
        .get(organizationId) as { cnt: number; revenue: number };
      const count = Number(agg?.cnt) || 0;
      if (count > 0) {
        const cur = db
          .prepare(
            `SELECT currency AS currency, COUNT(*) AS cnt FROM commerce_orders_all
             WHERE organization_id = ? AND cancelled_at IS NULL
             GROUP BY currency ORDER BY cnt DESC LIMIT 1`
          )
          .get(organizationId) as { currency: string; cnt: number } | undefined;
        const repeat = db
          .prepare(
            `SELECT COUNT(*) AS customers, SUM(CASE WHEN cnt > 1 THEN 1 ELSE 0 END) AS repeats
             FROM (SELECT customer_ref, COUNT(*) AS cnt FROM commerce_orders_all
                   WHERE organization_id = ? AND cancelled_at IS NULL AND customer_ref IS NOT NULL
                   GROUP BY customer_ref)`
          )
          .get(organizationId) as { customers: number; repeats: number };
        const distinct = Number(repeat?.customers) || 0;
        const repeats = Number(repeat?.repeats) || 0;
        const revenue = Number(agg.revenue) || 0;
        orders = {
          count,
          revenue,
          currency: cur?.currency || null,
          averageOrderValue: count > 0 ? Number((revenue / count).toFixed(2)) : null,
          repeatCustomerRate:
            distinct > 0 ? Number((repeats / distinct).toFixed(4)) : null,
          repeatCustomers: repeats,
          distinctCustomers: distinct,
        };
      }
      // Zero rows leaves `orders` null: the store has no measured orders, which
      // is a gap in the data, not a read failure. `unknowns` stays reserved for
      // sources that could not be read at all (see the catch below).
    } catch {
      unknowns.push('store orders');
    }

    const campaigns: CampaignGist[] = campaignRows.map((c) => {
      const attr = perCampaign.get(c.id) || { spend: 0, revenue: 0, conversions: 0 };
      return {
        id: c.id,
        name: c.name,
        status: c.lifecycle_status,
        productIds: parseIds(c.product_ids_json),
        spend: attr.spend,
        revenue: attr.revenue,
        conversions: attr.conversions,
      };
    });

    const advertisedIds = new Set<string>();
    for (const c of campaigns) {
      if (c.status === 'cancelled' || c.status === 'rejected' || c.status === 'failed') continue;
      for (const pid of c.productIds) advertisedIds.add(pid);
    }

    const unadvertisedInStock = products.filter(
      (p) => !advertisedIds.has(p.id) && p.availability === 'in_stock' && p.inventory > 0
    );
    const advertisedOutOfStock = products
      .filter((p) => advertisedIds.has(p.id) && (p.availability !== 'in_stock' || p.inventory <= 0))
      .map((product) => ({
        product,
        campaigns: campaigns.filter((c) => c.productIds.includes(product.id)).map((c) => c.name),
      }));
    const spendWithoutConversions = campaigns.filter((c) => c.spend > 0 && c.conversions === 0);

    const hasData =
      products.length > 0 || campaigns.length > 0 || observationCount > 0 || (orders?.count ?? 0) > 0;

    return {
      organizationId,
      productCount: products.length,
      campaignCount: campaigns.length,
      observationCount,
      telemetry,
      orders,
      unadvertisedInStock: unadvertisedInStock.slice(0, 10),
      advertisedOutOfStock: advertisedOutOfStock.slice(0, 10),
      spendWithoutConversions: spendWithoutConversions.slice(0, 10),
      hasData,
      unknowns,
    };
  }
}

export const businessJoinService = new BusinessJoinService();
