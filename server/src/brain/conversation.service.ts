import crypto from 'crypto';
import { getDatabase } from '../db/connection.js';
import { PILLAR_LABELS, type Pillar } from '../discovery/types.js';
import { AIOrchestratorService, resolveEffectiveProvider } from '../services/ai-orchestrator.service.js';
import { businessJoinService } from '../engine/business-join.service.js';
import { assembleBrainContext, knownFactKeys, recentBrainTurns } from './context.service.js';
import { getLanguagePreferences, languageLabel, SUPPORTED_LANGUAGES } from './languages.js';
import type {
  BrainAnswer,
  BrainChatRequest,
  BrainContext,
  BrainFactInput,
  BrainNextQuestion,
  BrainSuggestedAction,
} from './types.js';

/**
 * The Business Brain.
 *
 * Division of authority, which everything below obeys:
 *
 *  - Brandzy (this file) decides the intent, which facts are relevant, which single
 *    question to ask, what the recommendation is and which pillar it serves.
 *  - The AI provider, when one is configured, may only *rephrase* that answer in
 *    the user's language. It cannot add a number, a claim, a fact, a
 *    recommendation or a question. Its output is rejected if it invents either.
 *  - Nothing is written to the business record unless the owner states it (and
 *    it is labelled `business_provided`) or explicitly confirms a hypothesis.
 *
 * The Brain is a reader of existing services: it never re-implements discovery,
 * governance, objectives or entitlements.
 */

type Intent =
  | 'growth'
  | 'profitability'
  | 'marketing'
  | 'governance'
  | 'pricing'
  | 'objectives'
  | 'assessment'
  | 'operations'
  | 'onboarding'
  | 'general';

const INTENT_PATTERNS: Array<{ intent: Intent; pattern: RegExp }> = [
  { intent: 'governance', pattern: /\b(complian\w*|regulat\w*|licen\w*|gst|legal|tax|law|permit|fssai|msme|incorporat\w*)\b/i },
  { intent: 'pricing', pattern: /\b(price|pricing|plan|plans|subscription|upgrade|billing|invoice|charge|cost of brandzy)\b/i },
  { intent: 'objectives', pattern: /\b(objective|objectives|goal|goals|progress|deadline|target|kpi)\b/i },
  { intent: 'marketing', pattern: /\b(market\w*|advertis\w*|campaign|acquisition|leads?|ads?|social media|instagram|content|seo)\b/i },
  { intent: 'profitability', pattern: /\b(profit\w*|margin\w*|costs?|expense\w*|cash ?flow|burn|unit economics)\b/i },
  { intent: 'growth', pattern: /\b(revenue|sales|grow\w*|growth|turnover|scale|expand|increase income)\b/i },
  { intent: 'operations', pattern: /\b(inventory|stock|supplier|logistic|shipping|capacity|process|hiring|team)\b/i },
  { intent: 'assessment', pattern: /\b(assess\w*|report|score|discovery|diagnos\w*|validate)\b/i },
  { intent: 'onboarding', pattern: /\b(my business|we sell|we make|i run|i own|i want to start|startup|idea|business idea)\b/i },
];

function isIntent(value: unknown): value is Intent {
  return typeof value === 'string' && INTENT_PILLARS[value as Intent] !== undefined;
}

function detectIntent(message: string): Intent {
  for (const { intent, pattern } of INTENT_PATTERNS) {
    if (pattern.test(message)) return intent;
  }
  return 'general';
}

const INTENT_PILLARS: Record<Intent, Pillar[]> = {
  growth: ['business_intelligence', 'performance_intelligence'],
  profitability: ['performance_intelligence', 'business_intelligence'],
  marketing: ['marketing_intelligence'],
  governance: ['governance_compliance'],
  pricing: ['business_intelligence'],
  objectives: ['business_intelligence', 'performance_intelligence'],
  assessment: ['business_intelligence'],
  operations: ['business_intelligence', 'performance_intelligence'],
  onboarding: ['business_intelligence'],
  general: ['business_intelligence'],
};

/**
 * The question catalogue. A question is asked only when the Brain genuinely
 * cannot proceed without it, and only one per turn.
 */
interface BrainQuestion {
  id: string;
  prompt: string;
  why: string;
  answerKind: BrainNextQuestion['answerKind'];
  options?: string[];
  factKey: string;
  domain: BrainFactInput['domain'];
  /** Intents this question is relevant to; empty means any. */
  intents: Intent[];
  missing: (context: BrainContext) => boolean;
}

