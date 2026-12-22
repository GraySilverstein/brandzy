import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';
import { formatMinorUnits } from '../src/pricing/catalog.js';

/**
 * Stage 11 — currency formatting + OpenRouter creative gateway, hermetic.
 *
 * The OpenRouter transport is stubbed at the global `fetch` so the exact
 * request shape (endpoint, bearer key, model, brief) and the metric mapping
 * are asserted offline. The stub reports the token usage OpenRouter reports,
 * so `cost_telemetry` is written by the same metered executor the product
 * uses — nothing is hand-inserted into the table.
 */

let app: any;
const realFetch = globalThis.fetch;

beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function auth(account: { token: string; organizationId: string }) {
  return {
    Authorization: `Bearer ${account.token}`,
    'X-Organization-Id': account.organizationId,
  };
}

async function withOpenRouterKey(key: string | undefined, fn: () => Promise<void>) {
  const { config } = await import('../src/config.js');
  const saved = (config as any).OPENROUTER_API_KEY;
  (config as any).OPENROUTER_API_KEY = key;
  try {
    await fn();
  } finally {
    (config as any).OPENROUTER_API_KEY = saved;
  }
}

describe('formatMinorUnits (store currency, not hardcoded)', () => {
  it('renders USD as $ and INR as ₹ with each locale’s grouping', () => {
    expect(formatMinorUnits(123456, 'USD')).toBe('$1,234.56');
    expect(formatMinorUnits(123456, 'INR')).toBe('₹1,234.56');
    expect(formatMinorUnits(150000, 'INR')).toBe('₹1,500');
  });

  it('renders other shop currencies instead of falling back to dollars', () => {
    expect(formatMinorUnits(123456, 'GBP')).toBe('£1,234.56');
    expect(formatMinorUnits(123456, 'AUD')).toBe('A$1,234.56');
    // Unknown-but-valid ISO codes are labelled, never symbolised as USD.
    expect(formatMinorUnits(123456, 'XYZ')).toBe('XYZ 1,234.56');
  });
});

describe('POST /api/creative/draft (OpenRouter creative gateway)', () => {
  it('rejects unauthenticated callers with 401', async () => {
    const res = await request(app).post('/api/creative/draft').send({ prompt: 'Draft a launch email' });
    expect(res.status).toBe(401);
  });

  it('is an honest 503 when OPENROUTER_API_KEY is not configured', async () => {
    const account = await createTierAccount(app, 'Business');
    await withOpenRouterKey(undefined, async () => {
      const res = await request(app)
        .post('/api/creative/draft')
        .set(auth(account))
        .send({ prompt: 'Draft a launch email for a snowboard', format: 'email' });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('CREATIVE_UNAVAILABLE');
      expect(res.body.text).toBeUndefined();
    });
  });

  it('returns OpenRouter copy and records provider-attributed cost telemetry', async () => {
    const account = await createTierAccount(app, 'Business');
    const seen: Array<{ url: string; headers: Record<string, string>; body: any }> = [];

    const fetchStub = vi.fn(async (url: any, init?: any) => {
      if (!String(url).includes('openrouter.ai')) return realFetch(url, init);
      seen.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string>, body: JSON.parse(String(init?.body ?? '{}')) });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'gen-test',
          model: 'qwen/qwen3.8-27b',
          choices: [{ message: { role: 'assistant', content: 'Ride the quiet season. The Minimal Snowboard — built for edge control, not noise.' } }],
          usage: { prompt_tokens: 312, completion_tokens: 88, total_tokens: 400 },
        }),
      } as any;
    });
    vi.stubGlobal('fetch', fetchStub);

    let res: any;
    await withOpenRouterKey('test-openrouter-key', async () => {
      res = await request(app)
        .post('/api/creative/draft')
        .set(auth(account))
        .send({ prompt: 'Launch email for The Minimal Snowboard', format: 'email', tone: 'restrained luxury' });
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.provider).toBe('openrouter');
    expect(res.body.model).toBe('qwen/qwen3.8-27b');
    expect(res.body.format).toBe('email');
    expect(res.body.text).toContain('Minimal Snowboard');
    expect(res.body.usage).toMatchObject({ promptTokens: 312, completionTokens: 88 });

    // Exactly one provider call, against the documented endpoint.
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(seen[0].headers.Authorization).toBe('Bearer test-openrouter-key');
    expect(seen[0].body.model).toBe('qwen/qwen3.8-27b');
    expect(JSON.stringify(seen[0].body.messages)).toContain('The Minimal Snowboard');

    // Telemetry is written by the metered executor, attributed to this org.
    const { getDatabase } = await import('../src/db/connection.js');
    const row = getDatabase()
      .prepare(
        `SELECT provider, model, input_tokens, output_tokens, cost_minor_units
         FROM cost_telemetry
         WHERE organization_id = ? AND provider = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(account.organizationId, 'openrouter') as
      | { provider: string; model: string; input_tokens: number; output_tokens: number; cost_minor_units: number }
      | undefined;

    expect(row).toBeTruthy();
    expect(row!.model).toBe('qwen/qwen3.8-27b');
    expect(row!.input_tokens).toBe(312);
    expect(row!.output_tokens).toBe(88);
  });
});
