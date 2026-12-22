import crypto from 'node:crypto';
import type { DatabaseSync as Database } from 'node:sqlite';
import { situationReasoningService } from '../../src/intelligence/reasoning/situation.service.js';
import type { SituationInvestigation } from '../../src/intelligence/reasoning/types.js';

/**
 * Synthetic business laboratory.
 *
 * Scenarios are seeded as ordinary tenant records, then reasoned over through
 * the real pipeline. Nothing is stubbed: the same SQL, scoring and decision
 * code that serves a customer runs here, so a passing scenario is evidence
 * about the product rather than about a mock.
 *
 * The two comparison windows are fixed so a scenario's expected figures can be
 * computed by hand from its seed parameters — the test knows the answer
 * independently of the engine.
 */

export const CURRENT = { start: '2026-01-01', end: '2026-01-28', days: 28 };
export const PREVIOUS = { start: '2025-12-04', end: '2025-12-31', days: 28 };

export interface LabTenant {
  organizationId: string;
  userId: string;
  label: string;
}

export function createLabTenant(db: Database, label: string): LabTenant {
  const suffix = crypto.randomUUID().slice(0, 8);
  const organizationId = `org_lab_${suffix}`;
  const userId = `usr_lab_${suffix}`;
  db.prepare(
    `INSERT INTO organizations (id, name, slug, tier) VALUES (?, ?, ?, 'professional')`
  ).run(organizationId, `${label} Co`, `lab-${suffix}`);
  db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, 'x', ?)`
  ).run(userId, `lab_${suffix}@example.com`, `${label} Owner`);
  db.prepare(
    `INSERT INTO memberships (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'owner', 'active')`
  ).run(`mem_${suffix}`, organizationId, userId);
  return { organizationId, userId, label };
}

export interface OrderSeed {
  window: { start: string; end: string };
  count: number;
  price: number;
  currency?: string;
  cancelled?: number;
  refunded?: number;
  unfulfilled?: number;
  /** Every nth customer repeats within the window. 0 = everyone is unique. */
  repeatEvery?: number;
  /**
   * Distribute rows across this many buyers instead of one buyer per order.
   * Unlike `repeatEvery`, the total number of buyers is the value given, so a
   * large order count can still have a realistic customer base.
   */
  distinctCustomers?: number;
  /** Days from the window start for the first row (spreads rows inside it). */
  offsetDays?: number;
}

export function seedOrders(db: Database, organizationId: string, seed: OrderSeed): void {
  const currency = seed.currency ?? 'USD';
  const repeatEvery = seed.repeatEvery ?? 0;
  const insert = db.prepare(
    `INSERT INTO provider_orders (
       id, organization_id, provider, external_id, order_number, currency, total_price,
       financial_status, fulfillment_status, cancelled_at, customer_ref, line_items_json,
       provider_updated_at, received_at
     ) VALUES (?, ?, 'shopify', ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`
  );
  const offset = seed.offsetDays ?? 0;
  for (let i = 0; i < seed.count; i++) {
    const day = Math.min(offset + (i % 27), 27);
    const date = new Date(Date.parse(`${seed.window.start}T00:00:00Z`) + day * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const cancelled = i < (seed.cancelled ?? 0);
    const refunded = !cancelled && i < (seed.cancelled ?? 0) + (seed.refunded ?? 0);
    const unfulfilled = !cancelled && !refunded && i < (seed.cancelled ?? 0) + (seed.refunded ?? 0) + (seed.unfulfilled ?? 0);
    const buyerModulo = seed.distinctCustomers ?? (repeatEvery > 0 ? repeatEvery : 0);
    const customer = buyerModulo > 0 ? `cust_${i % buyerModulo}` : `cust_${i}`;
    insert.run(
      `po_${crypto.randomUUID()}`,
      organizationId,
      `ext_${crypto.randomUUID()}`,
      `#${i + 1}`,
      currency,
      seed.price,
      refunded ? 'refunded' : 'paid',
      unfulfilled ? 'unfulfilled' : 'fulfilled',
      cancelled ? `${date}T10:00:00Z` : null,
      customer,
      `${date}T10:00:00Z`,
      `${date}T10:05:00Z`
    );
  }
}

export interface TelemetrySeed {
  window: { start: string; end: string };
  spend?: number;
  impressions?: number;
  clicks?: number;
  conversions?: number;
  revenue?: number;
  source?: 'shopify' | 'instagram' | 'facebook' | 'google_ads';
  retrievedAt?: string;
}

