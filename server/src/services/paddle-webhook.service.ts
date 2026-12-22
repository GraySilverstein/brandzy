import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { config } from '../config.js';
import { auditService } from './audit.service.js';
import { isSupportedPaddleEvent, verifyPaddleSignature } from '../adapters/billing/paddle-webhook.verifier.js';

export type PaddleReceiptOutcome = 'accepted' | 'duplicate' | 'rejected_signature' | 'rejected_malformed' | 'ignored_unassociated' | 'ignored_unsupported' | 'verification_unavailable';

export class PaddleWebhookService {
  private secret(): string | undefined {
    return (process.env.PADDLE_WEBHOOK_SECRET || (config as any).PADDLE_WEBHOOK_SECRET || undefined) as string | undefined;
  }

  receive(rawBody: Buffer | undefined, headers: { signature?: string; eventId?: string }): { outcome: PaddleReceiptOutcome; httpStatus: number; webhookEventId?: string; organizationId?: string; reason?: string } {
    const secret = this.secret();
    if (!secret) {
      return { outcome: 'verification_unavailable', httpStatus: 503, reason: 'Paddle webhook secret is not configured. Set PADDLE_WEBHOOK_SECRET.' };
    }
    if (!rawBody || rawBody.length === 0) return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Empty body.' };
    if (!verifyPaddleSignature(rawBody, headers.signature, secret)) {
      return { outcome: 'rejected_signature', httpStatus: 401, reason: 'Invalid Paddle signature.' };
    }
    let body: any;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Invalid JSON.' };
    }
    const topic = String(body?.event_type ?? body?.eventType ?? body?.type ?? '');
    if (!topic) return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Missing event type.' };
    const db = getDatabase();
    const providerEventId = (headers.eventId?.trim() || String(body?.event_id ?? body?.eventId ?? `sha256_${crypto.createHash('sha256').update(rawBody).digest('hex')}`)).slice(0, 200);
    if (!isSupportedPaddleEvent(topic)) {
      const id = `pwh_${crypto.randomUUID()}`;
      db.prepare(`INSERT OR IGNORE INTO paddle_webhook_events (id, provider_event_id, topic, payload_json, status) VALUES (?, ?, ?, ?, 'ignored')`).run(id, providerEventId, topic, rawBody.toString('utf8').slice(0, 20000));
      return { outcome: 'ignored_unsupported', httpStatus: 200, webhookEventId: id, reason: `Unsupported ${topic}` };
    }
    // Associate via custom_data organization_id or subscription customer mapping.
    const orgId: string | null =
      (typeof body?.custom_data?.organization_id === 'string' ? body.custom_data.organization_id : null) ??
      (typeof body?.data?.custom_data?.organization_id === 'string' ? body.data.custom_data.organization_id : null);
    let organizationId: string | null = null;
    if (orgId) {
      const row = db.prepare(`SELECT id FROM organizations WHERE id = ?`).get(orgId) as any;
      if (row) organizationId = orgId;
    }
    if (!organizationId) {
      const subId: string | null = body?.data?.subscription_id ?? body?.subscription_id ?? null;
      if (subId) {
        const link = db.prepare(`SELECT organization_id FROM billing_provider_links WHERE provider = 'paddle' AND provider_object = 'subscription' AND provider_id = ?`).get(String(subId)) as any;
        if (link) organizationId = link.organization_id;
      }
    }
    if (!organizationId) {
      const id = `pwh_${crypto.randomUUID()}`;
      db.prepare(`INSERT OR IGNORE INTO paddle_webhook_events (id, provider_event_id, topic, payload_json, status) VALUES (?, ?, ?, ?, 'ignored')`).run(id, providerEventId, topic, rawBody.toString('utf8').slice(0, 20000));
      return { outcome: 'ignored_unassociated', httpStatus: 200, webhookEventId: id, reason: 'No organization association.' };
    }
    const id = `pwh_${crypto.randomUUID()}`;
    const insert = db
      .prepare(`INSERT OR IGNORE INTO paddle_webhook_events (id, provider_event_id, topic, organization_id, payload_json, status) VALUES (?, ?, ?, ?, ?, 'received')`)
      .run(id, providerEventId, topic, organizationId, rawBody.toString('utf8').slice(0, 20000));
    if (Number(insert.changes) === 0) {
      const existing = db.prepare(`SELECT id FROM paddle_webhook_events WHERE provider_event_id = ?`).get(providerEventId) as any;
      return { outcome: 'duplicate', httpStatus: 200, webhookEventId: existing?.id, organizationId, reason: 'Duplicate delivery.' };
    }
    auditService.log({ organizationId, action: 'paddle.webhook_received', entityType: 'webhook_event', entityId: id, details: { topic } });
    return { outcome: 'accepted', httpStatus: 200, webhookEventId: id, organizationId };
  }

  markQueued(webhookEventId: string): void {
    const db = getDatabase();
    db.prepare(`UPDATE paddle_webhook_events SET status = 'queued' WHERE id = ? AND status = 'received'`).run(webhookEventId);
  }

  processEvent(webhookEventId: string): { status: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    const event = db.prepare(`SELECT * FROM paddle_webhook_events WHERE id = ?`).get(webhookEventId) as any;
    if (!event) throw new Error('Paddle event not found.');
    if (event.status === 'processed' || event.status === 'ignored') return { status: 'skipped', detail: { status: event.status } };
    let body: any = {};
    try {
      body = JSON.parse(event.payload_json || '{}');
    } catch {
      body = {};
    }
    const topic = String(event.topic);
    // Idempotent application: record provider link; never trust relayed amounts alone.
    if (topic.startsWith('subscription.')) {
      const subId = String(body?.data?.id ?? body?.data?.subscription_id ?? body?.subscription_id ?? '');
      if (subId && event.organization_id) {
        db.prepare(
          `INSERT OR IGNORE INTO billing_provider_links (id, organization_id, provider, provider_object, provider_id) VALUES (?, ?, 'paddle', 'subscription', ?)`
        ).run(`bpl_${crypto.randomUUID()}`, event.organization_id, subId);
      }
    }
    db.prepare(`UPDATE paddle_webhook_events SET status = 'processed', processed_at = datetime('now'), attempts = attempts + 1 WHERE id = ?`).run(webhookEventId);
    auditService.log({ organizationId: event.organization_id ?? 'unassociated', action: 'paddle.webhook_processed', entityType: 'webhook_event', entityId: webhookEventId, details: { topic } });
    return { status: 'processed', detail: { topic } };
  }
}

export const paddleWebhookService = new PaddleWebhookService();
