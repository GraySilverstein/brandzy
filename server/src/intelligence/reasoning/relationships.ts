import type { EvidenceSignal, RelationshipFinding } from './types.js';
import type { DuplicateObservation } from './signals.js';
import { signalDirection, signalMoved } from './signals.js';

/**
 * Stage D — cross-functional relationship discovery.
 *
 * The engine does not know what "delivery complaints" or "stockouts" mean in
 * advance. It knows two things:
 *
 *  1. a small, declarative table of *structural couplings* — which business
 *     quantities describe steps of the same chain (clicks before orders,
 *     orders before fulfilment) and therefore should move together;
 *  2. how to notice a material movement that has no counterpart at all.
 *
 * From those two it produces observations, never conclusions: a divergence
 * says two coupled numbers parted ways, with the confounders that were not
 * controlled. No finding carries a cause.
 */

type ExpectedRelation = 'same_direction' | 'inverse';

interface Coupling {
  a: string;
  b: string;
  expected: ExpectedRelation;
  /** Relative difference below this is treated as agreement. */
  tolerance: number;
  why: string;
  confounders: string[];
}

/**
 * Structural couplings only — never a scenario list. Each entry is a claim
 * about what the two metrics measure, not about what the business should do.
 */
const COUPLINGS: Coupling[] = [
  {
    a: 'acquisition.impressions',
    b: 'acquisition.clicks',
    expected: 'same_direction',
    tolerance: 0.15,
    why: 'Clicks are drawn from impressions, so a large impression change without a click change means the click-through rate moved.',
    confounders: ['Impression source mix', 'creative refresh', 'placement changes'],
  },
  {
    a: 'acquisition.clicks',
    b: 'commerce.completed_orders',
    expected: 'same_direction',
    tolerance: 0.2,
    why: 'Ad clicks are an acquisition input to completed orders; a stable click volume with fewer orders points at something between the click and the checkout.',
    confounders: [
      'Attribution window differences between the ad platform and the store',
      'organic and returning traffic mixing into store orders',
      'seasonality',
    ],
  },
  {
    a: 'acquisition.conversions',
    b: 'commerce.completed_orders',
    expected: 'same_direction',
    tolerance: 0.25,
    why: 'Provider-attributed conversions and store orders measure the same purchase event through different attribution systems.',
    confounders: ['Provider attribution models', 'duplicate or delayed provider events', 'currency of reported revenue'],
  },
  {
    a: 'commerce.completed_orders',
    b: 'retention.distinct_customers',
    expected: 'same_direction',
    tolerance: 0.2,
    why: 'Order volume and active buyer count normally move together; orders rising while buyers fall means the same people are buying more often.',
    confounders: ['One-off bulk purchases', 'wholesale orders', 'promotions that concentrate demand'],
  },
  {
    a: 'commerce.average_order_value',
    b: 'commerce.completed_orders',
    expected: 'inverse',
    tolerance: 0.2,
    why: 'Discounting or bundle changes usually move average order value and order count in opposite directions.',
    confounders: ['Product mix shift', 'shipping thresholds', 'currency change'],
  },
  {
    a: 'commerce.completed_orders',
    b: 'fulfilment.unfulfilled_orders',
    expected: 'same_direction',
    tolerance: 0.3,
    why: 'Unfulfilled orders accumulate with order volume unless fulfilment capacity changes, so a widening gap is a fulfilment signal rather than a demand one.',
    confounders: ['Carrier delays', 'provider status sync lag', 'preorder or backorder policy'],
  },
  {
    a: 'retention.repeat_customer_share',
    b: 'retention.distinct_customers',
    expected: 'same_direction',
    tolerance: 0.25,
    why: 'Repeat share is measured against the active buyer base, so the two describe the same population from different angles.',
    confounders: ['Period length (a longer window mechanically raises repeat share)', 'customer identity coverage'],
  },
  {
    a: 'catalogue.stockout_share',
    b: 'commerce.completed_orders',
    expected: 'inverse',
    tolerance: 0.2,
    why: 'Products that cannot be bought should depress completed orders; the two moving together suggests demand is coming from what remains in stock.',
    confounders: ['No inventory history is stored, so the stockout figure is a snapshot', 'inventory sync lag'],
  },
  {
    a: 'commerce.refunded_orders',
    b: 'commerce.completed_orders',
    expected: 'same_direction',
    tolerance: 0.4,
    why: 'Refunds scale with completed orders; a rising refund count while orders fall points at product or delivery quality rather than volume.',
    confounders: ['Refund policy change', 'refund processing lag'],
  },
  {
    a: 'acquisition.roas',
    b: 'commerce.completed_orders',
    expected: 'same_direction',
    tolerance: 0.25,
    why: 'Reported ROAS is the ad platform’s own view of the same purchase demand the store records, so a widening gap is an attribution question before it is a performance question.',
    confounders: ['View-through attribution', 'reported revenue currency', 'store order timing'],
  },
];

