import { config } from '../config.js';
import { getDb, runTransaction } from '../db/connection.js';

/**
 * Reader for `system_audit_events`: security events that have no tenant (an
 * unknown Shopify shop, an unmatched payment webhook, an administrative
 * denial).
 *
 * This table is platform-global by definition, so it is never exposed through a
 * tenant route. Every method here is only reachable behind
 * `requirePlatformPermission`, and the route records who read or exported what.
 *
 * Safety rules enforced here rather than in the route:
 *  - Filters are a fixed allowlist of columns with bound parameters. No caller
 *    string is ever interpolated into SQL, so there is no filtering DSL to abuse.
 *  - Pagination is keyset-based and hard-capped, so a deep OFFSET cannot be used
 *    to make the database walk the table repeatedly.
 *  - `details` is recursively sanitized: secret-shaped keys are redacted, long
 *    strings truncated, depth and breadth bounded. A raw payload is never
 *    returned, which matters because these rows can contain provider bodies.
 *  - Nothing is deletable through the API except a bounded retention purge that
 *    has an absolute minimum age, its own permission and an audit record.
 */

export const SYSTEM_AUDIT_CATEGORIES = [
  'system',
  'webhook',
  'auth',
  'authorization',
  'billing',
  'commerce',
  'ai',
  'governance',
] as const;

export const SYSTEM_AUDIT_SEVERITIES = ['info', 'warning', 'critical'] as const;
export const SYSTEM_AUDIT_STATUSES = ['recorded', 'rejected', 'unmatched', 'failed'] as const;

export type SystemAuditCategory = (typeof SYSTEM_AUDIT_CATEGORIES)[number];
export type SystemAuditSeverity = (typeof SYSTEM_AUDIT_SEVERITIES)[number];
export type SystemAuditStatus = (typeof SYSTEM_AUDIT_STATUSES)[number];

export interface SystemAuditQuery {
  limit?: number;
  cursor?: string | null;
  action?: string;
  category?: SystemAuditCategory;
  severity?: SystemAuditSeverity;
  source?: string;
  status?: SystemAuditStatus;
  organizationId?: string;
  from?: string;
  to?: string;
}

export interface SystemAuditEventView {
  id: string;
  occurredAt: string;
  category: string;
  severity: string;
  source: string;
  status: string;
  action: string;
  entityType: string;
  entityId: string;
  /** The organization the event *referenced*, which need not exist. */
  requestedOrganizationId: string | null;
  correlationId: string | null;
  description: string;
  details: Record<string, unknown>;
}

export interface SystemAuditPage {
  events: SystemAuditEventView[];
  nextCursor: string | null;
  limit: number;
  hasMore: boolean;
}

const MAX_DETAIL_DEPTH = 3;
const MAX_DETAIL_KEYS = 40;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LENGTH = 200;

const SENSITIVE_KEY =
  /(pass(word|phrase)?|secret|token|credential|api[_-]?key|private[_-]?key|authorization|cookie|signature|hmac|dsn|card|cvv|iban|account[_-]?number|raw[_-]?body|payload)/i;

/** Derive the operational dimensions of an event from its action name. */
export function classifyEvent(action: string): {
  category: SystemAuditCategory;
  severity: SystemAuditSeverity;
  status: SystemAuditStatus;
} {
  const a = (action || '').toLowerCase();
  let category: SystemAuditCategory = 'system';
  let severity: SystemAuditSeverity = 'info';
  let status: SystemAuditStatus = 'recorded';

  if (a.includes('webhook') || a.startsWith('shopify.') || a.startsWith('razorpay.')) category = 'webhook';
  else if (a.startsWith('auth.')) category = 'auth';
  else if (a.includes('denied') || a.includes('forbidden') || a.includes('unauthorized')) category = 'authorization';
  else if (a.includes('billing') || a.includes('payment') || a.includes('checkout')) category = 'billing';
  else if (a.startsWith('commerce.') || a.includes('connector')) category = 'commerce';
  else if (a.includes('governance') || a.includes('compliance')) category = 'governance';
  else if (a.includes('ai.') || a.includes('critic')) category = 'ai';

  if (a.includes('signature') && (a.includes('invalid') || a.includes('fail'))) severity = 'critical';
  else if (a.includes('denied') || a.includes('forbidden') || a.includes('unauthorized')) severity = 'warning';
  else if (a.includes('fail') || a.includes('error') || a.includes('mismatch')) severity = 'warning';

  if (a.includes('reject') || a.includes('invalid') || a.includes('denied')) status = 'rejected';
  else if (a.includes('unmatched') || a.includes('unknown')) status = 'unmatched';
  else if (a.includes('fail') || a.includes('error')) status = 'failed';

  return { category, severity, status };
}

