/**
 * Stage A — question routing.
 *
 * Cross-functional investigation is expensive, so most business questions must
 * never reach it. Routing is deterministic and explainable: a lookup is
 * answered from the signal panel, a calculation from deterministic sums, a
 * known insight from the existing detectors, and only an unfamiliar "why /
 * what is going on" question opens a bounded investigation.
 *
 * The vocabulary is deliberately multilingual but small: routing affects cost,
 * not truth. A misrouted question still produces an honest answer with the
 * evidence it used.
 */

export type RoutedIntent =
  | 'lookup'
  | 'calculation'
  | 'known_insight'
  | 'temporal'
  | 'investigation'
  | 'clarification';

export interface RoutingDecision {
  intent: RoutedIntent;
  reason: string;
  /** Metric ids the question names, if any. */
  metricHints: string[];
  /**
   * True when the question both investigates a cause and requests a
   * decision (e.g. "why did sales drop and what should we do"). The
   * primary intent stays 'investigation'; downstream stages use this flag
   * to keep the decision half from being silently dropped.
   */
  multiIntent: boolean;
}

const INVESTIGATION_MARKERS = [
  'why',
  'how come',
  'what happened',
  'what is going on',
  "what's going on",
  'explain',
  'investigate',
  'unusual',
  'odd',
  'strange',
  'despite',
  'combination',
  'related',
  'connection',
  'root cause',
  'kyun',
  'kyon',
  'kyu',
  'kya hua',
  'क्यों',
  'क्या हुआ',
  'por que',
  'porque',
  'por qué',
  'pourquoi',
  'warum',
  'perche',
  'porquê',
  'de ce',
  // Explanatory shapes without a literal "why" (W5 recall gap).
  'what is driving',
  'what is causing',
  'what caused',
  'what drives',
  'why is',
  'why are',
  'what is behind',
  'reason for',
  'diagnose',
  'kya karan',
  'कारण',
  'kis wajah',
  'किस वजह',
];

const TEMPORAL_MARKERS = [
  'last month',
  'last quarter',
  'previous',
  'history',
  'historically',
  'when did',
  'what did we decide',
  'decided',
  'decision',
  'over time',
  'trend',
  'pichle',
  'pichhle',
  'पिछले',
];

const DECISION_MARKERS = ['should we', 'should i', 'recommend', 'what should', 'kya karna', 'क्या कर'];

const METRIC_VOCABULARY: Array<{ id: string; terms: string[] }> = [
  { id: 'acquisition.spend', terms: ['spend', 'ad spend', 'advertising', 'budget', 'kharch', 'खर्च'] },
  { id: 'acquisition.roas', terms: ['roas', 'return on ad spend', 'return on ad'] },
  { id: 'acquisition.clicks', terms: ['click', 'clicks', 'traffic'] },
  { id: 'acquisition.impressions', terms: ['impression', 'impressions', 'reach'] },
  { id: 'acquisition.conversion_rate', terms: ['conversion rate', 'convert', 'conversion'] },
  { id: 'commerce.completed_orders', terms: ['order', 'orders', 'sales', 'purchase', 'bikri', 'बिक्री'] },
  { id: 'commerce.net_revenue', terms: ['revenue', 'turnover', 'income', 'sales value', 'aamdani', 'आमदनी'] },
  { id: 'commerce.average_order_value', terms: ['average order value', 'aov', 'basket', 'order value'] },
  { id: 'commerce.refunded_orders', terms: ['refund', 'refunds', 'return rate'] },
  { id: 'commerce.cancelled_orders', terms: ['cancellation', 'cancel', 'cancelled'] },
  { id: 'fulfilment.unfulfilled_orders', terms: ['fulfilment', 'fulfillment', 'shipping', 'delivery', 'unfulfilled'] },
  { id: 'retention.repeat_customer_share', terms: ['repeat', 'retention', 'loyal', 'returning customer'] },
  { id: 'retention.distinct_customers', terms: ['customer', 'customers', 'buyers', 'grahak', 'ग्राहक'] },
  { id: 'catalogue.out_of_stock_products', terms: ['stock', 'stockout', 'inventory', 'out of stock'] },
];

const NUMERIC_MARKERS = [
  'how much',
  'how many',
  'what is',
  "what's",
  'what was',
  'show me',
  'give me',
  'kitna',
  'kitne',
  'कितना',
  'कितने',
  'cuanto',
  'combien',
  'wie viel',
];

function normalize(question: string): string {
  return question
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAny(text: string, terms: string[]): string | null {
  for (const term of terms) {
    if (text.includes(term)) return term;
  }
  return null;
}

export function routeQuestion(question: string | undefined | null): RoutingDecision {
  const text = normalize(question ?? '');
  const metricHints = METRIC_VOCABULARY.filter((entry) =>
    entry.terms.some((term) => text.includes(term))
  ).map((entry) => entry.id);

  if (!text) {
    return {
      intent: 'investigation',
      reason: 'No question was supplied, so the engine scans for a material change in the current comparison window.',
      metricHints: [],
      multiIntent: false,
    };
  }

  const investigation = includesAny(text, INVESTIGATION_MARKERS);
  const decision = includesAny(text, DECISION_MARKERS);
  if (investigation || decision) {
    return {
      intent: 'investigation',
      reason:
        investigation && decision
          ? `The question asks for an explanation ("${investigation}") and a decision ("${decision}"): investigate first, then decide.`
          : investigation
            ? `The question asks for an explanation ("${investigation}"), which requires cross-functional evidence rather than a single lookup.`
            : 'The question asks for a decision, which is formulated from an evidence-backed situation rather than a metric.',
      metricHints,
      multiIntent: Boolean(investigation && decision),
    };
  }

  const temporal = includesAny(text, TEMPORAL_MARKERS);
  if (temporal) {
    return {
      intent: 'temporal',
      reason: `The question refers to history or a recorded decision ("${temporal}"); it is answered from the decision and observation record before any new investigation.`,
      metricHints,
      multiIntent: false,
    };
  }

  const numeric = includesAny(text, NUMERIC_MARKERS);
  if (metricHints.length > 0 && numeric) {
    return {
      intent: metricHints.some((id) => id.startsWith('acquisition.')) ? 'calculation' : 'lookup',
      reason: `The question names a specific measure (${metricHints.join(', ')}) and asks for its value, so it is answered from the deterministic panel without a model call.`,
      metricHints,
      multiIntent: false,
    };
  }

  if (metricHints.length > 0) {
    return {
      intent: 'lookup',
      reason: `The question names a specific measure (${metricHints.join(', ')}); the measurement is returned with its period and provenance.`,
      metricHints,
      multiIntent: false,
    };
  }

  if (text.split(' ').length < 3) {
    return {
      intent: 'clarification',
      reason:
        'The question is too short to identify a business function. One focused question is asked instead of running an investigation.',
      metricHints,
      multiIntent: false,
    };
  }

  return {
    intent: 'known_insight',
    reason:
      'The question does not name a measure or ask for an explanation; the existing deterministic detectors are checked first.',
    metricHints,
    multiIntent: false,
  };
}

export const ROUTING_VOCABULARY = {
  investigation: INVESTIGATION_MARKERS.length,
  temporal: TEMPORAL_MARKERS.length,
  metrics: METRIC_VOCABULARY.length,
};
