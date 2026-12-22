import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import {
  createRateLimiter,
  rateLimitStores,
  resetRateLimiters,
} from '../src/middleware/rate-limit.js';

/**
 * Shared (cross-instance) rate limiting.
 *
 * The property that matters: a quota must be enforced by the *store*, not by
 * module-level memory. Two limiters here stand in for two application instances
 * — they share no JavaScript state, only the database — so if the second one
 * sees the first one's counts, enforcement is genuinely collective.
 *
 * A real multi-process run against one file-backed database is not something a
 * unit suite can do faithfully, so these tests prove the weaker but exact
 * property: no in-process state is required for enforcement, and clearing it
 * does not reset a quota.
 */

let app: any;
let clock = 0;

function mount(prefix: string, max: number, windowMs: number): express.Express {
  const instance = express();
  const limiter = createRateLimiter({
    prefix,
    windowMs: () => windowMs,
    max: () => max,
    store: 'sqlite',
    now: () => clock,
  });
  instance.get('/limited', limiter as any, (_req, res) => {
    res.json({ ok: true });
  });
  return instance;
}

describe('Rate limiting: shared counter store', () => {
  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  beforeEach(() => {
    // Each test starts from a clean counter table. Time is driven explicitly by
    // `clock` so window rollover is deterministic.
    resetRateLimiters();
    clock = 1_700_000_000_000;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('shares one quota across two independent limiter instances', async () => {
    const instanceA = mount('shared_a', 2, 60_000);
    const instanceB = mount('shared_b', 2, 60_000);
    // Same prefix is what makes them the same bucket; different Express apps
    // stand in for different processes.
    const a = mount('shared_quota', 2, 60_000);
    const b = mount('shared_quota', 2, 60_000);

    expect((await request(a).get('/limited')).status).toBe(200);
    expect((await request(b).get('/limited')).status).toBe(200);

    // The third request, sent to the *other* instance, must be refused: the
    // count lives in the shared store.
    const third = await request(b).get('/limited');
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);

    // Unrelated prefixes are unaffected.
    expect((await request(instanceA).get('/limited')).status).toBe(200);
    expect((await request(instanceB).get('/limited')).status).toBe(200);
  });

  it('keeps counters in the database, not in process memory', async () => {
    const limiterApp = mount('shared_db', 2, 60_000);

    expect((await request(limiterApp).get('/limited')).status).toBe(200);
    expect((await request(limiterApp).get('/limited')).status).toBe(200);

    const row = getDatabase()
      .prepare("SELECT COUNT(*) AS n FROM rate_limit_counters WHERE bucket_key LIKE 'shared_db:%'")
      .get() as { n: number };
    expect(Number(row.n)).toBeGreaterThan(0);

    // Wiping every in-process counter must not restore the quota.
    rateLimitStores.memory.reset();
    expect((await request(limiterApp).get('/limited')).status).toBe(429);
  });

  it('rolls the fixed window over exactly once it has elapsed', async () => {
    const limiterApp = mount('shared_window', 1, 10_000);

    expect((await request(limiterApp).get('/limited')).status).toBe(200);

    clock += 5_000;
    expect((await request(limiterApp).get('/limited')).status).toBe(429);

    clock += 5_001; // now past the original 10s window
    expect((await request(limiterApp).get('/limited')).status).toBe(200);
  });

  it('counts each bucket key independently in the shared store', () => {
    const store = rateLimitStores.sqlite;
    const windowMs = 60_000;

    const alphaFirst = store.hit('shared_extra:tenant:alpha', windowMs, clock);
    const betaFirst = store.hit('shared_extra:tenant:beta', windowMs, clock);
    const alphaSecond = store.hit('shared_extra:tenant:alpha', windowMs, clock);

    expect(alphaFirst.count).toBe(1);
    // A second tenant does not inherit the first tenant's count.
    expect(betaFirst.count).toBe(1);
    // ...and the first tenant's own count keeps climbing.
    expect(alphaSecond.count).toBe(2);
    expect(alphaSecond.resetAt).toBe(clock + windowMs);
  });

  it('falls back to bounded per-instance protection if the store is unavailable', async () => {
    const limiterApp = mount('shared_fallback', 1, 60_000);
    const db = getDatabase();

    db.exec('DROP TABLE rate_limit_counters');
    try {
      // First request: the shared store fails, the fallback allows it.
      expect((await request(limiterApp).get('/limited')).status).toBe(200);
      // Second request: the fallback still enforces the quota, so protection is
      // degraded but not absent.
      expect((await request(limiterApp).get('/limited')).status).toBe(429);
    } finally {
      db.exec(`
        CREATE TABLE IF NOT EXISTS rate_limit_counters (
          bucket_key TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          count INTEGER NOT NULL DEFAULT 0
        );
      `);
      db.exec('CREATE INDEX IF NOT EXISTS idx_rate_limit_window ON rate_limit_counters(window_start)');
    }
  });

  it('clears every backend on reset', async () => {
    const limiterApp = mount('shared_reset', 1, 60_000);
    expect((await request(limiterApp).get('/limited')).status).toBe(200);
    expect((await request(limiterApp).get('/limited')).status).toBe(429);

    resetRateLimiters();
    expect((await request(limiterApp).get('/limited')).status).toBe(200);
  });

  it('ignores a spoofed X-Forwarded-For when choosing the bucket', async () => {
    // `trust proxy` is off, so req.ip is the socket address. Two requests that
    // differ only in a spoofed forwarding header must therefore share a bucket;
    // otherwise an attacker could reset their quota on every request.
    const limiterApp = mount('shared_forwarded', 1, 60_000);

    const first = await request(limiterApp).get('/limited').set('X-Forwarded-For', '10.0.0.1');
    const second = await request(limiterApp).get('/limited').set('X-Forwarded-For', '10.0.0.2');

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
  });
});