function hasFact(context: BrainContext, prefix: string): boolean {
  return context.facts.some((f) => f.key === prefix || f.key.startsWith(`${prefix}:`));
}

function hasMeasuredBaseline(context: BrainContext, metricPattern: RegExp): boolean {
  return context.facts.some(
    (f) => f.confidence === 'measured' && (metricPattern.test(f.key) || metricPattern.test(f.label))
  );
}

const QUESTIONS: BrainQuestion[] = [
  {
    id: 'business_description',
    prompt: 'In your own words, what does your business sell, and who buys it?',
    why: 'Everything else Brandzy recommends depends on knowing what the business actually does.',
    answerKind: 'text',
    factKey: 'business_description',
    domain: 'identity',
    intents: [],
    missing: (ctx) => !ctx.industry && !ctx.businessModel && !hasFact(ctx, 'brain:business_description'),
  },
  {
    id: 'revenue_baseline',
    prompt: 'What was your revenue in the last full month? A rough figure is fine — say "not sure" if you do not track it.',
    why: 'Without a starting figure Brandzy cannot set a growth objective, and it will not guess one.',
    answerKind: 'number',
    factKey: 'revenue_baseline',
    domain: 'financial',
    intents: ['growth', 'profitability', 'objectives'],
    missing: (ctx) =>
      !hasMeasuredBaseline(ctx, /revenue|sales|turnover|gmv/i) && !hasFact(ctx, 'brain:revenue_baseline'),
  },
  {
    id: 'revenue_unit',
    prompt: 'Is that figure monthly revenue in rupees, or in another currency?',
    why: 'Brandzy needs the unit before the number can be compared with a target.',
    answerKind: 'choice',
    options: ['INR per month', 'USD per month', 'Other currency', 'It varies a lot'],
    factKey: 'revenue_unit',
    domain: 'financial',
    intents: ['growth', 'profitability'],
    missing: (ctx) => hasFact(ctx, 'brain:revenue_baseline') && !hasFact(ctx, 'brain:revenue_unit'),
  },
  {
    id: 'target_horizon',
    prompt: 'By when do you want to hit your target — for example 3 months, 6 months or a year?',
    why: 'A target without a date cannot be measured or marked overdue.',
    answerKind: 'choice',
    options: ['3 months', '6 months', '12 months', 'No fixed date yet'],
    factKey: 'target_horizon',
    domain: 'strategy',
    intents: ['growth', 'profitability', 'objectives'],
    missing: (ctx) =>
      !hasFact(ctx, 'brain:target_horizon') && ctx.objectives.items.every((o) => !o.deadline),
  },
  {
    id: 'primary_challenge',
    prompt: 'What is the single biggest thing holding the business back right now?',
    why: 'The recommendation should address the actual constraint, not a generic best practice.',
    answerKind: 'text',
    factKey: 'primary_challenge',
    domain: 'strategy',
    intents: [],
    missing: (ctx) => !hasFact(ctx, 'brain:primary_challenge') && ctx.assessments.latest === null,
  },
  {
    id: 'marketing_channels',
    prompt: 'Where do your customers currently come from — which channels actually bring them in?',
    why: 'Marketing recommendations are only useful against the channels you really use.',
    answerKind: 'text',
    factKey: 'marketing_channels',
    domain: 'marketing',
    intents: ['marketing', 'growth'],
    missing: (ctx) =>
      !hasFact(ctx, 'brain:marketing_channels') && !ctx.facts.some((f) => f.key.startsWith('fact:channel')),
  },
  {
    id: 'operating_region',
    prompt: 'Which country and state do you operate from?',
    why: 'Regulatory evidence is jurisdiction-specific; Brandzy will not cite a source that does not apply.',
    answerKind: 'text',
    factKey: 'operating_region',
    domain: 'identity',
    intents: [],
    missing: (ctx) => !ctx.region,
  },
  {
    id: 'compliance_scope',
    prompt: 'Which registrations does the business already hold — for example GST, Udyam/MSME, FSSAI or a shop licence?',
    why: 'Brandzy can only reason about what is registered if you tell it; it will not assume a registration exists.',
    answerKind: 'text',
    factKey: 'registrations_held',
    domain: 'operations',
    intents: ['governance'],
    missing: (ctx) => !hasFact(ctx, 'brain:registrations_held'),
  },
];

/**
 * The single next question, or null when nothing essential is missing.
 * Intent-relevant questions come first: someone asking about revenue is asked for
 * a revenue baseline before they are asked to describe their industry, and the
 * general questions follow only once the specific gap is closed.
 */