/**
 * How far a signal moved, in a form that tolerances can use.
 *
 * A percentage is undefined against a zero base, but a move from 0 refunds to 6
 * is still a real move; it is scaled to a full-scale movement while the report
 * keeps stating the absolute change and the missing percentage base.
 */
function signalMagnitude(signal: EvidenceSignal): number {
  if (signal.deltaPercent !== null) return Math.min(Math.abs(signal.deltaPercent), 1);
  if (signal.previous === 0 && signal.current !== null && signal.current > 0) return 1;
  return 0;
}

function strengthFor(signal: EvidenceSignal): number {
  if (!signalMoved(signal)) return 0;
  const magnitude = signalMagnitude(signal);
  const sampleFactor = Math.min(signal.sampleSize / 30, 1);
  const freshnessFactor = signal.reliability === 'high' ? 1 : signal.reliability === 'medium' ? 0.8 : 0.5;
  return Number((magnitude * (0.5 + 0.5 * sampleFactor) * freshnessFactor).toFixed(3));
}

function byId(signals: EvidenceSignal[]): Map<string, EvidenceSignal> {
  return new Map(signals.map((s) => [s.id, s]));
}

export function pctChange(signal: EvidenceSignal): string {
  if (signal.deltaPercent === null) {
    if (signal.deltaAbsolute !== null) {
      return `${signal.deltaAbsolute >= 0 ? '+' : ''}${signal.deltaAbsolute.toFixed(2)} ${signal.unit} (no percentage base)`;
    }
    return 'no comparable previous value';
  }
  const sign = signal.deltaPercent >= 0 ? '+' : '';
  return `${sign}${(signal.deltaPercent * 100).toFixed(1)}%`;
}

export function describeSignal(signal: EvidenceSignal): string {
  const value =
    signal.current === null
      ? 'unavailable'
      : `${signal.current.toFixed(2)}${signal.currency ? ` ${signal.currency}` : ''} ${signal.unit}`;
  return `${signal.label} ${value} (${pctChange(signal)} vs previous period)`;
}

export interface RelationshipOptions {
  duplicateObservations?: DuplicateObservation[];
  /** Max cross-domain co-movements emitted, to keep the report readable. */
  maxFindings?: number;
}

