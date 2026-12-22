import { config } from '../config.js';
import { validateOutboundUrl } from '../lib/outbound-url.js';
import { ConnectorAuthError, ConnectorRateLimitError, type ConnectorHttp } from './types.js';

/** Provider hosts are fixed per connector, but query strings and store
 *  domains can carry merchant input — validate every outbound URL centrally
 *  (DNS resolution, private/loopback refusal, no credentials) before fetch.
 *
 *  Production fails closed: unresolvable hostnames are refused (strict DNS).
 *  Only NODE_ENV=test relaxes to lenient mode so mocked transports with fake
 *  domains keep working; a refused name can never become a bypass because
 *  the fetch below is skipped when validation throws.
 */
async function assertOutboundAllowed(url: string): Promise<void> {
  await validateOutboundUrl(url, { dnsStrict: config.NODE_ENV !== 'test' });
}

/**
 * Default JSON transport for provider clients.
 *
 * Deliberately thin: no retries for non-idempotent reads beyond the caller's
 * policy, no token logging, and provider errors are mapped to typed connector
 * errors so callers can distinguish auth failure from throttling without
 * parsing provider prose.
 */
export const fetchJsonTransport: ConnectorHttp = {
  async getJson(url, init) {
    await assertOutboundAllowed(url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? 15000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json', ...(init?.headers || {}) },
        signal: controller.signal,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { raw: text.slice(0, 500) };
      }
      if (res.status === 401 || res.status === 403) {
        throw new ConnectorAuthError(
          body?.error?.message || `Provider rejected the credential (HTTP ${res.status}).`
        );
      }
      if (res.status === 429) {
        throw new ConnectorRateLimitError(
          body?.error?.message || 'Provider rate limit reached. Retry after the provider window resets.'
        );
      }
      return { status: res.status, body };
    } finally {
      clearTimeout(timeout);
    }
  },

  async postJson(url, body, init) {
    await assertOutboundAllowed(url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? 20000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(init?.headers || {}),
        },
        body: JSON.stringify(body ?? {}),
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { raw: text.slice(0, 500) };
      }
      if (res.status === 401 || res.status === 403) {
        throw new ConnectorAuthError(
          parsed?.error?.message || `Provider rejected the credential (HTTP ${res.status}).`
        );
      }
      if (res.status === 429) {
        throw new ConnectorRateLimitError(
          parsed?.error?.message || 'Provider rate limit reached. Retry after the provider window resets.'
        );
      }
      return { status: res.status, body: parsed };
    } finally {
      clearTimeout(timeout);
    }
  },
};

/** Builds a URL with query params, dropping undefined/empty values. */
export function withQuery(base: string, params: Record<string, string | number | undefined>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** ISO date (YYYY-MM-DD) used by provider metric windows. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function daysAgo(days: number, from: Date = new Date()): Date {
  return new Date(from.getTime() - days * 24 * 60 * 60 * 1000);
}
