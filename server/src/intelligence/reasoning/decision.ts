import type {
  DecisionProposal,
  EvidenceCoverage,
  EvidenceSignal,
  Hypothesis,
  ObservationPeriod,
  RelationshipFinding,
} from './types.js';

/**
 * Stage F — decision formulation.
 *
 * Two rules make this layer useful rather than decorative:
 *
 *  1. Every number in a proposal comes from a signal that is printed with it,
 *     so a merchant can check the arithmetic. Nothing is estimated: when a
 *     figure would need cost data that the business has not provided, the
 *     proposal says so instead of implying a margin.
 *  2. When evidence is insufficient, the output is an *investigation* with the
 *     exact source to connect — not a confident-sounding action.
 */

function fmt(signal: EvidenceSignal | undefined): string {
  if (!signal || !signal.available || signal.current === null) return 'unavailable';
  if (signal.unit === 'ratio') return signal.current.toFixed(4);
  if (signal.unit === 'currency') {
    return `${signal.current.toFixed(2)}${signal.currency ? ` ${signal.currency}` : ' (currency unverified)'}`;
  }
  return `${signal.current.toFixed(2)} ${signal.unit}`;
}

function movement(signal: EvidenceSignal | undefined): string {
  if (!signal) return '';
  if (signal.deltaPercent === null) return 'no comparable previous value';
  const dir = signal.deltaPercent >= 0 ? 'up' : 'down';
  return `${dir} ${(Math.abs(signal.deltaPercent) * 100).toFixed(1)}%`;
}

function asMap(signals: EvidenceSignal[]): Map<string, EvidenceSignal> {
  return new Map(signals.map((s) => [s.id, s]));
}

export interface DecisionContext {
  hypotheses: Hypothesis[];
  primary: Hypothesis;
  signals: EvidenceSignal[];
  findings: RelationshipFinding[];
  coverage: EvidenceCoverage;
  periods: { current: ObservationPeriod; previous: ObservationPeriod };
}

interface ActionTemplate {
  kind: DecisionProposal['kind'];
  title: string;
  why: string;
  action: string;
  owner: DecisionProposal['nextStep']['owner'];
  horizonDays: number;
  metric: string;
  signalId: string | null;
  direction: 'increase' | 'decrease';
  expectedOutcome: string;
  alternatives: DecisionProposal['alternatives'];
}

