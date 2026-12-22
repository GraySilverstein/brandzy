import { config } from '../config.js';

/**
 * Minimal Sentry error reporter (no SDK dependency).
 *
 * Posts unhandled server exceptions to Sentry's store endpoint using the DSN
 * from configuration. Disabled unless SENTRY_DSN is set, and it never sends
 * request bodies, headers, cookies, query strings or session identifiers —
 * only the exception type/message/stack, route path and correlation id.
 *
 * Messages are redacted first: provider keys, bearer tokens and email
 * addresses are removed so a merchant's data cannot reach telemetry by
 * accident via an exception string.
 */

interface SentryDsn {
  storeUrl: string;
  publicKey: string;
}

export interface ErrorContext {
  route?: string;
  method?: string;
  correlationId?: string;
  statusCode?: number;
}

function parseDsn(dsn: string | undefined): SentryDsn | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\//, '');
    if (!publicKey || !projectId) return null;
    const protocol = url.protocol === 'http:' ? 'http' : 'https';
    return {
      storeUrl: `${protocol}://${url.host}/api/${projectId}/store/`,
      publicKey,
    };
  } catch {
    return null;
  }
}

const REDACTIONS: Array<[RegExp, string]> = [
  [/bearer\s+[a-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]'],
  [/\b(sk|pk|rk)_(live|test)_[a-z0-9]+/gi, '[redacted-key]'],
  [/\bAIza[0-9A-Za-z\-_]{20,}/g, '[redacted-key]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted-token]'],
];

export function redactForTelemetry(value: string, maxLength = 500): string {
  let out = value;
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  return out.length > maxLength ? `${out.slice(0, maxLength)}…` : out;
}

function framesFromStack(stack: string | undefined): Array<Record<string, unknown>> {
  if (!stack) return [];
  return stack
    .split('\n')
    .slice(1, 21)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .map((line) => ({ function: redactForTelemetry(line.replace(/^at\s+/, ''), 200) }));
}

class ErrorReporterService {
  public isConfigured(): boolean {
    return Boolean(parseDsn(config.SENTRY_DSN));
  }

  /** Fire-and-forget; never throws and never blocks a response. */
  public captureException(err: unknown, context: ErrorContext = {}): void {
    try {
      const dsn = parseDsn(config.SENTRY_DSN);
      if (!dsn || config.NODE_ENV === 'test') return;

      const error = err instanceof Error ? err : new Error(String(err));
      const event = {
        event_id: Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32),
        timestamp: new Date().toISOString(),
        platform: 'node',
        level: 'error',
        environment: config.SENTRY_ENVIRONMENT || config.NODE_ENV,
        logger: 'brandzy-backend',
        transaction: context.route ? `${context.method || 'GET'} ${context.route}` : undefined,
        tags: {
          route: context.route,
          method: context.method,
          correlationId: context.correlationId,
          statusCode: context.statusCode ? String(context.statusCode) : undefined,
        },
        exception: {
          values: [
            {
              type: error.name,
              value: redactForTelemetry(error.message),
              stacktrace: { frames: framesFromStack(error.stack) },
            },
          ],
        },
      };

      void fetch(dsn.storeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=brandzy/1.0, sentry_key=${dsn.publicKey}`,
        },
        body: JSON.stringify(event),
      }).catch(() => {
        /* error reporting must never crash the request path */
      });
    } catch {
      /* never throw from telemetry */
    }
  }
}

export const errorReporterService = new ErrorReporterService();
