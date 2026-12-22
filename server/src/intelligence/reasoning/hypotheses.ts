import type {
  ConfidenceLevel,
  EvidenceSignal,
  Hypothesis,
  HypothesisEvidence,
  RelationshipFinding,
} from './types.js';
import { describeSignal } from './relationships.js';
import { signalDirection, signalMoved } from './signals.js';

/**
 * Stage E — hypothesis generation and evaluation.
 *
 * An archetype is a *shape of explanation*, not a scenario. "Acquisition
 * improved but conversion did not" is a shape; "the Instagram campaign in
 * Pune stopped working" is a scenario. Shapes generalise to businesses the
 * developers never saw, which is the point.
 *
 * A hypothesis is generated only when one of its trigger measures actually
 * moved, so a quiet business produces no hypotheses. Every generated
 * hypothesis records what supports it, what contradicts it, what could not be
 * measured at all, and what would distinguish it from its alternatives. The
 * confidence is a deterministic function of those weights — never a model's
 * self-assessment.
 */

type Direction = 'up' | 'down' | 'flat';

type Expectation =
  | {
      kind: 'change';
      signalId: string;
      direction: Direction;
      weight: number;
      role: string;
      /**
       * Movement in either direction satisfies this expectation. Some
       * patterns (post-purchase breakage, for one) show up as strain that
       * grows with volume, so a fixed direction would miss half the cases
       * and mark a growing problem as evidence against itself.
       */
      either?: boolean;
    }
  | { kind: 'level'; signalId: string; atLeast?: number; atMost?: number; weight: number; role: string };

interface Archetype {
  id: Hypothesis['archetype'];
  /** The explanation in plain language; `{signals}` is filled from evidence. */
  statement: string;
  /** At least one of these must have moved for the hypothesis to be raised. */
  triggers: string[];
  expected: Expectation[];
  /** Roles that must be measured for the explanation to be assessable. */
  requiredRoles: string[];
  alternatives: string[];
  falsifiers: string[];
  /**
   * Confounds that make this explanation the wrong reading of the evidence.
   * A guard returns a reason to withhold commitment, or null. It is a check on
   * the shape of the data, not a scenario switch.
   */
  guards?: Array<(index: Map<string, EvidenceSignal>) => string | null>;
}

const MOVE = 0.05;

