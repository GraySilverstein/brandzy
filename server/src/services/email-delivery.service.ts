import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';

/**
 * Brevo delivery telemetry ingestion (Stage 13).
 *
 * Maps Brevo's transactional webhook events onto Brandzy's canonical event
 * vocabulary and writes them to `email_events`, linked back to the dispatch
 * that produced them through the `email.dispatched` audit row.
 *
 * Contracts this service keeps:
 *  - Idempotent: UNIQUE(provider_message_id, provider_event) means a retried
 *    delivery is reported as a duplicate and never becomes a second row, while
 *    two different provider events for one message (opened + unique_opened)
 *    are both retained.
 *  - PII-free: only a SHA-256 of the recipient is stored; the raw address is
 *    dropped before the payload is persisted.
 *  - Non-throwing: a malformed entry is counted and skipped so one bad item in
 *    a batch cannot fail the whole acknowledgement (Brevo would then retry the
 *    batch forever).
 *  - Unknown event names are recorded as `ignored`, never guessed at.
 */

export type CanonicalEmailEvent =
  | 'sent'
  | 'delivered'
  | 'opened'
  | 'clicked'
  | 'bounced'
  | 'complaint'
  | 'unsubscribed';

const CANONICAL_EVENTS: Record<string, CanonicalEmailEvent> = {
  sent: 'sent',
  delivered: 'delivered',
  opened: 'opened',
  unique_opened: 'opened',
  proxy_open: 'opened',
  loaded_by_proxy: 'opened',
  click: 'clicked',
  unique_click: 'clicked',
  hard_bounce: 'bounced',
  soft_bounce: 'bounced',
  blocked: 'bounced',
  invalid_email: 'bounced',
  error: 'bounced',
  deferred: 'bounced',
  spam: 'complaint',
  complaint: 'complaint',
  unsubscribe: 'unsubscribed',
  unsubscribed: 'unsubscribed',
};

/** Brevo batches at most 200 events per call; anything larger is truncated. */
const MAX_BATCH = 200;

export interface DeliveryIngestSummary {
  received: number;
  recorded: number;
  duplicates: number;
  ignored: number;
  /** Recorded events with no matching `email.dispatched` row to link to. */
  unlinked: number;
  failed: number;
}

