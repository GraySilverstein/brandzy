/**
 * OPT-IN live Tavily evaluation. NEVER runs in normal CI.
 *
 * Run explicitly with:
 *   LIVE_EVAL=1 LIVE_TAVILY_KEY=<key> npx vitest run --fileParallelism=false --dir server/tests server/tests/live-eval-tavily.test.ts
 *
 * Safety: the suite skips unless LIVE_EVAL=1 AND a key is supplied. The key
 * is read from the environment only, assigned to the runtime config for this
 * file's module registry, and NEVER printed (only presence is logged).
 * A provider outage is reported as an availability failure, distinct from
 * retrieval/reasoning quality findings.
 */
import { describe, it, expect } from 'vitest';
import { config } from '../src/config.js';
import {
  tavilySearch,
  tavilyExtract,
  TavilyProviderError,
  TavilyNotConfiguredError,
} from '../src/research/tavily.client.js';
import {
  normalizeDocument,
  assignIndependenceGroups,
  extractClaims,
  evaluateClaims,
  synthesize,
} from '../src/research/evidence.service.js';

/** Versioned live inputs: same query set on every run so runs are comparable. */
const LIVE_INPUT_VERSION = 'live.1';
const QUERIES = [
  'brass diyas festive demand India competitors pricing',
  'D2C skincare customer acquisition cost benchmarks India 2026',
];

const LIVE = process.env.LIVE_EVAL === '1' && !!(process.env.LIVE_TAVILY_KEY || '').trim();

function useLiveKey(): void {
  // File-scoped: vitest isolates module registries per test file.
  (config as any).TAVILY_API_KEY = (process.env.LIVE_TAVILY_KEY || '').trim();
  // eslint-disable-next-line no-console
  console.log(`[live-tavily] inputs=${LIVE_INPUT_VERSION} keyPresent=${((config as any).TAVILY_API_KEY || '').length > 0}`);
}

describe.skipIf(!LIVE)('live Tavily evaluation (opt-in, network)', () => {
  it('search availability + result shape', async () => {
    useLiveKey();
    for (const query of QUERIES) {
      const started = Date.now();
      let outcome;
      try {
        outcome = await tavilySearch({ query, maxResults: 5, searchDepth: 'basic' });
      } catch (err: any) {
        if (err instanceof TavilyProviderError || err instanceof TavilyNotConfiguredError) {
          expect.fail(`AVAILABILITY failure (not a quality finding): ${err.message}`);
        }
        throw err;
      }
      const latencyMs = Date.now() - started;
      // eslint-disable-next-line no-console
      console.log(`[live-tavily] q="${query.slice(0, 40)}" results=${outcome.resultsReturned} latencyMs=${latencyMs}`);
      expect(outcome.resultsReturned).toBeGreaterThan(0);
      for (const d of outcome.documents) {
        expect(d.url).toMatch(/^https?:\/\//);
        expect(typeof d.title === 'string' || typeof d.snippet === 'string').toBe(true);
      }
      // Freshness metadata rate is measured, not gated: the web varies.
      const dated = outcome.documents.filter((d) => !!d.publishedDate).length;
      // eslint-disable-next-line no-console
      console.log(`[live-tavily] dated=${dated}/${outcome.documents.length}`);
    }
  }, 120000);

  it('extract + deterministic pipeline invariants over live retrieval', async () => {
    useLiveKey();
    const outcome = await tavilySearch({ query: QUERIES[0], maxResults: 5, searchDepth: 'basic' });
    const urls = outcome.documents.map((d) => d.url).filter(Boolean).slice(0, 2);
    const started = Date.now();
    const extracted = await tavilyExtract(urls);
    // eslint-disable-next-line no-console
    console.log(`[live-tavily] extracted=${extracted.extractedPages}/${urls.length} latencyMs=${Date.now() - started}`);
    const retrievedAt = new Date().toISOString();
    const raws = outcome.documents.map((d) => ({
      ...d,
      content: extracted.contents.get(d.url) ?? d.content,
    }));
    const docs = raws.slice(0, 15).map((r, i) => normalizeDocument(r as any, i, [], retrievedAt));
    const groups = assignIndependenceGroups(docs);
    for (const d of docs) d.independenceGroup = groups.get(d.id) ?? 'g0';
    const claims = extractClaims(docs, ['market_size', 'competitor_pricing']);
    const evaluations = evaluateClaims(claims, docs, retrievedAt);
    const synthesis = synthesize('market', claims, docs, evaluations, retrievedAt);
    // Structural invariants over live data: provenance complete, tiers respected.
    for (const c of claims) {
      expect(c.sourceDocId).toBeTruthy();
      expect(c.passage.length).toBeGreaterThan(0);
    }
    for (const k of synthesis.keyFindings) {
      expect(k.confidence).not.toBe('unverified');
    }
    // eslint-disable-next-line no-console
    console.log(`[live-tavily] docs=${docs.length} claims=${claims.length} findings=${synthesis.keyFindings.length} unknowns=${synthesis.unknowns.length} contradictions=${synthesis.contradictions.length} overall=${synthesis.overallConfidence}`);
  }, 180000);
});