function templateFor(ctx: DecisionContext): ActionTemplate {
  const m = asMap(ctx.signals);
  const orders = m.get('commerce.completed_orders');
  const spend = m.get('acquisition.spend');
  const aov = m.get('commerce.average_order_value');
  const stockouts = m.get('catalogue.out_of_stock_products');
  const stockoutShare = m.get('catalogue.stockout_share');
  const unfulfilledShare = m.get('fulfilment.unfulfilled_share');
  const unfulfilled = m.get('fulfilment.unfulfilled_orders');
  const repeat = m.get('retention.repeat_customer_share');
  const roas = m.get('acquisition.roas');
  const attributed = m.get('acquisition.attributed_revenue');
  const revenue = m.get('commerce.net_revenue');

  switch (ctx.primary.archetype) {
    case 'acquisition_to_conversion_break':
      return {
        kind: 'decision',
        title: 'Find the break between the click and the checkout before spending more',
        why: `Spend is ${movement(spend)} while completed orders are ${movement(orders)}. Additional acquisition money is being spent against a step that is not converting.`,
        action: `For the next 7 days, hold advertising spend at its current level (${fmt(spend)}) and measure the product-view → add-to-cart → payment steps for the campaigns that drove the clicks. Do not raise budget until the step with the largest proportional drop is identified.`,
        owner: 'marketing',
        horizonDays: 7,
        metric: 'completed_orders',
        signalId: 'commerce.completed_orders',
        direction: 'increase',
        expectedOutcome: `Completed orders recover toward the previous period's ${orders?.previous?.toFixed(0) ?? 'unknown'} orders at unchanged spend. If they do not, the cause is upstream of the store checkout.`,
        alternatives: [
          {
            action: `Pause the largest-spend campaign (${fmt(spend)} total across campaigns) for 7 days to see whether orders fall proportionally. A proportional fall means its clicks were real; no fall means they were not reaching the checkout.`,
            owner: 'marketing',
            horizonDays: 7,
          },
          {
            action: 'Instrument the checkout funnel for one week and compare completion rates per device before changing any budget.',
            owner: 'engineering',
            horizonDays: 7,
          },
        ],
      };
    case 'post_purchase_fulfilment_break':
      return {
        kind: 'decision',
        title: 'Clear the fulfilment backlog before treating this as a demand problem',
        why: `${unfulfilled?.current?.toFixed(0) ?? 'Some'} orders are unfulfilled (${movement(unfulfilledShare)} of completed orders) while completed orders are ${movement(orders)}.`,
        action: `Work the ${unfulfilled?.current?.toFixed(0) ?? 'open'} unfulfilled orders oldest-first today, record the responsible step (stock, picking, carrier) per order, and re-check the unfulfilled share in 14 days against the current ${unfulfilledShare?.current !== null && unfulfilledShare?.current !== undefined ? `${(unfulfilledShare.current * 100).toFixed(1)}%` : 'current'} baseline.`,
        owner: 'operations',
        horizonDays: 14,
        metric: 'unfulfilled_share',
        signalId: 'fulfilment.unfulfilled_share',
        direction: 'decrease',
        expectedOutcome: `Unfulfilled share falls back toward its previous level (${unfulfilledShare?.previous !== null && unfulfilledShare?.previous !== undefined ? `${(unfulfilledShare.previous * 100).toFixed(1)}%` : 'not measured'}) and completed orders follow within one period.`,
        alternatives: [
          {
            action: 'If the delay is carrier-side, change carrier for the affected region and compare delivery time on the next 20 orders.',
            owner: 'operations',
            horizonDays: 14,
          },
          {
            action: 'If orders are unfulfilled because of missing stock, unpublish those products until they can ship; do not keep advertising them.',
            owner: 'operations',
            horizonDays: 3,
          },
        ],
      };
    case 'supply_constraint':
      return {
        kind: 'decision',
        title: 'Restore the missing stock rather than spending against unavailable products',
        why: `${stockouts?.current?.toFixed(0) ?? 'Several'} products are out of stock (${stockoutShare?.current !== null && stockoutShare?.current !== undefined ? `${(stockoutShare.current * 100).toFixed(1)}%` : 'share unknown'} of the catalogue) while demand signals are ${movement(m.get('acquisition.clicks'))}.`,
        action: `Unpublish or clearly mark the ${stockouts?.current?.toFixed(0) ?? 'out-of-stock'} unavailable products in the live campaigns today, then restock the highest-traffic ones. Re-measure completed orders over 14 days against the current ${orders?.current?.toFixed(0) ?? 'unknown'} baseline.`,
        owner: 'operations',
        horizonDays: 14,
        metric: 'completed_orders',
        signalId: 'commerce.completed_orders',
        direction: 'increase',
        expectedOutcome: `Completed orders recover as the products become buyable again, without an increase in advertising spend.`,
        alternatives: [
          {
            action: 'If restock takes longer than two weeks, re-point the campaign budget at in-stock products and compare orders at the same spend.',
            owner: 'marketing',
            horizonDays: 14,
          },
          {
            action: 'Confirm the stock figure against the storefront before acting: the inventory count is a provider snapshot and may lag.',
            owner: 'operations',
            horizonDays: 1,
          },
        ],
      };
    case 'retention_decay':
      return {
        kind: 'decision',
        title: 'Measure why buyers are not returning before buying more new ones',
        why: `Repeat-buyer share is ${movement(repeat)} and the active buyer base is ${movement(m.get('retention.distinct_customers'))} while acquisition is ${movement(m.get('acquisition.clicks'))}.`,
        action: `Take the last 90 days of customers with exactly one completed order, split them by first product category, and send one targeted second-purchase offer to the largest group. Measure repeat share over the next 28 days against ${repeat?.current !== null && repeat?.current !== undefined ? `${(repeat.current * 100).toFixed(1)}%` : 'the current baseline'}.`,
        owner: 'marketing',
        horizonDays: 28,
        metric: 'repeat_customer_share',
        signalId: 'retention.repeat_customer_share',
        direction: 'increase',
        expectedOutcome: 'Repeat-buyer share rises within one 28-day period; if it does not, the cause is post-purchase experience rather than messaging.',
        alternatives: [
          {
            action: 'Ask the single-purchase buyers directly why they did not return (one question, one send) before spending on retention campaigns.',
            owner: 'merchant',
            horizonDays: 14,
          },
          {
            action: 'Check delivery times and refund rates for first orders; if they are worse than average, fix that first.',
            owner: 'operations',
            horizonDays: 14,
          },
        ],
      };
    case 'measurement_discrepancy':
      return {
        kind: 'investigation',
        title: 'Reconcile the two systems before acting on either',
        why: `Store revenue is ${movement(revenue)} while platform-attributed revenue is ${movement(attributed)}. Acting on either figure now risks optimising the wrong number.`,
        action: 'Freeze budget changes, then reconcile the same date range and currency across the store and the ad platform: order count, attributed conversions and revenue per day. Record where the two paths diverge.',
        owner: 'marketing',
        horizonDays: 3,
        metric: 'attributed_revenue',
        signalId: 'acquisition.attributed_revenue',
        direction: 'increase',
        expectedOutcome: 'A single reconciled revenue figure per day, with the attribution window and currency stated, before any budget decision.',
        alternatives: [
          {
            action: 'Check whether a tracking or consent change was deployed in the period before assuming a business change.',
            owner: 'engineering',
            horizonDays: 2,
          },
          {
            action: 'Compare the two systems over a fixed 7-day window with no campaign changes to remove timing effects.',
            owner: 'marketing',
            horizonDays: 7,
          },
        ],
      };
    case 'attribution_inflation':
      return {
        kind: 'investigation',
        title: 'Do not raise budget on the reported return until it reconciles with store orders',
        why: `Reported ROAS is ${movement(roas)} while completed orders are ${movement(orders)}.`,
        action: `Hold budget flat and reconcile the reported ${fmt(roas)} ROAS against store revenue for the same window, in the same currency, including the attribution window used.`,
        owner: 'marketing',
        horizonDays: 7,
        metric: 'completed_orders',
        signalId: 'commerce.completed_orders',
        direction: 'increase',
        expectedOutcome: 'Reported return and store orders agree in direction, or the difference is explained by a documented attribution change.',
        alternatives: [
          {
            action: 'Recompute return using store revenue and the same spend, ignoring view-through conversions.',
            owner: 'marketing',
            horizonDays: 7,
          },
          {
            action: 'Split spend by channel and compare each channel’s reported return against its store-attributed orders.',
            owner: 'marketing',
            horizonDays: 14,
          },
        ],
      };
    case 'discount_driven_volume':
      return {
        kind: 'decision',
        title: 'Test whether the extra volume survives without the discount',
        why: `Average order value is ${movement(aov)} while order count is ${movement(orders)}.`,
        action: `Hold discount depth where it is for 14 days (do not deepen it) and measure order count and average order value against ${fmt(aov)}. Deepening the discount before that measurement would hide the answer.`,
        owner: 'merchant',
        horizonDays: 14,
        metric: 'average_order_value',
        signalId: 'commerce.average_order_value',
        direction: 'increase',
        expectedOutcome: 'If volume holds with AOV recovering, the demand is real. If volume falls with AOV recovering, it was discount-driven.',
        alternatives: [
          {
            action: 'Replace the blanket discount with a bundle that raises AOV, and compare the next 14 days.',
            owner: 'merchant',
            horizonDays: 14,
          },
          {
            action: 'Record per-product cost so the margin effect of the discount can be measured rather than assumed.',
            owner: 'merchant',
            horizonDays: 7,
          },
        ],
      };
    default:
      return {
        kind: 'investigation',
        title: 'Provide cost data before deciding on profitable growth',
        why: `Revenue is ${movement(revenue)}, but no product cost, shipping cost or returns cost is ingested, so contribution margin cannot be computed.`,
        action: 'Record per-product cost of goods (and shipping cost if it varies by product) for the products that generated the revenue in this period. Until then, growth cannot be called profitable.',
        owner: 'merchant',
        horizonDays: 7,
        metric: 'contribution_margin',
        signalId: null,
        direction: 'increase',
        expectedOutcome: 'A verified contribution margin per product, computed from recorded cost rather than estimated.',
        alternatives: [
          {
            action: 'If cost data cannot be supplied, hold spend growth flat rather than assuming the growth is profitable.',
            owner: 'merchant',
            horizonDays: 7,
          },
        ],
      };
  }
}