export interface DeliveryEventRecord {
  id: string;
  organizationId: string | null;
  dispatchId: string | null;
  providerMessageId: string;
  event: CanonicalEmailEvent | string;
  providerEvent: string;
  status: 'processed' | 'ignored';
  eventAt: string | null;
  duplicate: boolean;
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/** Brevo sends `ts_epoch` (seconds) and/or `date`/`ts` (ISO 8601). */
export function resolveEventTime(entry: Record<string, unknown>): string | null {
  const epoch = entry.ts_epoch ?? entry.tsEpoch;
  const numeric = typeof epoch === 'number' ? epoch : typeof epoch === 'string' ? Number(epoch) : NaN;
  if (Number.isFinite(numeric) && numeric > 0) {
    const millis = numeric > 1e12 ? numeric : numeric * 1000;
    const date = new Date(millis);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  for (const key of ['date', 'ts', 'sentAt']) {
    const value = asString(entry[key]);
    if (!value) continue;
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

/** Extracts the provider message id, tolerating Brevo's two payload shapes. */
export function resolveMessageId(entry: Record<string, unknown>): string | undefined {
  return (
    asString(entry['message-id']) ||
    asString(entry.messageId) ||
    asString(entry['message_id']) ||
    asString(entry.id)
  );
}

export function hashRecipient(email: string | undefined): string | null {
  if (!email) return null;
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

export class EmailDeliveryService {
  public static canonicalize(providerEvent: string): CanonicalEmailEvent | null {
    return CANONICAL_EVENTS[providerEvent.trim().toLowerCase()] ?? null;
  }

  /**
   * Resolves the Brandzy dispatch behind a provider message id.
   * The send route writes `email.dispatched` with `entity_id = messageId`, so
   * that row is the join between provider telemetry and our own lineage.
   */
  public static resolveDispatch(
    messageId: string
  ): { organizationId: string | null; dispatchId: string | null } {
    try {
      const row = getDatabase()
        .prepare(
          `SELECT organization_id, details_json
           FROM audit_logs
           WHERE action = 'email.dispatched' AND entity_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT 1`
        )
        .get(messageId) as { organization_id: string | null; details_json: string } | undefined;
      if (!row) return { organizationId: null, dispatchId: null };
      let dispatchId: string | null = null;
      try {
        const details = JSON.parse(row.details_json || '{}');
        dispatchId = typeof details?.dispatchId === 'string' ? details.dispatchId : null;
      } catch {
        dispatchId = null;
      }
      return { organizationId: row.organization_id ?? null, dispatchId };
    } catch {
      return { organizationId: null, dispatchId: null };
    }
  }

  /** Ingests one or many Brevo events. Never throws. */
  public static ingest(payload: unknown): DeliveryIngestSummary {
    const entries: unknown[] = Array.isArray(payload) ? payload.slice(0, MAX_BATCH) : [payload];
    const summary: DeliveryIngestSummary = {
      received: entries.length,
      recorded: 0,
      duplicates: 0,
      ignored: 0,
      unlinked: 0,
      failed: 0,
    };

    for (const entry of entries) {
      const result = this.ingestOne(entry);
      if (!result) {
        summary.failed += 1;
      } else if (result.duplicate) {
        summary.duplicates += 1;
      } else if (result.status === 'ignored') {
        summary.ignored += 1;
      } else {
        summary.recorded += 1;
        if (!result.organizationId) summary.unlinked += 1;
      }
    }
    return summary;
  }

  private static ingestOne(entry: unknown): DeliveryEventRecord | null {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const raw = entry as Record<string, unknown>;

    const messageId = resolveMessageId(raw);
    const providerEvent = asString(raw.event);
    if (!messageId || !providerEvent) return null;

    const canonical = this.canonicalize(providerEvent);
    const { organizationId, dispatchId } = this.resolveDispatch(messageId);
    const eventAt = resolveEventTime(raw);
    const recipientHash = hashRecipient(asString(raw.email));

    // Allowlisted payload fields only: the raw address is never persisted.
    const payloadForStorage = {
      providerEvent,
      subject: asString(raw.subject) ?? null,
      reason: asString(raw.reason) ?? null,
      tag: asString(raw.tag) ?? null,
      link: asString(raw.link) ?? null,
      sendingIp: asString(raw.sending_ip) ?? null,
      templateId: asString(raw.template_id) ?? null,
      eventAt,
    };

    const record: DeliveryEventRecord = {
      id: `evo_${crypto.randomUUID()}`,
      organizationId,
      dispatchId,
      providerMessageId: messageId,
      event: canonical ?? providerEvent,
      providerEvent,
      status: canonical ? 'processed' : 'ignored',
      eventAt,
      duplicate: false,
    };

    try {
      getDatabase()
        .prepare(
          `INSERT INTO email_events
             (id, organization_id, provider_message_id, event, provider_event, dispatch_id,
              recipient_hash, payload_json, status, event_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          record.id,
          record.organizationId,
          record.providerMessageId,
          String(record.event),
          record.providerEvent,
          record.dispatchId,
          recipientHash,
          JSON.stringify(payloadForStorage),
          record.status,
          record.eventAt
        );
      return record;
    } catch (err: any) {
      // UNIQUE(provider_message_id, provider_event): the provider retried an
      // event we already hold. That is a success, not an error.
      if (String(err?.code || '').includes('SQLITE_CONSTRAINT') || /UNIQUE/i.test(String(err?.message))) {
        return { ...record, duplicate: true };
      }
      console.error('[BREVO_WEBHOOK] Failed to persist delivery event:', {
        messageId: record.providerMessageId,
        event: record.providerEvent,
        error: err?.message || String(err),
      });
      return null;
    }
  }
}

export const emailDeliveryService = EmailDeliveryService;
