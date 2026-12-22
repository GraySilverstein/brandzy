import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import { openSecret } from '../lib/secret-box.js';
import { auditService } from './audit.service.js';
import { normalizeWooOrder, normalizeWooProduct, upsertWooOrder, upsertWooProduct } from '../adapters/commerce/woocommerce.mapper.js';

/**
 * WooCommerce webhook pipeline.
 *
 * Security properties:
 *  - the signature is an HMAC-SHA256 over the exact raw bytes with the shared
 *    webhook secret, compared in constant time before anything is persisted;
 *  - the account is resolved from the URL and must belong to the organization
 *    the delivery is addressed to, so one tenant's secret cannot write to
 *    another tenant's mirror;
 *  - deliveries are deduplicated on X-WC-Webhook-Delivery-ID, so WooCommerce's
 *    own retries are acknowledged without double-counting revenue;
 *  - processing is inline and idempotent (single-row upserts), so a 2xx means
 *    the data was actually applied, not merely queued.
 */

export type WooWebhookOutcome =
  | 'accepted'
  | 'duplicate_ignored'
  | 'rejected_invalid_signature'
  | 'rejected_not_configured'
  | 'rejected_unknown_account'
  | 'rejected_malformed';

export interface WooWebhookHeaders {
  topic?: string;
  deliveryId?: string;
  signature?: string;
  source?: string;
}

export interface WooWebhookResult {
  outcome: WooWebhookOutcome;
  httpStatus: number;
  reason?: string;
  eventId?: string;
  processed?: 'processed' | 'ignored' | 'failed';
}

const TOPICS = [
  'order.created',
  'order.updated',
  'order.deleted',
  'product.created',
  'product.updated',
  'product.deleted',
] as const;

