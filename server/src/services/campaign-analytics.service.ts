import { getDatabase } from '../db/connection.js';

/**
 * Campaign delivery analytics (Stage 14).
 *
 * Reads the telemetry Stage 13 records in `email_events` and aggregates it per
 * Brandzy dispatch, scoped to one organization. Read-only: nothing here writes,
 * estimates, or fills gaps. A campaign with no recorded events simply has no
 * row — the UI shows an honest empty state rather than zeros dressed as data.
 *
 * Query shape (index-friendly):
 *  - `email_events` is filtered by `organization_id` (idx_email_events_org) and
 *    then folded with conditional aggregation in one pass per organization, so
 *    the dashboard costs a constant number of queries regardless of volume.
 *  - Per-dispatch subject lookups use idx_email_events_dispatch, bounded by the
 *    page size (max 100), never a table scan.
 */

export interface DeliveryCounts {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complaints: number;
  unsubscribed: number;
}

export interface DispatchAnalyticsRow {
  dispatchId: string;
  /** Subject as reported by Brevo's event payload; null when none carried one. */
  subject: string | null;
  recipientCount: number | null;
  dispatchedAt: string | null;
  eventCount: number;
  firstEventAt: string | null;
  lastEventAt: string | null;
  counts: DeliveryCounts;
  /** Distinct messages that reached each stage (one message can open twice). */
  uniqueMessages: { delivered: number; opened: number; clicked: number; bounced: number };
}

export interface CampaignAnalyticsResult {
  organizationId: string;
  generatedAt: string;
  limit: number;
  totals: DeliveryCounts & { events: number; dispatches: number };
  dispatches: DispatchAnalyticsRow[];
}

const EMPTY_COUNTS = (): DeliveryCounts => ({
  sent: 0,
  delivered: 0,
  opened: 0,
  clicked: 0,
  bounced: 0,
  complaints: 0,
  unsubscribed: 0,
});

const CANONICAL_COUNT_COLUMNS: Array<{ event: keyof DeliveryCounts; sql: string }> = [
  { event: 'sent', sql: "COALESCE(SUM(CASE WHEN event = 'sent' THEN 1 ELSE 0 END), 0)" },
  { event: 'delivered', sql: "COALESCE(SUM(CASE WHEN event = 'delivered' THEN 1 ELSE 0 END), 0)" },
  { event: 'opened', sql: "COALESCE(SUM(CASE WHEN event = 'opened' THEN 1 ELSE 0 END), 0)" },
  { event: 'clicked', sql: "COALESCE(SUM(CASE WHEN event = 'clicked' THEN 1 ELSE 0 END), 0)" },
  { event: 'bounced', sql: "COALESCE(SUM(CASE WHEN event = 'bounced' THEN 1 ELSE 0 END), 0)" },
  { event: 'complaints', sql: "COALESCE(SUM(CASE WHEN event = 'complaint' THEN 1 ELSE 0 END), 0)" },
  { event: 'unsubscribed', sql: "COALESCE(SUM(CASE WHEN event = 'unsubscribed' THEN 1 ELSE 0 END), 0)" },
];

function readCounts(row: Record<string, any>): DeliveryCounts {
  const counts = EMPTY_COUNTS();
  for (const { event } of CANONICAL_COUNT_COLUMNS) {
    counts[event] = Number(row[event] ?? 0);
  }
  return counts;
}

/** Finds the subject Brevo reported for this dispatch's events, if any. */
function resolveSubject(db: any, dispatchId: string): string | null {
  const row = db
    .prepare(
      `SELECT payload_json FROM email_events
       WHERE dispatch_id = ? AND payload_json LIKE '%"subject":"%'
       ORDER BY COALESCE(event_at, received_at) DESC LIMIT 1`
    )
    .get(dispatchId) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.payload_json || '{}');
    return typeof parsed?.subject === 'string' && parsed.subject.trim().length > 0 ? parsed.subject.trim() : null;
  } catch {
    return null;
  }
}

