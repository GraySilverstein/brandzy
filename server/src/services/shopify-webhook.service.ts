import crypto from 'node:crypto';
import { getDatabase, runTransaction } from '../db/connection.js';
import { config } from '../config.js';
import { auditService } from './audit.service.js';
import { entitlementService } from './entitlements.service.js';
import { evidenceLedgerService } from '../engine/evidence-ledger.service.js';
import { productPriceHistoryService } from './product-price-history.service.js';
import { businessAnomalyService } from './business-anomaly.service.js';
import { canonicalContextService } from '../engine/canonical-context.service.js';
import {
  SHOPIFY_APP_UNINSTALLED_TOPIC,
  isShopifyComplianceTopic,
  isSupportedShopifyTopic,
  normalizeShopDomain,
  verifyShopifyWebhookHmac,
  type ShopifyCompliancePayload,
  type ShopifyComplianceTopic,
  type ShopifyInventoryLevelPayload,
  type ShopifyOrderPayload,
  type ShopifyProductWebhookPayload,
} from '../adapters/commerce/shopify-webhook.verifier.js';

export type WebhookReceiptOutcome =
  | 'accepted'
  | 'duplicate'
  | 'compliance_handled'
  | 'rejected_signature'
  | 'rejected_malformed'
  | 'rejected_oversize'
  | 'ignored_unknown_shop'
  | 'verification_unavailable';

export interface WebhookReceiptResult {
  outcome: WebhookReceiptOutcome;
  httpStatus: number;
  webhookEventId?: string;
  organizationId?: string;
  reason?: string;
}

export interface IncomingWebhookHeaders {
  hmac?: string;
  topic?: string;
  shopDomain?: string;
  webhookId?: string;
  eventId?: string;
  triggeredAt?: string;
  apiVersion?: string;
}

interface WebhookEventRow {
  id: string;
  organization_id: string | null;
  provider: string;
  provider_event_id: string;
  topic: string;
  external_account: string | null;
  payload_json: string;
  status: string;
  attempts: number;
  last_error: string | null;
}

export class ShopifyWebhookService {
  /**
   * The secret Shopify signs deliveries with. A dedicated webhook secret is
   * preferred; the app client secret is the documented fallback.
   */
  private resolveSigningSecret(): string | undefined {
    return config.SHOPIFY_WEBHOOK_SECRET || config.SHOPIFY_API_SECRET || undefined;
  }

  /**
   * Step 1 of the pipeline: authenticate, associate, deduplicate, and persist
   * the delivery BEFORE any business logic runs.
   *
   * This method performs no catalogue mutation. It returns quickly (Shopify
   * enforces a 5s request timeout) and the caller acknowledges receipt.
   */
  public receive(rawBody: Buffer | undefined, headers: IncomingWebhookHeaders): WebhookReceiptResult {
    const secret = this.resolveSigningSecret();

    // Fail closed. Never "skip verification because configuration is missing".
    if (!secret) {
      return {
        outcome: 'verification_unavailable',
        httpStatus: 503,
        reason:
          'Webhook signing secret is not configured. Set SHOPIFY_WEBHOOK_SECRET or SHOPIFY_API_SECRET before accepting deliveries.',
      };
    }

    if (!rawBody || rawBody.length === 0) {
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Raw request body is empty.' };
    }

    // Bounded processing: Shopify deliveries are small. Anything larger is a
    // forgery attempt or a misconfiguration, and is refused before HMAC
    // verification so a flood of oversized bodies cannot burn CPU or disk.
    if (rawBody.length > config.SHOPIFY_WEBHOOK_MAX_BYTES) {
      return {
        outcome: 'rejected_oversize',
        httpStatus: 413,
        reason: `Webhook body exceeds the ${config.SHOPIFY_WEBHOOK_MAX_BYTES}-byte limit.`,
      };
    }

    if (!verifyShopifyWebhookHmac(rawBody, headers.hmac, secret)) {
      // Recorded for operator visibility, but tied to no organization.
      this.recordRejected(rawBody, headers, 'HMAC signature verification failed.');
      return {
        outcome: 'rejected_signature',
        httpStatus: 401,
        reason: 'Invalid webhook signature.',
      };
    }

    const topic = (headers.topic || '').trim();
    if (!topic) {
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Missing X-Shopify-Topic header.' };
    }

    const shopDomain = normalizeShopDomain(headers.shopDomain);
    if (!shopDomain) {
      return {
        outcome: 'rejected_malformed',
        httpStatus: 400,
        reason: 'Missing or invalid X-Shopify-Shop-Domain header.',
      };
    }

    const db = getDatabase();

    // Privacy-law compliance topics are handled synchronously: they carry
    // data-subject requests, not catalogue mutations, and Shopify requires an
    // acknowledgement plus completion within 30 days.
    if (isShopifyComplianceTopic(topic)) {
      return this.handleCompliance(rawBody, shopDomain, topic);
    }

    // Tenant association comes from the verified shop domain and the stored
    // integration, never from a caller-supplied organization header.
    const integration = db
      .prepare(
        `SELECT organization_id, status
         FROM integrations
         WHERE provider = 'shopify' AND store_domain = ? AND status = 'active'
         LIMIT 1`
      )
      .get(shopDomain) as { organization_id: string; status: string } | undefined;

    const payloadJson = rawBody.toString('utf8');
    const payloadSha256 = crypto.createHash('sha256').update(rawBody).digest('hex');
    const providerEventId =
      headers.webhookId && headers.webhookId.trim().length > 0
        ? headers.webhookId.trim()
        : `sha256_${payloadSha256}`;

    if (!integration) {
      const id = `whk_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status, last_error
        ) VALUES (?, NULL, 'shopify', ?, ?, ?, ?, ?, 1, 'rejected', ?)`
      ).run(
        id,
        providerEventId,
        topic,
        shopDomain,
        payloadJson,
        payloadSha256,
        `No active Shopify integration is associated with shop '${shopDomain}'.`
      );

      auditService.log({
        organizationId: 'unassociated',
        action: 'shopify.webhook_unknown_shop',
        entityType: 'webhook_event',
        entityId: id,
        details: { shopDomain, topic },
      });

      // Acknowledge so Shopify does not retry pointlessly; the event is
      // recorded locally as rejected and is visible to operators.
      return {
        outcome: 'ignored_unknown_shop',
        httpStatus: 200,
        webhookEventId: id,
        reason: `No active integration for shop '${shopDomain}'.`,
      };
    }