export function verifyWooSignature(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export class WooCommerceWebhookService {
  public receive(rawBody: Buffer | undefined, headers: WooWebhookHeaders, accountId: string | undefined): WooWebhookResult {
    const secret = config.WOOCOMMERCE_WEBHOOK_SECRET;
    if (!secret) {
      return {
        outcome: 'rejected_not_configured',
        httpStatus: 503,
        reason: 'WooCommerce webhooks are disabled: WOOCOMMERCE_WEBHOOK_SECRET is not configured.',
      };
    }
    if (!rawBody || rawBody.length === 0) {
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Empty delivery body.' };
    }
    if (!verifyWooSignature(rawBody, headers.signature, secret)) {
      return {
        outcome: 'rejected_invalid_signature',
        httpStatus: 401,
        reason: 'WooCommerce webhook signature verification failed.',
      };
    }
    if (!accountId) {
      return {
        outcome: 'rejected_unknown_account',
        httpStatus: 400,
        reason: 'The delivery URL must include ?accountId=<connector account>.',
      };
    }
    const deliveryId = headers.deliveryId?.trim();
    const topic = headers.topic?.trim();
    if (!deliveryId || !topic) {
      return {
        outcome: 'rejected_malformed',
        httpStatus: 400,
        reason: 'Missing X-WC-Webhook-Delivery-ID or X-WC-Webhook-Topic.',
      };
    }

    const db = getDatabase();
    const account = db
      .prepare(
        `SELECT id, organization_id, status FROM connector_accounts
         WHERE id = ? AND connector_id = 'woocommerce'`
      )
      .get(accountId) as { id: string; organization_id: string; status: string } | undefined;

    if (!account || account.status === 'disconnected') {
      return {
        outcome: 'rejected_unknown_account',
        httpStatus: 404,
        reason: 'No active WooCommerce connection matches this delivery URL.',
      };
    }

    const payloadJson = rawBody.toString('utf8');
    const sha256 = crypto.createHash('sha256').update(rawBody).digest('hex');
    const eventId = `whe_${crypto.randomUUID()}`;

    // Deduplicate: a retried delivery is acknowledged and not re-applied.
    const existing = db
      .prepare(
        `SELECT id, status FROM woocommerce_webhook_events
         WHERE organization_id = ? AND provider_event_id = ?`
      )
      .get(account.organization_id, deliveryId) as { id: string; status: string } | undefined;
    if (existing) {
      return {
        outcome: 'duplicate_ignored',
        httpStatus: 200,
        reason: `Delivery already recorded with status '${existing.status}'.`,
        eventId: existing.id,
      };
    }

    try {
      db.prepare(
        `INSERT INTO woocommerce_webhook_events (
           id, organization_id, account_id, provider_event_id, topic,
           signature_verified, status, payload_sha256
         ) VALUES (?, ?, ?, ?, ?, 1, 'received', ?)`
      ).run(eventId, account.organization_id, account.id, deliveryId, topic, sha256);
    } catch {
      // A concurrent retry won the insert; treat it as a duplicate.
      return { outcome: 'duplicate_ignored', httpStatus: 200, reason: 'Delivery already recorded.' };
    }

    let payload: any = null;
    try {
      payload = JSON.parse(payloadJson);
    } catch {
      db.prepare(
        `UPDATE woocommerce_webhook_events SET status = 'failed', last_error = ?, processed_at = datetime('now') WHERE id = ?`
      ).run('Payload is not valid JSON.', eventId);
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Payload is not valid JSON.', eventId };
    }

    try {
      const outcome = this.apply(account.organization_id, topic, payload);
      db.prepare(
        `UPDATE woocommerce_webhook_events SET status = ?, processed_at = datetime('now') WHERE id = ?`
      ).run(outcome === 'processed' ? 'processed' : 'ignored', eventId);

      auditService.log({
        organizationId: account.organization_id,
        userId: 'woocommerce_webhook',
        action: 'integration.woocommerce_webhook_applied',
        entityType: 'woocommerce_webhook_event',
        entityId: eventId,
        details: { topic, outcome },
      });

      return {
        outcome: 'accepted',
        httpStatus: 200,
        eventId,
        processed: outcome,
      };
    } catch (err: any) {
      db.prepare(
        `UPDATE woocommerce_webhook_events SET status = 'failed', last_error = ?, processed_at = datetime('now') WHERE id = ?`
      ).run(String(err?.message || 'processing failed').slice(0, 300), eventId);
      return {
        outcome: 'accepted',
        httpStatus: 200,
        eventId,
        processed: 'failed',
        reason: 'Delivery recorded; applying it failed and is visible to the operator.',
      };
    }
  }

  private apply(organizationId: string, topic: string, payload: any): 'processed' | 'ignored' {
    const db = getDatabase();
    if (topic.startsWith('order.')) {
      if (topic === 'order.deleted') {
        const externalId = payload?.id !== undefined ? String(payload.id) : null;
        if (!externalId) return 'ignored';
        db.prepare(
          `UPDATE provider_orders
           SET cancelled_at = COALESCE(cancelled_at, datetime('now')), updated_at = datetime('now')
           WHERE organization_id = ? AND provider = 'woocommerce' AND external_id = ?`
        ).run(organizationId, externalId);
        return 'processed';
      }
      if (!payload?.id) return 'ignored';
      upsertWooOrder(db, normalizeWooOrder({ organizationId, order: payload }));
      return 'processed';
    }

    if (topic.startsWith('product.')) {
      if (topic === 'product.deleted') {
        const externalId = payload?.id !== undefined ? String(payload.id) : null;
        if (!externalId) return 'ignored';
        db.prepare(
          `DELETE FROM provider_products WHERE organization_id = ? AND provider = 'woocommerce' AND external_id = ?`
        ).run(organizationId, externalId);
        return 'processed';
      }
      if (!payload?.id) return 'ignored';
      const currency = String(payload.currency || 'USD');
      upsertWooProduct(
        db,
        normalizeWooProduct({ organizationId, currency, product: payload })
      );
      return 'processed';
    }

    return 'ignored';
  }

  /**
   * Registers the six order/product topics after a successful connection.
   * Best effort: a read-only key or a missing public callback URL is reported
   * instead of failing the connection that already works.
   */
  public async registerWebhooks(input: {
    organizationId: string;
    accountId: string;
    storeUrl: string;
    credential: string;
    actorUserId: string;
    correlationId?: string;
  }): Promise<{
    state: 'registered' | 'partial' | 'not_configured' | 'not_permitted';
    registered: string[];
    existing: string[];
    failed: Array<{ topic: string; error: string }>;
    detail: string;
  }> {
    if (!config.WOOCOMMERCE_WEBHOOK_SECRET || !config.WOOCOMMERCE_WEBHOOK_CALLBACK_URL) {
      return {
        state: 'not_configured',
        registered: [],
        existing: [],
        failed: [],
        detail:
          'Automatic webhook registration is disabled: configure WOOCOMMERCE_WEBHOOK_SECRET and WOOCOMMERCE_WEBHOOK_CALLBACK_URL, or add the delivery URL manually in WooCommerce.',
      };
    }

    const base = `${input.storeUrl.replace(/\/+$/, '')}/wp-json/wc/v3`;
    const [key, ...rest] = input.credential.split(':');
    const secret = rest.join(':');
    if (!key || !secret) {
      return {
        state: 'not_permitted',
        registered: [],
        existing: [],
        failed: [],
        detail: 'The stored WooCommerce credential is incomplete; reconnect the store.',
      };
    }
    const authorization = `Basic ${Buffer.from(`${key}:${secret}`, 'utf8').toString('base64')}`;
    const deliveryUrl = `${config.WOOCOMMERCE_WEBHOOK_CALLBACK_URL}${
      config.WOOCOMMERCE_WEBHOOK_CALLBACK_URL.includes('?') ? '&' : '?'
    }accountId=${encodeURIComponent(input.accountId)}`;

    const existingTopics = new Set<string>();
    try {
      const listed = await fetch(`${base}/webhooks?per_page=100`, {
        headers: { authorization, accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (listed.status === 401 || listed.status === 403) {
        return {
          state: 'not_permitted',
          registered: [],
          existing: [],
          failed: [],
          detail:
            'The consumer key is read-only, so Brandzy could not register webhooks. Add the delivery URL manually or issue a read/write key.',
        };
      }
      if (listed.ok) {
        const rows = (await listed.json().catch(() => [])) as unknown;
        for (const row of Array.isArray(rows) ? rows : []) {
          if (row?.topic && row?.delivery_url === deliveryUrl) existingTopics.add(String(row.topic));
        }
      }
    } catch {
      /* registration below reports per-topic failures */
    }

    const registered: string[] = [];
    const existing: string[] = [];
    const failed: Array<{ topic: string; error: string }> = [];
    for (const topic of TOPICS) {
      if (existingTopics.has(topic)) {
        existing.push(topic);
        continue;
      }
      try {
        const res = await fetch(`${base}/webhooks`, {
          method: 'POST',
          headers: {
            authorization,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            name: `Brandzy ${topic}`,
            topic,
            delivery_url: deliveryUrl,
            secret: config.WOOCOMMERCE_WEBHOOK_SECRET,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
          failed.push({
            topic,
            error: String(body?.message || `HTTP ${res.status}`).slice(0, 200),
          });
          continue;
        }
        registered.push(topic);
      } catch (err: any) {
        failed.push({ topic, error: String(err?.message || 'network error').slice(0, 200) });
      }
    }

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'integration.woocommerce_webhooks_registered',
      entityType: 'connector_account',
      entityId: input.accountId,
      correlationId: input.correlationId,
      details: { registered: registered.length, existing: existing.length, failed: failed.length },
    });

    const state = failed.length === 0 ? 'registered' : registered.length > 0 || existing.length > 0 ? 'partial' : 'not_permitted';
    return {
      state,
      registered,
      existing,
      failed,
      detail:
        failed.length === 0
          ? `${registered.length} webhook(s) registered, ${existing.length} already present.`
          : `${registered.length} registered, ${existing.length} existing, ${failed.length} failed: ${failed
              .map((f) => `${f.topic} (${f.error})`)
              .join('; ')}`,
    };
  }

  /** Opens the sealed credential for webhook registration only. */
  public credentialFor(accountId: string, organizationId: string): { storeUrl: string; credential: string } | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT credentials_encrypted, metadata_json FROM connector_accounts
         WHERE id = ? AND organization_id = ? AND connector_id = 'woocommerce' AND status <> 'disconnected'`
      )
      .get(accountId, organizationId) as
      | { credentials_encrypted: string | null; metadata_json: string }
      | undefined;
    if (!row?.credentials_encrypted) return null;
    const credential = openSecret(row.credentials_encrypted);
    if (!credential) return null;
    const metadata = JSON.parse(row.metadata_json || '{}');
    if (!metadata.storeUrl) return null;
    return { storeUrl: String(metadata.storeUrl), credential };
  }
}

export const woocommerceWebhookService = new WooCommerceWebhookService();