export function formulateDecision(ctx: DecisionContext): DecisionProposal {
  const map = asMap(ctx.signals);
  const knownFacts = ctx.primary.supporting
    .map((e) => {
      const signal = map.get(e.signalId);
      if (!signal || signal.current === null) return null;
      const unit = signal.unit === 'currency' ? (signal.currency ? ` ${signal.currency}` : ' (currency unverified)') : '';
      return `${signal.label}: ${signal.current.toFixed(2)}${unit} now versus ${
        signal.previous === null ? 'no measured previous value' : signal.previous.toFixed(2)
      } previously. Source: ${signal.provenance.source}.`;
    })
    .filter((v): v is string => Boolean(v));

  const uncertainties = [
    ...ctx.primary.missingEvidence,
    ...ctx.primary.limitations,
    ...ctx.coverage.domainsUnavailable
      .filter((d) => ['feedback', 'profitability', 'engagement'].includes(d.domain))
      .map((d) => `${d.domain}: ${d.reason}`),
  ];

  const explanations = ctx.hypotheses.map((h) => ({ statement: h.statement, confidence: h.confidence }));

  const template = templateFor(ctx);
  const measurementSignal = template.signalId ? map.get(template.signalId) : undefined;

  return {
    kind: template.kind,
    title: template.title,
    situation: ctx.primary.statement,
    whyItMatters: template.why,
    knownFacts,
    uncertainties: Array.from(new Set(uncertainties)).slice(0, 8),
    explanations,
    potentialImpact: impactStatement(ctx, map),
    nextStep: {
      action: template.action,
      owner: template.owner,
      horizonDays: template.horizonDays,
    },
    alternatives: template.alternatives,
    expectedOutcome: template.expectedOutcome,
    measurement: {
      metric: template.metric,
      signalId: template.signalId,
      baseline: measurementSignal?.current ?? null,
      unit: measurementSignal?.unit ?? 'count',
      direction: template.direction,
      windowDays: template.horizonDays,
    },
    falsifiers: ctx.primary.discriminatingEvidence,
    missingEvidenceRequest:
      template.kind === 'investigation'
        ? Array.from(new Set([...ctx.primary.missingEvidence, ...ctx.coverage.domainsUnavailable.map((d) => `${d.domain}: ${d.reason}`)])).slice(0, 8)
        : [],
  };
}

