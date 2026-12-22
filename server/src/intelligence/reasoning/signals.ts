import { getDatabase } from '../../db/connection.js';
import type {
  EvidenceCoverage,
  EvidenceDomain,
  EvidenceSignal,
  ObservationPeriod,
  Reliability,
  SignalProvenance,
} from './types.js';

/**
 * Stage B/C — evidence discovery and normalisation.
 *
 * Every number the reasoning engine uses enters through this module, as one
 * `EvidenceSignal` carrying its period, sample size, currency, provenance,
 * freshness and limitations. Three rules shape the implementation:
 *
 *  1. A source the tenant has not connected is reported as unavailable with a
 *     reason. It is never read as zero activity, and never inferred.
 *  2. Two periods are compared only when both cover the same number of days.
 *     Revenue with a mixed currency is not summed at all.
 *  3. Nothing here computes a business metric with a model. All arithmetic is
 *     SQL plus plain code, so every figure can be recomputed by hand from the
 *     derivation string attached to it.
 *
 * Point-in-time sources (catalogue state) cannot have a previous period: no
 * inventory history is stored, so their delta is honestly null with that
 * limitation recorded rather than reconstructed from today's state.
 */

const DAY_MS = 86_400_000;

/** A change smaller than this is treated as noise, not as a movement. */
const MATERIAL_DELTA = 0.05;
/** Below this many observations a movement is reported but not trusted. */
const MIN_SAMPLE = 5;

export interface SignalOptions {
  windowStart?: string;
  windowEnd?: string;
  windowDays?: number;
  /** Injectable clock for deterministic tests. */
  now?: Date;
}