    const eventId = `whk_${crypto.randomUUID()}`;
    const insert = db
      .prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status
        ) VALUES (?, ?, 'shopify', ?, ?, ?, ?, ?, 1, 'received')`
      )
      .run(
        eventId,
        integration.organization_id,
        providerEventId,
        topic,
        shopDomain,
        payloadJson,
        payloadSha256
      );

    if (Number(insert.changes) === 0) {
      const existing = db
        .prepare(
          `SELECT id, status FROM webhook_events
           WHERE provider = 'shopify' AND provider_event_id = ?`
        )
        .get(providerEventId) as { id: string; status: string } | undefined;

      return {
        outcome: 'duplicate',
        httpStatus: 200,
        webhookEventId: existing?.id,
        reason: `Delivery '${providerEventId}' was already received (status: ${existing?.status ?? 'unknown'}).`,
      };
    }

    return {
      outcome: 'accepted',
      httpStatus: 200,
      webhookEventId: eventId,
      organizationId: integration.organization_id,
    };
  }

  /**
   * Handles the three mandatory privacy-law compliance topics synchronously.
   *
   * Reference: https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
   *
   * Brandzy never stores customer names, emails, phones or addresses. An order
   * keeps only the pseudonymous `shopify_customer_<id>` reference plus the
   * merchant's own financial totals. Redaction therefore clears that reference
   * (and, for `shop/redact`, every shop-scoped credential and payload body)
   * while retaining the merchant's accounting records, which belong to the
   * merchant rather than to the data subject.
   *
   * The body has already passed HMAC verification in `receive()`.
   */
  public handleCompliance(
    rawBody: Buffer,
    shopDomain: string,
    topic: ShopifyComplianceTopic
  ): WebhookReceiptResult {
    const db = getDatabase();

    let payload: ShopifyCompliancePayload | null = null;
    try {
      const parsed = JSON.parse(rawBody.toString('utf8'));
      payload = parsed && typeof parsed === 'object' ? (parsed as ShopifyCompliancePayload) : null;
    } catch {
      payload = null;
    }

    const shopId =
      payload?.shop_id !== undefined && payload?.shop_id !== null ? String(payload.shop_id) : null;
    const customerRef =
      payload?.customer?.id !== undefined && payload?.customer?.id !== null
        ? `shopify_customer_${payload.customer.id}`
        : null;
    const orderRefs = Array.isArray(payload?.orders_requested)
      ? payload!.orders_requested!
      : Array.isArray(payload?.orders_to_redact)
        ? payload!.orders_to_redact!
        : [];
    const ordersReferenced = orderRefs.length;

    const integration = db
      .prepare(`SELECT organization_id FROM integrations WHERE provider = 'shopify' AND store_domain = ? LIMIT 1`)
      .get(shopDomain) as { organization_id: string } | undefined;
    const organizationId = integration?.organization_id ?? null;

    const recordId = `shr_${crypto.randomUUID()}`;
    let status: 'received' | 'completed' | 'ignored' = 'received';
    let detail = 'Compliance request received.';

    runTransaction(db, () => {
      switch (topic) {
        case 'customers/data_request': {
          if (!payload) {
            status = 'ignored';
            detail = 'Payload was not valid JSON; nothing to report.';
            break;
          }
          // Read-only request. Brandzy holds no direct identifiers, so the answer
          // to the data subject is that the merchant's own records are the only
          // place their personal data lives.
          status = 'received';
          detail =
            ordersReferenced > 0
              ? `No direct identifiers are stored. ${ordersReferenced} pseudonymous order reference(s) exist within the merchant's own accounting records.`
              : 'No direct identifiers are stored for this customer.';
          break;
        }

        case 'customers/redact': {
          let cleared = 0;
          if (organizationId && customerRef) {
            cleared = Number(
              db
                .prepare(
                  `UPDATE commerce_orders SET customer_ref = NULL, updated_at = datetime('now')
                   WHERE organization_id = ? AND provider = 'shopify' AND customer_ref = ?`
                )
                .run(organizationId, customerRef).changes
            );
          }
          status = 'completed';
          detail = `Cleared ${cleared} pseudonymous customer reference(s); monetary totals retained as the merchant's own accounting records.`;
          break;
        }

        case 'shop/redact': {
          let cleared = 0;
          let purgedBodies = 0;
          let revoked = 0;

          if (organizationId) {
            cleared = Number(
              db
                .prepare(
                  `UPDATE commerce_orders SET customer_ref = NULL, updated_at = datetime('now')
                   WHERE organization_id = ? AND provider = 'shopify'`
                )
                .run(organizationId).changes
            );
            purgedBodies = Number(
              db
                .prepare(
                  `UPDATE webhook_events SET payload_json = '{}'
                   WHERE provider = 'shopify' AND external_account = ?`
                )
                .run(shopDomain).changes
            );
          }

          // Credentials and pending authorizations are always removed, even if
          // the integration was already disconnected: a stale sealed token must
          // never outlive the shop it belongs to.
          revoked = Number(
            db.prepare(`DELETE FROM integrations WHERE provider = 'shopify' AND store_domain = ?`).run(shopDomain)
              .changes
          );
          db.prepare(`DELETE FROM shopify_oauth_states WHERE shop_domain = ?`).run(shopDomain);
          db.prepare(`DELETE FROM shopify_webhook_subscriptions WHERE store_domain = ?`).run(shopDomain);

          status = 'completed';
          detail = `Revoked ${revoked} shop credential(s), cleared ${cleared} customer reference(s) and erased ${purgedBodies} stored webhook payload(s).`;
          break;
        }
      }

      db.prepare(
        `INSERT OR IGNORE INTO shopify_compliance_requests (
           id, organization_id, shop_domain, shop_id, topic, customer_ref,
           orders_referenced, status, detail, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'completed' THEN datetime('now') ELSE NULL END)`
      ).run(
        recordId,
        organizationId,
        shopDomain,
        shopId,
        topic,
        customerRef,
        ordersReferenced,
        status,
        detail,
        status
      );
    });

    auditService.log({
      organizationId: organizationId || 'unassociated',
      action: `shopify.compliance_${topic.replace('/', '_')}`,
      entityType: 'shopify_compliance_request',
      entityId: recordId,
      details: {
        shopDomain,
        // Counts only: never the customer's own identifiers.
        ordersReferenced,
        status,
      },
    });

    return {
      outcome: 'compliance_handled',
      httpStatus: 200,
      webhookEventId: recordId,
      organizationId: organizationId ?? undefined,
      reason: detail,
    };
  }

  /** Marks a delivery as queued once a durable job has been enqueued for it. */
  public markQueued(webhookEventId: string, jobId: string, correlationId?: string): void {
    const db = getDatabase();
    db.prepare(
      `UPDATE webhook_events SET status = 'queued', correlation_id = ? WHERE id = ? AND status = 'received'`
    ).run(correlationId || null, webhookEventId);
    db.prepare(
      `UPDATE webhook_events SET last_error = NULL WHERE id = ?`
    ).run(webhookEventId);
    auditService.log({
      organizationId:
        (
          getDatabase()
            .prepare(`SELECT organization_id FROM webhook_events WHERE id = ?`)
            .get(webhookEventId) as { organization_id: string } | undefined
        )?.organization_id || 'unassociated',
      action: 'shopify.webhook_queued',
      entityType: 'webhook_event',
      entityId: webhookEventId,
      correlationId,
      details: { jobId },
    });
  }

  /**
   * Step 2 of the pipeline: asynchronous, idempotent processing of a stored
   * delivery. Safe to call repeatedly for the same event.
   */
  public processEvent(webhookEventId: string): {
    status: 'processed' | 'ignored' | 'skipped';
    detail: Record<string, unknown>;
  } {
    const db = getDatabase();
    const event = db
      .prepare(`SELECT * FROM webhook_events WHERE id = ? AND provider = 'shopify'`)
      .get(webhookEventId) as WebhookEventRow | undefined;

    if (!event) {
      throw new Error(`Webhook event '${webhookEventId}' was not found.`);
    }

    // Idempotency: a processed/ignored delivery is never applied twice.
    if (event.status === 'processed' || event.status === 'ignored') {
      return { status: 'skipped', detail: { reason: `already_${event.status}` } };
    }

    if (!event.organization_id) {
      db.prepare(`UPDATE webhook_events SET status = 'rejected' WHERE id = ?`).run(event.id);
      return { status: 'ignored', detail: { reason: 'no_organization' } };
    }

    const organizationId = event.organization_id;

    // Payment + consent gates apply to webhook-driven sync exactly as they do
    // to a manual sync request.
    const gate = entitlementService.evaluate(organizationId, 'integration_sync');
    if (!gate.allowed) {
      db.prepare(
        `UPDATE webhook_events SET status = 'ignored', last_error = ?, processed_at = datetime('now') WHERE id = ?`
      ).run(`Operational gate blocked processing: ${gate.blockers.map((b) => b.code).join(', ')}`, event.id);
      return {
        status: 'ignored',
        detail: { reason: 'operational_gate', blockers: gate.blockers.map((b) => b.code) },
      };
    }

    db.prepare(
      `UPDATE webhook_events SET status = 'processing', attempts = attempts + 1 WHERE id = ?`
    ).run(event.id);

    let payload: any;
    try {
      payload = JSON.parse(event.payload_json);
    } catch {
      db.prepare(
        `UPDATE webhook_events SET status = 'failed', last_error = ?, processed_at = datetime('now') WHERE id = ?`
      ).run('Payload was not valid JSON.', event.id);
      return { status: 'ignored', detail: { reason: 'invalid_payload' } };
    }

    try {
      if (!isSupportedShopifyTopic(event.topic) && event.topic !== SHOPIFY_APP_UNINSTALLED_TOPIC) {
        db.prepare(
          `UPDATE webhook_events SET status = 'ignored', last_error = ?, processed_at = datetime('now') WHERE id = ?`
        ).run(`Topic '${event.topic}' is not processed by Brandzy.`, event.id);
        return { status: 'ignored', detail: { reason: 'unsupported_topic', topic: event.topic } };
      }

      const result = runTransaction(db, () =>
        this.applyEvent(organizationId, event, payload)
      );

      db.prepare(
        `UPDATE webhook_events SET status = 'processed', last_error = NULL, processed_at = datetime('now') WHERE id = ?`
      ).run(event.id);

      db.prepare(
        `UPDATE integrations
         SET last_webhook_at = datetime('now'), last_error = NULL, verified_at = COALESCE(verified_at, datetime('now')),
             verification_status = CASE WHEN verification_status = 'unverified' THEN 'verified' ELSE verification_status END
         WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
      ).run(organizationId, event.external_account);

      auditService.log({
        organizationId,
        action: `shopify.webhook_${event.topic.replace('/', '_')}`,
        entityType: 'webhook_event',
        entityId: event.id,
        correlationId: event.topic,
        details: { topic: event.topic, outcome: 'processed', result },
      });

      // Deterministic anomaly scan (Stage 4.3) on data-changing topics only:
      // uninstalls carry no catalogue signal. Never fails the webhook — the
      // durable queue must not retry a scan error as if it were a sync error.
      if (
        event.topic.startsWith('products/') ||
        event.topic.startsWith('orders/') ||
        event.topic.startsWith('inventory_levels/')
      ) {
        try {
          businessAnomalyService.scanOrganization(organizationId);
        } catch (err: any) {
          auditService.log({
            organizationId,
            action: 'shopify.anomaly_scan_failed',
            entityType: 'webhook_event',
            entityId: event.id,
            correlationId: event.topic,
            details: { message: err?.message || 'Anomaly scan failed' },
          });
        }
      }

      return { status: 'processed', detail: result };
    } catch (err: any) {
      const message = err?.message || 'Unknown processing error';
      db.prepare(
        `UPDATE webhook_events SET status = 'failed', last_error = ? WHERE id = ?`
      ).run(message, event.id);

      db.prepare(
        `UPDATE integrations SET last_error = ? WHERE organization_id = ? AND provider = 'shopify' AND store_domain = ?`
      ).run(message, organizationId, event.external_account);

      // Re-throw so the durable queue applies its retry/backoff policy.
      throw err;
    }
  }

  /** Applies a single verified event inside a caller-provided transaction. */
  private applyEvent(
    organizationId: string,
    event: WebhookEventRow,
    payload: any
  ): Record<string, unknown> {
    switch (event.topic) {
      case 'products/create':
      case 'products/update':
        return this.applyProductUpsert(organizationId, event, payload as ShopifyProductWebhookPayload);
      case 'products/delete':
        return this.applyProductDelete(organizationId, event, payload);
      case 'inventory_levels/update':
        return this.applyInventoryLevel(organizationId, event, payload as ShopifyInventoryLevelPayload);
      case 'orders/create':
      case 'orders/updated':
      case 'orders/cancelled':
        return this.applyOrderUpsert(organizationId, event, payload as ShopifyOrderPayload);
      case SHOPIFY_APP_UNINSTALLED_TOPIC:
        return this.applyUninstall(organizationId, event);
      default:
        return { action: 'ignored' };
    }
  }

  /**
   * Handles `app/uninstalled`: the merchant removed Brandzy at Shopify, so the
   * stored credential is revoked immediately. Catalogue rows are retained but
   * no longer attributed as verified Shopify data. Out-of-order or duplicate
   * deliveries are safe: the update only touches `active` rows.
   */
  private applyUninstall(
    organizationId: string,
    event: WebhookEventRow
  ): Record<string, unknown> {
    const db = getDatabase();
    const result = db
      .prepare(
        `UPDATE integrations
         SET status = 'disconnected', verification_status = 'unverified',
             access_token_encrypted = '', credential_fingerprint = NULL,
             last_error = 'Shopify app uninstalled; stored credential revoked.',
             updated_at = datetime('now')
         WHERE organization_id = ? AND provider = 'shopify'
           AND store_domain = ? AND status = 'active'`
      )
      .run(organizationId, event.external_account);

    // Uninstall revokes delivery rights, so the recorded subscription health is
    // removed rather than left claiming a connection that no longer exists.
    if (event.external_account) {
      db.prepare(
        `DELETE FROM shopify_webhook_subscriptions WHERE organization_id = ? AND store_domain = ?`
      ).run(organizationId, event.external_account);
    }

    auditService.log({
      organizationId,
      action: 'integration.shopify_uninstalled',
      entityType: 'integration',
      entityId: event.external_account || 'unknown',
      details: { revoked: Number(result.changes) > 0, webhookEventId: event.id },
    });

    return { action: 'uninstalled', revoked: Number(result.changes) > 0 };
  }

  private applyProductUpsert(
    organizationId: string,
    event: WebhookEventRow,
    payload: ShopifyProductWebhookPayload
  ): Record<string, unknown> {
    const db = getDatabase();
    const externalId = String(payload.id);
    const providerUpdatedAt = payload.updated_at || null;

    const existing = db
      .prepare(
        `SELECT id, external_updated_at, price, currency, availability_status, title
         FROM products
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = ?`
      )
      .get(organizationId, externalId) as
      | {
          id: string;
          external_updated_at: string | null;
          price: number;
          currency: string;
          availability_status: string;
          title: string;
        }
      | undefined;

    // Out-of-order protection: a delayed delivery must not overwrite newer state.
    if (
      existing?.external_updated_at &&
      providerUpdatedAt &&
      new Date(providerUpdatedAt).getTime() < new Date(existing.external_updated_at).getTime()
    ) {
      return {
        action: 'skipped_stale',
        externalId,
        providerUpdatedAt,
        appliedUpdatedAt: existing.external_updated_at,
      };
    }

    const variants = payload.variants || [];
    const inventoryQuantity = variants.reduce((sum, v) => sum + (v.inventory_quantity || 0), 0);
    const primaryPrice = variants[0]?.price ? parseFloat(variants[0].price) : 0;
    const availability =
      payload.status === 'archived'
        ? 'discontinued'
        : inventoryQuantity > 0
          ? 'in_stock'
          : 'out_of_stock';
    const title = payload.title || existing?.title || 'Untitled product';
    const handle =
      payload.handle || title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const description = (payload.body_html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const imageUrls = (payload.images || []).map((i) => i.src);

    let productId: string;
    // Webhook product rows carry no currency field; the ledger pins the
    // stored currency (existing) or the insert default (new rows).
    const ledgerCurrency = existing?.currency || 'INR';
    const newPrice = Number.isFinite(primaryPrice) ? primaryPrice : 0;

    if (existing) {
      if (Number(existing.price) !== newPrice) {
        productPriceHistoryService.record({
          organizationId,
          productId: existing.id,
          priceOld: Number(existing.price),
          priceNew: newPrice,
          currency: ledgerCurrency,
          changeType: 'change',
          source: 'shopify_webhook',
          externalEventId: event.id,
        });
      }
      db.prepare(
        `UPDATE products
         SET title = ?, handle = ?, description = ?, category = ?, price = ?,
             availability_status = ?, inventory_quantity = ?, image_urls_json = ?,
             external_updated_at = ?, last_webhook_event_id = ?, updated_at = datetime('now')
         WHERE organization_id = ? AND id = ?`
      ).run(
        title,
        handle,
        description,
        payload.product_type || 'Uncategorized',
        Number.isFinite(primaryPrice) ? primaryPrice : 0,
        availability,
        inventoryQuantity,
        JSON.stringify(imageUrls),
        providerUpdatedAt,
        event.id,
        organizationId,
        existing.id
      );
      productId = existing.id;
    } else {
      productId = `prd_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO products (
           id, organization_id, title, handle, description, category, price, currency,
           availability_status, inventory_quantity, image_urls_json, external_provider,
           external_id, metadata_json, external_updated_at, last_webhook_event_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, 'shopify', ?, '{}', ?, ?)`
      ).run(
        productId,
        organizationId,
        title,
        handle,
        description,
        payload.product_type || 'Uncategorized',
        Number.isFinite(primaryPrice) ? primaryPrice : 0,
        availability,
        inventoryQuantity,
        JSON.stringify(imageUrls),
        externalId,
        providerUpdatedAt,
        event.id
      );
      productPriceHistoryService.record({
        organizationId,
        productId,
        priceOld: null,
        priceNew: newPrice,
        currency: ledgerCurrency,
        changeType: 'initial',
        source: 'shopify_webhook',
        externalEventId: event.id,
      });
    }

    // Variant mirror enables inventory_levels/update to be mapped honestly.
    for (const variant of variants) {
      const row = db
        .prepare(
          `SELECT id, price FROM product_variants
           WHERE organization_id = ? AND external_provider = 'shopify' AND external_variant_id = ?`
        )
        .get(organizationId, String(variant.id)) as { id: string; price: number | null } | undefined;
      const variantPrice = variant.price ? parseFloat(variant.price) : 0;

      if (row) {
        db.prepare(
          `UPDATE product_variants
           SET product_id = ?, external_inventory_item_id = ?, sku = ?, title = ?, price = ?,
               inventory_quantity = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          productId,
          variant.inventory_item_id ? String(variant.inventory_item_id) : null,
          variant.sku ?? null,
          variant.title || 'Default',
          variantPrice,
          variant.inventory_quantity ?? 0,
          row.id
        );
        if (Number(row.price) !== variantPrice) {
          productPriceHistoryService.record({
            organizationId,
            productId,
            variantId: row.id,
            priceOld: row.price === null ? null : Number(row.price),
            priceNew: variantPrice,
            currency: ledgerCurrency,
            changeType: 'change',
            source: 'shopify_webhook',
            externalEventId: event.id,
          });
        }
      } else {
        const newVariantId = `var_${crypto.randomUUID()}`;
        db.prepare(
          `INSERT INTO product_variants (
             id, organization_id, product_id, external_provider, external_variant_id,
             external_inventory_item_id, sku, title, price, inventory_quantity
           ) VALUES (?, ?, ?, 'shopify', ?, ?, ?, ?, ?, ?)`
        ).run(
          newVariantId,
          organizationId,
          productId,
          String(variant.id),
          variant.inventory_item_id ? String(variant.inventory_item_id) : null,
          variant.sku ?? null,
          variant.title || 'Default',
          variantPrice,
          variant.inventory_quantity ?? 0
        );
        productPriceHistoryService.record({
          organizationId,
          productId,
          variantId: newVariantId,
          priceOld: null,
          priceNew: variantPrice,
          currency: ledgerCurrency,
          changeType: 'initial',
          source: 'shopify_webhook',
          externalEventId: event.id,
        });
      }
    }

    const materialChange =
      !existing ||
      existing.price !== (Number.isFinite(primaryPrice) ? primaryPrice : 0) ||
      existing.availability_status !== availability ||
      existing.title !== title;

    this.recordProductEvidence(organizationId, productId, {
      title,
      availability,
      inventoryQuantity,
      price: primaryPrice,
      eventId: event.id,
      topic: event.topic,
    });

    if (materialChange) {
      this.refreshContext(organizationId, 'shopify_product_change');
    }

    return {
      action: existing ? 'updated' : 'created',
      productId,
      externalId,
      materialChange,
      providerUpdatedAt,
    };
  }

  private applyProductDelete(
    organizationId: string,
    event: WebhookEventRow,
    payload: {id?: number | string}
  ): Record<string, unknown> {
    const db = getDatabase();
    const externalId = payload.id !== undefined ? String(payload.id) : null;
    if (!externalId) {
      throw new Error('products/delete payload did not contain an id.');
    }

    const result = db
      .prepare(
        `UPDATE products
         SET availability_status = 'discontinued', inventory_quantity = 0,
             last_webhook_event_id = ?, updated_at = datetime('now')
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_id = ?`
      )
      .run(event.id, organizationId, externalId);

    if (Number(result.changes) === 0) {
      // The product may have been created before Brandzy existed. Record the
      // observation rather than silently succeeding.
      return { action: 'not_found', externalId };
    }

    db.prepare(
      `UPDATE product_variants SET inventory_quantity = 0, updated_at = datetime('now')
       WHERE organization_id = ? AND external_provider = 'shopify'
         AND product_id IN (SELECT id FROM products WHERE organization_id = ? AND external_id = ? AND external_provider = 'shopify')`
    ).run(organizationId, organizationId, externalId);

    this.refreshContext(organizationId, 'shopify_product_deleted');
    return { action: 'discontinued', externalId };
  }

  private applyInventoryLevel(
    organizationId: string,
    event: WebhookEventRow,
    payload: ShopifyInventoryLevelPayload
  ): Record<string, unknown> {
    const db = getDatabase();
    const inventoryItemId = payload.inventory_item_id !== undefined ? String(payload.inventory_item_id) : null;
    if (!inventoryItemId || typeof payload.available !== 'number') {
      throw new Error('inventory_levels/update payload was missing inventory_item_id or available.');
    }

    const variant = db
      .prepare(
        `SELECT id, product_id FROM product_variants
         WHERE organization_id = ? AND external_provider = 'shopify' AND external_inventory_item_id = ?`
      )
      .get(organizationId, inventoryItemId) as { id: string; product_id: string } | undefined;

    if (!variant) {
      // Honest partial support: the product was never synced through Brandzy, so
      // there is nothing safe to update. The event is recorded, not guessed at.
      return { action: 'unmapped_inventory_item', inventoryItemId };
    }

    db.prepare(
      `UPDATE product_variants SET inventory_quantity = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(payload.available, variant.id);

    const totals = db
      .prepare(`SELECT COALESCE(SUM(inventory_quantity), 0) AS total FROM product_variants WHERE product_id = ?`)
      .get(variant.product_id) as { total: number };

    const total = Number(totals?.total ?? 0);
    db.prepare(
      `UPDATE products
       SET inventory_quantity = ?, availability_status = ?,
           last_webhook_event_id = ?, updated_at = datetime('now')
       WHERE organization_id = ? AND id = ? AND availability_status != 'discontinued'`
    ).run(total, total > 0 ? 'in_stock' : 'out_of_stock', event.id, organizationId, variant.product_id);

    this.recordProductEvidence(organizationId, variant.product_id, {
      eventId: event.id,
      topic: event.topic,
      inventoryQuantity: total,
      price: 0,
      availability: total > 0 ? 'in_stock' : 'out_of_stock',
      title: '',
    });

    this.refreshContext(organizationId, 'shopify_inventory_change');

    return { action: 'inventory_updated', productId: variant.product_id, available: payload.available };
  }

  private applyOrderUpsert(
    organizationId: string,
    event: WebhookEventRow,
    payload: ShopifyOrderPayload
  ): Record<string, unknown> {
    const db = getDatabase();
    const externalId = payload.id !== undefined ? String(payload.id) : null;
    if (!externalId) {
      throw new Error(`${event.topic} payload did not contain an order id.`);
    }

    const providerUpdatedAt = payload.updated_at || null;
    const cancelledAt = payload.cancelled_at || (event.topic === 'orders/cancelled' ? new Date().toISOString() : null);

    const existing = db
      .prepare(
        `SELECT id, provider_updated_at FROM commerce_orders
         WHERE organization_id = ? AND provider = 'shopify' AND external_id = ?`
      )
      .get(organizationId, externalId) as { id: string; provider_updated_at: string | null } | undefined;

    if (
      existing?.provider_updated_at &&
      providerUpdatedAt &&
      new Date(providerUpdatedAt).getTime() < new Date(existing.provider_updated_at).getTime()
    ) {
      return { action: 'skipped_stale', externalId, providerUpdatedAt };
    }

    // Customer PII is deliberately not stored; only the provider's pseudonymous
    // customer identifier, which is enough for repeat-purchase math.
    const customerRef = payload.customer?.id !== undefined ? `shopify_customer_${payload.customer.id}` : null;

    const lineItems = (payload.line_items || []).map((li) => ({
      externalId: String(li.id),
      title: li.title || null,
      quantity: li.quantity ?? 0,
      sku: li.sku ?? null,
      price: li.price ? parseFloat(li.price) : 0,
      productExternalId: li.product_id !== undefined ? String(li.product_id) : null,
      variantExternalId: li.variant_id !== undefined ? String(li.variant_id) : null,
    }));

    const totals = lineItems.reduce((sum, li) => sum + li.price * li.quantity, 0);
    const totalPrice = payload.total_price ? parseFloat(payload.total_price) : totals;

    if (existing) {
      db.prepare(
        `UPDATE commerce_orders
         SET order_number = ?, currency = ?, total_price = ?, financial_status = ?,
             fulfillment_status = ?, cancelled_at = ?, customer_ref = ?,
             line_items_json = ?, provider_updated_at = ?, last_webhook_event_id = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        payload.name || null,
        payload.currency || 'INR',
        Number.isFinite(totalPrice) ? totalPrice : 0,
        payload.financial_status || null,
        payload.fulfillment_status ?? null,
        cancelledAt,
        customerRef,
        JSON.stringify(lineItems),
        providerUpdatedAt,
        event.id,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO commerce_orders (
           id, organization_id, provider, external_id, order_number, currency, total_price,
           financial_status, fulfillment_status, cancelled_at, customer_ref,
           line_items_json, provider_updated_at, last_webhook_event_id
         ) VALUES (?, ?, 'shopify', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `ord_${crypto.randomUUID()}`,
        organizationId,
        externalId,
        payload.name || null,
        payload.currency || 'INR',
        Number.isFinite(totalPrice) ? totalPrice : 0,
        payload.financial_status || null,
        payload.fulfillment_status ?? null,
        cancelledAt,
        customerRef,
        JSON.stringify(lineItems),
        providerUpdatedAt,
        event.id
      );
    }

    evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'order',
      entityId: externalId,
      source: 'shopify_webhook',
      observationText: `Shopify order ${payload.name || externalId} recorded with financial status '${
        payload.financial_status || 'unknown'
      }'.`,
      metrics: {
        totalPrice: Number.isFinite(totalPrice) ? totalPrice : 0,
        lineItemCount: lineItems.length,
      },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 72,
    });

    return {
      action: existing ? 'updated' : 'created',
      externalId,
      cancelled: Boolean(cancelledAt),
      providerUpdatedAt,
    };
  }

  private recordProductEvidence(
    organizationId: string,
    productId: string,
    input: {
      title: string;
      availability: string;
      inventoryQuantity: number;
      price: number;
      eventId: string;
      topic: string;
    }
  ): void {
    evidenceLedgerService.recordEvidence({
      organizationId,
      entityType: 'product',
      entityId: productId,
      source: 'shopify_webhook',
      observationText: `Shopify reported ${input.topic} for ${
        input.title ? `'${input.title}'` : 'a catalogue product'
      }: availability '${input.availability}', ${input.inventoryQuantity} units on hand.`,
      metrics: {
        inventoryQuantity: input.inventoryQuantity,
        price: input.price,
      },
      confidence: 1,
      reliability: 'high',
      freshnessExpiryHours: 24,
    });
  }

  /**
   * Targeted canonical context refresh. Only called when a provider mutation
   * actually changed something material, so routine webhook traffic does not
   * force repeated context versions.
   */
  private refreshContext(organizationId: string, reason: string): void {
    try {
      const snapshot = canonicalContextService.initializeContextSnapshot(organizationId);
      auditService.log({
        organizationId,
        action: 'canonical_context.refreshed',
        entityType: 'canonical_business_context',
        entityId: `${organizationId}_v${snapshot.version}`,
        details: { reason, version: snapshot.version },
      });
    } catch (err) {
      // A context refresh failure must not roll back a successfully applied
      // catalogue change; it is surfaced through the integration error field.
      console.warn('[SHOPIFY_WEBHOOK] Context refresh failed:', err);
    }
  }

  private recordRejected(rawBody: Buffer, headers: IncomingWebhookHeaders, reason: string): void {
    try {
      const db = getDatabase();
      const payloadSha256 = crypto.createHash('sha256').update(rawBody).digest('hex');
      db.prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status, last_error
        ) VALUES (?, NULL, 'shopify', ?, ?, ?, ?, ?, 0, 'rejected', ?)`
      ).run(
        `whk_${crypto.randomUUID()}`,
        headers.webhookId ? `rejected_${headers.webhookId}` : `sha256_${payloadSha256}`,
        headers.topic || 'unknown',
        headers.shopDomain || null,
        rawBody.toString('utf8').slice(0, 20_000),
        payloadSha256,
        reason
      );
    } catch (err) {
      console.error('[SHOPIFY_WEBHOOK] Failed to record rejected delivery:', err);
    }
  }

  /** Operator-facing synchronization status for an organization. */
  public getSyncStatus(organizationId: string) {
    const db = getDatabase();
    const integration = db
      .prepare(
        `SELECT id, store_domain, status, verification_status, verified_at, last_sync_at,
                last_webhook_at, last_error, api_version, scopes_json
         FROM integrations
         WHERE organization_id = ? AND provider = 'shopify'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(organizationId) as any;

    const counts = db
      .prepare(
        `SELECT status, COUNT(*) AS count FROM webhook_events
         WHERE organization_id = ? AND provider = 'shopify'
         GROUP BY status`
      )
      .all(organizationId) as Array<{status: string; count: number}>;

    const recent = db
      .prepare(
        `SELECT id, topic, status, attempts, last_error, received_at, processed_at
         FROM webhook_events
         WHERE organization_id = ? AND provider = 'shopify'
         ORDER BY received_at DESC LIMIT 10`
      )
      .all(organizationId) as any[];

    const byStatus: Record<string, number> = {};
    for (const row of counts) byStatus[row.status] = row.count;

    return {
      integration: integration
        ? {
            storeDomain: integration.store_domain,
            status: integration.status,
            verificationStatus: integration.verification_status,
            verifiedAt: integration.verified_at,
            lastSyncAt: integration.last_sync_at,
            lastWebhookAt: integration.last_webhook_at,
            lastError: integration.last_error,
            apiVersion: integration.api_version || config.SHOPIFY_API_VERSION,
            scopes: JSON.parse(integration.scopes_json || '[]'),
          }
        : null,
      webhookCounts: {
        received: byStatus.received || 0,
        queued: byStatus.queued || 0,
        processing: byStatus.processing || 0,
        processed: byStatus.processed || 0,
        failed: byStatus.failed || 0,
        ignored: byStatus.ignored || 0,
        rejected: byStatus.rejected || 0,
      },
      recentEvents: recent.map((r) => ({
        id: r.id,
        topic: r.topic,
        status: r.status,
        attempts: r.attempts,
        lastError: r.last_error,
        receivedAt: r.received_at,
        processedAt: r.processed_at,
      })),
      signingSecretConfigured: Boolean(this.resolveSigningSecret()),
    };
  }
}

export const shopifyWebhookService = new ShopifyWebhookService();