export function seedTelemetry(db: Database, organizationId: string, seed: TelemetrySeed): void {
  const insert = db.prepare(
    `INSERT INTO analytics_observations (
       id, organization_id, source, metric_name, value, unit, time_window_start, time_window_end, retrieved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const retrievedAt = seed.retrievedAt ?? `${seed.window.end}T23:00:00Z`;
  const rows: Array<[string, number | undefined, string]> = [
    ['spend', seed.spend, 'currency'],
    ['impressions', seed.impressions, 'count'],
    ['clicks', seed.clicks, 'count'],
    ['conversions', seed.conversions, 'count'],
    ['revenue', seed.revenue, 'currency'],
  ];
  for (const [metric, value, unit] of rows) {
    if (value === undefined) continue;
    insert.run(
      `obs_${crypto.randomUUID()}`,
      organizationId,
      seed.source ?? 'google_ads',
      metric,
      value,
      unit,
      seed.window.start,
      seed.window.end,
      retrievedAt
    );
  }
}

export function seedProducts(
  db: Database,
  organizationId: string,
  seed: { inStock?: number; outOfStock?: number; discontinued?: number; price?: number; currency?: string; inventory?: number }
): void {
  const insert = db.prepare(
    `INSERT INTO products (id, organization_id, title, handle, price, currency, availability_status, inventory_quantity)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let index = 0;
  const push = (status: 'in_stock' | 'out_of_stock' | 'discontinued', count: number, inventory: number) => {
    for (let i = 0; i < count; i++) {
      index += 1;
      insert.run(
        `prd_${crypto.randomUUID()}`,
        organizationId,
        `Product ${index}`,
        `product-${index}-${crypto.randomUUID().slice(0, 6)}`,
        seed.price ?? 40,
        seed.currency ?? 'USD',
        status,
        inventory
      );
    }
  };
  push('in_stock', seed.inStock ?? 0, seed.inventory ?? 25);
  push('out_of_stock', seed.outOfStock ?? 0, 0);
  push('discontinued', seed.discontinued ?? 0, 0);
}

export interface InvestigationOverrides {
  question?: string;
  windowStart?: string;
  windowEnd?: string;
  windowDays?: number;
  persist?: boolean;
}

export async function investigate(
  organizationId: string,
  overrides: InvestigationOverrides = {}
): Promise<SituationInvestigation> {
  return situationReasoningService.investigate({
    organizationId,
    question: overrides.question,
    windowStart: overrides.windowStart ?? CURRENT.start,
    windowEnd: overrides.windowEnd ?? CURRENT.end,
    windowDays: overrides.windowDays ?? CURRENT.days,
    narrative: 'off',
    persist: overrides.persist ?? false,
  });
}

/** Every number the engine is allowed to state, for fabrication checks. */
export function evidenceNumbers(investigation: SituationInvestigation): Set<string> {
  const allowed = new Set<string>();
  for (const signal of investigation.signals) {
    for (const value of [signal.current, signal.previous, signal.deltaAbsolute]) {
      if (value === null || !Number.isFinite(value)) continue;
      allowed.add(Math.abs(value).toFixed(0));
      allowed.add(Math.abs(value).toFixed(1));
      allowed.add(Math.abs(value).toFixed(2));
    }
    if (signal.deltaPercent !== null) {
      allowed.add(Math.abs(signal.deltaPercent * 100).toFixed(0));
      allowed.add(Math.abs(signal.deltaPercent * 100).toFixed(1));
    }
  }
  return allowed;
}

const CAUSAL_PATTERNS = [
  /\bcaused?\b/i,
  /\bproves?\b/i,
  /\bbecause of\b/i,
  /\bdue to\b/i,
  /\bclearly shows\b/i,
  /\bdefinitely\b/i,
  /\bmust be the result\b/i,
];

/** Text that asserts causation is a failure no matter how plausible it sounds. */
export function causationPhrases(text: string): string[] {
  return CAUSAL_PATTERNS.filter((p) => p.test(text)).map((p) => p.source);
}

export function allProse(investigation: SituationInvestigation): string {
  return [
    investigation.narrative.summary,
    investigation.decision?.title ?? '',
    investigation.decision?.situation ?? '',
    investigation.decision?.whyItMatters ?? '',
    investigation.decision?.nextStep.action ?? '',
    ...investigation.hypotheses.map((h) => h.statement),
    ...investigation.findings.map((f) => `${f.headline} ${f.detail}`),
  ].join('\n');
}

export function signalValue(investigation: SituationInvestigation, id: string): number | null {
  return investigation.signals.find((s) => s.id === id)?.current ?? null;
}

export function signalById(investigation: SituationInvestigation, id: string) {
  return investigation.signals.find((s) => s.id === id);
}

/** Row-level totals computed straight from SQL, independently of the engine. */
export function sqlOrderTotals(
  db: Database,
  organizationId: string,
  window: { start: string; end: string }
): { completed: number; revenue: number } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS completed, COALESCE(SUM(total_price), 0) AS revenue
       FROM provider_orders
       WHERE organization_id = ?
         AND cancelled_at IS NULL
         AND COALESCE(financial_status, '') NOT IN ('refunded', 'partially_refunded', 'voided')
         AND date(COALESCE(provider_updated_at, received_at)) BETWEEN ? AND ?`
    )
    .get(organizationId, window.start, window.end) as { completed: number; revenue: number };
  return { completed: Number(row.completed) || 0, revenue: Number(row.revenue) || 0 };
}