export interface PeriodPair {
  current: ObservationPeriod;
  previous: ObservationPeriod;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function daysBetween(start: string, end: string): number {
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round((b - a) / DAY_MS) + 1;
}

function safeDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const ms = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

/**
 * Chooses the comparison window.
 *
 * Explicit dates win. Otherwise the window ends at the newest record the tenant
 * actually has (not "today", which would compare a quiet stale account against
 * a period it never reported) and spans `windowDays`. The previous period is
 * the equally long window immediately before it, so the two never overlap and
 * always describe the same amount of time.
 */
export function resolvePeriods(organizationId: string, options: SignalOptions = {}): PeriodPair {
  const db = getDatabase();
  const days = Math.min(Math.max(options.windowDays ?? 28, 7), 90);

  if (options.windowStart && options.windowEnd) {
    const current: ObservationPeriod = {
      start: options.windowStart,
      end: options.windowEnd,
      days: daysBetween(options.windowStart, options.windowEnd),
    };
    const prevEnd = new Date(Date.parse(`${current.start}T00:00:00Z`) - DAY_MS);
    const prevStart = addDays(prevEnd, -(current.days - 1));
    return {
      current,
      previous: { start: isoDate(prevStart), end: isoDate(prevEnd), days: current.days },
    };
  }

  let newest: Date | null = null;
  const consider = (value: string | null) => {
    const d = safeDate(value);
    if (d && (!newest || d > newest)) newest = d;
  };
  try {
    const row = db
      .prepare(
        `SELECT MAX(COALESCE(provider_updated_at, received_at)) AS latest FROM commerce_orders_all WHERE organization_id = ?`
      )
      .get(organizationId) as { latest: string | null } | undefined;
    consider(row?.latest ?? null);
  } catch {
    /* source unavailable: the other probes still define recency */
  }
  try {
    const row = db
      .prepare(`SELECT MAX(time_window_end) AS latest FROM analytics_observations WHERE organization_id = ?`)
      .get(organizationId) as { latest: string | null } | undefined;
    consider(row?.latest ?? null);
  } catch {
    /* ignore */
  }
  try {
    const row = db
      .prepare(`SELECT MAX(window_end) AS latest FROM metric_observations WHERE organization_id = ?`)
      .get(organizationId) as { latest: string | null } | undefined;
    consider(row?.latest ?? null);
  } catch {
    /* ignore */
  }

  const endDate = newest ?? options.now ?? new Date();
  const end = isoDate(endDate);
  const start = isoDate(addDays(endDate, -(days - 1)));
  const prevEnd = isoDate(addDays(endDate, -days));
  const prevStart = isoDate(addDays(endDate, -(days * 2 - 1)));
  return {
    current: { start, end, days },
    previous: { start: prevStart, end: prevEnd, days },
  };
}

interface OrderWindow {
  rows: number;
  completed: number;
  revenue: number;
  cancelled: number;
  refunded: number;
  unfulfilled: number;
  fulfilled: number;
  customers: number;
  repeatCustomers: number;
  currencies: string[];
  latest: string | null;
}

const REFUNDED_STATUSES = "('refunded', 'partially_refunded', 'voided')";
const FULFILLED_STATUSES = "('fulfilled', 'shipped', 'delivered', 'success')";

function emptyOrderWindow(): OrderWindow {
  return {
    rows: 0,
    completed: 0,
    revenue: 0,
    cancelled: 0,
    refunded: 0,
    unfulfilled: 0,
    fulfilled: 0,
    customers: 0,
    repeatCustomers: 0,
    currencies: [],
    latest: null,
  };
}

function readOrders(organizationId: string, period: ObservationPeriod): OrderWindow | null {
  const db = getDatabase();
  try {
    const agg = db
      .prepare(
        `SELECT
           COUNT(*) AS rows,
           SUM(CASE WHEN cancelled_at IS NULL AND COALESCE(financial_status, '') NOT IN ${REFUNDED_STATUSES} THEN 1 ELSE 0 END) AS completed,
           SUM(CASE WHEN cancelled_at IS NULL AND COALESCE(financial_status, '') NOT IN ${REFUNDED_STATUSES} THEN total_price ELSE 0 END) AS revenue,
           SUM(CASE WHEN cancelled_at IS NOT NULL THEN 1 ELSE 0 END) AS cancelled,
           SUM(CASE WHEN COALESCE(financial_status, '') IN ${REFUNDED_STATUSES} THEN 1 ELSE 0 END) AS refunded,
           SUM(CASE WHEN cancelled_at IS NULL AND COALESCE(fulfillment_status, '') NOT IN ${FULFILLED_STATUSES} THEN 1 ELSE 0 END) AS unfulfilled,
           SUM(CASE WHEN cancelled_at IS NULL AND COALESCE(fulfillment_status, '') IN ${FULFILLED_STATUSES} THEN 1 ELSE 0 END) AS fulfilled,
           MAX(COALESCE(provider_updated_at, received_at)) AS latest
         FROM commerce_orders_all
         WHERE organization_id = ?
           AND date(COALESCE(provider_updated_at, received_at)) BETWEEN ? AND ?`
      )
      .get(organizationId, period.start, period.end) as any;

    if (!agg || Number(agg.rows) === 0) return emptyOrderWindow();

    const customers = db
      .prepare(
        `SELECT customer_ref AS ref, COUNT(*) AS cnt
         FROM commerce_orders_all
         WHERE organization_id = ?
           AND cancelled_at IS NULL
           AND COALESCE(financial_status, '') NOT IN ${REFUNDED_STATUSES}
           AND customer_ref IS NOT NULL
           AND date(COALESCE(provider_updated_at, received_at)) BETWEEN ? AND ?
         GROUP BY customer_ref`
      )
      .all(organizationId, period.start, period.end) as Array<{ ref: string; cnt: number }>;

    const currencies = db
      .prepare(
        `SELECT DISTINCT currency FROM commerce_orders_all
         WHERE organization_id = ?
           AND date(COALESCE(provider_updated_at, received_at)) BETWEEN ? AND ?`
      )
      .all(organizationId, period.start, period.end) as Array<{ currency: string | null }>;

    return {
      rows: Number(agg.rows) || 0,
      completed: Number(agg.completed) || 0,
      revenue: Number(agg.revenue) || 0,
      cancelled: Number(agg.cancelled) || 0,
      refunded: Number(agg.refunded) || 0,
      unfulfilled: Number(agg.unfulfilled) || 0,
      fulfilled: Number(agg.fulfilled) || 0,
      customers: customers.length,
      repeatCustomers: customers.filter((c) => Number(c.cnt) > 1).length,
      currencies: Array.from(new Set(currencies.map((c) => c.currency).filter((c): c is string => Boolean(c)))),
      latest: agg.latest || null,
    };
  } catch {
    // The table itself is unreadable: distinct from "no orders".
    return null;
  }
}

interface TelemetryWindow {
  metrics: Record<string, number>;
  observations: number;
  latest: string | null;
  sources: number;
  /** Same metric ingested through connector accounts as well. */
  normalised: Record<string, number>;
}

function readTelemetry(organizationId: string, period: ObservationPeriod): TelemetryWindow | null {
  const db = getDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT metric_name AS metric, SUM(value) AS total, COUNT(*) AS cnt, MAX(retrieved_at) AS latest,
                COUNT(DISTINCT source) AS sources
         FROM analytics_observations
         WHERE organization_id = ? AND date(time_window_start) BETWEEN ? AND ?
         GROUP BY metric_name`
      )
      .all(organizationId, period.start, period.end) as Array<{
      metric: string;
      total: number;
      cnt: number;
      latest: string | null;
      sources: number;
    }>;

    const metrics: Record<string, number> = {};
    let observations = 0;
    let latest: string | null = null;
    let sources = 0;
    const normalisedTotals: Record<string, number> = {};
    for (const r of rows) {
      metrics[r.metric] = Number(r.total) || 0;
      observations += Number(r.cnt) || 0;
      sources = Math.max(sources, Number(r.sources) || 0);
      if (r.latest && (!latest || r.latest > latest)) latest = r.latest;
    }

    // Connector-normalised metrics live in a second table; union them so a
    // provider that reports through connectors is not silently invisible.
    const normalised = db
      .prepare(
        `SELECT metric, SUM(value) AS total, COUNT(*) AS cnt, MAX(observed_at) AS latest
         FROM metric_observations
         WHERE organization_id = ? AND date(window_start) BETWEEN ? AND ?
         GROUP BY metric`
      )
      .all(organizationId, period.start, period.end) as Array<{
      metric: string;
      total: number;
      cnt: number;
      latest: string | null;
    }>;
    // Tracked separately: an overlapping ingestion path is a data-quality
    // question, not something to add into the same total twice.
    for (const r of normalised) {
      normalisedTotals[r.metric] = Number(r.total) || 0;
      observations += Number(r.cnt) || 0;
      if (r.latest && (!latest || r.latest > latest)) latest = r.latest;
    }

    return { metrics, observations, latest, sources, normalised: normalisedTotals };
  } catch {
    return null;
  }
}

interface CatalogueState {
  products: number;
  outOfStock: number;
  discontinued: number;
  inventoryUnits: number;
  inStock: number;
  currencies: string[];
}

function readCatalogue(organizationId: string): CatalogueState | null {
  const db = getDatabase();
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS products,
                SUM(CASE WHEN availability_status = 'out_of_stock' OR inventory_quantity <= 0 THEN 1 ELSE 0 END) AS out_of_stock,
                SUM(CASE WHEN availability_status = 'discontinued' THEN 1 ELSE 0 END) AS discontinued,
                SUM(CASE WHEN availability_status = 'in_stock' AND inventory_quantity > 0 THEN 1 ELSE 0 END) AS in_stock,
                SUM(inventory_quantity) AS units
         FROM products WHERE organization_id = ?`
      )
      .get(organizationId) as any;
    const products = Number(row?.products) || 0;
    if (products === 0) {
      return { products: 0, outOfStock: 0, discontinued: 0, inventoryUnits: 0, inStock: 0, currencies: [] };
    }
    const currencies = db
      .prepare(`SELECT DISTINCT currency FROM products WHERE organization_id = ?`)
      .all(organizationId) as Array<{ currency: string | null }>;
    return {
      products,
      outOfStock: Number(row.out_of_stock) || 0,
      discontinued: Number(row.discontinued) || 0,
      inventoryUnits: Number(row.units) || 0,
      inStock: Number(row.in_stock) || 0,
      currencies: Array.from(
        new Set(currencies.map((c) => c.currency).filter((c): c is string => Boolean(c)))
      ),
    };
  } catch {
    return null;
  }
}