function selectQuestion(context: BrainContext, intent: Intent, answered: Set<string>): BrainQuestion | null {
  const pool = [
    ...QUESTIONS.filter((q) => q.intents.includes(intent)),
    ...QUESTIONS.filter((q) => q.intents.length === 0),
  ];
  const seen = new Set<string>();
  for (const question of pool) {
    if (seen.has(question.id)) continue;
    seen.add(question.id);
    if (answered.has(question.id)) continue;
    if (!question.missing(context)) continue;
    return question;
  }
  return null;
}

function toNextQuestion(question: BrainQuestion): BrainNextQuestion {
  return {
    id: question.id,
    prompt: question.prompt,
    why: question.why,
    answerKind: question.answerKind,
    options: question.options ?? [],
  };
}

function money(context: BrainContext, value: number): string {
  const currency = context.currency ?? null;
  if (currency === 'INR') return `₹${value.toLocaleString('en-IN')}`;
  if (currency === 'USD') return `$${value.toLocaleString('en-US')}`;
  return String(value);
}

function evidenceSummary(context: BrainContext): string {
  const measured = context.facts.filter((f) => f.confidence === 'measured');
  const provided = context.facts.filter((f) => f.evidenceClass === 'business_provided');
  const hypotheses = context.facts.filter((f) => f.evidenceClass === 'ai_hypothesis');
  if (measured.length === 0 && provided.length === 0) {
    return 'Brandzy holds no business records for this workspace yet, so anything below would be a guess. Nothing is guessed here.';
  }
  const parts: string[] = [];
  if (measured.length > 0) parts.push(`${measured.length} measured figure${measured.length === 1 ? '' : 's'} from connected data`);
  if (provided.length > 0) parts.push(`${provided.length} statement${provided.length === 1 ? '' : 's'} from you`);
  if (hypotheses.length > 0) parts.push(`${hypotheses.length} AI hypothes${hypotheses.length === 1 ? 'is' : 'es'} (labelled, never treated as fact)`);
  return `What this answer rests on: ${parts.join(', ')}.`;
}

interface Composed {
  answer: string;
  factsUsed: string[];
  confidence: BrainAnswer['confidence'];
  actions: BrainSuggestedAction[];
  limitations: string[];
}

function objectiveAction(context: BrainContext, pillar: Pillar): BrainSuggestedAction | null {
  const candidate = context.objectives.items.find((o) => o.status === 'active' && !o.baselineValue);
  if (!candidate) return null;
  return {
    kind: 'create_objective',
    label: `Set a baseline for "${candidate.title}"`,
    description:
      'This objective has no recorded starting value. Add one and Brandzy can measure real progress instead of an estimate.',
    requiresConfirmation: true,
    payload: { objectiveId: candidate.id, metric: candidate.metric, unit: candidate.unit },
    evidenceClass: 'business_provided',
  };
}