export function discoverRelationships(
  signals: EvidenceSignal[],
  options: RelationshipOptions = {}
): RelationshipFinding[] {
  const index = byId(signals);
  const findings: RelationshipFinding[] = [];
  const paired = new Set<string>();

  for (const coupling of COUPLINGS) {
    const a = index.get(coupling.a);
    const b = index.get(coupling.b);
    if (!a || !b) continue;
    if (!a.available || !b.available) {
      // One side of a coupled pair is unmeasurable: say so instead of
      // inferring a movement from the half that exists.
      const present = a.available ? a : b.available ? b : null;
      if (present && present.material) {
        findings.push({
          id: `isolation:${present.id}`,
          kind: 'isolation',
          signalIds: [present.id],
          headline: `${present.label} moved but its counterpart cannot be measured`,
          detail: `${describeSignal(present)}, while the coupled measure (${a.available ? b.label : a.label}) is unavailable: ${
            (a.available ? b : a).unavailableReason ?? 'no data for this period'
          }. The movement is real; whether the two are connected is not established.`,
          directions: { [present.id]: signalDirection(present) },
          coupling: coupling.why,
          strength: strengthFor(present),
          confounders: [...coupling.confounders, 'Missing counterpart source'],
          limitations: [
            'This is an observed movement with an unmeasured counterpart, not evidence of a cause.',
          ],
        });
        paired.add(present.id);
      }
      continue;
    }
    // A divergence needs at least one side to have moved. A flat series on one
    // side and a real movement on the other is exactly the pattern worth
    // reporting ("clicks steady, orders down"), so requiring both to be
    // material would hide the most informative case.
    if (!signalMoved(a) && !signalMoved(b)) continue;

    const da = signalDirection(a);
    const db = signalDirection(b);
    if (da === 'unknown' || db === 'unknown') continue;
    const agree = da === db;
    const expectedAgreement = coupling.expected === 'same_direction' ? agree : !agree;
    const gap = Math.abs(signalMagnitude(a) - signalMagnitude(b));
    paired.add(a.id);
    paired.add(b.id);

    if (!expectedAgreement && gap >= coupling.tolerance) {
      findings.push({
        id: `divergence:${a.id}~${b.id}`,
        kind: 'divergence',
        signalIds: [a.id, b.id],
        headline: `${a.label} and ${b.label} moved in different directions`,
        detail: `${describeSignal(a)}; ${describeSignal(b)}. ${
          coupling.why
        } They normally move ${
          coupling.expected === 'same_direction' ? 'together' : 'in opposite directions'
        }, so this pair does not fit the usual pattern.`,
        directions: { [a.id]: da, [b.id]: db },
        coupling: coupling.why,
        strength: Math.min(
          1,
          Number((((signalMagnitude(a) + signalMagnitude(b)) / 2) * 0.5 + gap * 0.5).toFixed(3))
        ),
        confounders: coupling.confounders,
        limitations: [
          'Association only: two series moving differently does not identify which one caused the other, or that either did.',
        ],
      });
    } else if (agree && a.material && b.material && a.domain !== b.domain) {
      findings.push({
        id: `co_movement:${a.id}~${b.id}`,
        kind: 'co_movement',
        signalIds: [a.id, b.id],
        headline: `${a.label} and ${b.label} moved together`,
        detail: `${describeSignal(a)}; ${describeSignal(b)}. ${coupling.why}`,
        directions: { [a.id]: da, [b.id]: db },
        coupling: coupling.why,
        strength: Math.min(strengthFor(a), strengthFor(b)),
        confounders: coupling.confounders,
        limitations: ['Co-movement is an association within one period, not a causal chain.'],
      });
    }
  }

  // Material movements with nothing to cross-check them. This is how the
  // engine notices a change it has no rule for: it reports the movement and
  // the absence of a counterpart rather than staying silent.
  for (const signal of signals) {
    if (!signalMoved(signal) || paired.has(signal.id)) continue;
    if (signal.domain === 'measurement' || signal.domain === 'decisions') continue;
    findings.push({
      id: `isolation:${signal.id}`,
      kind: 'isolation',
      signalIds: [signal.id],
      headline: `${signal.label} moved ${pctChange(signal)} with no cross-check available`,
      detail: `${describeSignal(signal)}. No coupled measure with data exists for this period, so the movement is reported without an explanation.`,
      directions: { [signal.id]: signalDirection(signal) },
      coupling: 'No structural counterpart had data in both periods.',
      strength: strengthFor(signal),
      confounders: [
        'A single series cannot distinguish a real change from a tracking or provider change.',
        ...signal.limitations,
      ],
      limitations: ['Reported as an observation; no explanation is implied.'],
    });
  }

  // Same metric ingested twice: a genuine conflict only when the two paths
  // disagree, and never resolved by preferring one silently.
  for (const dup of options.duplicateObservations ?? []) {
    const larger = Math.max(Math.abs(dup.windowMetricValue), Math.abs(dup.connectorMetricValue));
    if (larger === 0) continue;
    const relative = Math.abs(dup.windowMetricValue - dup.connectorMetricValue) / larger;
    if (relative < 0.02) continue;
    findings.push({
      id: `source_conflict:${dup.metric}`,
      kind: 'source_conflict',
      signalIds: [],
      headline: `Two ingestion paths disagree about ${dup.metric}`,
      detail: `Metric '${dup.metric}' is reported as ${dup.windowMetricValue.toFixed(2)} through direct observations and ${dup.connectorMetricValue.toFixed(2)} through connector sync (${(relative * 100).toFixed(1)}% apart). Neither figure is preferred.`,
      directions: {},
      coupling: 'The same metric name reported through two ingestion paths.',
      strength: Math.min(1, relative),
      confounders: ['Different sync windows', 'double counting', 'currency of the connector account'],
      limitations: ['Totals are not summed; the discrepancy must be resolved at the source.'],
    });
  }

  // Currency and freshness problems are findings in their own right: they
  // change what the numbers above are allowed to mean.
  const currencyBlocked = signals.filter(
    (s) => !s.available && /currenc/i.test(s.unavailableReason ?? '')
  );
  if (currencyBlocked.length > 0) {
    findings.push({
      id: 'data_quality:currency',
      kind: 'data_quality',
      signalIds: currencyBlocked.map((s) => s.id),
      headline: 'Money figures are withheld: the period spans more than one currency',
      detail: currencyBlocked.map((s) => `${s.label}: ${s.unavailableReason}`).join(' '),
      directions: {},
      coupling: 'Currency is a required unit for any money total.',
      strength: 0.9,
      confounders: [],
      limitations: ['No FX conversion is applied: a converted figure would not be a verified store total.'],
    });
  }

  const stale = index.get('measurement.telemetry_freshness_days');
  if (stale?.available && stale.current !== null && stale.current > 14) {
    findings.push({
      id: 'data_quality:stale_telemetry',
      kind: 'data_quality',
      signalIds: [stale.id],
      headline: `Performance telemetry is ${Math.floor(stale.current)} days old`,
      detail: `The newest performance observation is ${Math.floor(stale.current)} days old. Movements computed from it may describe a period that has already ended.`,
      directions: { [stale.id]: 'unknown' },
      coupling: 'Freshness bounds what a comparison can support.',
      strength: 0.8,
      confounders: [],
      limitations: ['Staleness does not mean performance stopped; it means the data has not been refreshed.'],
    });
  }

  const thin = signals.filter(
    (s) => s.available && s.deltaPercent !== null && s.sampleSize > 0 && s.sampleSize < 5
  );
  if (thin.length > 0) {
    findings.push({
      id: 'data_quality:thin_sample',
      kind: 'data_quality',
      signalIds: thin.map((s) => s.id),
      headline: 'Some movements rest on very few observations',
      detail: thin.map((s) => `${s.label}: ${s.sampleSize} observation(s)`).join('; '),
      directions: {},
      coupling: 'Small samples cannot separate a real movement from noise.',
      strength: 0.7,
      confounders: [],
      limitations: ['Treat these movements as prompts to look, not as established trends.'],
    });
  }

  const limit = options.maxFindings ?? 12;
  return findings
    .sort((x, y) => y.strength - x.strength)
    .slice(0, limit);
}
