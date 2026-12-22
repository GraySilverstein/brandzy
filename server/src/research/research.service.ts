/**
 * Research orchestration: intent → planned queries → Tavily retrieval →
 * deterministic evaluation → structured synthesis → persisted run record.
 *
 * Enforcement (all server-side, never frontend-only):
 * - Competitor discovery requires a premium/enterprise plan (Pro tier and
 *   above). Free and Starter receive 403 COMPETITOR_DISCOVERY_NOT_INCLUDED.
 * - Monthly and concurrent budgets per plan (subscription overrides win).
 * - Duplicate in-flight runs reuse the existing run instead of spending twice.
 * - Every run persists usage + cost basis; intelligence spend stays separable
 *   from media-generation spend.
 */
import crypto from 'crypto';
import { getDatabase } from '../db/connection.js';
import { monetizationService } from '../services/monetization.service.js';
import { auditService } from '../services/audit.service.js';
import {
  TavilyNotConfiguredError,
  TavilyProviderError,
  estimateResearchCost,
  tavilyExtract,
  tavilySearch,
} from './tavily.client.js';
import {
  assignIndependenceGroups,
  evaluateClaims,
  extractClaims,
  normalizeDocument,
  synthesize,
} from './evidence.service.js';
import type { PlannedQuery, RawDocument, ResearchIntent, ResearchSynthesis } from './types.js';

export type ResearchPlanId = 'starter' | 'premium' | 'enterprise';

const PLAN_BUDGETS: Record<ResearchPlanId | 'free', { monthly: number; concurrent: number; competitor: boolean }> = {
  free: { monthly: 5, concurrent: 1, competitor: false },
  starter: { monthly: 20, concurrent: 1, competitor: false },
  premium: { monthly: 100, concurrent: 2, competitor: true },
  enterprise: { monthly: 500, concurrent: 5, competitor: true },
};

const DUPLICATE_WINDOW_MINUTES = 10;

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Deterministic intent classification from purpose + query keywords. */
export function classifyIntent(purpose: string, queries: string[]): ResearchIntent {
  const text = `${purpose} ${queries.join(' ')}`.toLowerCase();
  if (/\b(competitor|competitors|rival|alternative to|alternatives|vs\.? |versus|compare(d|ing)? (with|to|against))\b/.test(text)) {
    return 'competitor';
  }
  if (/\b(review|reviews|rating|ratings|feedback|complaint|testimonial)\b/.test(text)) return 'reviews';
  if (/\b(market|market size|demand|trend|industry|segment|cagr|tam|forecast)\b/.test(text)) return 'market';
  if (/\b(brand|about|story|positioning|identity|who is|profile)\b/.test(text)) return 'brand';
  return 'general';
}

/**
 * Deterministic query planning: at most 3 queries. Caller-supplied queries
 * win; otherwise the purpose is focused per intent with retrieval modifiers.
 * No LLM, no invented entities — the subject is always the caller's words.
 */
export function planQueries(purpose: string, intent: ResearchIntent, subject?: string): PlannedQuery[] {
  const focus = (subject || purpose).trim().slice(0, 200);
  const topics = intent === 'competitor'
    ? ['competitor_discovery', 'competitor_positioning', 'competitor_pricing']
    : intent === 'reviews'
      ? ['customer_praise', 'customer_complaints', 'product_quality']
      : intent === 'market'
        ? ['market_size', 'market_trends', 'market_players']
        : intent === 'brand'
          ? ['brand_identity', 'brand_offering', 'brand_reputation']
          : ['general'];
  const modifiers = intent === 'competitor'
    ? ['', 'pricing positioning', 'reviews']
    : intent === 'reviews'
      ? ['reviews', 'complaints', '']
      : intent === 'market'
        ? ['market size trends', 'key players', '']
        : ['', 'reviews', 'pricing'];
  return topics.map((topicKey, i) => ({
    query: `${focus}${modifiers[i] ? ` ${modifiers[i]}` : ''}`.trim(),
    topicKey,
    maxResults: 5,
  })).slice(0, 3);
}

export interface StartResearchInput {
  organizationId: string;
  userId: string;
  purpose: string;
  queries?: string[];
  subject?: string;
  subjectDomains?: string[];
  correlationId?: string;
}

export interface ResearchOutcome {
  runId: string;
  status: 'completed' | 'failed' | 'blocked' | 'duplicate';
  intent: ResearchIntent;
  synthesis: ResearchSynthesis | null;
  usage: { documents: number; sources: number; extractions: number; estimatedCostUsd: number | null };
  blockCode?: string;
  message?: string;
  duplicateOf?: string;
}

