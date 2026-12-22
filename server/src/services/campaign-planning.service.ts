import crypto from 'node:crypto';
import { z } from 'zod';
import { getDatabase, runTransaction } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';

/**
 * Natural-language campaign planning.
 *
 * Design rule: the plan is DERIVED, not generated. Intent is parsed with
 * deterministic keyword/regex rules over the user's own words, and every plan
 * field is filled from the organization's verified profile, products, facts
 * and integrations — or explicitly marked as an assumption / open question.
 * The AI adapter is never asked to invent business facts: with the default
 * deterministic-mock provider it would return canned "Brandzy Sample
 * Enterprise" facts unrelated to the merchant, so the planner does not call
 * it at all. Optional AI copy enrichment can be layered later behind an
 * explicit provider-availability check.
 *
 * Pipeline: text → intent → grounded plan (+ assumptions + questions) →
 * clarification OR persisted draft (lifecycle 'draft') + plan version 1 →
 * owner review → approval (binds plan version) → governed execution.
 */

export const SUPPORTED_PLAN_CHANNELS = ['instagram', 'facebook', 'email'] as const;
export type PlanChannel = (typeof SUPPORTED_PLAN_CHANNELS)[number];

const KNOWN_UNSUPPORTED_CHANNELS = [
  'tiktok',
  'youtube',
  'google ads',
  'google',
  'whatsapp',
  'sms',
  'twitter',
  'x (twitter)',
  'pinterest',
  'snapchat',
  'linkedin',
];

export type ObjectiveKind =
  | 'retention'
  | 'launch'
  | 'acquisition'
  | 'conversion'
  | 'sale'
  | 'awareness'
  | 'other';

export interface ParsedCampaignIntent {
  rawText: string;
  objectiveKind: ObjectiveKind | null;
  objectiveSummary: string | null;
  audienceHint: string | null;
  channels: PlanChannel[];
  unsupportedChannels: string[];
  budgetMinorUnits: number | null;
  budgetCurrency: string | null;
  budgetExplicit: boolean;
  durationDays: number | null;
  occasion: string | null;
  productHints: string[];
  wantsPublish: boolean;
  isRevision: boolean;
}

export interface CampaignPlan {
  name: string;
  objective: string;
  objectiveKind: string;
  targetAudience: string;
  targetChannels: string[];
  unsupportedChannels: string[];
  productIds: string[];
  budgetAllocated: number;
  currency: string;
  startDate: string;
  endDate: string;
  successMetrics: Array<{ metric: string; target: string; method: string }>;
  creativeDirection: string[];
  callToAction: string;
  assumptions: string[];
  risks: string[];
  requiredPermissions: string[];
  evidenceRefs: string[];
  confidence: 'high' | 'medium' | 'low';
}

/** Guard: a plan missing required structure is never persisted. */
export const CampaignPlanSchema = z.object({
  name: z.string().min(2),
  objective: z.string().min(5),
  objectiveKind: z.string().min(1),
  targetAudience: z.string().min(3),
  targetChannels: z.array(z.string()).min(1),
  unsupportedChannels: z.array(z.string()).default([]),
  productIds: z.array(z.string()).default([]),
  budgetAllocated: z.number().min(0),
  currency: z.string().min(1),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  successMetrics: z.array(z.object({ metric: z.string(), target: z.string(), method: z.string() })).default([]),
  creativeDirection: z.array(z.string()).default([]),
  callToAction: z.string().default(''),
  assumptions: z.array(z.string()).default([]),
  risks: z.array(z.string()).default([]),
  requiredPermissions: z.array(z.string()).default([]),
  evidenceRefs: z.array(z.string()).default([]),
  confidence: z.enum(['high', 'medium', 'low']),
});

export interface PlanQuestion {
  field: string;
  question: string;
  severity: 'blocking' | 'refinement';
}

export type PlanFromTextResult =
  | {
      status: 'draft_created';
      campaign: any;
      planVersion: number;
      plan: CampaignPlan;
      questions: PlanQuestion[];
      publishNote: string | null;
      deduplicated: boolean;
    }
  | { status: 'needs_clarification'; questions: PlanQuestion[]; parsedIntent: ParsedCampaignIntent };

interface OrgContext {
  profile: any | null;
  products: Array<{ id: string; title: string; category: string; price: number; currency: string }>;
  facts: Array<{ id: string; category: string; statement: string; fact_type: string; confidence: number }>;
  integrations: Array<{ provider: string; status: string }>;
  /** Merchant-declared voice preferences from persistent memory (never inferred). */
  preferences: string[];
}