function truncate(value: string): string {
  return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
}

/**
 * Recursively redact and bound a stored details object. Unknown shape is
 * expected (this column is written by many services), so everything is treated
 * as untrusted.
 */
export function sanitizeDetails(raw: unknown, depth = 0): Record<string, unknown> {
  const walk = (value: unknown, level: number): unknown => {
    if (level > MAX_DETAIL_DEPTH) return '[truncated]';
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') return truncate(value);
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) {
      return value.slice(0, MAX_ARRAY_ITEMS).map((v) => walk(v, level + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {};
      const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_DETAIL_KEYS);
      for (const [key, v] of entries) {
        if (SENSITIVE_KEY.test(key)) {
          out[key] = '[redacted]';
          continue;
        }
        out[key] = walk(v, level + 1);
      }
      return out;
    }
    return '[unrepresentable]';
  };

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw || '{}');
    } catch {
      return { unparsed: '[unparseable details]' };
    }
  }
  const result = walk(parsed, depth);
  return result && typeof result === 'object' && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : { value: result };
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const separator = decoded.lastIndexOf('|');
    if (separator <= 0) return null;
    const createdAt = decoded.slice(0, separator);
    const id = decoded.slice(separator + 1);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(createdAt)) return null;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/** Normalize an ISO-ish input to SQLite's `YYYY-MM-DD HH:MM:SS` UTC form. */
function normalizeTimestamp(value: string | undefined, field: string): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    const err: any = new Error(`${field} must be an ISO-8601 timestamp`);
    err.statusCode = 400;
    err.code = 'INVALID_FILTER';
    throw err;
  }
  return parsed.toISOString().slice(0, 19).replace('T', ' ');
}

interface BuiltQuery {
  where: string;
  params: unknown[];
}