function resolvePlan(organizationId: string): { plan: ResearchPlanId | 'free'; monthly: number; concurrent: number } {
  const sub = monetizationService.getSubscription(organizationId) as any;
  const planId = (sub?.plan_id as string) ?? 'starter';
  const isPaid = Boolean(sub?.is_paid);
  const plan: ResearchPlanId | 'free' = !isPaid && !sub?.id
    ? 'free'
    : planId === 'premium' ? 'premium' : planId === 'enterprise' ? 'enterprise' : 'starter';
  const defaults = PLAN_BUDGETS[plan];
  return {
    plan,
    monthly: Number.isInteger(sub?.research_monthly_limit) ? sub.research_monthly_limit : defaults.monthly,
    concurrent: Number.isInteger(sub?.research_concurrent_limit) ? sub.research_concurrent_limit : defaults.concurrent,
  };
}

export class ResearchService {
  public async start(input: StartResearchInput): Promise<ResearchOutcome> {
    const db = getDatabase();
    const queries = (input.queries ?? []).map((q) => q.trim()).filter(Boolean).slice(0, 5);
    const intent = classifyIntent(input.purpose, queries);
    const planned: PlannedQuery[] = queries.length > 0
      ? queries.map((query, i) => ({ query: query.slice(0, 300), topicKey: `custom_${i + 1}`, maxResults: 5 }))
      : planQueries(input.purpose, intent, input.subject);

    const { plan, monthly, concurrent } = resolvePlan(input.organizationId);

    // Tier enforcement: competitor discovery is Pro (premium) and above.
    if (intent === 'competitor' && !PLAN_BUDGETS[plan].competitor) {
      const runId = this.insertRun(db, input, intent, planned, 'blocked', 'COMPETITOR_DISCOVERY_NOT_INCLUDED');
      return {
        runId, status: 'blocked', intent, synthesis: null,
        usage: { documents: 0, sources: 0, extractions: 0, estimatedCostUsd: null },
        blockCode: 'COMPETITOR_DISCOVERY_NOT_INCLUDED',
        message: 'Competitor discovery is available on Pro and above. Upgrade to unlock it.',
      };
    }

    // Budget enforcement.
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const monthCount = (db.prepare(
      `SELECT COUNT(*) AS n FROM research_runs WHERE organization_id = ? AND created_at >= datetime(?) AND status != 'blocked'`
    ).get(input.organizationId, monthStart.toISOString().slice(0, 19).replace('T', ' ')) as { n: number }).n;
    if (monthCount >= monthly) {
      const runId = this.insertRun(db, input, intent, planned, 'blocked', 'RESEARCH_BUDGET_EXHAUSTED');
      return {
        runId, status: 'blocked', intent, synthesis: null,
        usage: { documents: 0, sources: 0, extractions: 0, estimatedCostUsd: null },
        blockCode: 'RESEARCH_BUDGET_EXHAUSTED',
        message: `Monthly research budget reached (${monthly} runs on the ${plan} plan).`,
      };
    }
    const activeCount = (db.prepare(
      `SELECT COUNT(*) AS n FROM research_runs WHERE organization_id = ? AND status = 'running'`
    ).get(input.organizationId) as { n: number }).n;
    if (activeCount >= concurrent) {
      const runId = this.insertRun(db, input, intent, planned, 'blocked', 'RESEARCH_CONCURRENCY_LIMIT');
      return {
        runId, status: 'blocked', intent, synthesis: null,
        usage: { documents: 0, sources: 0, extractions: 0, estimatedCostUsd: null },
        blockCode: 'RESEARCH_CONCURRENCY_LIMIT',
        message: 'Another research run is already in progress for this workspace.',
      };
    }

    // Duplicate prevention: reuse an in-flight identical run.
    const queryHash = sha256(`${intent}|${planned.map((p) => p.query.toLowerCase()).join('|')}`);
    const dupe = db.prepare(
      `SELECT id FROM research_runs WHERE organization_id = ? AND query_hash = ? AND status = 'running'
       AND created_at >= datetime('now', '-${DUPLICATE_WINDOW_MINUTES} minutes') ORDER BY created_at DESC LIMIT 1`
    ).get(input.organizationId, queryHash) as { id: string } | undefined;
    if (dupe) {
      return {
        runId: dupe.id, status: 'duplicate', intent, synthesis: null,
        usage: { documents: 0, sources: 0, extractions: 0, estimatedCostUsd: null },
        duplicateOf: dupe.id,
        message: 'An identical research run is already in progress; reusing it instead of spending twice.',
      };
    }

    const runId = this.insertRun(db, input, intent, planned, 'running', null, queryHash);
    const startedAt = Date.now();

    try {
      const retrievedAt = new Date().toISOString();
      const rawDocs: RawDocument[] = [];
      let queryCount = 0;
      for (const q of planned) {
        const out = await tavilySearch({
          query: q.query,
          maxResults: q.maxResults,
          searchDepth: intent === 'competitor' || intent === 'market' ? 'advanced' : 'basic',
        });
        queryCount += out.queryCount;
        rawDocs.push(...out.documents);
      }

      // Extract full content for the top documents by provider score.
      const withScore = rawDocs
        .map((d, i) => ({ d, i }))
        .sort((a, b) => (b.d.score ?? 0) - (a.d.score ?? 0))
        .slice(0, 5);
      let extractedPages = 0;
      try {
        const extracted = await tavilyExtract(withScore.map((w) => w.d.url));
        for (const w of withScore) {
          const content = extracted.contents.get(w.d.url);
          if (content) {
            rawDocs[w.i] = { ...w.d, content };
            extractedPages += 1;
          }
        }
      } catch (err) {
        // Extraction is best-effort: snippets still evaluate. Recorded as a gap.
        if (!(err instanceof TavilyProviderError)) throw err;
      }

      const subjectDomains = (input.subjectDomains ?? []).map((d) => d.toLowerCase());
      const docs = rawDocs.slice(0, 15).map((raw, i) => normalizeDocument(raw, i, subjectDomains, retrievedAt));
      const groups = assignIndependenceGroups(docs);
      for (const doc of docs) doc.independenceGroup = groups.get(doc.id) ?? 'g0';
      const topics = [...new Set(planned.map((p) => p.topicKey))];
      const claims = extractClaims(docs, topics);
      const evaluations = evaluateClaims(claims, docs, retrievedAt);
      const synthesis = synthesize(intent, claims, docs, evaluations, retrievedAt);
      synthesis.entities = [...new Set(subjectDomains)];

      const { usd, basis } = estimateResearchCost(queryCount, extractedPages);
      const domains = new Set(docs.map((d) => d.domain).filter(Boolean));
      db.prepare(
        `UPDATE research_runs SET status = 'completed', documents_retrieved = ?, sources_used = ?,
         extractions_used = ?, provider_tokens = 0, estimated_cost_usd = ?, cost_basis = ?,
         duration_ms = ?, synthesis_json = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(rawDocs.length, domains.size, extractedPages, usd, basis, Date.now() - startedAt, JSON.stringify(synthesis), runId);

      auditService.log({
        organizationId: input.organizationId,
        userId: input.userId,
        action: 'research.completed',
        entityType: 'research_run',
        entityId: runId,
        correlationId: input.correlationId,
        details: { intent, documents: rawDocs.length, sources: domains.size, extractions: extractedPages, costBasis: basis },
      });

      return {
        runId, status: 'completed', intent, synthesis,
        usage: { documents: rawDocs.length, sources: domains.size, extractions: extractedPages, estimatedCostUsd: usd },
      };
    } catch (err: any) {
      const failed: { code: string; message: string } = err instanceof TavilyNotConfiguredError
        ? { code: err.code, message: err.message }
        : { code: 'RESEARCH_FAILED', message: err?.message || 'Research run failed.' };
      db.prepare(
        `UPDATE research_runs SET status = 'failed', error_json = ?, duration_ms = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(JSON.stringify(failed), Date.now() - startedAt, runId);
      if (err instanceof TavilyNotConfiguredError) {
        return {
          runId, status: 'failed', intent, synthesis: null,
          usage: { documents: 0, sources: 0, extractions: 0, estimatedCostUsd: null },
          blockCode: failed.code, message: failed.message,
        };
      }
      throw err;
    }
  }

  public getRun(organizationId: string, runId: string): any {
    const db = getDatabase();
    return db.prepare(`SELECT * FROM research_runs WHERE id = ? AND organization_id = ?`).get(runId, organizationId);
  }

  private insertRun(
    db: any,
    input: StartResearchInput,
    intent: ResearchIntent,
    planned: PlannedQuery[],
    status: 'running' | 'blocked',
    blockCode: string | null,
    queryHash?: string
  ): string {
    const id = `res_${crypto.randomUUID()}`;
    const hash = queryHash ?? sha256(`${intent}|${planned.map((p) => p.query.toLowerCase()).join('|')}|${Date.now()}`);
    db.prepare(
      `INSERT INTO research_runs (id, organization_id, user_id, purpose, feature, intent, query_hash, queries_json, status, block_code)
       VALUES (?, ?, ?, ?, 'research_run', ?, ?, ?, ?, ?)`
    ).run(id, input.organizationId, input.userId, input.purpose.slice(0, 500), intent, hash, JSON.stringify(planned), status, blockCode);
    return id;
  }
}

export const researchService = new ResearchService();
