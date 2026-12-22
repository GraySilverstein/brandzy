import type { Request } from 'express';
import { config } from '../config.js';
import { createRateLimiter, sha256Hex } from './rate-limit.js';

/**
 * Named, per-surface rate limiters.
 *
 * Every limiter is keyed on the socket address (never a client-supplied
 * forwarding header) and, where a caller may present one, additionally on the
 * tenant header so one organization cannot consume the whole allowance. The
 * tenant bucket is a fairness control only: it is spoofable by design, which is
 * why the per-IP bucket is always enforced alongside it.
 *
 * Counters live in the shared SQLite store by default (see middleware/rate-limit.ts),
 * so every instance serving the same database enforces a single quota. Set
 * RATE_LIMIT_STORE=memory for the documented local-development mode.
 */

function tenantKey(req: Request): string[] {
  const header = (req.header('x-organization-id') || '').trim().toLowerCase();
  if (!header || header.length > 128) return [];
  return [`org:${sha256Hex(header)}`];
}

/** AI generation, tool execution and critic runs: expensive, tightly bounded. */
export const aiWorkLimiter = createRateLimiter({
  prefix: 'ai_work',
  windowMs: () => config.AI_RATE_WINDOW_MS,
  max: () => config.AI_RATE_MAX,
  extraKeys: tenantKey,
});

/** Shopify connect, disconnect, sync and OAuth round-trips. */
export const commerceLimiter = createRateLimiter({
  prefix: 'commerce',
  windowMs: () => config.COMMERCE_RATE_WINDOW_MS,
  max: () => config.COMMERCE_RATE_MAX,
  extraKeys: tenantKey,
});

/** Checkout creation and payment verification. */
export const billingLimiter = createRateLimiter({
  prefix: 'billing',
  windowMs: () => config.BILLING_RATE_WINDOW_MS,
  max: () => config.BILLING_RATE_MAX,
  extraKeys: tenantKey,
});

/**
 * Provider webhooks. Signature verification is cheap but not free, and a flood
 * must not be able to starve the queue; the limit is generous because Shopify
 * and Razorpay retry aggressively and legitimate bursts are expected.
 */
export const webhookLimiter = createRateLimiter({
  prefix: 'webhook',
  windowMs: () => config.WEBHOOK_RATE_WINDOW_MS,
  max: () => config.WEBHOOK_RATE_MAX,
});

/**
 * Business Discovery reads and objective writes. Free and public-facing, so it
 * is bounded per IP; creation has its own stricter budget below.
 */
export const discoveryLimiter = createRateLimiter({
  prefix: 'discovery',
  windowMs: () => config.DISCOVERY_RATE_WINDOW_MS,
  max: () => config.DISCOVERY_RATE_MAX * 4,
});

/**
 * Assessment creation and regeneration: the expensive path (deterministic
 * report generation, optional AI, a persisted row). Also guarded by persisted
 * daily quotas in the discovery service, which survive a restart.
 */
export const discoveryCreateLimiter = createRateLimiter({
  prefix: 'discovery_create',
  windowMs: () => config.DISCOVERY_RATE_WINDOW_MS,
  max: () => config.DISCOVERY_RATE_MAX,
});

/**
 * Platform administration. Operator traffic is inherently low-volume, so a
 * tight per-IP budget costs nothing legitimate and limits both a stolen operator
 * token and a brute-force sweep of the administrative surface.
 */
export const platformLimiter = createRateLimiter({
  prefix: 'platform_admin',
  windowMs: () => 60 * 1000,
  max: () => 60,
});
