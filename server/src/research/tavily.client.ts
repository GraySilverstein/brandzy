/**
 * Tavily web-research provider client (search + extract).
 *
 * Design rules:
 * - No key ⇒ throw TavilyNotConfigured (callers map to 503 with setup
 *   instructions). Never fall back to fabricated results.
 * - Bounded timeouts, one retry on network/5xx only, never on 4xx.
 * - Records raw usage counts; cost estimates only when per-unit rates are
 *   explicitly configured — provider pricing is never guessed.
 */
import { config } from '../config.js';
import type { RawDocument } from './types.js';

const SEARCH_URL = 'https://api.tavily.com/search';
const EXTRACT_URL = 'https://api.tavily.com/extract';

export class TavilyNotConfiguredError extends Error {
  public readonly code = 'RESEARCH_PROVIDER_UNCONFIGURED';
  constructor() {
    super(
      'Web research is not configured: set TAVILY_API_KEY (https://tavily.com → API key) ' +
        'in the server environment and restart. The evidence-evaluation suite runs without any key.'
    );
    this.name = 'TavilyNotConfiguredError';
  }
}

export class TavilyProviderError extends Error {
  public readonly code = 'RESEARCH_PROVIDER_ERROR';
  public readonly retryable: boolean;
  public readonly statusCode: number;
  constructor(message: string, opts?: { retryable?: boolean; statusCode?: number }) {
    super(message);
    this.name = 'TavilyProviderError';
    this.retryable = opts?.retryable ?? false;
    this.statusCode = opts?.statusCode ?? 502;
  }
}

export interface TavilySearchOptions {
  query: string;
  maxResults?: number;
  searchDepth?: 'basic' | 'advanced';
  includeDomains?: string[];
  excludeDomains?: string[];
  timeRange?: 'day' | 'week' | 'month' | 'year';
}

export interface TavilySearchOutcome {
  documents: RawDocument[];
  queryCount: number;
  resultsReturned: number;
}

export interface TavilyExtractOutcome {
  contents: Map<string, string>;
  extractedPages: number;
}

function apiKey(): string {
  const key = (config.TAVILY_API_KEY || '').trim();
  if (!key) throw new TavilyNotConfiguredError();
  return key;
}

async function postJson(url: string, body: unknown, key: string): Promise<{ status: number; json: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.TAVILY_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw: text.slice(0, 500) };
    }
    return { status: res.status, json: parsed };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new TavilyProviderError(`Tavily request timed out after ${config.TAVILY_TIMEOUT_MS}ms.`, {
        retryable: true,
      });
    }
    throw new TavilyProviderError(`Tavily network error: ${err?.message || err}`, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

function throwForStatus(status: number, body: any, what: string): never {
  if (status === 401 || status === 403) {
    throw new TavilyProviderError(`Tavily rejected the API key during ${what} (HTTP ${status}).`, {
      statusCode: 502,
    });
  }
  if (status === 429) {
    throw new TavilyProviderError('Tavily rate limit reached; retry later.', {
      retryable: true,
      statusCode: 429,
    });
  }
  const detail = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : '';
  throw new TavilyProviderError(`Tavily ${what} failed (HTTP ${status})${detail ? `: ${detail}` : ''}.`, {
    retryable: status >= 500,
  });
}

export async function tavilySearch(opts: TavilySearchOptions): Promise<TavilySearchOutcome> {
  const key = apiKey();
  const payload: Record<string, unknown> = {
    query: opts.query,
    max_results: Math.min(Math.max(opts.maxResults ?? 5, 1), 10),
    search_depth: opts.searchDepth ?? 'basic',
    include_answer: false,
    include_raw_content: false,
  };
  if (opts.includeDomains?.length) payload.include_domains = opts.includeDomains;
  if (opts.excludeDomains?.length) payload.exclude_domains = opts.excludeDomains;
  if (opts.timeRange) payload.time_range = opts.timeRange;

  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      const { status, json } = await postJson(SEARCH_URL, payload, key);
      if (status < 200 || status >= 300) throwForStatus(status, json, 'search');
      const results = Array.isArray(json?.results) ? json.results : [];
      const documents: RawDocument[] = results
        .filter((r: any) => typeof r?.url === 'string' && r.url.length > 0)
        .map((r: any) => ({
          url: String(r.url),
          title: typeof r.title === 'string' ? r.title : '',
          snippet: typeof r.content === 'string' ? r.content : typeof r.snippet === 'string' ? r.snippet : '',
          publishedDate: typeof r.published_date === 'string' ? r.published_date : undefined,
          score: typeof r.score === 'number' ? r.score : undefined,
        }));
      return { documents, queryCount: 1, resultsReturned: documents.length };
    } catch (err: any) {
      if (err instanceof TavilyProviderError && err.retryable && attempt === 1) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      throw err;
    }
  }
}

export async function tavilyExtract(urls: string[]): Promise<TavilyExtractOutcome> {
  const contents = new Map<string, string>();
  if (urls.length === 0) return { contents, extractedPages: 0 };
  const key = apiKey();
  const { status, json } = await postJson(EXTRACT_URL, { urls: urls.slice(0, 5), extract_depth: 'basic' }, key);
  if (status < 200 || status >= 300) throwForStatus(status, json, 'extract');
  const results = Array.isArray(json?.results) ? json.results : [];
  for (const r of results) {
    if (typeof r?.url === 'string' && typeof r?.raw_content === 'string' && r.raw_content.length > 0) {
      contents.set(r.url, r.raw_content.slice(0, 20000));
    } else if (typeof r?.url === 'string' && typeof r?.content === 'string' && r.content.length > 0) {
      contents.set(r.url, r.content.slice(0, 20000));
    }
  }
  return { contents, extractedPages: contents.size };
}

/**
 * Cost estimate from explicit per-unit rates only. Returns null (with the
 * 'unpriced' basis) when rates are not configured — never guesses pricing.
 */
export function estimateResearchCost(searches: number, extractPages: number): { usd: number | null; basis: 'unpriced' | 'configured_rates' } {
  const perSearch = config.TAVILY_USD_PER_SEARCH;
  const perPage = config.TAVILY_USD_PER_EXTRACT_PAGE;
  if (perSearch == null && perPage == null) return { usd: null, basis: 'unpriced' };
  const usd = searches * (perSearch ?? 0) + extractPages * (perPage ?? 0);
  return { usd, basis: 'configured_rates' };
}

export function isTavilyConfigured(): boolean {
  return Boolean((config.TAVILY_API_KEY || '').trim());
}
