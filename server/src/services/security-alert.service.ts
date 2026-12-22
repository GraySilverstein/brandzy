import { config } from '../config.js';

/**
 * Security alerting.
 *
 * Signals that matter operationally are rare individually and meaningful in
 * aggregate: one 401 is a typo, forty in a minute is a credential-stuffing
 * attempt. This module keeps bounded, per-process counters per alert kind and
 * emits a single structured alert when a threshold is crossed inside a window.
 *
 * Guarantees:
 *  - Never throws into the caller's request path.
 *  - Never includes secrets, tokens, payloads or customer content: an alert
 *    carries a kind, a count, a window and nothing that identifies a person.
 *  - Bounded memory: the counter table is capped and cleaned opportunistically.
 *  - No unbounded retries: the optional webhook is fire-and-forget with a
 *    timeout, and a failure is logged once, not retried in a loop.
 *
 * Delivery is a structured `[SECURITY_ALERT]` log line (always) plus an optional
 * POST to SECURITY_ALERT_WEBHOOK_URL for an operator's existing alerting tool.
 */

export type SecurityAlertKind =
  | 'invalid_webhook_signature'
  | 'auth_failure'
  | 'cross_tenant_attempt'
  | 'authorization_failure'
  | 'audit_write_failure'
  | 'webhook_volume'
  | 'traffic_spike'
  | 'platform_admin_denied';

interface AlertRule {
  /** Alerts when this many events occur inside `windowMs`. */
  threshold: number;
  windowMs: number;
  severity: 'warning' | 'critical';
}

const DEFAULT_RULES: Record<SecurityAlertKind, AlertRule> = {
  invalid_webhook_signature: { threshold: 5, windowMs: 5 * 60_000, severity: 'critical' },
  auth_failure: { threshold: 25, windowMs: 5 * 60_000, severity: 'warning' },
  cross_tenant_attempt: { threshold: 3, windowMs: 5 * 60_000, severity: 'critical' },
  authorization_failure: { threshold: 20, windowMs: 5 * 60_000, severity: 'warning' },
  audit_write_failure: { threshold: 1, windowMs: 10 * 60_000, severity: 'critical' },
  webhook_volume: { threshold: 500, windowMs: 60_000, severity: 'warning' },
  traffic_spike: { threshold: 300, windowMs: 60_000, severity: 'warning' },
  platform_admin_denied: { threshold: 3, windowMs: 5 * 60_000, severity: 'critical' },
};

interface Counter {
  count: number;
  windowStart: number;
  lastAlertAt: number;
}

const MAX_TRACKED_KINDS = 32;
const counters = new Map<string, Counter>();
let webhookWarned = false;

function ruleFor(kind: SecurityAlertKind): AlertRule {
  return DEFAULT_RULES[kind];
}

/** Test-only: clear counters and the webhook warning latch. */
export function resetSecurityAlerts(): void {
  counters.clear();
  webhookWarned = false;
}

export interface SecurityAlertInput {
  kind: SecurityAlertKind;
  /** Non-identifying context: a route name, a service, a reason code. */
  route?: string;
  reason?: string;
  now?: number;
}

/**
 * Record one occurrence of a signal. Returns the alert payload when this call
 * crossed the threshold (useful in tests), otherwise null.
 */
export function recordSecuritySignal(input: SecurityAlertInput): Record<string, unknown> | null {
  try {
    const kind = input.kind;
    const rule = ruleFor(kind);
    if (!rule) return null;

    const now = input.now ?? Date.now();
    const key = kind;
    let counter = counters.get(key);
    if (!counter || now - counter.windowStart > rule.windowMs) {
      counter = { count: 0, windowStart: now, lastAlertAt: counter?.lastAlertAt ?? 0 };
      counters.set(key, counter);
    }
    counter.count += 1;

    // One alert per window per kind: a sustained attack must not turn into an
    // alert flood, which would be a denial of service against the on-call.
    const alreadyAlerted = counter.lastAlertAt >= counter.windowStart;
    if (counter.count < rule.threshold || alreadyAlerted) {
      if (counters.size > MAX_TRACKED_KINDS) {
        for (const [k, c] of counters) {
          if (now - c.windowStart > DEFAULT_RULES[k as SecurityAlertKind].windowMs) counters.delete(k);
        }
      }
      return null;
    }

    counter.lastAlertAt = now;
    const alert = {
      type: 'security_alert',
      kind,
      severity: rule.severity,
      count: counter.count,
      windowSeconds: Math.round(rule.windowMs / 1000),
      route: input.route ?? null,
      reason: input.reason ?? null,
      at: new Date(now).toISOString(),
    };

    console.error('[SECURITY_ALERT]', alert);
    void dispatchWebhook(alert);
    return alert;
  } catch {
    // Alerting must never break the request that triggered it.
    return null;
  }
}

async function dispatchWebhook(alert: Record<string, unknown>): Promise<void> {
  const url = config.SECURITY_ALERT_WEBHOOK_URL;
  if (!url) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.SECURITY_ALERT_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alert),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch (err) {
    // Log once per process; retrying an alert sink in a loop is worse than
    // losing an alert, and the structured log line above already exists.
    if (!webhookWarned) {
      webhookWarned = true;
      console.error('[SECURITY_ALERT_WEBHOOK_FAILED]', err instanceof Error ? err.message : String(err));
    }
  }
}