function buildWhere(query: SystemAuditQuery): BuiltQuery {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (query.action) {
    clauses.push('action = ?');
    params.push(query.action);
  }
  if (query.category) {
    clauses.push('event_category = ?');
    params.push(query.category);
  }
  if (query.severity) {
    clauses.push('severity = ?');
    params.push(query.severity);
  }
  if (query.source) {
    clauses.push('source_service = ?');
    params.push(query.source);
  }
  if (query.status) {
    clauses.push('status = ?');
    params.push(query.status);
  }
  if (query.organizationId) {
    clauses.push('requested_organization_id = ?');
    params.push(query.organizationId);
  }
  const from = normalizeTimestamp(query.from, 'from');
  if (from) {
    clauses.push('created_at >= ?');
    params.push(from);
  }
  const to = normalizeTimestamp(query.to, 'to');
  if (to) {
    clauses.push('created_at <= ?');
    params.push(to);
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    if (!cursor) {
      const err: any = new Error('cursor is not valid');
      err.statusCode = 400;
      err.code = 'INVALID_CURSOR';
      throw err;
    }
    clauses.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }

  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

function describe(action: string, entityType: string): string {
  // A description is constructed from columns we control, never from details.
  return `${action} on ${entityType}`;
}

function mapEvent(row: any): SystemAuditEventView {
  return {
    id: row.id,
    occurredAt: row.created_at,
    category: row.event_category,
    severity: row.severity,
    source: row.source_service,
    status: row.status,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    requestedOrganizationId: row.requested_organization_id ?? null,
    correlationId: row.correlation_id ?? null,
    description: describe(row.action, row.entity_type),
    details: sanitizeDetails(row.details_json),
  };
}

export class SystemAuditService {
  public static list(query: SystemAuditQuery = {}): SystemAuditPage {
    const db = getDb();
    const limit = Math.min(
      Math.max(Number(query.limit) || 25, 1),
      config.PLATFORM_AUDIT_PAGE_MAX
    );
    const { where, params } = buildWhere(query);

    // Fetch one extra row to know whether another page exists without a count.
    const rows = db
      .prepare(
        `SELECT id, requested_organization_id, action, entity_type, entity_id, correlation_id,
                created_at, event_category, severity, source_service, status, details_json
         FROM system_audit_events
         ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`
      )
      .all(...(params as any[]), limit + 1) as any[];

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      events: page.map(mapEvent),
      nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
      limit,
      hasMore,
    };
  }

  /**
   * Export the filtered feed. Hard-capped independently of the page size: an
   * export is an operator convenience, not a way to pull the whole table.
   */
  public static export(
    query: SystemAuditQuery,
    format: 'json' | 'csv'
  ): { contentType: string; filename: string; body: string; rowCount: number } {
    const db = getDb();
    const { where, params } = buildWhere(query);
    const cap = config.PLATFORM_AUDIT_EXPORT_MAX_ROWS;

    const rows = db
      .prepare(
        `SELECT id, requested_organization_id, action, entity_type, entity_id, correlation_id,
                created_at, event_category, severity, source_service, status, details_json
         FROM system_audit_events
         ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`
      )
      .all(...(params as any[]), cap) as any[];

    const events = rows.map(mapEvent);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    if (format === 'csv') {
      const header = [
        'id',
        'occurred_at',
        'category',
        'severity',
        'source',
        'status',
        'action',
        'entity_type',
        'entity_id',
        'requested_organization_id',
        'correlation_id',
        'details_json',
      ];
      const escape = (value: unknown): string => {
        const text = value === null || value === undefined ? '' : String(value);
        return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      };
      const lines = [header.join(',')];
      for (const event of events) {
        lines.push(
          [
            event.id,
            event.occurredAt,
            event.category,
            event.severity,
            event.source,
            event.status,
            event.action,
            event.entityType,
            event.entityId,
            event.requestedOrganizationId,
            event.correlationId,
            JSON.stringify(event.details),
          ]
            .map(escape)
            .join(',')
        );
      }
      return {
        contentType: 'text/csv; charset=utf-8',
        filename: `system-audit-${stamp}.csv`,
        body: lines.join('\n'),
        rowCount: events.length,
      };
    }

    return {
      contentType: 'application/json; charset=utf-8',
      filename: `system-audit-${stamp}.json`,
      body: JSON.stringify({ exportedAt: new Date().toISOString(), rowCount: events.length, events }, null, 2),
      rowCount: events.length,
    };
  }

  /**
   * Security monitoring counts.
   *
   * Every number is a real COUNT over the event table inside a recent window —
   * nothing here is estimated, sampled or hardcoded. Patterns are matched
   * against `action`, which is written by the services that emit the events
   * (see shopify-webhook / razorpay-webhook / auth). A pattern that matches no
   * rows honestly reports zero instead of inventing activity.
   */
  public static signals(windowHours = 24): {
    windowHours: number;
    signals: Array<{
      kind: string;
      label: string;
      count: number;
      severity: 'info' | 'warning' | 'critical';
      filter: Record<string, string>;
    }>;
    hourly: Array<{ hour: string; count: number }>;
  } {
    const db = getDb();
    const hours = Math.min(Math.max(Math.floor(windowHours) || 24, 1), 168);

    const countWhere = (where: string, params: unknown[] = []): number => {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM system_audit_events
           WHERE created_at >= datetime('now', ?)${where ? ` AND (${where})` : ''}`
        )
        .get(`-${hours} hours`, ...(params as any[])) as { n: number };
      return Number(row.n);
    };

    const signals: Array<{
      kind: string;
      label: string;
      count: number;
      severity: 'info' | 'warning' | 'critical';
      filter: Record<string, string>;
    }> = [
      {
        kind: 'invalid_webhook_signature',
        label: 'Invalid webhook signatures',
        count: countWhere("action LIKE '%invalid_signature%'"),
        severity: 'critical' as const,
        filter: { status: 'rejected' },
      },
      {
        kind: 'failed_authentication',
        label: 'Failed authentication',
        count: countWhere("action LIKE 'auth.%fail%' OR action LIKE 'auth.%denied%'"),
        severity: 'warning' as const,
        filter: { category: 'auth' },
      },
      {
        kind: 'cross_tenant_access',
        label: 'Cross-tenant access attempts',
        count: countWhere(
          "action LIKE '%cross_tenant%' OR action LIKE '%tenant%denied%' OR action LIKE '%forbidden%'"
        ),
        severity: 'critical' as const,
        filter: { category: 'authorization' },
      },
      {
        kind: 'authorization_failure',
        label: 'Authorization failures',
        count: countWhere("event_category = 'authorization'"),
        severity: 'warning' as const,
        filter: { category: 'authorization' },
      },
      {
        kind: 'audit_write_failure',
        label: 'Audit write failures',
        count: countWhere("action LIKE '%audit%fail%' OR action LIKE '%audit%lost%'"),
        severity: 'critical' as const,
        filter: { status: 'failed' },
      },
      {
        kind: 'webhook_volume',
        label: 'Webhook events',
        count: countWhere("event_category = 'webhook'"),
        severity: 'info' as const,
        filter: { category: 'webhook' },
      },
    ];

    // Traffic shape: real per-hour counts, newest last. The UI compares the
    // final bucket with the median of the preceding ones; no synthetic series.
    const rows = db
      .prepare(
        `SELECT strftime('%Y-%m-%dT%H:00:00Z', created_at) AS hour, COUNT(*) AS n
         FROM system_audit_events
         WHERE created_at >= datetime('now', ?)
         GROUP BY hour
         ORDER BY hour ASC`
      )
      .all(`-${hours} hours`) as Array<{ hour: string; n: number }>;

    return {
      windowHours: hours,
      signals,
      hourly: rows.map((r) => ({ hour: r.hour, count: Number(r.n) })),
    };
  }

  /** Aggregate view for the operator, no row content. */
  public static stats(): {
    total: number;
    oldest: string | null;
    newest: string | null;
    retentionDays: number;
  } {
    const db = getDb();
    const row = db
      .prepare('SELECT COUNT(*) AS total, MIN(created_at) AS oldest, MAX(created_at) AS newest FROM system_audit_events')
      .get() as { total: number; oldest: string | null; newest: string | null };

    return {
      total: Number(row.total),
      oldest: row.oldest ?? null,
      newest: row.newest ?? null,
      retentionDays: config.PLATFORM_AUDIT_RETENTION_DAYS,
    };
  }

  /**
   * Bounded retention purge. Not arbitrary deletion:
   *  - requires `system_audit.retention.manage` at the route,
   *  - refuses an age below PLATFORM_AUDIT_MIN_RETENTION_DAYS,
   *  - deletes at most 5000 rows per call, oldest first,
   *  - leaves `audit_logs` (tenant records) untouched.
   */
  public static purge(olderThanDays: number): { deleted: number; remainingOlderThanWindow: number } {
    const floor = config.PLATFORM_AUDIT_MIN_RETENTION_DAYS;
    if (!Number.isFinite(olderThanDays) || olderThanDays < floor) {
      const err: any = new Error(`olderThanDays must be at least ${floor}`);
      err.statusCode = 400;
      err.code = 'RETENTION_FLOOR';
      throw err;
    }
    const days = Math.floor(olderThanDays);
    const db = getDb();
    const batchCap = 5000;

    let deleted = 0;
    runTransaction(db, () => {
      const result = db
        .prepare(
          `DELETE FROM system_audit_events
           WHERE id IN (
             SELECT id FROM system_audit_events
             WHERE created_at < datetime('now', ?)
             ORDER BY created_at ASC
             LIMIT ?
           )`
        )
        .run(`-${days} days`, batchCap);
      deleted = Number((result as { changes?: number }).changes ?? 0);
    });

    const remaining = db
      .prepare("SELECT COUNT(*) AS n FROM system_audit_events WHERE created_at < datetime('now', ?)")
      .get(`-${days} days`) as { n: number };

    return { deleted, remainingOlderThanWindow: Number(remaining.n) };
  }
}