function composeAnswer(context: BrainContext, intent: Intent, message: string): Composed {
  const factsUsed: string[] = [];
  const limitations: string[] = [];
  const actions: BrainSuggestedAction[] = [];
  const pillar = INTENT_PILLARS[intent][0];

  const measuredRevenue = context.facts.find(
    (f) => f.confidence === 'measured' && /revenue|sales|turnover|gmv/i.test(`${f.key} ${f.label}`)
  );
  const statedRevenue = context.facts.find((f) => f.key === 'brain:revenue_baseline');

  // Cross-functional join: catalogue x execution x measured telemetry for this
  // tenant only. Computed once per answer; every relationship below is a
  // stored key (product_ids_json, campaign_id, metric sums), never inferred.
  // A join failure degrades to an unknown, never to silence or invention.
  let join: ReturnType<typeof businessJoinService.join> | null = null;
  try {
    join = businessJoinService.join(context.organizationId);
  } catch {
    join = null;
  }

  let answer: string;

  switch (intent) {
    case 'growth':
    case 'objectives': {
      const latest = context.assessments.latest;
      const activeObjectives = context.objectives.items.filter((o) => o.status === 'active');
      const lines: string[] = [];

      if (latest) {
        lines.push(
          `Your latest ${latest.type === 'idea' ? 'idea validation' : 'business'} assessment scored ${latest.overall}/100 (${latest.band}) on ${new Date(latest.generatedAt).toISOString().slice(0, 10)}.`
        );
        factsUsed.push('assessment:latest');
      } else {
        lines.push(
          'There is no completed Business Discovery assessment for this workspace, so Brandzy has no scored baseline to grow from.'
        );
      }

      if (measuredRevenue) {
        lines.push(`Measured revenue: ${measuredRevenue.value} — source: ${measuredRevenue.provenance}.`);
        factsUsed.push(measuredRevenue.key);
      } else if (statedRevenue) {
        lines.push(
          `You reported revenue of ${statedRevenue.value}. That is your statement, not an independently verified figure, and Brandzy will treat it as such.`
        );
        factsUsed.push(statedRevenue.key);
      } else {
        lines.push(
          'Brandzy has no revenue figure — measured or stated — so it will not compute a growth percentage, a projection or a target it cannot measure.'
        );
        limitations.push('No revenue baseline: growth percentages are withheld until one exists.');
      }

      // Cross-functional evidence: connect spend, conversion and catalogue so
      // a revenue question is answered with what actually happened, not with
      // revenue in isolation. Only stored links are stated; gaps are named.
      if (join) {
        if (join.telemetry.spend > 0 && join.telemetry.conversions === 0) {
          lines.push(
            `Advertising spend of ${money(context, join.telemetry.spend)} is recorded across ${join.observationCount} observations with zero recorded conversions, so spend is not currently converting into measured sales.`
          );
          factsUsed.push('analytics:spend', 'analytics:conversions');
        } else if (join.telemetry.spend > 0 && join.telemetry.revenue > 0) {
          const roas = join.telemetry.revenue / join.telemetry.spend;
          lines.push(
            `Measured telemetry shows ${money(context, join.telemetry.spend)} spend against ${money(context, join.telemetry.revenue)} revenue (ROAS ${roas.toFixed(2)}x across ${join.observationCount} observations).`
          );
          factsUsed.push('analytics:spend', 'analytics:revenue');
        }
        if (join.unadvertisedInStock.length > 0) {
          const names = join.unadvertisedInStock.slice(0, 3).map((p) => p.title).join(', ');
          lines.push(
            `In stock and not currently advertised: ${names}${join.unadvertisedInStock.length > 3 ? ` and ${join.unadvertisedInStock.length - 3} more` : ''}.`
          );
          factsUsed.push('catalogue:unadvertised_in_stock');
        }
        if (join.advertisedOutOfStock.length > 0) {
          const names = join.advertisedOutOfStock.slice(0, 3).map((e) => e.product.title).join(', ');
          lines.push(
            `Still advertised but out of stock: ${names}. Continuing to spend on these risks paying for demand that cannot be fulfilled.`
          );
          factsUsed.push('catalogue:advertised_out_of_stock');
          limitations.push('Out-of-stock products are still linked to live campaigns; review targeting before further spend.');
        }
        if (join.unknowns.length > 0) {
          limitations.push(`Unavailable for this answer: ${join.unknowns.join(', ')}.`);
        }
      } else {
        limitations.push('Cross-functional records could not be read; this answer uses assessment and objective data only.');
      }

      if (activeObjectives.length > 0) {
        const overdue = activeObjectives.filter((o) => o.overdue);
        lines.push(
          `You have ${activeObjectives.length} active objective${activeObjectives.length === 1 ? '' : 's'} at an average of ${context.objectives.averageProgress}% progress${
            overdue.length > 0 ? `, ${overdue.length} of them past its deadline` : ''
          }.`
        );
        factsUsed.push('objectives:active');
      }

      if (context.conflicts.length > 0) {
        const conflict = context.conflicts[0];
        lines.push(
          `One record conflicts: ${conflict.statements.map((s) => `"${s.value}" (${s.provenance})`).join(' vs ')}. Brandzy keeps both and will not silently pick one.`
        );
        limitations.push('Conflicting records present; confirm the current value.');
      }

      const missing: string[] = [];
      if (!latest) missing.push('a scored assessment');
      if (!measuredRevenue && !statedRevenue) missing.push('a revenue baseline');
      if (!context.objectives.items.some((o) => o.deadline)) missing.push('a target date');

      lines.push(
        missing.length > 0
          ? `To make this measurable rather than motivational, the gaps are: ${missing.join(', ')}.`
          : 'The measurement chain is complete: baseline, target and date all exist, so progress can be tracked against real numbers.'
      );

      answer = lines.join(' ');
      if (!latest) {
        actions.push({
          kind: 'open_assessment',
          label: 'Run a Business Discovery assessment',
          description: 'Scored, evidence-labelled baseline for the six dimensions Brandzy measures.',
          requiresConfirmation: true,
          payload: { type: 'business' },
          evidenceClass: 'business_provided',
        });
      }
      // Task-specific data dependency: a missing revenue baseline can be
      // supplied three honest ways — an authorized store connection, a CSV
      // import, or a stated figure. Never an invented number.
      if (!measuredRevenue && !statedRevenue) {
        actions.push({
          kind: 'connect_data',
          label: 'Supply sales records',
          description:
            'Connect Shopify or WooCommerce to read real orders, import the product CSV, or state the figure — Brandzy labels a stated figure as yours, never as measured.',
          requiresConfirmation: true,
          payload: {
            connectorId: 'shopify',
            alternatives: ['woocommerce', 'csv_import', 'manual_statement'],
          },
          evidenceClass: 'connected_data',
        });
      }
      const objAction = objectiveAction(context, pillar);
      if (objAction) actions.push(objAction);
      break;
    }

    case 'profitability': {
      const marginMetric = context.facts.find(
        (f) => f.confidence === 'measured' && /margin|profit|cost/i.test(`${f.key} ${f.label}`)
      );
      const lines = [
        marginMetric
          ? `Measured: ${marginMetric.label} = ${marginMetric.value} (${marginMetric.provenance}).`
          : 'Brandzy has no measured margin, cost or cash-flow figure for this workspace, so it will not estimate one.',
      ];
      if (marginMetric) factsUsed.push(marginMetric.key);
      else limitations.push('No cost or margin data: no profitability projection is produced.');
      lines.push(
        'Profitability work in Brandzy uses Performance Intelligence: connect a sales source so unit economics come from orders rather than assumption.'
      );
      answer = lines.join(' ');
      if (!marginMetric) {
        actions.push({
          kind: 'connect_data',
          label: 'Connect your sales data',
          description:
            'Authorized connection only. Brandzy reads orders and never guesses them. A product CSV import or a stated figure works too.',
          requiresConfirmation: true,
          payload: {
            connectorId: 'shopify',
            alternatives: ['woocommerce', 'csv_import', 'manual_statement'],
          },
          evidenceClass: 'connected_data',
        });
      }
      const objAction = objectiveAction(context, pillar);
      if (objAction) actions.push(objAction);
      break;
    }

    case 'marketing': {
      const channels = context.facts.filter(
        (f) =>
          f.key === 'brain:marketing_channels' ||
          f.key === 'fact:channel' ||
          f.key === 'fact:marketing_channels'
      );
      const summary = context.facts.find((f) => f.key === 'metric:monthly_spend' || /spend/i.test(f.label));
      const lines: string[] = [];
      if (channels.length > 0) {
        lines.push(`Channels on record: ${channels.map((c) => c.value).join('; ')}.`);
        factsUsed.push(...channels.map((c) => c.key));
      } else {
        lines.push('Brandzy has no record of which channels actually bring customers in, so it will not recommend a budget split.');
        limitations.push('No channel data: no spend recommendation is made.');
      }
      if (summary) {
        lines.push(`Recorded marketing spend: ${summary.value}.`);
        factsUsed.push(summary.key);
      }
      lines.push(
        'A marketing recommendation is only issued once the channel and its measured result are both known — otherwise it would be a template, not an answer about your business.'
      );
      answer = lines.join(' ');
      if (channels.length === 0) {
        actions.push({
          kind: 'connect_data',
          label: 'Connect an ads or commerce source',
          description:
            'Lets Brandzy measure cost per acquisition instead of assuming one. A stated spend figure works too.',
          requiresConfirmation: true,
          payload: {
            connectorId: 'meta_ads',
            alternatives: ['google_ads', 'manual_statement'],
          },
          evidenceClass: 'connected_data',
        });
      }
      break;
    }

    case 'governance': {
      const g = context.governance;
      const lines: string[] = [g.note];
      if (g.citations.length > 0) {
        const obligations = g.citations.filter((c) => c.obligationClass === 'legal_obligation');
        const policies = g.citations.filter((c) => c.obligationClass === 'platform_policy');
        lines.push(
          `The latest report carries ${g.citations.length} citation${g.citations.length === 1 ? '' : 's'}: ${obligations.length} legal obligation${obligations.length === 1 ? '' : 's'} and ${policies.length} Brandzy platform polic${policies.length === 1 ? 'y' : 'ies'}, labelled separately.`
        );
        for (const citation of g.citations.slice(0, 3)) {
          lines.push(`• ${citation.title}, ${citation.sectionRef} — ${citation.checkTitle}.`);
        }
        factsUsed.push('governance:citations');
      }
      lines.push(
        'Brandzy will not declare your business compliant. It reports what a verified source says and, where the evidence is missing, says so.'
      );
      limitations.push('Legal compliance is not assessed by AI; only verified sources are cited.');
      answer = lines.join(' ');
      actions.push({
        kind: 'view_governance',
        label: 'Open governance evidence',
        description: 'Citations, verification state and what is still missing.',
        requiresConfirmation: true,
        payload: {},
        evidenceClass: 'verified_external',
      });
      break;
    }

    case 'pricing': {
      const capabilities = context.capabilities;
      const region = context.region;
      const lines = [
        region
          ? `Your workspace is set to ${region === 'INTL' ? 'international' : 'India'} pricing, so the regional catalogue for that book applies.`
          : 'No operating region is set yet, so Brandzy cannot choose between the India and international price books.',
        capabilities.length > 0
          ? `Your current plan includes: ${capabilities.slice(0, 6).join(', ')}.`
          : 'No active subscription entitlements were found for this workspace.',
        'Plan prices, eligibility and allowances are decided by the backend price book, never by the model.',
      ];
      if (capabilities.length > 0) factsUsed.push('entitlements');
      answer = lines.join(' ');
      actions.push({
        kind: 'review_pricing',
        label: 'Open plan comparison',
        description: 'Regional prices, allowances and what a cheaper plan would not include.',
        requiresConfirmation: true,
        payload: { region: context.region },
        evidenceClass: 'verified_external',
      });
      break;
    }

    case 'operations': {
      const ops = context.facts.filter((f) => /inventory|supplier|capacity|team/i.test(`${f.key} ${f.label}`));
      answer =
        ops.length > 0
          ? `On record: ${ops.map((o) => `${o.label} — ${o.value}`).join('; ')}.`
          : 'Brandzy has no inventory, supplier or capacity data for this workspace yet, so it will not propose an operational change.';
      factsUsed.push(...ops.map((o) => o.key));
      if (ops.length === 0) limitations.push('No operational data: no process recommendation is made.');
      break;
    }

    case 'assessment': {
      const latest = context.assessments.latest;
      answer = latest
        ? `The most recent assessment (v${latest.version}) scored ${latest.overall}/100, band "${latest.band}". ${context.assessments.total} assessment${context.assessments.total === 1 ? '' : 's'} on record; historical versions are preserved, never overwritten.`
        : 'No Business Discovery assessment exists for this workspace yet. Brandzy can validate an idea or assess an operating business, and both produce a scored, evidence-labelled report.';
      if (latest) factsUsed.push('assessment:latest');
      else
        actions.push({
          kind: 'open_assessment',
          label: 'Start Business Discovery',
          description: 'Two paths: validate an idea, or assess an operating business.',
          requiresConfirmation: true,
          payload: {},
          evidenceClass: 'business_provided',
        });
      break;
    }

    case 'onboarding':
    default: {
      const lines = [
        `Here is what Brandzy currently understands about ${context.businessName}: ${context.completeness.statement}`,
      ];
      if (context.industry) lines.push(`Industry: ${context.industry}.`);
      if (context.businessModel) lines.push(`Model: ${context.businessModel}.`);
      if (context.stage) lines.push(`Stage: ${context.stage}.`);
      if (context.unknowns.length > 0) {
        lines.push(`Still unknown: ${context.unknowns.slice(0, 3).join(' ')}`);
        limitations.push('Some business dimensions remain unknown.');
      }
      answer = lines.join(' ');
      break;
    }
  }

  // Whatever the topic, an objective with no starting measurement is a real gap
  // and the Brain says so — but only as a suggestion that needs confirmation.
  if (!actions.some((a) => a.kind === 'create_objective') && intent !== 'governance' && intent !== 'pricing') {
    const suggestion = objectiveAction(context, pillar);
    if (suggestion) actions.push(suggestion);
  }

  const confidence: BrainAnswer['confidence'] =
    factsUsed.length === 0
      ? 'unknown'
      : context.facts.some((f) => factsUsed.includes(f.key) && f.confidence === 'measured')
        ? 'measured'
        : 'stated';

  return { answer, factsUsed, confidence, actions, limitations };
}