const ARCHETYPES: Archetype[] = [
  {
    id: 'acquisition_to_conversion_break',
    statement:
      'Acquisition is still bringing people in, but fewer of them complete a purchase, so the break is between the click and the checkout rather than in demand generation.',
    triggers: ['commerce.completed_orders', 'acquisition.conversion_rate', 'acquisition.clicks'],
    expected: [
      { kind: 'change', signalId: 'acquisition.spend', direction: 'up', weight: 2, role: 'investment' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'flat', weight: 1.5, role: 'traffic' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'up', weight: 1, role: 'traffic' },
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'down', weight: 3, role: 'outcome' },
      { kind: 'change', signalId: 'acquisition.conversion_rate', direction: 'down', weight: 2, role: 'step' },
    ],
    requiredRoles: ['traffic', 'outcome'],
    alternatives: [
      'Landing page, pricing or shipping-threshold change between the click and checkout',
      'A tracking or consent change that stops purchases from being recorded',
      'Stockouts on the advertised products (checked separately as supply constraint)',
      'Seasonal demand falling faster than the ad spend was adjusted',
    ],
    falsifiers: [
      'Store orders recovering while clicks are unchanged would point at a temporary measurement gap',
      'Conversion rate holding steady while orders fall would move suspicion to order capture or payment',
    ],
  },
  {
    id: 'post_purchase_fulfilment_break',
    statement:
      'The purchase happens but the order does not complete cleanly: cancellations, refunds or unfulfilled orders are rising while completed orders fall, which places the problem after checkout.',
    triggers: ['fulfilment.unfulfilled_share', 'commerce.cancelled_orders', 'commerce.refunded_orders'],
    expected: [
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'down', weight: 2, role: 'outcome', either: true },
      { kind: 'change', signalId: 'fulfilment.unfulfilled_share', direction: 'up', weight: 3, role: 'fulfilment' },
      { kind: 'change', signalId: 'commerce.cancelled_orders', direction: 'up', weight: 2, role: 'fulfilment' },
      { kind: 'change', signalId: 'commerce.refunded_orders', direction: 'up', weight: 2, role: 'quality' },
      { kind: 'change', signalId: 'retention.repeat_customer_share', direction: 'down', weight: 1, role: 'loyalty' },
    ],
    requiredRoles: ['outcome', 'fulfilment'],
    alternatives: [
      'Carrier or warehouse capacity problem rather than a product problem',
      'A provider status-sync delay making orders look unfulfilled',
      'Payment failures or fraud rules cancelling orders after checkout',
      'A deliberate policy change (preorder, longer lead time) that the data cannot distinguish',
    ],
    falsifiers: [
      'Unfulfilled share returning to its previous level while orders stay down would remove the fulfilment explanation',
      'Cancellations concentrated in one payment method would point at checkout rather than delivery',
      'Measured complaint or delivery-ticket volume would separate a delivery problem from a product one',
    ],
  },
  {
    id: 'supply_constraint',
    statement:
      'Part of the catalogue cannot be bought right now, and the sales movement is consistent with demand meeting missing stock rather than with weaker interest.',
    triggers: ['catalogue.stockout_share', 'catalogue.out_of_stock_products'],
    expected: [
      { kind: 'level', signalId: 'catalogue.stockout_share', atLeast: 0.1, weight: 3, role: 'supply' },
      { kind: 'level', signalId: 'catalogue.out_of_stock_products', atLeast: 1, weight: 2, role: 'supply' },
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'down', weight: 2, role: 'outcome' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'up', weight: 1, role: 'demand' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'flat', weight: 1, role: 'demand' },
    ],
    requiredRoles: ['supply', 'outcome'],
    alternatives: [
      'Demand genuinely falling at the same time as a stock gap',
      'Inventory counts lagging the storefront, so the stockout figure overstates the problem',
      'A catalogue-wide merchandising change rather than a supply failure',
    ],
    falsifiers: [
      'Stock returning without orders recovering would weaken the supply explanation',
      'Ad-driven traffic concentrated on products that are in stock would point away from supply',
    ],
  },
  {
    id: 'retention_decay',
    statement:
      'The active buyer base is shrinking or buying less often while acquisition keeps working, so the business is replacing customers rather than keeping them.',
    triggers: ['retention.distinct_customers', 'retention.repeat_customer_share'],
    expected: [
      { kind: 'change', signalId: 'retention.distinct_customers', direction: 'down', weight: 3, role: 'retention' },
      { kind: 'change', signalId: 'retention.repeat_customer_share', direction: 'down', weight: 3, role: 'retention' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'up', weight: 1.5, role: 'acquisition' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'flat', weight: 1, role: 'acquisition' },
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'up', weight: 1, role: 'outcome' },
    ],
    requiredRoles: ['retention'],
    alternatives: [
      'A period-length or identity-coverage artefact in repeat measurement',
      'A deliberate shift to one-off promotional buyers',
      'Product or delivery quality problems driving customers away (checked separately)',
    ],
    falsifiers: [
      'Repeat share recovering in the next equal-length period would suggest a timing artefact',
      'Identical customer counts with more frequent orders would point at frequency, not churn',
    ],
    guards: [
      (index) => {
        // A customer whose order was cancelled did not fail to come back. When
        // cancellations account for most of the period, a fall in completed
        // orders is a fulfilment outcome being read as a retention one.
        const cancelled = index.get('commerce.cancelled_orders');
        const completed = index.get('commerce.completed_orders');
        if (!cancelled?.available) return null;
        const total = (cancelled.current ?? 0) + (completed?.current ?? 0);
        if (total <= 0) return null;
        return (cancelled.current ?? 0) / total >= 0.5
          ? 'Most orders were cancelled rather than not repeated, so the fall in completed orders is a cancellation effect, not evidence that buyers stopped returning.'
          : null;
      },
    ],
  },
  {
    id: 'engagement_to_retention_break',
    statement:
      'Marketing engagement and repeat purchasing usually move together; if engagement is healthy while repeat purchase falls, the break is in what happens between message and second order.',
    triggers: ['retention.repeat_customer_share'],
    expected: [
      { kind: 'change', signalId: 'retention.repeat_customer_share', direction: 'down', weight: 3, role: 'retention' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'up', weight: 1, role: 'engagement' },
      { kind: 'change', signalId: 'acquisition.clicks', direction: 'flat', weight: 1, role: 'engagement' },
    ],
    requiredRoles: ['retention', 'engagement'],
    alternatives: [
      'Lifecycle messaging reaching the wrong segment',
      'Offers that attract one-time buyers only',
      'Post-purchase experience (delivery, support) reducing willingness to return',
    ],
    falsifiers: [
      'Measured lifecycle engagement alongside repeat purchase would separate messaging from experience',
      'Repeat rate recovering alongside the same engagement level would remove the explanation',
    ],
  },
  {
    id: 'measurement_discrepancy',
    statement:
      'Two systems that both claim to measure this business disagree: the advertising platform and the store are reporting different directions for the same demand.',
    triggers: ['acquisition.attributed_revenue', 'commerce.net_revenue'],
    expected: [
      { kind: 'change', signalId: 'commerce.net_revenue', direction: 'down', weight: 2, role: 'store' },
      { kind: 'change', signalId: 'acquisition.attributed_revenue', direction: 'up', weight: 2, role: 'platform' },
      { kind: 'change', signalId: 'acquisition.conversions', direction: 'up', weight: 1.5, role: 'platform' },
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'down', weight: 2, role: 'store' },
    ],
    requiredRoles: ['store', 'platform'],
    alternatives: [
      'Genuine divergence between attributed and store-recorded demand',
      'Attribution window or model change on the ad platform',
      'A tracking break on the store that suppresses recorded orders',
      'Different period boundaries between the two systems',
    ],
    falsifiers: [
      'Aligned date ranges and currency producing the same direction would remove the discrepancy',
      'A tracking deployment in the window would explain the store side without any business change',
    ],
  },
  {
    id: 'attribution_inflation',
    statement:
      'Reported advertising return is improving while the store records fewer purchases, which is a sign the reported figure and the business outcome have separated.',
    triggers: ['acquisition.roas'],
    expected: [
      { kind: 'change', signalId: 'acquisition.roas', direction: 'up', weight: 3, role: 'reported' },
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'down', weight: 2, role: 'outcome' },
      { kind: 'change', signalId: 'acquisition.attributed_revenue', direction: 'up', weight: 2, role: 'reported' },
    ],
    requiredRoles: ['reported', 'outcome'],
    alternatives: [
      'View-through or click-window attribution change inflating reported revenue',
      'Currency mismatch between the ad account and the store',
      'Store-side tracking loss rather than a real sales decline',
    ],
    falsifiers: [
      'Store orders holding steady would remove the separation between reported and actual',
      'A documented attribution-model change would explain the reported rise without a business improvement',
    ],
  },
  {
    id: 'discount_driven_volume',
    statement:
      'Order volume rose while average order value fell, which is the signature of buying volume with discounts or mix rather than of healthier demand.',
    triggers: ['commerce.average_order_value'],
    expected: [
      { kind: 'change', signalId: 'commerce.average_order_value', direction: 'down', weight: 3, role: 'price' },
      { kind: 'change', signalId: 'commerce.completed_orders', direction: 'up', weight: 2, role: 'volume' },
      { kind: 'change', signalId: 'commerce.net_revenue', direction: 'down', weight: 1, role: 'revenue' },
      { kind: 'change', signalId: 'commerce.net_revenue', direction: 'flat', weight: 1, role: 'revenue' },
    ],
    requiredRoles: ['price', 'volume'],
    alternatives: [
      'Product mix shifting toward cheaper items without any discounting',
      'A bundle or shipping-threshold change',
      'Currency or tax-inclusive pricing change',
    ],
    falsifiers: [
      'Average order value recovering while volume holds would suggest the drop was promotional and temporary',
      'Unit cost data would show whether the extra volume still contributed margin',
    ],
  },
  {
    id: 'margin_compression',
    statement:
      'Revenue is growing, but whether that growth is profitable cannot be established from the data currently ingested.',
    triggers: ['commerce.net_revenue', 'commerce.average_order_value'],
    expected: [
      { kind: 'change', signalId: 'commerce.net_revenue', direction: 'up', weight: 2, role: 'revenue' },
      { kind: 'change', signalId: 'acquisition.spend', direction: 'up', weight: 1.5, role: 'cost' },
    ],
    requiredRoles: ['revenue', 'margin'],
    alternatives: [
      'Growth is healthy and margin is intact (cannot be confirmed without cost data)',
      'Growth is bought with discounting or paid acquisition',
      'Cost of goods rose without a price change',
    ],
    falsifiers: [
      'Per-product cost of goods, shipping cost and return rate would answer this directly',
      'Contribution margin holding steady would remove the profitability concern',
    ],
  },
];