/** Recipient counts and send time come from the dispatch audit row. */
function resolveDispatchMeta(
  db: any,
  organizationId: string
): Map<string, { recipientCount: number | null; dispatchedAt: string | null }> {
  const rows = db
    .prepare(
      `SELECT details_json, created_at FROM audit_logs
       WHERE organization_id = ? AND action = 'email.dispatched'
       ORDER BY created_at DESC LIMIT 500`
    )
    .all(organizationId) as Array<{ details_json: string; created_at: string }>;

  const meta = new Map<string, { recipientCount: number | null; dispatchedAt: string | null }>();
  for (const row of rows) {
    try {
      const details = JSON.parse(row.details_json || '{}');
      const dispatchId = typeof details?.dispatchId === 'string' ? details.dispatchId : null;
      if (!dispatchId || meta.has(dispatchId)) continue;
      meta.set(dispatchId, {
        recipientCount: typeof details?.recipientCount === 'number' ? details.recipientCount : null,
        dispatchedAt: row.created_at ?? null,
      });
    } catch {
      // A malformed audit detail cannot be trusted for lineage; skip it.
    }
  }
  return meta;
}

export class CampaignAnalyticsService {
  public static summary(organizationId: string, options: { limit?: number } = {}): CampaignAnalyticsResult {
    const db = getDatabase();
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);

    const aggregate = db
      .prepare(
        `SELECT dispatch_id,
                COUNT(*) AS event_count,
                ${CANONICAL_COUNT_COLUMNS.map((c) => `${c.sql} AS ${c.event}`).join(', ')},
                COUNT(DISTINCT CASE WHEN event = 'delivered' THEN provider_message_id END) AS unique_delivered,
                COUNT(DISTINCT CASE WHEN event = 'opened' THEN provider_message_id END) AS unique_opened,
                COUNT(DISTINCT CASE WHEN event = 'clicked' THEN provider_message_id END) AS unique_clicked,
                COUNT(DISTINCT CASE WHEN event = 'bounced' THEN provider_message_id END) AS unique_bounced,
                MIN(COALESCE(event_at, received_at)) AS first_event_at,
                MAX(COALESCE(event_at, received_at)) AS last_event_at
         FROM email_events
         WHERE organization_id = ? AND dispatch_id IS NOT NULL
         GROUP BY dispatch_id
         ORDER BY last_event_at DESC, dispatch_id ASC
         LIMIT ?`
      )
      .all(organizationId, limit) as Array<Record<string, any>>;

    const totalsRow = db
      .prepare(
        `SELECT COUNT(*) AS events,
                ${CANONICAL_COUNT_COLUMNS.map((c) => `${c.sql} AS ${c.event}`).join(', ')},
                COUNT(DISTINCT dispatch_id) AS dispatches
         FROM email_events
         WHERE organization_id = ?`
      )
      .get(organizationId) as Record<string, any> | undefined;

    const meta = resolveDispatchMeta(db, organizationId);

    const dispatches: DispatchAnalyticsRow[] = aggregate.map((row) => {
      const dispatchId = String(row.dispatch_id);
      const info = meta.get(dispatchId);
      return {
        dispatchId,
        subject: resolveSubject(db, dispatchId),
        recipientCount: info?.recipientCount ?? null,
        dispatchedAt: info?.dispatchedAt ?? null,
        eventCount: Number(row.event_count ?? 0),
        firstEventAt: row.first_event_at ?? null,
        lastEventAt: row.last_event_at ?? null,
        counts: readCounts(row),
        uniqueMessages: {
          delivered: Number(row.unique_delivered ?? 0),
          opened: Number(row.unique_opened ?? 0),
          clicked: Number(row.unique_clicked ?? 0),
          bounced: Number(row.unique_bounced ?? 0),
        },
      };
    });

    const totals = {
      ...readCounts(totalsRow ?? {}),
      events: Number(totalsRow?.events ?? 0),
      dispatches: Number(totalsRow?.dispatches ?? 0),
    };

    return {
      organizationId,
      generatedAt: new Date().toISOString(),
      limit,
      totals,
      dispatches,
    };
  }
}

export const campaignAnalyticsService = CampaignAnalyticsService;
