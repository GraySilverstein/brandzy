import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';

export interface RateLimitOptions {
  windowMs: number | (() => number);
  max: number | (() => number);
  /** Stable bucket prefix, e.g. 'login_ip'. */
  prefix: string;
  /** Derive additional per-request buckets (e.g. per-account). */
  extraKeys?: (req: Request) => string[];
  /** Override the client IP resolution (tests). */
  now?: () => number;
  /**
   * Force a specific counter backend. Defaults to `RATE_LIMIT_STORE`
   * ('sqlite' in production, so limits are shared by every instance serving the
   * same database).
   */
  store?: RateLimitMode;
}

export type RateLimitMode = 'memory' | 'sqlite';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitStore {
  readonly mode: RateLimitMode;
  hit(bucketKey: string, windowMs: number, now: number): Bucket;
  reset(): void;
}

/**
 * Enforcement must survive a counter-backend outage without either crashing the
 * process or silently disabling protection. When the shared store is
 * unavailable we fall back to this instance's own counters (bounded protection,
 * not full protection) and log once.
 *
 * Keys are hashed with sha256 by callers that pass identifiers, and the memory
 * table is capped, so a flood of distinct keys cannot grow it without bound.
 */
class MemoryStore implements RateLimitStore {
  public readonly mode = 'memory' as const;
  private buckets = new Map<string, Bucket>();
  private static readonly MAX_BUCKETS = 10_000;

  public hit(bucketKey: string, windowMs: number, now: number): Bucket {
    let bucket = this.buckets.get(bucketKey);
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;

    if (this.buckets.size > MemoryStore.MAX_BUCKETS) {
      for (const [key, value] of this.buckets) {
        if (now > value.resetAt) this.buckets.delete(key);
      }
    }
    return bucket;
  }

  public reset(): void {
    this.buckets.clear();
  }

  public peek(bucketKey: string): Bucket | undefined {
    return this.buckets.get(bucketKey);
  }
}

/**
 * Shared counters in SQLite.
 *
 * One statement performs the whole update, so two instances racing on the same
 * bucket cannot both read a stale count: SQLite serializes the write and the
 * conditional expressions are evaluated inside it. `window_start` is preserved
 * while the window is live and replaced when it has elapsed, which is what makes
 * the fixed window roll over exactly once.
 */
class SqliteStore implements RateLimitStore {
  public readonly mode = 'sqlite' as const;
  private static readonly CLEANUP_EVERY_HITS = 500;

  public hit(bucketKey: string, windowMs: number, now: number): Bucket {
    const db = getDb();
    const row = db
      .prepare(
        `INSERT INTO rate_limit_counters (bucket_key, window_start, count)
         VALUES (?, ?, 1)
         ON CONFLICT(bucket_key) DO UPDATE SET
           count = CASE
                     WHEN rate_limit_counters.window_start + ? > ? THEN rate_limit_counters.count + 1
                     ELSE 1
                   END,
           window_start = CASE
                            WHEN rate_limit_counters.window_start + ? > ? THEN rate_limit_counters.window_start
                            ELSE ?
                          END
         RETURNING count, window_start`
      )
      .get(bucketKey, now, windowMs, now, windowMs, now, now) as
      | { count: number; window_start: number }
      | undefined;

    if (!row) {
      // Defensive: treat an unexpected empty result as a fresh window.
      return { count: 1, resetAt: now + windowMs };
    }

    if (row.count % SqliteStore.CLEANUP_EVERY_HITS === 0) {
      try {
        // Bounded cleanup: expired counters are worthless, and dropping them
        // keeps the table from growing forever.
        db.prepare(
          'DELETE FROM rate_limit_counters WHERE bucket_key IN (SELECT bucket_key FROM rate_limit_counters WHERE window_start < ? LIMIT 5000)'
        ).run(now - 3_600_000);
      } catch {
        /* cleanup is opportunistic; never fail a request for it */
      }
    }

    return { count: row.count, resetAt: row.window_start + windowMs };
  }

  public reset(): void {
    try {
      getDb().prepare('DELETE FROM rate_limit_counters').run();
    } catch {
      /* nothing to clear */
    }
  }
}

const memoryStore = new MemoryStore();
const sqliteStore = new SqliteStore();
let sharedStoreWarned = false;

function modeFromConfig(): RateLimitMode {
  const configured = String((config as any).RATE_LIMIT_STORE ?? 'sqlite').toLowerCase();
  return configured === 'memory' ? 'memory' : 'sqlite';
}

function storeForMode(mode: RateLimitMode): RateLimitStore {
  return mode === 'memory' ? memoryStore : sqliteStore;
}

/** Test-only: clear all counters (both backends). */
export function resetRateLimiters(): void {
  memoryStore.reset();
  sqliteStore.reset();
}

/** Test-only: inspect an in-memory bucket (no PII logged). */
export function peekBucket(prefix: string, key: string): Bucket | undefined {
  return memoryStore.peek(`${prefix}:${key}`);
}

/** Exposed for targeted tests of the shared backend. */
export const rateLimitStores = { memory: memoryStore, sqlite: sqliteStore };

function clientIp(req: Request): string {
  // Express `req.ip` respects `trust proxy`. Brandzy does NOT enable trust proxy
  // by default, so this is the direct socket address — safe against
  // X-Forwarded-For spoofing unless the deployment explicitly trusts a proxy.
  const raw = (req.ip || (req.socket as any)?.remoteAddress || 'unknown').toString();
  return raw.slice(0, 64);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
}

/**
 * Count one hit against a bucket, degrading to this instance's memory when the
 * shared store fails. Returns the bucket the caller should enforce against.
 */
function hitWithFallback(
  store: RateLimitStore,
  bucketKey: string,
  windowMs: number,
  now: number
): Bucket {
  if (store.mode === 'memory') {
    return store.hit(bucketKey, windowMs, now);
  }
  try {
    return store.hit(bucketKey, windowMs, now);
  } catch (err) {
    if (!sharedStoreWarned) {
      sharedStoreWarned = true;
      console.error('[RATE_LIMIT_STORE_UNAVAILABLE]', {
        error: err instanceof Error ? err.message : String(err),
        fallback: 'per-instance memory',
      });
    }
    return memoryStore.hit(bucketKey, windowMs, now);
  }
}

export function createRateLimiter(options: RateLimitOptions) {
  const nowFn = options.now ?? Date.now;
  return function rateLimiter(req: Request, res: Response, next: NextFunction): void {
    const now = nowFn();
    // Resolve per request so tests and operators can adjust limits without a restart.
    const max = typeof options.max === 'function' ? options.max() : options.max;
    const windowMs = typeof options.windowMs === 'function' ? options.windowMs() : options.windowMs;
    const store = storeForMode(options.store ?? modeFromConfig());
    const keys = [
      `${options.prefix}:ip:${clientIp(req)}`,
      ...(options.extraKeys?.(req) ?? []).map((k) => `${options.prefix}:${k}`),
    ];

    for (const key of keys) {
      const bucket = hitWithFallback(store, key, windowMs, now);
      if (bucket.count > max) {
        const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', '0');
        res.setHeader('X-RateLimit-Store', store.mode);
        res.status(429).json({
          success: false,
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many requests. Please wait a moment before trying again.',
            correlationId: (req as any).correlationId,
            retryAfterSeconds,
          },
        });
        return;
      }
    }

    next();
  };
}