function pctLabel(value: number | null): string {
  if (value === null) return 'no comparable previous value';
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`;
}

function matchesChange(signal: EvidenceSignal, direction: Direction): boolean {
  const actual = signalDirection(signal);
  if (actual === 'unknown') return false;
  return actual === direction;
}

function matchesLevel(signal: EvidenceSignal, atLeast?: number, atMost?: number): boolean {
  if (!signal.available || signal.current === null) return false;
  if (atLeast !== undefined && signal.current < atLeast) return false;
  if (atMost !== undefined && signal.current > atMost) return false;
  return true;
}

export interface HypothesisContext {
  signals: EvidenceSignal[];
  findings: RelationshipFinding[];
  /** 0..1 penalties from data-quality findings, applied to every score. */
  dataQualityPenalty: number;
  dataQualityNotes: string[];
  /** True when the comparison itself is damaged, not merely incomplete. */
  dataQualityBlocksCommitment?: boolean;
  maxHypotheses?: number;
}

interface ScoredHypothesis {
  hypothesis: Hypothesis;
  domains: Set<string>;
}

function classify(input: {
  score: number;
  supporting: number;
  contradicting: number;
  evaluable: number;
  missingRoles: number;
  domains: number;
  dataQualityBlocked: boolean;
}): ConfidenceLevel {
  if (input.evaluable === 0) return 'unknown';
  if (input.contradicting > input.supporting) return 'contradicted';
  if (input.score === 0) return 'unknown';
  // An explanation that rests on a role this business has never measured can
  // be worth investigating, but it cannot be presented as supported: the
  // evidence for the missing part may not exist at all.
  if (input.missingRoles > 0) return 'weakly_supported';
  // When the comparison itself is known to be damaged (mixed currency, stale
  // feed, duplicated ingestion), the honest ceiling is "there is something
  // here, but this data cannot support it". No decision is built on that.
  if (input.dataQualityBlocked) return 'weakly_supported';
  if (
    input.score >= 0.95 &&
    input.contradicting === 0 &&
    input.domains >= 3 &&
    input.missingRoles === 0 &&
    !input.dataQualityBlocked
  ) {
    // Confirmed is reserved for a pattern corroborated across three business
    // functions with no contradicting measure at all.
    return 'confirmed';
  }
  if (input.score >= 0.85 && input.contradicting === 0 && input.domains >= 2 && input.missingRoles === 0) {
    return 'strongly_supported';
  }
  if (input.score >= 0.55) return 'plausible';
  return 'weakly_supported';
}

export function generateHypotheses(context: HypothesisContext): Hypothesis[] {
  const index = new Map(context.signals.map((s) => [s.id, s]));
  const scored: ScoredHypothesis[] = [];

  for (const archetype of ARCHETYPES) {
    const triggerFired = archetype.triggers.some((id) => {
      const signal = index.get(id);
      if (!signal || !signal.available) return false;
      // Level triggers (point-in-time state) fire on the level rule; change
      // triggers fire on a material movement. Both are bounded and explicit.
      const level = archetype.expected.find(
        (e) => e.kind === 'level' && e.signalId === id
      );
      if (level && level.kind === 'level') {
        return matchesLevel(signal, level.atLeast, level.atMost);
      }
      return signalMoved(signal);
    });
    if (!triggerFired) continue;

    const supporting: HypothesisEvidence[] = [];
    const contradicting: HypothesisEvidence[] = [];
    const missing: string[] = [];
    const missingRoles = new Set<string>();
    const domains = new Set<string>();
    let supportWeight = 0;
    let contradictWeight = 0;
    let evaluable = 0;
    const seen = new Set<string>();

    for (const expectation of archetype.expected) {
      const signal = index.get(expectation.signalId);
      const key = `${expectation.signalId}:${expectation.kind}:${expectation.kind === 'change' ? expectation.direction : `${expectation.atLeast ?? ''}-${expectation.atMost ?? ''}`}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (!signal || !signal.available) {
        const reason = signal?.unavailableReason ?? 'the measure is not present in this business’s data';
        const note = `${signal?.label ?? expectation.signalId}: ${reason}`;
        if (!missing.includes(note)) missing.push(note);
        continue;
      }
      domains.add(signal.domain);

      if (expectation.kind === 'change') {
        if (signalDirection(signal) === 'unknown') {
          // Available but not comparable: counts as missing rather than as
          // neutral, because there is nothing to evaluate.
          const note = `${signal.label}: ${signal.limitations[0] ?? 'no comparable previous period'}`;
          if (!missing.includes(note)) missing.push(note);
          continue;
        }
        evaluable += 1;
        const actualDirection = signalDirection(signal);
        const matched =
          expectation.either === true
            ? actualDirection === 'up' || actualDirection === 'down'
            : matchesChange(signal, expectation.direction);
        // A "no material change" expectation is contradicted by a move in
        // either direction; a directional one only by the opposite move. An
        // either-direction expectation is not contradicted by movement.
        const opposite =
          expectation.either === true
            ? actualDirection === 'unknown'
            : expectation.direction === 'flat'
              ? !matched
              : matchesChange(signal, expectation.direction === 'up' ? 'down' : 'up');
        const evidence: HypothesisEvidence = {
          signalId: signal.id,
          observation: `${describeSignal(signal)} — expected ${
            expectation.either === true
              ? 'a material move either way'
              : expectation.direction === 'flat'
                ? 'no material change'
                : `a ${expectation.direction === 'up' ? 'rise' : 'fall'}`
          }`,
          direction: matched ? 'supporting' : opposite ? 'contradicting' : 'neutral',
          weight: expectation.weight,
        };
        if (matched) {
          supportWeight += expectation.weight;
          supporting.push(evidence);
        } else if (opposite) {
          contradictWeight += expectation.weight;
          contradicting.push(evidence);
        }
      } else {
        evaluable += 1;
        const matched = matchesLevel(signal, expectation.atLeast, expectation.atMost);
        const evidence: HypothesisEvidence = {
          signalId: signal.id,
          observation: `${signal.label} is ${signal.current?.toFixed(2)} ${signal.unit} (point-in-time) — expected ${
            expectation.atLeast !== undefined ? `at least ${expectation.atLeast}` : `at most ${expectation.atMost}`
          }`,
          direction: matched ? 'supporting' : 'contradicting',
          weight: expectation.weight,
        };
        if (matched) {
          supportWeight += expectation.weight;
          supporting.push(evidence);
        } else {
          contradictWeight += expectation.weight;
          contradicting.push(evidence);
        }
      }
    }

    // A required role counts as missing unless something in this business was
    // actually measured for it. A role the archetype says it needs but never
    // lists a measure for (profitability is the honest example) can therefore
    // never be silently satisfied.
    for (const role of archetype.requiredRoles) {
      const roleEvaluable = archetype.expected.some(
        (e) => e.role === role && index.get(e.signalId)?.available
      );
      if (!roleEvaluable) missingRoles.add(role);
    }

    // How much of the measurable pattern is actually present. Measures this
    // business cannot supply at all are excluded (their absence is reported as
    // missing evidence), but a measurable measure that stayed neutral still
    // counts against support: "nothing moved" is not corroboration.
    const measurableWeight = archetype.expected.reduce(
      (sum, e) => (index.get(e.signalId)?.available ? sum + e.weight : sum),
      0
    );
    const base = measurableWeight > 0 ? supportWeight / measurableWeight : 0;
    const missingPenalty = Math.pow(0.7, missingRoles.size);
    // Coverage is already expressed by the denominator above; multiplying by it
    // again would penalise an explanation twice for the same missing measure.
    const score = Number(
      Math.min(1, base * missingPenalty * context.dataQualityPenalty).toFixed(3)
    );
    // A pattern whose own expected movement is contradicted by a third of the
    // evidence is not a plausible reading of the business, however much else
    // lines up.
    const materiallyContradicted = measurableWeight > 0 && contradictWeight >= 0.3 * measurableWeight;

    const dataQualityBlocked = context.dataQualityBlocksCommitment === true;
    // A fired guard means the pattern is present for a different reason than
    // the one this archetype describes, so it is listed but never committed to.
    const guardNotes = (archetype.guards ?? [])
      .map((guard) => guard(index))
      .filter((note): note is string => note !== null);
    const confidence: ConfidenceLevel =
      materiallyContradicted || guardNotes.length > 0
        ? 'weakly_supported'
        : classify({
            score,
            supporting: supportWeight,
            contradicting: contradictWeight,
            evaluable,
            missingRoles: missingRoles.size,
            domains: domains.size,
            dataQualityBlocked,
          });

    const basis = [
      `${supportWeight.toFixed(1)} weight of supporting evidence against ${contradictWeight.toFixed(1)} contradicting`,
      `${evaluable}/${archetype.expected.length} expected measures were evaluable`,
      `${domains.size} business function(s) contributed evidence`,
      missingRoles.size ? `${missingRoles.size} required role(s) unmeasured: ${Array.from(missingRoles).join(', ')}` : null,
      guardNotes.length ? `guard: ${guardNotes.join(' ')}` : null,
      context.dataQualityPenalty < 1 ? `data-quality penalty ×${context.dataQualityPenalty}` : null,
      'Deterministic weighted score, not a model self-assessment.',
    ]
      .filter(Boolean)
      .join('; ');

    scored.push({
      hypothesis: {
        id: `hyp:${archetype.id}`,
        archetype: archetype.id,
        statement: archetype.statement,
        confidence,
        score,
        scoreBasis: basis,
        supporting,
        contradicting,
        missingEvidence: missing,
        unmeasuredRoles: Array.from(missingRoles),
        alternativeExplanations: archetype.alternatives,
        discriminatingEvidence: archetype.falsifiers,
        causalStatus: 'association_only',
        limitations: [
          'Two equal-length periods are compared with no seasonal adjustment; a seasonal business can produce this shape without any change in behaviour.',
          ...guardNotes,
          ...context.dataQualityNotes,
        ],
      },
      domains,
    });
  }

  scored.sort((a, b) => {
    const rank: Record<ConfidenceLevel, number> = {
      confirmed: 6,
      strongly_supported: 5,
      plausible: 4,
      weakly_supported: 3,
      contradicted: 2,
      unknown: 1,
    };
    if (rank[b.hypothesis.confidence] !== rank[a.hypothesis.confidence]) {
      return rank[b.hypothesis.confidence] - rank[a.hypothesis.confidence];
    }
    if (b.hypothesis.score !== a.hypothesis.score) {
      return b.hypothesis.score - a.hypothesis.score;
    }
    // Equal scores are common once a score saturates. The explanation with
    // more independent weight behind it — and then the one spanning more
    // business functions — is the better thing to put in front of a person.
    const weight = (h: Hypothesis) => h.supporting.reduce((sum, e) => sum + e.weight, 0);
    const weightGap = weight(b.hypothesis) - weight(a.hypothesis);
    if (weightGap !== 0) return weightGap;
    const domains = (h: Hypothesis) =>
      new Set(h.supporting.map((e) => e.signalId.split('.')[0])).size;
    const domainGap = domains(b.hypothesis) - domains(a.hypothesis);
    if (domainGap !== 0) return domainGap;
    return a.hypothesis.archetype.localeCompare(b.hypothesis.archetype);
  });

  return scored.slice(0, context.maxHypotheses ?? 6).map((s) => s.hypothesis);
}

/** Chooses the explanation a decision may be built on. */
export function selectPrimaryHypothesis(hypotheses: Hypothesis[]): Hypothesis | null {
  return (
    hypotheses.find(
      (h) =>
        // An explanation that needs a measure this business does not collect is
        // incomplete by its own definition, so it can be listed but must never
        // become "the situation". Otherwise the top-ranked explanation would be
        // one the evidence cannot actually address.
        h.unmeasuredRoles.length === 0 &&
        (h.confidence === 'confirmed' ||
          h.confidence === 'strongly_supported' ||
          h.confidence === 'plausible')
    ) ?? null
  );
}

export const HYPOTHESIS_MOVE_THRESHOLD = MOVE;