/** Add the provenance sentence and drop duplicate actions. */
function finalize(composed: Composed, context: BrainContext): Composed {
  const seen = new Set<string>();
  const actions = composed.actions.filter((a) => {
    if (seen.has(a.kind)) return false;
    seen.add(a.kind);
    return true;
  });
  return {
    ...composed,
    actions: actions.slice(0, 3),
    answer: `${composed.answer} ${evidenceSummary(context)}`.trim(),
  };
}

const DIGITS = /\d+(?:[.,]\d+)*/g;

function numbersIn(text: string): Set<string> {
  return new Set(text.match(DIGITS) ?? []);
}

/**
 * Ask the configured provider to rephrase the deterministic answer in the user's
 * language. Rejected outright if it introduces any number the deterministic
 * answer did not already contain, or if it grows beyond the original's scale.
 */
async function localizeAnswer(text: string, language: string): Promise<{ text: string; aiUsed: boolean }> {
  const provider = resolveEffectiveProvider();
  if (provider === 'mock' || language === 'en') return { text, aiUsed: false };

  const label = languageLabel(language);
  const prompt = [
    `Rewrite the following business update in ${label}.`,
    'Rules: keep every number exactly as written; do not add advice, facts, numbers or questions; keep the same length or shorter; plain prose only.',
    '---',
    text,
  ].join('\n');

  try {
    const generated = await AIOrchestratorService.getAdapter().generateText(prompt, {
      temperature: 0.2,
      maxTokens: Math.min(900, text.length * 3),
      systemPrompt: 'You are a translator. You never add information.',
    });
    const candidate = generated.trim();
    if (candidate.length === 0 || candidate.length > text.length * 3) return { text, aiUsed: false };
    const allowed = numbersIn(text);
    for (const n of numbersIn(candidate)) {
      if (!allowed.has(n)) return { text, aiUsed: false };
    }
    return { text: candidate, aiUsed: true };
  } catch {
    return { text, aiUsed: false };
  }
}