function impactStatement(ctx: DecisionContext, map: Map<string, EvidenceSignal>): string {
  const orders = map.get('commerce.completed_orders');
  const revenue = map.get('commerce.net_revenue');
  const parts: string[] = [];
  if (orders?.available && orders.deltaAbsolute !== null) {
    parts.push(
      `${Math.abs(orders.deltaAbsolute).toFixed(0)} ${orders.deltaAbsolute < 0 ? 'fewer' : 'more'} completed orders than the previous ${ctx.periods.current.days}-day period`
    );
  }
  if (revenue?.available && revenue.deltaAbsolute !== null && revenue.currency) {
    parts.push(
      `${Math.abs(revenue.deltaAbsolute).toFixed(2)} ${revenue.currency} ${revenue.deltaAbsolute < 0 ? 'less' : 'more'} net store revenue`
    );
  }
  if (parts.length === 0) {
    return 'The financial scale cannot be stated: no verified order or revenue comparison exists for this period.';
  }
  return `${parts.join('; ')}. Contribution impact cannot be calculated because no product cost data is ingested.`;
}

/**
 * When nothing actionable can be said, say exactly what is missing and what
 * to connect. Used when no hypothesis clears the evidence bar.
 */
export function investigationOnly(input: {
  findings: RelationshipFinding[];
  hypotheses: Hypothesis[];
  coverage: EvidenceCoverage;
  signals: EvidenceSignal[];
}): DecisionProposal {
  const material = input.signals.filter((s) => s.material);
  const missing = Array.from(
    new Set([
      ...input.hypotheses.flatMap((h) => h.missingEvidence),
      ...input.coverage.domainsUnavailable.map((d) => `${d.domain}: ${d.reason}`),
    ])
  ).slice(0, 8);

  const headline =
    material.length > 0
      ? `A change was measured but cannot be explained yet: ${material.map((s) => s.label).slice(0, 3).join(', ')}`
      : 'No material business change was measured in this period';

  return {
    kind: 'investigation',
    title: trimHeadline(headline),
    situation:
      material.length > 0
        ? `${material.length} measure(s) moved beyond the noise threshold, but no explanation cleared the evidence bar. ${input.findings[0]?.detail ?? ''}`.trim()
        : 'Every measure with data stayed within the noise threshold for this comparison. That is a valid result, not a missing one.',
    whyItMatters:
      material.length > 0
        ? 'Recommending an action now would be guessing. The honest next step is to close the specific evidence gaps listed below.'
        : 'There is nothing to act on in this window. The next useful step is to widen the comparison or confirm the data is current.',
    knownFacts:
      material.length > 0
        ? material.map(
            (s) => `${s.label}: ${s.current === null ? 'unavailable' : s.current.toFixed(2)} versus ${s.previous === null ? 'no previous value' : s.previous.toFixed(2)}.`
          )
        : [
            'No business measure with data moved beyond the noise threshold in this window; that is a measured result, not a missing one.',
          ],
    uncertainties:
      missing.length > 0
        ? missing
        : [
            'Nothing that matters here is known to be missing. The remaining limitation is that an unchanged period cannot reveal a problem that started before it.',
          ],
    explanations:
      input.hypotheses.length > 0
        ? input.hypotheses.map((h) => ({ statement: h.statement, confidence: h.confidence }))
        : [
            {
              statement:
                'No explanation is supported yet: either nothing material moved, or the evidence needed to separate the possibilities is not connected.',
              confidence: 'unknown',
            },
          ],
    potentialImpact:
      material.length > 0
        ? 'Scale cannot be stated without an explanation, and contribution cannot be stated without cost data.'
        : 'No measurable business impact was observed in this window.',
    nextStep: {
      action:
        missing.length > 0
          ? 'Ask the owner for the one source that would change the answer, or connect it: the largest gap is listed first below.'
          : 'Re-run this investigation once new telemetry has landed, or compare a longer window.',
      owner: 'merchant',
      horizonDays: 7,
    },
    alternatives: [
      {
        action: 'Record what changed operationally in this period (pricing, creative, shipping, stock) so the next comparison can test it.',
        owner: 'merchant',
        horizonDays: 7,
      },
    ],
    expectedOutcome: 'A measurable explanation, or an explicit statement that the business has not changed.',
    measurement: {
      metric: 'completed_orders',
      signalId: 'commerce.completed_orders',
      baseline: input.signals.find((s) => s.id === 'commerce.completed_orders')?.current ?? null,
      unit: 'count',
      direction: 'increase',
      windowDays: 28,
    },
    falsifiers: [
      'Any single new source (cost data, complaint volume, campaign-level breakdown) could reclassify this situation.',
    ],
    missingEvidenceRequest: missing,
  };
}

function trimHeadline(text: string): string {
  return text.length > 110 ? `${text.slice(0, 107)}…` : text;
}