const STOPWORDS = new Set(
  'a,an,the,for,our,my,with,and,from,that,this,these,those,who,have,has,had,been,are,was,were,will,would,should,could,can,not,no,do,does,all,new,own,into,over,under,more,most,some,such,than,then,there,their,they,them,its,itself,also,just,like,get,make,made,create,plan,run,campaign,help,bring,back,give,giveaway'.split(',')
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9₹$%\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function containsAny(haystack: string, needles: string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

export class CampaignPlanningService {
  // -------------------------------------------------------------------------
  // Intent parsing (deterministic)
  // -------------------------------------------------------------------------

  public parseIntent(text: string): ParsedCampaignIntent {
    const rawText = text;
    const lower = ` ${text.toLowerCase()} `;

    let objectiveKind: ObjectiveKind | null = null;
    if (
      containsAny(lower, [
        'bring back', 'win back', 'winback', 're-engage', 'reengage', 'lapsed', "haven't ordered",
        "haven't purchased", 'has not ordered', 'inactive customers', 'previous customers', 'existing customers',
        'repeat', 'retention', 'drop-off', 'dropoff', 'churn',
      ])
    ) {
      objectiveKind = 'retention';
    } else if (containsAny(lower, ['launch', 'new collection', 'new product', 'introducing', 'just arrived', 'debut'])) {
      objectiveKind = 'launch';
    } else if (
      containsAny(lower, ['new customers', 'acquire', 'acquisition', 'grow audience', 'followers', 'grow our', 'reach new'])
    ) {
      objectiveKind = 'acquisition';
    } else if (containsAny(lower, ['conversion', 'checkout', 'cart abandon', 'improve sales funnel', 'turn visitors'])) {
      objectiveKind = 'conversion';
    } else if (containsAny(lower, ['sale', 'discount', 'offer', 'clearance', 'festive offer', 'deal '])) {
      objectiveKind = 'sale';
    } else if (containsAny(lower, ['awareness', 'brand', 'announce', 'spotlight', 'story'])) {
      objectiveKind = 'awareness';
    } else if (lower.trim().length >= 12) {
      objectiveKind = 'other';
    }

    const channels: PlanChannel[] = [];
    for (const ch of SUPPORTED_PLAN_CHANNELS) {
      if (lower.includes(ch)) channels.push(ch);
    }
    // "social" without a named network maps to the supported social channels.
    if (channels.length === 0 && (lower.includes('social media') || lower.includes('socials'))) {
      channels.push('instagram', 'facebook');
    }

    const unsupportedChannels = KNOWN_UNSUPPORTED_CHANNELS.filter((c) => lower.includes(c));
    // Avoid flagging "google" inside unrelated words is handled by spacing; keep list conservative.
    const filteredUnsupported = unsupportedChannels.filter((c) => {
      if (c === 'google') return lower.includes('google ads') || lower.includes('google ad ');
      if (c === 'x (twitter)') return false;
      return true;
    });

    // Budget: only treated as money when a budget/spend word is nearby OR a
    // currency symbol is present. Bare numbers are never assumed to be budgets.
    let budgetMinorUnits: number | null = null;
    let budgetCurrency: string | null = null;
    let budgetExplicit = false;
    const moneyRe = /([₹$]|rs\.?|inr|usd)?\s?([\d,]+(?:\.\d+)?)\s?(k|thousand|thousands|lakh|lakhs|l)?\b/gi;
    let m: RegExpExecArray | null;
    while ((m = moneyRe.exec(text)) !== null) {
      const symbol = (m[1] || '').toLowerCase();
      const amount = parseFloat(m[2].replace(/,/g, ''));
      const mult = m[3]
        ? /^(k|thousand|thousands)$/i.test(m[3])
          ? 1000
          : 100000
        : 1;
      const windowStart = Math.max(0, (m.index || 0) - 60);
      const context = text.slice(windowStart, (m.index || 0) + m[0].length + 60).toLowerCase();
      const hasBudgetWord = /budget|spend|spending|allocate|allocation|ad\s?spend/.test(context);
      const hasSymbol = symbol.length > 0;
      if (!hasBudgetWord && !hasSymbol) continue;
      if (!Number.isFinite(amount) || amount <= 0) continue;
      budgetMinorUnits = Math.round(amount * mult * 100);
      budgetCurrency = symbol === '₹' || symbol === 'rs' || symbol === 'rs.' || symbol === 'inr' ? 'INR' : symbol === '$' || symbol === 'usd' ? 'USD' : null;
      budgetExplicit = true;
      break;
    }

    let durationDays: number | null = null;
    const weekMatch = lower.match(/(\d+)\s?-?\s?weeks?/);
    const explicitTwoWeek = /two-?week|fortnight|2-?week/.test(lower);
    const dayMatch = lower.match(/(\d+)\s?days?/);
    if (explicitTwoWeek) durationDays = 14;
    else if (weekMatch) durationDays = Math.min(90, parseInt(weekMatch[1], 10) * 7);
    else if (dayMatch) durationDays = Math.min(90, parseInt(dayMatch[1], 10));
    else if (lower.includes('month')) durationDays = 30;

    const occasions = ['diwali', 'christmas', 'eid', 'new year', 'valentine', 'holi', 'black friday', 'navratri', 'dussehra'];
    const occasion = occasions.find((o) => lower.includes(o)) || null;

    const wantsPublish = /\bpublish\b|go\s?live|make it live|launch it|send it( out)?|schedule it|post it/.test(lower);

    const isRevision = /\b(revise|revision|revise it|change|update|instead|more premium|less|reduce the discount|previous|last campaign|that campaign|makeover)\b/.test(lower);

    return {
      rawText,
      objectiveKind,
      objectiveSummary: null,
      audienceHint: this.extractAudienceHint(lower),
      channels,
      unsupportedChannels: filteredUnsupported,
      budgetMinorUnits,
      budgetCurrency,
      budgetExplicit,
      durationDays,
      occasion,
      productHints: [],
      wantsPublish,
      isRevision,
    };
  }

  private extractAudienceHint(lower: string): string | null {
    if (/previous|existing|lapsed|repeat|haven't|has not|inactive|drop-?off|win back|bring back/.test(lower)) {
      return 'previous purchasers (lapsed)';
    }
    if (/new customers|acquire|followers|prospects|lookalike/.test(lower)) return 'prospective customers';
    if (/women|men\b|mothers|fathers|students|professionals|brides|grooms|athletes|runners|cyclists/.test(lower)) {
      const hit = lower.match(/women|men\b|mothers|fathers|students|professionals|brides|grooms|athletes|runners|cyclists/);
      return hit ? `${hit[0]} segment (as described)` : null;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Context loading (verified org data only)
  // -------------------------------------------------------------------------

  private loadContext(organizationId: string): OrgContext {
    const db = getDatabase();
    const profile = db
      .prepare(`SELECT * FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1`)
      .get(organizationId) as any;
    const products = db
      .prepare(
        `SELECT id, title, category, price, currency FROM products
         WHERE organization_id = ? AND availability_status = 'in_stock' ORDER BY title LIMIT 10`
      )
      .all(organizationId) as OrgContext['products'];
    const facts = db
      .prepare(
        `SELECT id, category, statement, fact_type, confidence FROM business_facts
         WHERE organization_id = ? AND is_active = 1 ORDER BY confidence DESC LIMIT 20`
      )
      .all(organizationId) as OrgContext['facts'];
    let integrations: OrgContext['integrations'] = [];
    try {
      integrations = db
        .prepare(`SELECT provider, status FROM integrations WHERE organization_id = ?`)
        .all(organizationId) as OrgContext['integrations'];
    } catch {
      integrations = [];
    }
    // Shared business context: a voice the merchant declared in conversation
    // outranks the profile default, because it is newer and explicitly stated.
    // Read lazily so a memory-table failure degrades to the profile default
    // instead of breaking campaign planning.
    let preferences: string[] = [];
    try {
      preferences = merchantMemoryService
        .list(organizationId, { kinds: ['merchant_preference'], limit: 5 })
        .map((m) => m.statement)
        .filter((s) => s.trim().length > 0);
    } catch {
      preferences = [];
    }
    return { profile, products, facts, integrations, preferences };
  }

  private matchProducts(intent: ParsedCampaignIntent, ctx: OrgContext): Array<{ id: string; title: string }> {
    const inputTokens = new Set(tokens(intent.rawText));
    const matched: Array<{ id: string; title: string }> = [];
    for (const p of ctx.products) {
      const titleTokens = tokens(p.title);
      if (titleTokens.length === 0) continue;
      const overlap = titleTokens.filter((t) => inputTokens.has(t)).length;
      if (overlap >= Math.max(1, Math.floor(titleTokens.length / 2))) {
        matched.push({ id: p.id, title: p.title });
      }
    }
    return matched;
  }

  // -------------------------------------------------------------------------
  // Plan construction
  // -------------------------------------------------------------------------

  public planFromText(
    organizationId: string,
    userId: string,
    input: { text: string; campaignId?: string; strategyId?: string; clientRequestId?: string },
    correlationId?: string
  ): PlanFromTextResult {
    const db = getDatabase();
    const text = (input.text || '').trim();
    if (text.length < 3) {
      return {
        status: 'needs_clarification',
        questions: [{ field: 'request', question: 'What should this campaign achieve, and on which channels?', severity: 'blocking' }],
        parsedIntent: this.parseIntent(''),
      };
    }

    // Retry safety: the same client request key returns the original draft.
    if (input.clientRequestId) {
      const existing = db
        .prepare(`SELECT * FROM campaigns WHERE organization_id = ? AND client_request_id = ?`)
        .get(organizationId, input.clientRequestId) as any;
      if (existing) {
        const version = this.latestVersion(existing.id);
        return {
          status: 'draft_created',
          campaign: existing,
          planVersion: version?.version || 0,
          plan: JSON.parse(version?.plan_json || '{}'),
          questions: JSON.parse(version?.questions_json || '[]'),
          publishNote: null,
          deduplicated: true,
        };
      }
    }

    // Revision path: the text amends an existing campaign.
    if (input.campaignId) {
      return this.reviseCampaign(organizationId, userId, input.campaignId, text, correlationId);
    }

    const intent = this.parseIntent(text);
    const ctx = this.loadContext(organizationId);

    // Strategy conversion: seed objective/audience/channels from the strategy row.
    if (input.strategyId) {
      const strategy = db
        .prepare(`SELECT * FROM marketing_strategies WHERE organization_id = ? AND id = ?`)
        .get(organizationId, input.strategyId) as any;
      if (!strategy) {
        throw new Error(`Strategy '${input.strategyId}' was not found for this organization.`);
      }
      return this.createDraftFromStrategy(organizationId, userId, strategy, intent, text, input.clientRequestId, correlationId, ctx);
    }

    const questions = this.clarify(intent, ctx);

    // Essentials for a draft: an inferable objective AND at least one channel.
    if (!intent.objectiveKind || intent.channels.length === 0) {
      return { status: 'needs_clarification', questions, parsedIntent: intent };
    }

    const plan = this.buildPlan(intent, ctx, text);
    CampaignPlanSchema.parse(plan);

    const campaign = this.persistDraft(organizationId, userId, plan, {
      inputText: text,
      source: 'natural_language',
      clientRequestId: input.clientRequestId,
      correlationId,
    });

    return {
      status: 'draft_created',
      campaign,
      planVersion: 1,
      plan,
      questions,
      publishNote: intent.wantsPublish
        ? 'Publish was requested, but Brandzy never publishes from a raw request. The draft is saved for owner review and approval first.'
        : null,
      deduplicated: false,
    };
  }

  private clarify(intent: ParsedCampaignIntent, ctx: OrgContext): PlanQuestion[] {
    const questions: PlanQuestion[] = [];
    if (!intent.objectiveKind) {
      questions.push({
        field: 'objective',
        question: 'What should this campaign achieve — win back past buyers, launch something new, find new customers, or lift conversions?',
        severity: 'blocking',
      });
    }
    if (intent.channels.length === 0) {
      const preferred = ctx.profile?.preferred_channels;
      questions.push({
        field: 'channels',
        question: preferred
          ? `Which channels should it run on? Your profile leans toward ${preferred}.`
          : 'Which channels should it run on — Instagram, Facebook, or email?',
        severity: 'blocking',
      });
    }
    if (intent.channels.length > 0 && !intent.budgetExplicit && intent.objectiveKind !== 'awareness') {
      questions.push({
        field: 'budget',
        question: 'What budget is available for this campaign? (A draft can still be saved with ₹0/organic reach assumed.)',
        severity: 'refinement',
      });
    }
    return questions;
  }

  private buildPlan(intent: ParsedCampaignIntent, ctx: OrgContext, text: string): CampaignPlan {
    const assumptions: string[] = [];
    const risks: string[] = [];
    const evidenceRefs: string[] = [];

    // Audience: verified profile/facts first, hint second, assumption last.
    let audience = '';
    if (ctx.profile?.target_audience) {
      audience = ctx.profile.target_audience;
      evidenceRefs.push('profile:target_audience');
    }
    const factAudience = ctx.facts.find((f) => f.category === 'audience' && f.fact_type === 'confirmed_fact');
    if (!audience && factAudience) {
      audience = factAudience.statement;
      evidenceRefs.push(`fact:${factAudience.id}`);
    }
    if (!audience && intent.audienceHint) {
      audience = intent.audienceHint;
      assumptions.push(`Audience taken from your description ("${intent.audienceHint}"); confirm who exactly qualifies.`);
    }
    if (!audience) {
      audience = 'Unconfirmed — define before approval';
      assumptions.push('No audience on file and none described; the draft needs an audience before review.');
    }
    if (intent.objectiveKind === 'retention') {
      assumptions.push('Lapsed is defined as no order in the last 90 days — confirm or adjust this window.');
    }

    // Products: name matches win; best-seller language without sales data
    // uses the catalogue with an explicit assumption; otherwise catalogue-wide.
    const matched = this.matchProducts(intent, ctx);
    let productIds: string[] = matched.map((p) => p.id);
    for (const p of matched) evidenceRefs.push(`product:${p.id}`);
    if (productIds.length === 0 && ctx.products.length > 0) {
      const wantsBest = /best-?sell|top|flagship|hero product/.test(text.toLowerCase());
      productIds = ctx.products.map((p) => p.id);
      for (const p of ctx.products) evidenceRefs.push(`product:${p.id}`);
      assumptions.push(
        wantsBest
          ? 'No sales ranking is available, so "best-selling" could not be resolved; the draft covers the in-stock catalogue — pick the actual products.'
          : 'No specific products were named; the draft covers the in-stock catalogue — narrow it down.'
      );
    }
    if (ctx.products.length === 0) {
      assumptions.push('The catalogue has no in-stock products on file, so the draft references no products.');
    }

    // Budget / currency: explicit parse wins; otherwise 0 with an assumption.
    let budget = intent.budgetMinorUnits ?? 0;
    let currency = intent.budgetCurrency;
    if (!currency) {
      const currencies = [...new Set(ctx.products.map((p) => p.currency))];
      currency = currencies.length === 1 ? currencies[0] : 'USD';
      if (intent.budgetExplicit) assumptions.push(`Budget currency was not stated; assumed ${currency} from the catalogue.`);
    }
    if (!intent.budgetExplicit) {
      assumptions.push('No budget was stated; the draft assumes organic reach (0 spend) until you set one.');
    }

    // Dates: schema requires them; placeholders are assumptions, not facts.
    const durationDays = intent.durationDays ?? 14;
    if (!intent.durationDays) assumptions.push('No duration was stated; the draft assumes a 2-week flight — confirm the schedule.');
    const start = new Date();
    const end = new Date(start.getTime() + durationDays * 24 * 3600 * 1000);
    const startDate = start.toISOString().substring(0, 10);
    const endDate = end.toISOString().substring(0, 10);
    assumptions.push('Start/end dates are placeholders — confirm the real schedule before approval.');

    const channelLabel = intent.channels.map((c) => c[0].toUpperCase() + c.slice(1)).join(' + ');
    const kindLabel =
      intent.objectiveKind === 'retention'
        ? 'Win-Back'
        : intent.objectiveKind === 'launch'
          ? 'Launch'
          : intent.objectiveKind === 'acquisition'
            ? 'Acquisition'
            : intent.objectiveKind === 'conversion'
              ? 'Conversion'
              : intent.objectiveKind === 'sale'
                ? 'Sale'
                : intent.objectiveKind === 'awareness'
                  ? 'Awareness'
                  : 'Promotion';
    const occasionLabel = intent.occasion ? intent.occasion.split(' ').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') + ' ' : '';
    const name = `${occasionLabel}${kindLabel} — ${channelLabel}`.substring(0, 120);

    const objective =
      intent.objectiveKind === 'other'
        ? `${text.trim().substring(0, 140)}${text.trim().length > 140 ? '…' : ''}`
        : this.objectiveText(intent, ctx, audience);

    const successMetrics = this.metricsFor(intent.objectiveKind || 'other');
    const creativeDirection = this.creativeFor(intent, ctx);
    const callToAction = intent.channels.includes('email') ? 'Claim your offer' : 'Shop now';

    const requiredPermissions = ['Campaign approval requires an owner or admin role.'];
    if (intent.unsupportedChannels.length > 0) {
      risks.push(
        `Requested channel(s) ${intent.unsupportedChannels.join(', ')} are not supported by Brandzy publishing — the plan covers ${channelLabel} only.`
      );
    }
    const connectedProviders = new Set(ctx.integrations.filter((i) => i.status === 'active').map((i) => i.provider));
    if (!connectedProviders.has('shopify') && intent.objectiveKind === 'retention') {
      risks.push('Win-back targeting needs order history; no Shopify store is connected, so the audience must be supplied or connected first.');
    }
    requiredPermissions.push('Publishing to external channels requires the channel integration to be connected and verified.');
    if (intent.wantsPublish) {
      risks.push('Auto-publish was requested and refused: every campaign needs owner review and approval before it can be scheduled.');
    }

    const confidence: CampaignPlan['confidence'] = assumptions.length > 3 ? 'medium' : assumptions.length > 0 ? 'medium' : 'high';

    return {
      name,
      objective,
      objectiveKind: intent.objectiveKind || 'other',
      targetAudience: audience,
      targetChannels: intent.channels,
      unsupportedChannels: intent.unsupportedChannels,
      productIds,
      budgetAllocated: budget / 100,
      currency,
      startDate,
      endDate,
      successMetrics,
      creativeDirection,
      callToAction,
      assumptions,
      risks,
      requiredPermissions,
      evidenceRefs,
      confidence,
    };
  }

  private objectiveText(intent: ParsedCampaignIntent, ctx: OrgContext, audience: string): string {
    const brand = ctx.profile?.business_name ? ` for ${ctx.profile.business_name}` : '';
    switch (intent.objectiveKind) {
      case 'retention':
        return `Win back lapsed buyers${brand} and convert them into repeat purchasers.`;
      case 'launch':
        return `Launch the new offering${brand} to ${audience}.`;
      case 'acquisition':
        return `Acquire new customers${brand} and grow the reachable audience.`;
      case 'conversion':
        return `Lift conversion${brand} by turning existing interest into purchases.`;
      case 'sale':
        return `Drive revenue${brand} with a time-bound offer while protecting margin.`;
      case 'awareness':
        return `Raise awareness${brand} among ${audience}.`;
      default:
        return `Run a focused promotion${brand}.`;
    }
  }

  private metricsFor(kind: string): CampaignPlan['successMetrics'] {
    const baseline = 'Compare against the prior equivalent period; set numeric targets from your baseline.';
    switch (kind) {
      case 'retention':
        return [
          { metric: 'Repeat purchase rate (reactivated cohort)', target: 'Set from baseline', method: baseline },
          { metric: 'Revenue from reactivated buyers', target: 'Set from baseline', method: baseline },
        ];
      case 'launch':
        return [
          { metric: 'Launch-period revenue vs stock available', target: 'Set from stock plan', method: 'Track sell-through against inventory on hand.' },
          { metric: 'Engagement rate on launch content', target: 'Set from baseline', method: baseline },
        ];
      case 'acquisition':
        return [
          { metric: 'New customers acquired', target: 'Set from baseline', method: baseline },
          { metric: 'Cost per new customer (if paid)', target: 'Set from budget', method: 'Track spend against new-customer count.' },
        ];
      case 'conversion':
        return [
          { metric: 'Checkout conversion rate', target: 'Set from baseline', method: baseline },
          { metric: 'Cart abandonment recovery rate', target: 'Set from baseline', method: baseline },
        ];
      case 'sale':
        return [
          { metric: 'Offer revenue vs target', target: 'Set from target', method: 'Track revenue and discount cost daily.' },
          { metric: 'Gross margin guard', target: 'Do not sell below cost', method: 'Confirm discount against product costs before approval.' },
        ];
      default:
        return [{ metric: 'Primary outcome vs baseline', target: 'Set from baseline', method: baseline }];
    }
  }

  private creativeFor(intent: ParsedCampaignIntent, ctx: OrgContext): string[] {
    const lines: string[] = [];
    if (intent.occasion) lines.push(`Angle the creative around ${intent.occasion} gifting/celebration relevance.`);
    if (intent.objectiveKind === 'retention') lines.push('Lead with recognition ("we miss you") plus a reason to return, not just a discount.');
    if (intent.objectiveKind === 'launch') lines.push('Show the product in use; name what is new in the first three seconds / first line.');
    const declaredVoice = ctx.preferences.find((p) => p.trim().length > 0);
    if (declaredVoice) {
      lines.push(`Keep the merchant-declared brand voice: ${declaredVoice.substring(0, 160)}.`);
    } else if (ctx.profile?.brand_voice) {
      lines.push(`Keep the brand voice: ${ctx.profile.brand_voice.substring(0, 120)}.`);
    }
    if (intent.channels.includes('email')) lines.push('Email: one idea per send, single call to action, plain-text personal tone.');
    if (intent.channels.includes('instagram')) lines.push('Instagram: vertical creative, captions under 125 characters before the fold.');
    return lines.slice(0, 5);
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  private latestVersion(campaignId: string): any {
    return getDatabase()
      .prepare(`SELECT * FROM campaign_plan_versions WHERE campaign_id = ? ORDER BY version DESC LIMIT 1`)
      .get(campaignId) as any;
  }

  private persistDraft(
    organizationId: string,
    userId: string,
    plan: CampaignPlan,
    opts: { inputText: string; source: 'natural_language' | 'strategy'; clientRequestId?: string; correlationId?: string }
  ): any {
    const db = getDatabase();
    const campaignId = `cmp_${crypto.randomUUID()}`;
    const versionId = `cpv_${crypto.randomUUID()}`;

    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO campaigns (
           id, organization_id, strategy_id, name, objective, target_audience,
           target_channels_json, product_ids_json, budget_allocated, currency,
           start_date, end_date, lifecycle_status, created_by,
           source, client_request_id, approved_plan_version, last_material_change_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, NULL, datetime('now'))`
      ).run(
        campaignId,
        organizationId,
        null,
        plan.name,
        plan.objective,
        plan.targetAudience,
        JSON.stringify(plan.targetChannels),
        JSON.stringify(plan.productIds),
        plan.budgetAllocated,
        plan.currency,
        plan.startDate,
        plan.endDate,
        userId,
        opts.source,
        opts.clientRequestId || null
      );

      db.prepare(
        `INSERT INTO campaign_plan_versions (
           id, organization_id, campaign_id, version, input_text, plan_json,
           assumptions_json, questions_json, evidence_refs_json, created_by
         ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
      ).run(
        versionId,
        organizationId,
        campaignId,
        opts.inputText,
        JSON.stringify(plan),
        JSON.stringify(plan.assumptions),
        '[]',
        JSON.stringify(plan.evidenceRefs),
        userId
      );
    });

    auditService.log({
      organizationId,
      userId,
      action: 'campaign.draft_created_from_text',
      entityType: 'campaign',
      entityId: campaignId,
      correlationId: opts.correlationId,
      details: { source: opts.source, objectiveKind: plan.objectiveKind, confidence: plan.confidence },
    });

    return db.prepare(`SELECT * FROM campaigns WHERE id = ?`).get(campaignId) as any;
  }

  private createDraftFromStrategy(
    organizationId: string,
    userId: string,
    strategy: any,
    intent: ParsedCampaignIntent,
    text: string,
    clientRequestId: string | undefined,
    correlationId: string | undefined,
    ctx: OrgContext
  ): PlanFromTextResult {
    let objectives: string[] = [];
    let audiences: string[] = [];
    let channels: string[] = [];
    try {
      objectives = JSON.parse(strategy.objectives_json || '[]');
      audiences = JSON.parse(strategy.target_audiences_json || '[]');
      channels = JSON.parse(strategy.channel_recommendations_json || '[]').map((c: any) => (typeof c === 'string' ? c : c.channel));
    } catch {
      // Malformed strategy JSON is never trusted; fall through to intent-only planning.
    }

    const strategyChannels = channels.filter((c) => (SUPPORTED_PLAN_CHANNELS as readonly string[]).includes(c)) as PlanChannel[];
    if (strategyChannels.length > 0 && intent.channels.length === 0) intent.channels = strategyChannels;
    const audience = audiences[0] || ctx.profile?.target_audience || intent.audienceHint || 'Unconfirmed — define before approval';
    const objective = objectives[0] || intent.objectiveSummary || 'Execute the approved strategy as a campaign.';

    const seeded: ParsedCampaignIntent = {
      ...intent,
      objectiveKind: intent.objectiveKind || 'other',
      objectiveSummary: objective,
      audienceHint: audience,
    };
    if (intent.channels.length === 0) {
      return {
        status: 'needs_clarification',
        questions: [{ field: 'channels', question: 'The strategy names no supported channels. Which channels — Instagram, Facebook, or email?', severity: 'blocking' }],
        parsedIntent: seeded,
      };
    }

    const plan = this.buildPlan(seeded, ctx, text);
    plan.objective = objective;
    plan.targetAudience = audience;
    plan.assumptions.push(`Seeded from strategy "${strategy.title}" — confirm it is the current approved version.`);
    CampaignPlanSchema.parse(plan);

    const db = getDatabase();
    const campaignId = `cmp_${crypto.randomUUID()}`;
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO campaigns (
           id, organization_id, strategy_id, name, objective, target_audience,
           target_channels_json, product_ids_json, budget_allocated, currency,
           start_date, end_date, lifecycle_status, created_by,
           source, client_request_id, approved_plan_version, last_material_change_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, 'strategy', ?, NULL, datetime('now'))`
      ).run(
        campaignId,
        organizationId,
        strategy.id,
        plan.name,
        plan.objective,
        plan.targetAudience,
        JSON.stringify(plan.targetChannels),
        JSON.stringify(plan.productIds),
        plan.budgetAllocated,
        plan.currency,
        plan.startDate,
        plan.endDate,
        userId,
        clientRequestId || null
      );
      db.prepare(
        `INSERT INTO campaign_plan_versions (
           id, organization_id, campaign_id, version, input_text, plan_json,
           assumptions_json, questions_json, evidence_refs_json, created_by
         ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
      ).run(
        `cpv_${crypto.randomUUID()}`,
        organizationId,
        campaignId,
        text,
        JSON.stringify(plan),
        JSON.stringify(plan.assumptions),
        '[]',
        JSON.stringify(plan.evidenceRefs),
        userId
      );
    });

    auditService.log({
      organizationId,
      userId,
      action: 'campaign.draft_created_from_strategy',
      entityType: 'campaign',
      entityId: campaignId,
      correlationId,
      details: { strategyId: strategy.id },
    });

    const campaign = db.prepare(`SELECT * FROM campaigns WHERE id = ?`).get(campaignId) as any;
    return { status: 'draft_created', campaign, planVersion: 1, plan, questions: [], publishNote: null, deduplicated: false };
  }

  /**
   * Revision: the text amends an existing draft/review/rejected campaign, or
   * an approved one (which invalidates the approval). Scheduled and later
   * campaigns are too far along to rewrite.
   */
  public reviseCampaign(
    organizationId: string,
    userId: string,
    campaignId: string,
    text: string,
    correlationId?: string
  ): PlanFromTextResult {
    const db = getDatabase();
    const campaign = db
      .prepare(`SELECT * FROM campaigns WHERE organization_id = ? AND id = ?`)
      .get(organizationId, campaignId) as any;
    if (!campaign) {
      throw new Error(`Campaign '${campaignId}' was not found for this organization.`);
    }
    if (['scheduled', 'publishing', 'published', 'cancelled', 'failed'].includes(campaign.lifecycle_status)) {
      throw new Error(`Campaign in '${campaign.lifecycle_status}' status can no longer be revised. Duplicate it instead.`);
    }

    const wasApproved = campaign.lifecycle_status === 'approved';
    const intent = this.parseIntent(text);
    const ctx = this.loadContext(organizationId);
    const current = this.latestVersion(campaignId);
    const currentPlan = current ? (JSON.parse(current.plan_json) as CampaignPlan) : null;

    // Merge: channels/budget/audience from the revision text win when stated;
    // everything else carries over from the current plan version.
    const mergedText = current && current.input_text ? `${current.input_text}\n[revision] ${text}` : text;
    const mergedIntent = this.parseIntent(mergedText);
    if (intent.channels.length > 0) mergedIntent.channels = intent.channels;
    if (intent.budgetExplicit) {
      mergedIntent.budgetMinorUnits = intent.budgetMinorUnits;
      mergedIntent.budgetCurrency = intent.budgetCurrency;
      mergedIntent.budgetExplicit = true;
    }
    if (intent.objectiveKind && intent.objectiveKind !== 'other') mergedIntent.objectiveKind = intent.objectiveKind;
    if (intent.audienceHint) mergedIntent.audienceHint = intent.audienceHint;
    if (intent.unsupportedChannels.length > 0) mergedIntent.unsupportedChannels = intent.unsupportedChannels;
    if (intent.durationDays) mergedIntent.durationDays = intent.durationDays;

    const plan = this.buildPlan(mergedIntent, ctx, mergedText);
    // Carry the stable identity; premium-ness and discount edits are captured
    // as assumptions + creative direction rather than silent rewrites.
    if (currentPlan) {
      if (/premium|luxury|posh|upmarket/.test(text.toLowerCase())) {
        plan.creativeDirection.unshift('Revision requested: shift tone more premium — elevate materials, restrained discount framing.');
        plan.assumptions.push('Premium repositioning requested in revision; positioning statement on file was not changed.');
      }
      if (/discount|cheaper|lower price|reduce/.test(text.toLowerCase())) {
        plan.assumptions.push('Pricing/discount change requested in revision; product costs were not re-verified — confirm margin before approval.');
      }
    }
    CampaignPlanSchema.parse(plan);

    const nextVersion = (current?.version || 0) + 1;
    runTransaction(db, () => {
      db.prepare(
        `INSERT INTO campaign_plan_versions (
           id, organization_id, campaign_id, version, input_text, plan_json,
           assumptions_json, questions_json, evidence_refs_json, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `cpv_${crypto.randomUUID()}`,
        organizationId,
        campaignId,
        nextVersion,
        mergedText,
        JSON.stringify(plan),
        JSON.stringify(plan.assumptions),
        '[]',
        JSON.stringify(plan.evidenceRefs),
        userId
      );

      db.prepare(
        `UPDATE campaigns SET name = ?, objective = ?, target_audience = ?,
           target_channels_json = ?, product_ids_json = ?, budget_allocated = ?,
           currency = ?, start_date = ?, end_date = ?,
           lifecycle_status = ?, approved_plan_version = NULL,
           last_material_change_at = datetime('now'), updated_at = datetime('now')
         WHERE organization_id = ? AND id = ?`
      ).run(
        plan.name,
        plan.objective,
        plan.targetAudience,
        JSON.stringify(plan.targetChannels),
        JSON.stringify(plan.productIds),
        plan.budgetAllocated,
        plan.currency,
        plan.startDate,
        plan.endDate,
        wasApproved ? 'draft' : campaign.lifecycle_status,
        organizationId,
        campaignId
      );
    });

    auditService.log({
      organizationId,
      userId,
      action: wasApproved ? 'campaign.approval_invalidated_by_revision' : 'campaign.revised',
      entityType: 'campaign',
      entityId: campaignId,
      correlationId,
      details: { fromVersion: current?.version || 0, toVersion: nextVersion, wasApproved },
    });

    const updated = db.prepare(`SELECT * FROM campaigns WHERE id = ?`).get(campaignId) as any;
    return {
      status: 'draft_created',
      campaign: updated,
      planVersion: nextVersion,
      plan,
      questions: [],
      publishNote: null,
      deduplicated: false,
    };
  }
}

export const campaignPlanningService = new CampaignPlanningService();