interface DecisionActivity {
  decisions: number;
  outcomes: number;
  pendingFollowUps: number;
}

function readDecisionActivity(organizationId: string, period: ObservationPeriod): DecisionActivity | null {
  const db = getDatabase();
  try {
    const decisions = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM merchant_memory
         WHERE organization_id = ? AND kind = 'historical_observation'
           AND memory_key LIKE 'decision:%' AND memory_key NOT LIKE '%:outcome'
           AND date(valid_from) BETWEEN ? AND ?`
      )
      .get(organizationId, period.start, period.end) as { cnt: number } | undefined;
    const outcomes = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM merchant_memory
         WHERE organization_id = ? AND kind = 'historical_observation'
           AND memory_key LIKE 'decision:%:outcome'
           AND date(valid_from) BETWEEN ? AND ?`
      )
      .get(organizationId, period.start, period.end) as { cnt: number } | undefined;
    const pending = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM merchant_memory m
         WHERE m.organization_id = ? AND m.kind = 'historical_observation'
           AND m.status = 'active'
           AND m.memory_key LIKE 'decision:%' AND m.memory_key NOT LIKE '%:outcome'
           AND NOT EXISTS (
             SELECT 1 FROM merchant_memory o
             WHERE o.organization_id = m.organization_id AND o.status = 'active'
               AND o.memory_key = m.memory_key || ':outcome'
           )`
      )
      .get(organizationId) as { cnt: number } | undefined;
    return {
      decisions: Number(decisions?.cnt) || 0,
      outcomes: Number(outcomes?.cnt) || 0,
      pendingFollowUps: Number(pending?.cnt) || 0,
    };
  } catch {
    return null;
  }
}

interface SignalInit {
  id: string;
  domain: EvidenceDomain;
  label: string;
  unit: EvidenceSignal['unit'];
  current: number | null;
  previous: number | null;
  sampleSize: number;
  currency?: string | null;
  epistemic?: EvidenceSignal['epistemic'];
  reliability?: Reliability;
  observedAt?: string | null;
  provenance: SignalProvenance;
  limitations?: string[];
  unavailableReason?: string | null;
}

function deltaPercent(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  // A percentage against a zero or negative base does not describe a change,
  // so it is withheld rather than turned into a misleading number.
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 10000) / 10000;
}

function buildSignal(init: SignalInit): EvidenceSignal {
  const unavailable = init.unavailableReason ?? null;
  const available = init.current !== null && unavailable === null;
  const dp = available ? deltaPercent(init.current, init.previous) : null;
  const da =
    init.current !== null && init.previous !== null
      ? Math.round((init.current - init.previous) * 10000) / 10000
      : null;
  const limitations = [...(init.limitations ?? [])];
  if (available && init.previous === 0 && init.current !== null && init.current !== 0) {
    limitations.push(
      'No activity in the previous period, so a percentage change is not defined; the absolute change is reported instead.'
    );
  }
  if (available && init.sampleSize > 0 && init.sampleSize < MIN_SAMPLE) {
    limitations.push(
      `Only ${init.sampleSize} observation(s) in this period: below the ${MIN_SAMPLE}-observation threshold, so the movement is reported but not trusted.`
    );
  }
  const material =
    available && dp !== null && Math.abs(dp) >= MATERIAL_DELTA && init.sampleSize >= MIN_SAMPLE;
  return {
    id: init.id,
    domain: init.domain,
    label: init.label,
    unit: init.unit,
    current: init.current,
    previous: init.previous,
    deltaPercent: dp,
    deltaAbsolute: da,
    sampleSize: init.sampleSize,
    currency: init.currency ?? null,
    epistemic: init.epistemic ?? 'provider_reported',
    reliability:
      init.reliability ?? (init.sampleSize >= MIN_SAMPLE ? 'high' : init.sampleSize > 0 ? 'medium' : 'unverified'),
    observedAt: init.observedAt ?? null,
    provenance: init.provenance,
    limitations,
    available,
    unavailableReason: available
      ? null
      : unavailable ??
        (init.current === null ? 'The source returned no value for this period.' : null),
    material,
  };
}

function unavailableSignal(
  id: string,
  domain: EvidenceDomain,
  label: string,
  unit: EvidenceSignal['unit'],
  reason: string,
  source: string
): EvidenceSignal {
  return buildSignal({
    id,
    domain,
    label,
    unit,
    current: null,
    previous: null,
    sampleSize: 0,
    epistemic: 'missing',
    reliability: 'unverified',
    provenance: { source, derivation: 'not queried: source unavailable', scope: 'window' },
    unavailableReason: reason,
  });
}

export interface DuplicateObservation {
  metric: string;
  windowMetricValue: number;
  connectorMetricValue: number;
}

export interface CollectedEvidence {
  signals: EvidenceSignal[];
  coverage: EvidenceCoverage;
  periods: PeriodPair;
  /** Same metric reported twice through different ingestion paths. */
  duplicateObservations: DuplicateObservation[];
}

/**
 * Collects the full cross-functional evidence panel for one tenant and one
 * comparison. Returns signals in a fixed order so downstream reasoning is
 * reproducible run to run.
 */
export function collectSignals(organizationId: string, options: SignalOptions = {}): CollectedEvidence {
  const periods = resolvePeriods(organizationId, options);
  const { current, previous } = periods;
  const signals: EvidenceSignal[] = [];
  const emptySources: string[] = [];
  const unreadableSources: string[] = [];

  const ordersCurrent = readOrders(organizationId, current);
  const ordersPrevious = readOrders(organizationId, previous);
  if (ordersCurrent === null || ordersPrevious === null) {
    unreadableSources.push('commerce_orders_all');
  } else if (ordersCurrent.rows === 0 && ordersPrevious.rows === 0) {
    emptySources.push('commerce_orders_all');
  }

  const ordersReadable = ordersCurrent !== null && ordersPrevious !== null;
  // Zero rows in both periods is a data gap, not a measured zero: the store
  // may simply not be connected. Only a period that has rows elsewhere makes a
  // zero row-count a real "no sales in this window".
  const ordersPresent = ordersReadable && ordersCurrent!.rows + ordersPrevious!.rows > 0;
  const ordersAvailable = ordersReadable && ordersPresent;
  const ordersGapReason = !ordersReadable
    ? 'Store order records could not be read.'
    : !ordersPresent
      ? 'No store orders are recorded for this business in either period. This is a data gap (store not connected, or nothing was recorded), not zero activity.'
      : null;

  const orderCurrency = !ordersAvailable
    ? null
    : ordersCurrent!.currencies.length === 1
      ? ordersCurrent!.currencies[0]
      : ordersPrevious!.currencies.length === 1
        ? ordersPrevious!.currencies[0]
        : null;

  const currentCurrency = ordersCurrent?.currencies ?? [];
  const previousCurrency = ordersPrevious?.currencies ?? [];
  const storeCurrencyConflict =
    ordersReadable &&
    (currentCurrency.length > 1 ||
      previousCurrency.length > 1 ||
      (currentCurrency.length === 1 &&
        previousCurrency.length === 1 &&
        currentCurrency[0] !== previousCurrency[0]));

  const mixedCurrencyReason =
    'Orders across the two compared periods are not in the same single currency, so totals are not combined or converted. Re-run with one currency or connect an FX-normalised feed.';

  const ordersScope = 'store orders (cancelled and refunded orders excluded from completed figures)';
  const orderDerivation =
    "commerce_orders_all aggregated by date(COALESCE(provider_updated_at, received_at)) in the stated window; cancelled_at IS NULL and financial_status NOT IN ('refunded','partially_refunded','voided') for completed/revenue.";

  signals.push(
    buildSignal({
      id: 'commerce.completed_orders',
      domain: 'commerce',
      label: 'Completed orders',
      unit: 'count',
      current: ordersAvailable ? ordersCurrent!.completed : null,
      previous: ordersAvailable ? ordersPrevious!.completed : null,
      sampleSize: ordersAvailable ? ordersCurrent!.completed + ordersPrevious!.completed : 0,
      epistemic: 'provider_reported',
      observedAt: ordersCurrent?.latest ?? null,
      provenance: { source: 'commerce_orders_all', derivation: orderDerivation, scope: 'window' },
      limitations: [ordersScope],
      unavailableReason: ordersGapReason,
    })
  );

  signals.push(
    buildSignal({
      id: 'commerce.net_revenue',
      domain: 'commerce',
      label: 'Net store revenue',
      unit: 'currency',
      current: ordersAvailable && !storeCurrencyConflict ? ordersCurrent!.revenue : null,
      previous: ordersAvailable && !storeCurrencyConflict ? ordersPrevious!.revenue : null,
      sampleSize: ordersAvailable ? ordersCurrent!.rows + ordersPrevious!.rows : 0,
      currency: orderCurrency,
      epistemic: 'provider_reported',
      observedAt: ordersCurrent?.latest ?? null,
      provenance: { source: 'commerce_orders_all', derivation: orderDerivation, scope: 'window' },
      limitations: [ordersScope],
      unavailableReason: ordersGapReason ?? (storeCurrencyConflict ? mixedCurrencyReason : null),
    })
  );

  const aovCurrent =
    ordersAvailable && ordersCurrent!.completed > 0
      ? Number((ordersCurrent!.revenue / ordersCurrent!.completed).toFixed(2))
      : null;
  const aovPrevious =
    ordersAvailable && ordersPrevious!.completed > 0
      ? Number((ordersPrevious!.revenue / ordersPrevious!.completed).toFixed(2))
      : null;
  signals.push(
    buildSignal({
      id: 'commerce.average_order_value',
      domain: 'commerce',
      label: 'Average order value',
      unit: 'currency',
      current: storeCurrencyConflict ? null : aovCurrent,
      previous: storeCurrencyConflict ? null : aovPrevious,
      sampleSize: ordersAvailable ? ordersCurrent!.completed + ordersPrevious!.completed : 0,
      currency: orderCurrency,
      epistemic: 'provider_reported',
      observedAt: ordersCurrent?.latest ?? null,
      provenance: {
        source: 'commerce_orders_all',
        derivation: 'net revenue / completed orders, per period (both computed in code from SQL sums)',
        scope: 'window',
      },
      limitations: ['A change in product mix moves AOV without any pricing decision.'],
      unavailableReason:
        ordersGapReason ??
        (storeCurrencyConflict
          ? mixedCurrencyReason
          : aovCurrent === null || aovPrevious === null
            ? 'No completed orders in one of the two periods, so no comparison exists.'
            : null),
    })
  );

  signals.push(
    buildSignal({
      id: 'commerce.cancelled_orders',
      domain: 'commerce',
      label: 'Cancelled orders',
      unit: 'count',
      current: ordersAvailable ? ordersCurrent!.cancelled : null,
      previous: ordersAvailable ? ordersPrevious!.cancelled : null,
      sampleSize: ordersAvailable ? ordersCurrent!.rows + ordersPrevious!.rows : 0,
      epistemic: 'provider_reported',
      observedAt: ordersCurrent?.latest ?? null,
      provenance: { source: 'commerce_orders_all', derivation: 'cancelled_at IS NOT NULL', scope: 'window' },
      unavailableReason: ordersGapReason,
    })
  );

  signals.push(
    buildSignal({
      id: 'commerce.refunded_orders',
      domain: 'commerce',
      label: 'Refunded or voided orders',
      unit: 'count',
      current: ordersAvailable ? ordersCurrent!.refunded : null,
      previous: ordersAvailable ? ordersPrevious!.refunded : null,
      sampleSize: ordersAvailable ? ordersCurrent!.rows + ordersPrevious!.rows : 0,
      epistemic: 'provider_reported',
      observedAt: ordersCurrent?.latest ?? null,
      provenance: {
        source: 'commerce_orders_all',
        derivation: `financial_status IN ${REFUNDED_STATUSES}`,
        scope: 'window',
      },
      unavailableReason: ordersGapReason,
    })
  );

  const unfulfilledCurrent = ordersAvailable ? ordersCurrent!.unfulfilled : null;
  const unfulfilledPrevious = ordersAvailable ? ordersPrevious!.unfulfilled : null;

  signals.push(
    buildSignal({
      id: 'fulfilment.unfulfilled_orders',
      domain: 'fulfilment',
      label: 'Orders not yet fulfilled',
      unit: 'count',
      current: unfulfilledCurrent,
      previous: unfulfilledPrevious,
      sampleSize: ordersAvailable ? ordersCurrent!.rows + ordersPrevious!.rows : 0,
      epistemic: 'provider_reported',
      observedAt: ordersCurrent?.latest ?? null,
      provenance: {
        source: 'commerce_orders_all',
        derivation: `cancelled_at IS NULL AND COALESCE(fulfillment_status,'') NOT IN ${FULFILLED_STATUSES}`,
        scope: 'window',
      },
      limitations: [
        'Fulfilment status is provider-reported and is a snapshot per order, so a stalled carrier shows up here as an unfulfilled order.',
      ],
    })
  );

  const unfulfilledShareCurrent =
    ordersAvailable && ordersCurrent!.completed > 0
      ? Number((ordersCurrent!.unfulfilled / ordersCurrent!.completed).toFixed(4))
      : null;
  const unfulfilledSharePrevious =
    ordersAvailable && ordersPrevious!.completed > 0
      ? Number((ordersPrevious!.unfulfilled / ordersPrevious!.completed).toFixed(4))
      : null;
  signals.push(
    buildSignal({
      id: 'fulfilment.unfulfilled_share',
      domain: 'fulfilment',
      label: 'Share of orders unfulfilled',
      unit: 'ratio',
      current: unfulfilledShareCurrent,
      previous: unfulfilledSharePrevious,
      sampleSize: ordersAvailable ? ordersCurrent!.completed + ordersPrevious!.completed : 0,
      provenance: {
        source: 'commerce_orders_all',
        derivation: 'unfulfilled non-cancelled orders / completed orders',
        scope: 'window',
      },
      limitations: [
        'Denominator is completed orders, not all orders: a rise can mean more completions rather than slower fulfilment.',
      ],
    })
  );

  // Orders without any customer reference cannot support a buyer count or a
  // repeat rate. Reporting "0 distinct customers" would read as "nobody bought",
  // which is not what the data says.
  const identityAvailable =
    ordersAvailable && (ordersCurrent!.customers > 0 || ordersPrevious!.customers > 0);
  const identityReason = !ordersAvailable
    ? ordersGapReason
    : !identityAvailable
      ? 'No customer identifier was recorded on these orders, so buyer counts and repeat share cannot be measured.'
      : null;

  signals.push(
    buildSignal({
      id: 'retention.distinct_customers',
      domain: 'retention',
      label: 'Distinct paying customers',
      unit: 'count',
      current: identityAvailable ? ordersCurrent!.customers : null,
      previous: identityAvailable ? ordersPrevious!.customers : null,
      sampleSize: identityAvailable ? ordersCurrent!.customers + ordersPrevious!.customers : 0,
      unavailableReason: identityReason,
      epistemic: 'provider_reported',
      provenance: {
        source: 'commerce_orders_all',
        derivation: 'COUNT(DISTINCT customer_ref) over completed orders; customer_ref is a one-way provider hash, never PII',
        scope: 'window',
      },
      limitations: [
        'Only customers who ordered in the period are counted, so this measures active buyers, not the whole customer base.',
      ],
    })
  );

  const repeatRateCurrent =
    identityAvailable && ordersCurrent!.customers > 0
      ? Number((ordersCurrent!.repeatCustomers / ordersCurrent!.customers).toFixed(4))
      : null;
  const repeatRatePrevious =
    identityAvailable && ordersPrevious!.customers > 0
      ? Number((ordersPrevious!.repeatCustomers / ordersPrevious!.customers).toFixed(4))
      : null;
  signals.push(
    buildSignal({
      id: 'retention.repeat_customer_share',
      domain: 'retention',
      label: 'Share of active customers who ordered more than once',
      unit: 'ratio',
      current: repeatRateCurrent,
      previous: repeatRatePrevious,
      unavailableReason:
        identityReason ??
        (repeatRateCurrent === null || repeatRatePrevious === null
          ? 'One period has no identified customers, so there is no repeat rate to compare.'
          : null),
      sampleSize: identityAvailable ? ordersCurrent!.customers + ordersPrevious!.customers : 0,
      provenance: {
        source: 'commerce_orders_all',
        derivation: 'customers with >=2 completed orders in the period / distinct customers in the period',
        scope: 'window',
      },
      limitations: [
        'Measured within the period only: a customer who repeats across periods is not counted, so treat the level as a floor and watch the direction.',
      ],
    })
  );

  const telemetryCurrent = readTelemetry(organizationId, current);
  const telemetryPrevious = readTelemetry(organizationId, previous);
  if (telemetryCurrent === null || telemetryPrevious === null) {
    unreadableSources.push('analytics_observations');
  } else if (telemetryCurrent.observations === 0 && telemetryPrevious.observations === 0) {
    emptySources.push('analytics_observations');
  }
  const telemetryAvailable = telemetryCurrent !== null && telemetryPrevious !== null;

  const metricCurrent = telemetryCurrent?.metrics ?? {};
  const metricPrevious = telemetryPrevious?.metrics ?? {};
  const telemetryDerivation =
    'analytics_observations SUM(value) grouped by metric_name over the stated window (union with metric_observations); advertising figures are in the connected ad-account currency.';
  const adCurrencyLimitation =
    'Advertising currency is the connected ad account currency and is not verified against the store currency.';

  const acquisitionSignals: Array<{
    id: string;
    metric: string;
    label: string;
    unit: EvidenceSignal['unit'];
    limitations?: string[];
  }> = [
    { id: 'acquisition.spend', metric: 'spend', label: 'Advertising spend', unit: 'currency', limitations: [adCurrencyLimitation] },
    { id: 'acquisition.impressions', metric: 'impressions', label: 'Impressions', unit: 'count' },
    { id: 'acquisition.clicks', metric: 'clicks', label: 'Clicks', unit: 'count' },
    { id: 'acquisition.conversions', metric: 'conversions', label: 'Attributed conversions', unit: 'count', limitations: ['Attribution windows are provider-defined and not normalised across channels.'] },
    { id: 'acquisition.attributed_revenue', metric: 'revenue', label: 'Attributed marketing revenue', unit: 'currency', limitations: [adCurrencyLimitation, 'Attributed marketing revenue, never total store sales.'] },
  ];

  for (const spec of acquisitionSignals) {
    const hasCurrent = Object.prototype.hasOwnProperty.call(metricCurrent, spec.metric);
    const hasPrevious = Object.prototype.hasOwnProperty.call(metricPrevious, spec.metric);
    signals.push(
      buildSignal({
        id: spec.id,
        domain: 'acquisition',
        label: spec.label,
        unit: spec.unit,
        current: hasCurrent ? metricCurrent[spec.metric] : null,
        previous: hasPrevious ? metricPrevious[spec.metric] : null,
        sampleSize: telemetryAvailable
          ? telemetryCurrent!.observations + telemetryPrevious!.observations
          : 0,
        currency: null,
        epistemic: 'provider_reported',
        observedAt: telemetryCurrent?.latest ?? null,
        provenance: { source: 'analytics_observations', derivation: telemetryDerivation, scope: 'window' },
        limitations: spec.limitations ?? [],
        unavailableReason: telemetryAvailable
          ? hasCurrent || hasPrevious
            ? null
            : `No ${spec.metric} observation was ingested for either period.`
          : 'Performance telemetry could not be read.',
      })
    );
  }

  // Derived marketing rates: computed in code from the raw sums above, with
  // availability inherited from both parents so a missing input never becomes
  // a confident zero.
  const derivedRate = (input: {
    id: string;
    label: string;
    numerator: { current: number | null; previous: number | null; id: string };
    denominator: { current: number | null; previous: number | null; id: string };
    scale: number;
    derivation: string;
    limitations: string[];
  }): EvidenceSignal => {
    const ok =
      input.numerator.current !== null &&
      input.numerator.previous !== null &&
      input.denominator.current !== null &&
      input.denominator.previous !== null &&
      input.denominator.current !== 0 &&
      input.denominator.previous !== 0;
    const current = ok ? Number(((input.numerator.current! / input.denominator.current!) * input.scale).toFixed(4)) : null;
    const previous = ok ? Number(((input.numerator.previous! / input.denominator.previous!) * input.scale).toFixed(4)) : null;
    return buildSignal({
      id: input.id,
      domain: 'acquisition',
      label: input.label,
      unit: 'ratio',
      current,
      previous,
      sampleSize: telemetryAvailable ? telemetryCurrent!.observations + telemetryPrevious!.observations : 0,
      provenance: { source: 'derived', derivation: input.derivation, scope: 'window' },
      limitations: input.limitations,
      unavailableReason: ok
        ? null
        : 'A required input is missing or zero for one of the periods, so the rate is reported as unavailable rather than zero.',
    });
  };

  signals.push(
    derivedRate({
      id: 'acquisition.click_through_rate',
      label: 'Click-through rate',
      numerator: { current: metricCurrent['clicks'] ?? null, previous: metricPrevious['clicks'] ?? null, id: 'acquisition.clicks' },
      denominator: { current: metricCurrent['impressions'] ?? null, previous: metricPrevious['impressions'] ?? null, id: 'acquisition.impressions' },
      scale: 1,
      derivation: 'clicks / impressions',
      limitations: ['Impressions are provider-counted; a change in impression source mix moves CTR with no creative change.'],
    })
  );
  signals.push(
    derivedRate({
      id: 'acquisition.conversion_rate',
      label: 'Attributed conversion rate per click',
      numerator: { current: metricCurrent['conversions'] ?? null, previous: metricPrevious['conversions'] ?? null, id: 'acquisition.conversions' },
      denominator: { current: metricCurrent['clicks'] ?? null, previous: metricPrevious['clicks'] ?? null, id: 'acquisition.clicks' },
      scale: 1,
      derivation: 'attributed conversions / clicks',
      limitations: ['Provider attribution only: in-platform conversion counts can exceed store orders for the same period.'],
    })
  );
  signals.push(
    derivedRate({
      id: 'acquisition.roas',
      label: 'Reported return on ad spend',
      numerator: { current: metricCurrent['revenue'] ?? null, previous: metricPrevious['revenue'] ?? null, id: 'acquisition.attributed_revenue' },
      denominator: { current: metricCurrent['spend'] ?? null, previous: metricPrevious['spend'] ?? null, id: 'acquisition.spend' },
      scale: 1,
      derivation: 'attributed revenue / spend (only when both exist and spend > 0)',
      limitations: ['Reported ROAS is not contribution: it ignores product cost, shipping and returns.'],
    })
  );
  signals.push(
    derivedRate({
      id: 'acquisition.cost_per_conversion',
      label: 'Cost per attributed conversion',
      numerator: { current: metricCurrent['spend'] ?? null, previous: metricPrevious['spend'] ?? null, id: 'acquisition.spend' },
      denominator: { current: metricCurrent['conversions'] ?? null, previous: metricPrevious['conversions'] ?? null, id: 'acquisition.conversions' },
      scale: 1,
      derivation: 'spend / attributed conversions',
      limitations: [adCurrencyLimitation],
    })
  );

  const catalogue = readCatalogue(organizationId);
  if (catalogue === null) {
    unreadableSources.push('products');
  } else if (catalogue.products === 0) {
    emptySources.push('products');
  }
  const cataloguePointInTime =
    'Catalogue state is a point-in-time snapshot: no inventory history is stored, so no previous-period value exists.';

  if (catalogue && catalogue.products > 0) {
    signals.push(
      buildSignal({
        id: 'catalogue.out_of_stock_products',
        domain: 'catalogue',
        label: 'Products out of stock',
        unit: 'count',
        current: catalogue.outOfStock,
        previous: null,
        sampleSize: catalogue.products,
        epistemic: 'provider_reported',
        provenance: {
          source: 'products',
          derivation: "availability_status = 'out_of_stock' OR inventory_quantity <= 0",
          scope: 'point_in_time',
        },
        limitations: [cataloguePointInTime, 'Inventory counts come from the last provider sync and can lag the storefront.'],
      })
    );
    signals.push(
      buildSignal({
        id: 'catalogue.inventory_units',
        domain: 'catalogue',
        label: 'Inventory units on hand',
        unit: 'count',
        current: catalogue.inventoryUnits,
        previous: null,
        sampleSize: catalogue.products,
        epistemic: 'provider_reported',
        provenance: { source: 'products', derivation: 'SUM(inventory_quantity)', scope: 'point_in_time' },
        limitations: [cataloguePointInTime],
      })
    );
    signals.push(
      buildSignal({
        id: 'catalogue.stockout_share',
        domain: 'catalogue',
        label: 'Share of catalogue out of stock',
        unit: 'ratio',
        current: Number((catalogue.outOfStock / catalogue.products).toFixed(4)),
        previous: null,
        sampleSize: catalogue.products,
        provenance: {
          source: 'products',
          derivation: 'out-of-stock products / all products',
          scope: 'point_in_time',
        },
        limitations: [cataloguePointInTime],
      })
    );
  } else {
    for (const [id, label] of [
      ['catalogue.out_of_stock_products', 'Products out of stock'],
      ['catalogue.inventory_units', 'Inventory units on hand'],
      ['catalogue.stockout_share', 'Share of catalogue out of stock'],
    ] as const) {
      signals.push(
        unavailableSignal(
          id,
          'catalogue',
          label,
          id === 'catalogue.stockout_share' ? 'ratio' : 'count',
          catalogue === null
            ? 'The product catalogue could not be read.'
            : 'No products are stored for this business, so catalogue state is unknown rather than empty.',
          'products'
        )
      );
    }
  }

  // Sources that exist in the schema but are not connected for this tenant.
  // These are stated, not silently omitted: the reasoning engine must know
  // which business functions it cannot see.
  signals.push(
    unavailableSignal(
      'feedback.customer_complaints',
      'feedback',
      'Customer complaints and reviews',
      'count',
      'No customer-feedback source is connected: reviews, support tickets and delivery complaints are not ingested, so post-purchase sentiment cannot be measured.',
      'reviews|support_tickets (not ingested)'
    )
  );
  signals.push(
    unavailableSignal(
      'engagement.email_engagement',
      'engagement',
      'Marketing email engagement',
      'ratio',
      'No marketing email or lifecycle messaging source is connected (the stored email events are transactional delivery receipts for account mail, not campaign engagement).',
      'email_events (transactional only)'
    )
  );
  signals.push(
    unavailableSignal(
      'profitability.contribution_margin',
      'profitability',
      'Contribution margin',
      'currency',
      'No product cost, shipping cost or returns cost source is ingested, so contribution margin cannot be computed. Price is available; cost is not, and margin is never estimated from price.',
      'product costs (not ingested)'
    )
  );

  const decisionActivity = readDecisionActivity(organizationId, current);
  if (decisionActivity === null) {
    unreadableSources.push('merchant_memory');
  }
  signals.push(
    buildSignal({
      id: 'decisions.recorded',
      domain: 'decisions',
      label: 'Business decisions recorded',
      unit: 'count',
      current: decisionActivity ? decisionActivity.decisions : null,
      previous: null,
      sampleSize: decisionActivity ? decisionActivity.decisions : 0,
      epistemic: 'user_claimed',
      provenance: {
        source: 'merchant_memory',
        derivation: "historical_observation rows keyed 'decision:*' whose valid_from falls in the window",
        scope: 'window',
      },
      limitations: ['Counts what the owner recorded in Brandzy; decisions taken elsewhere are invisible.'],
      unavailableReason: decisionActivity ? null : 'Decision memory could not be read.',
    })
  );
  signals.push(
    buildSignal({
      id: 'decisions.pending_follow_up',
      domain: 'decisions',
      label: 'Decisions awaiting a measured outcome',
      unit: 'count',
      current: decisionActivity ? decisionActivity.pendingFollowUps : null,
      previous: null,
      sampleSize: decisionActivity ? decisionActivity.decisions : 0,
      provenance: {
        source: 'merchant_memory',
        derivation: "active 'decision:*' rows with no matching ':outcome' row",
        scope: 'point_in_time',
      },
      limitations: ['A decision is not an executed action, and an execution is not a measured outcome.'],
      unavailableReason: decisionActivity ? null : 'Decision memory could not be read.',
    })
  );

  const latestTelemetry = telemetryCurrent?.latest ?? null;
  // Freshness is measured against the period the evidence is being used for.
  // An explicit historical window is judged by whether its data was current at
  // the time; a window derived from the data itself is judged against now, so a
  // feed that stopped syncing is still visible.
  const staleReferenceMs =
    options.windowStart && options.windowEnd
      ? Date.parse(`${current.end}T23:59:59Z`)
      : Date.now();
  const telemetryAgeDays = latestTelemetry
    ? Math.max(0, Math.floor((staleReferenceMs - Date.parse(latestTelemetry)) / DAY_MS))
    : null;
  signals.push(
    buildSignal({
      id: 'measurement.telemetry_freshness_days',
      domain: 'measurement',
      label: 'Age of the newest performance observation (days)',
      unit: 'count',
      current: telemetryAgeDays,
      previous: null,
      sampleSize: telemetryCurrent?.observations ?? 0,
      provenance: {
        source: 'analytics_observations',
        derivation: 'MAX(retrieved_at) relative to the end of the analysed window in days',
        scope: 'point_in_time',
      },
      limitations: [
        'A stale figure means no sync had landed for that window; it does not mean performance stopped.',
      ],
      unavailableReason: telemetryAvailable ? null : 'Performance telemetry could not be read.',
    })
  );

  signals.push(
    buildSignal({
      id: 'measurement.observation_count',
      domain: 'measurement',
      label: 'Performance observations ingested',
      unit: 'count',
      current: telemetryCurrent?.observations ?? null,
      previous: telemetryPrevious?.observations ?? null,
      sampleSize: (telemetryCurrent?.observations ?? 0) + (telemetryPrevious?.observations ?? 0),
      provenance: {
        source: 'analytics_observations',
        derivation: 'COUNT(*) of observation rows per period',
        scope: 'window',
      },
      limitations: ['Observation counts measure ingestion, not business activity.'],
      unavailableReason: telemetryAvailable ? null : 'Performance telemetry could not be read.',
    })
  );

  const domains: EvidenceDomain[] = [
    'commerce',
    'catalogue',
    'acquisition',
    'engagement',
    'retention',
    'fulfilment',
    'feedback',
    'profitability',
    'operations',
    'measurement',
    'decisions',
  ];
  const domainsAvailable = domains.filter((d) =>
    signals.some((s) => s.domain === d && s.available && s.current !== null)
  );
  const domainsUnavailable = domains
    .filter((d) => !domainsAvailable.includes(d))
    .map((d) => ({
      domain: d,
      reason:
        signals.find((s) => s.domain === d && !s.available)?.unavailableReason ??
        'No source for this business function is connected.',
    }));

  const duplicateObservations: DuplicateObservation[] = [];
  if (telemetryCurrent) {
    for (const [metric, value] of Object.entries(telemetryCurrent.normalised)) {
      if (Object.prototype.hasOwnProperty.call(telemetryCurrent.metrics, metric)) {
        duplicateObservations.push({
          metric,
          windowMetricValue: telemetryCurrent.metrics[metric],
          connectorMetricValue: value,
        });
      }
    }
  }

  return {
    signals,
    coverage: {
      domainsAvailable,
      domainsUnavailable,
      signalCount: signals.filter((s) => s.available).length,
      emptySources: Array.from(new Set(emptySources)),
      unreadableSources: Array.from(new Set(unreadableSources)),
    },
    periods,
    duplicateObservations,
  };
}

export const SIGNAL_THRESHOLDS = { materialDelta: MATERIAL_DELTA, minSample: MIN_SAMPLE };

/**
 * The direction a measure actually moved, including movements whose
 * percentage change is undefined because the previous period was zero.
 *
 * A percentage against a zero base is not a number, but "0 refunds → 6
 * refunds" is still a real movement and must not be silent: the absolute
 * change and the no-baseline limitation are both reported alongside it.
 */
export function signalDirection(signal: EvidenceSignal): 'up' | 'down' | 'flat' | 'unknown' {
  if (!signal.available) return 'unknown';
  if (signal.deltaPercent !== null) {
    if (signal.deltaPercent >= MATERIAL_DELTA) return 'up';
    if (signal.deltaPercent <= -MATERIAL_DELTA) return 'down';
    return 'flat';
  }
  if (signal.current === null || signal.previous === null) return 'unknown';
  if (signal.previous === 0 && signal.current > 0) return 'up';
  if (signal.current === 0 && signal.previous > 0) return 'down';
  if (signal.current === 0 && signal.previous === 0) return 'flat';
  return 'unknown';
}

/**
 * Whether the measure moved by enough to justify generating a hypothesis.
 * A movement off a zero base qualifies when there are enough observations for
 * the change to mean anything; noise below the sample threshold does not.
 */
export function signalMoved(signal: EvidenceSignal): boolean {
  if (!signal.available) return false;
  if (signal.material) return true;
  if (signal.deltaPercent !== null) return false;
  if (signal.sampleSize < MIN_SAMPLE) return false;
  const direction = signalDirection(signal);
  return direction === 'up' || direction === 'down';
}