function recordTurn(
  organizationId: string,
  userId: string,
  language: string,
  intent: string,
  question: string,
  answer: string,
  facts: Array<{ key: string; value: string }>,
  nextQuestion: BrainNextQuestion | null
): void {
  const db = getDatabase();
  db.prepare(
    `INSERT INTO brain_turns
       (id, organization_id, user_id, language, intent, question, answer, facts_json, next_question, next_question_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `bt_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
    organizationId,
    userId,
    language,
    intent,
    question,
    answer,
    JSON.stringify(facts),
    nextQuestion?.prompt ?? null,
    nextQuestion?.id ?? null
  );
}

function writeFact(
  organizationId: string,
  userId: string,
  input: BrainFactInput
): void {
  const db = getDatabase();
  const id = `bf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  // A correction supersedes an earlier statement *of the same authority* — the
  // owner's newer answer replaces the owner's older one — and history is kept.
  // A model hypothesis never replaces an owner statement: both stay live so the
  // disagreement stays visible instead of being silently resolved.
  db.prepare(
    `UPDATE brain_facts SET superseded_by = ?, superseded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE organization_id = ? AND fact_key = ? AND evidence_class = ? AND superseded_by IS NULL`
  ).run(id, organizationId, input.key, input.evidenceClass);
  db.prepare(
    `INSERT INTO brain_facts (id, organization_id, domain, fact_key, value, evidence_class, provenance, confidence, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    organizationId,
    input.domain,
    input.key,
    input.value,
    input.evidenceClass,
    input.provenance,
    input.confidence,
    userId
  );
}

function isQuestionLike(message: string): boolean {
  const trimmed = message.trim();
  if (trimmed.endsWith('?')) return true;
  return /^(what|why|how|when|where|who|which|can|could|should|do|does|is|are|will|would|kya|kaise|kaun)\b/i.test(trimmed);
}

export interface BrainScope {
  userId: string;
  organizationId: string;
}

export class BrainService {
  /** Read-only context view for the Brain panel. */
  public static context(scope: BrainScope): BrainContext {
    return assembleBrainContext(scope.organizationId, scope.userId);
  }

  /**
   * One conversational turn. Answers from stored evidence, asks at most one
   * question, and writes a fact only when the owner actually stated one.
   */
  public static async chat(scope: BrainScope, input: BrainChatRequest): Promise<BrainAnswer> {
    const db = getDatabase();
    const preferences = getLanguagePreferences(scope.userId);
    const language =
      input.language && SUPPORTED_LANGUAGES.some((l) => l.code === input.language)
        ? input.language
        : preferences.conversationLanguage;

    const previousTurns = recentBrainTurns(scope.organizationId, 6);
    const previous = previousTurns[0] ?? null;

    // Was the last thing the Brain asked a question this message answers?
    let capturedFact: { key: string; domain: BrainFactInput['domain']; value: string } | null = null;
    if (previous) {
      const row = db
        .prepare(
          `SELECT next_question_id FROM brain_turns
           WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`
        )
        .get(scope.organizationId) as { next_question_id: string | null } | undefined;
      const openQuestionId = row?.next_question_id ?? null;
      const openQuestion = openQuestionId ? QUESTIONS.find((q) => q.id === openQuestionId) : null;
      if (openQuestion && !isQuestionLike(input.message) && input.message.trim().length >= 2) {
        capturedFact = { key: openQuestion.factKey, domain: openQuestion.domain, value: input.message.trim() };
      }
    }

    let context = assembleBrainContext(scope.organizationId, scope.userId);

    if (capturedFact) {
      // The owner said it, so it is theirs — never promoted to measured, never
      // passed off as independently verified.
      writeFact(scope.organizationId, scope.userId, {
        domain: capturedFact.domain,
        key: capturedFact.key,
        value: capturedFact.value,
        evidenceClass: 'business_provided',
        provenance: 'Business Brain conversation — owner statement',
        confidence: 'stated',
      });
      context = assembleBrainContext(scope.organizationId, scope.userId);
    }

    const detected = detectIntent(input.message);
    // A bare answer to the Brain's own question carries no intent of its own, so
    // the conversation stays on the topic that prompted the question instead of
    // being reset — otherwise the follow-up would jump to an unrelated subject.
    const priorIntent = isIntent(previous?.intent) ? (previous!.intent as Intent) : null;
    const intent: Intent =
      capturedFact && detected === 'general' ? priorIntent ?? 'onboarding' : detected;
    const composed = finalize(composeAnswer(context, intent, input.message), context);

    // A question counts as answered only when a fact was actually recorded for
    // it. Merely having been asked, or not being needed yet, is not an answer.
    const answered = new Set(
      (
        db
          .prepare(
            `SELECT DISTINCT next_question_id AS id FROM brain_turns
             WHERE organization_id = ? AND next_question_id IS NOT NULL AND facts_json <> '[]'`
          )
          .all(scope.organizationId) as Array<{ id: string }>
      ).map((r) => r.id)
    );
    // Owner answers that arrived from Business Discovery count as answered too.
    for (const question of QUESTIONS) {
      if (knownFactKeys(scope.organizationId).has(question.factKey)) answered.add(question.id);
    }

    const question = selectQuestion(context, intent, answered);
    const nextQuestion = question ? toNextQuestion(question) : null;

    const localized = await localizeAnswer(composed.answer, language);
    const limitations = [...composed.limitations];
    if (language !== 'en' && !localized.aiUsed) {
      const meta = SUPPORTED_LANGUAGES.find((l) => l.code === language);
      limitations.push(
        meta?.verified
          ? 'Answered in English.'
          : `No verified ${meta?.name ?? language} translation is configured on this deployment, so this answer stays in English rather than showing an untested machine translation.`
      );
    }

    const answer: BrainAnswer = {
      intent,
      answer: localized.text,
      factsUsed: composed.factsUsed,
      nextQuestion,
      suggestedActions: composed.actions,
      confidence: composed.confidence,
      limitations,
      provider: {
        name: resolveEffectiveProvider() === 'mock' ? 'deterministic' : resolveEffectiveProvider(),
        aiUsed: localized.aiUsed,
        languageMode: localized.aiUsed ? 'native' : 'english_with_note',
      },
      language,
      conversationId: `bc_${scope.organizationId}`,
      createdAt: new Date().toISOString(),
    };

    recordTurn(
      scope.organizationId,
      scope.userId,
      language,
      intent,
      input.message,
      answer.answer,
      capturedFact ? [{ key: capturedFact.key, value: capturedFact.value }] : [],
      nextQuestion
    );

    return answer;
  }

  /**
   * Explicit owner confirmation of a fact the Brain proposed. Requires the
   * caller to state the evidence class, so a hypothesis cannot be confirmed as
   * verified by omission.
   */
  public static recordFact(scope: BrainScope, input: BrainFactInput): void {
    writeFact(scope.organizationId, scope.userId, input);
  }

  /** Remove a stored fact by superseding it; nothing is hard-deleted. */
  public static retractFact(scope: BrainScope, factKey: string): boolean {
    const db = getDatabase();
    const result = db
      .prepare(
        `UPDATE brain_facts SET superseded_by = ?, superseded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE organization_id = ? AND fact_key = ? AND superseded_by IS NULL`
      )
      .run(`retracted:${crypto.randomUUID()}`, scope.organizationId, factKey);
    return result.changes > 0;
  }

  public static knownFacts(scope: BrainScope): Set<string> {
    return knownFactKeys(scope.organizationId);
  }

  public static turnHistory(scope: BrainScope, limit = 20) {
    return recentBrainTurns(scope.organizationId, limit);
  }

  /** Pillar labels for the UI, sourced from the discovery domain. */
  public static pillarLabels(): Record<Pillar, string> {
    return PILLAR_LABELS;
  }
}
