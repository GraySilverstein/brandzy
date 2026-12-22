import crypto from 'node:crypto';
import { getDatabase, runTransaction } from '../db/connection.js';
import { config } from '../config.js';
import { auditService } from './audit.service.js';
import { telemetryService } from './telemetry.service.js';
import { monetizationService, type CurrencyCode } from './monetization.service.js';
import {
  isSupportedRazorpayEvent,
  verifyRazorpayWebhookSignature,
  razorpayTimestampToIso,
  type RazorpayWebhookEnvelope,
  type RazorpayPaymentEntity,
  type RazorpayRefundEntity,
  type RazorpaySubscriptionEntity,
} from '../adapters/billing/razorpay-webhook.verifier.js';

export type RazorpayReceiptOutcome =
  | 'accepted'
  | 'duplicate'
  | 'rejected_signature'
  | 'rejected_malformed'
  | 'ignored_unassociated'
  | 'ignored_unsupported'
  | 'verification_unavailable';

export interface RazorpayReceiptResult {
  outcome: RazorpayReceiptOutcome;
  httpStatus: number;
  webhookEventId?: string;
  organizationId?: string;
  reason?: string;
}

export interface RazorpayWebhookHeaders {
  signature?: string;
  eventId?: string;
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

/**
 * Subscription state machine driven by gateway webhooks.
 *
 * The local domain is intentionally narrow — CHECK(status IN
 * ('active','past_due','cancelled','trialing')) — so every gateway state maps
 * onto it explicitly (see mapSubscriptionStatus). Anything the mapping does
 * not cover is recorded and left untouched.
 */
const RENEWAL_WINDOW_DAYS = 30;

export class RazorpayWebhookService {
  private resolveSigningSecret(): string | undefined {
    return config.RAZORPAY_WEBHOOK_SECRET || undefined;
  }

  /**
   * Step 1: authenticate, associate, deduplicate, and persist the delivery
   * BEFORE any billing state changes.
   *
   * Tenant association uses only server-side gateway identifiers:
   *   payment.*  -> payload.payment.entity.order_id -> billing_orders.gateway_order_id
   *   refund.*   -> payload.refund.entity.payment_id -> payment_transactions.gateway_payment_id
   *   subscription.* -> subscriptions.gateway_subscription_id, else an embedded
   *                     payment whose order_id resolves to a local order
   *
   * A caller-supplied organization id is never consulted: this endpoint is
   * unauthenticated by session and the org header is untrusted here.
   */
  public receive(rawBody: Buffer | undefined, headers: RazorpayWebhookHeaders): RazorpayReceiptResult {
    const secret = this.resolveSigningSecret();

    if (!secret) {
      return {
        outcome: 'verification_unavailable',
        httpStatus: 503,
        reason:
          'Razorpay webhook secret is not configured. Set RAZORPAY_WEBHOOK_SECRET before accepting gateway deliveries.',
      };
    }

    if (!rawBody || rawBody.length === 0) {
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Raw request body is empty.' };
    }

    if (!verifyRazorpayWebhookSignature(rawBody, headers.signature, secret)) {
      this.recordRejected(rawBody, headers, 'HMAC signature verification failed.');
      return { outcome: 'rejected_signature', httpStatus: 401, reason: 'Invalid webhook signature.' };
    }

    let envelope: RazorpayWebhookEnvelope;
    try {
      envelope = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhookEnvelope;
    } catch {
      this.recordRejected(rawBody, headers, 'Payload was not valid JSON.');
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Payload was not valid JSON.' };
    }

    const eventName = typeof envelope.event === 'string' ? envelope.event : '';
    if (!eventName) {
      this.recordRejected(rawBody, headers, 'Payload did not contain an event name.');
      return { outcome: 'rejected_malformed', httpStatus: 400, reason: 'Payload did not contain an event name.' };
    }

    const db = getDatabase();
    const payloadJson = rawBody.toString('utf8');
    const payloadSha256 = crypto.createHash('sha256').update(rawBody).digest('hex');
    const providerEventId =
      headers.eventId && headers.eventId.trim().length > 0
        ? headers.eventId.trim()
        : `sha256_${payloadSha256}`;

    // Unsupported topics are acknowledged and recorded so the gateway stops
    // retrying; processEvent marks them ignored without touching billing.
    if (!isSupportedRazorpayEvent(eventName)) {
      const id = `whk_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status, last_error
        ) VALUES (?, NULL, 'razorpay', ?, ?, ?, ?, ?, 1, 'ignored', ?)`
      ).run(id, providerEventId, eventName, envelope.account_id || null, payloadJson, payloadSha256, `Event '${eventName}' is not processed by Brandzy.`);

      return { outcome: 'ignored_unsupported', httpStatus: 200, webhookEventId: id, reason: `Unsupported event '${eventName}'.` };
    }

    const organizationId = this.associateOrganization(envelope);

    if (!organizationId) {
      const id = `whk_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status, last_error
        ) VALUES (?, NULL, 'razorpay', ?, ?, ?, ?, ?, 1, 'rejected', ?)`
      ).run(
        id,
        providerEventId,
        eventName,
        envelope.account_id || null,
        payloadJson,
        payloadSha256,
        'Delivery could not be associated with a Brandzy organization via a verified gateway identifier.'
      );

      auditService.log({
        organizationId: 'unassociated',
        action: 'razorpay.webhook_unassociated',
        entityType: 'webhook_event',
        entityId: id,
        details: { event: eventName },
      });

      return {
        outcome: 'ignored_unassociated',
        httpStatus: 200,
        webhookEventId: id,
        reason: 'Delivery is not associated with a known Brandzy order, payment, or subscription.',
      };
    }

    const eventId = `whk_${crypto.randomUUID()}`;
    const insert = db
      .prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status
        ) VALUES (?, ?, 'razorpay', ?, ?, ?, ?, ?, 1, 'received')`
      )
      .run(eventId, organizationId, providerEventId, eventName, envelope.account_id || null, payloadJson, payloadSha256);

    if (Number(insert.changes) === 0) {
      const existing = db
        .prepare(`SELECT id, status FROM webhook_events WHERE provider = 'razorpay' AND provider_event_id = ?`)
        .get(providerEventId) as { id: string; status: string } | undefined;

      return {
        outcome: 'duplicate',
        httpStatus: 200,
        webhookEventId: existing?.id,
        organizationId,
        reason: `Delivery '${providerEventId}' was already received (status: ${existing?.status ?? 'unknown'}).`,
      };
    }

    telemetryService.recordEvent({
      organizationId,
      eventName: 'webhook.received',
      subjectType: 'webhook_event',
      subjectId: eventId,
      outcome: 'received',
      metadata: { provider: 'razorpay', event: eventName },
      dedupeKey: `wh:razorpay:${providerEventId}:received`,
    });

    return { outcome: 'accepted', httpStatus: 200, webhookEventId: eventId, organizationId };
  }

  /** Marks a delivery as queued once a durable job has been enqueued for it. */
  public markQueued(webhookEventId: string, jobId: string, correlationId?: string): void {
    const db = getDatabase();
    db.prepare(
      `UPDATE webhook_events SET status = 'queued', correlation_id = ? WHERE id = ? AND status = 'received'`
    ).run(correlationId || null, webhookEventId);

    const row = db
      .prepare(`SELECT organization_id FROM webhook_events WHERE id = ?`)
      .get(webhookEventId) as { organization_id: string } | undefined;

    auditService.log({
      organizationId: row?.organization_id || 'unassociated',
      action: 'razorpay.webhook_queued',
      entityType: 'webhook_event',
      entityId: webhookEventId,
      correlationId,
      details: { jobId },
    });
  }

  /**
   * Step 2: asynchronous, idempotent application of a stored delivery.
   * Safe to call repeatedly for the same event.
   */
  public processEvent(webhookEventId: string): { status: 'processed' | 'ignored' | 'skipped'; detail: Record<string, unknown> } {
    const db = getDatabase();
    const event = db
      .prepare(`SELECT * FROM webhook_events WHERE id = ? AND provider = 'razorpay'`)
      .get(webhookEventId) as WebhookEventRow | undefined;

    if (!event) {
      throw new Error(`Webhook event '${webhookEventId}' was not found.`);
    }

    if (event.status === 'processed' || event.status === 'ignored') {
      return { status: 'skipped', detail: { reason: `already_${event.status}` } };
    }

    if (!event.organization_id) {
      db.prepare(`UPDATE webhook_events SET status = 'rejected' WHERE id = ?`).run(event.id);
      return { status: 'ignored', detail: { reason: 'no_organization' } };
    }

    const organizationId = event.organization_id;

    let envelope: RazorpayWebhookEnvelope;
    try {
      envelope = JSON.parse(event.payload_json) as RazorpayWebhookEnvelope;
    } catch {
      db.prepare(`UPDATE webhook_events SET status = 'failed', last_error = ? WHERE id = ?`).run(
        'Stored payload was not valid JSON.',
        event.id
      );
      return { status: 'ignored', detail: { reason: 'invalid_payload' } };
    }

    if (!isSupportedRazorpayEvent(event.topic)) {
      db.prepare(`UPDATE webhook_events SET status = 'ignored', last_error = ?, processed_at = datetime('now') WHERE id = ?`).run(
        `Event '${event.topic}' is not processed by Brandzy.`,
        event.id
      );
      return { status: 'ignored', detail: { reason: 'unsupported_event', event: event.topic } };
    }

    db.prepare(`UPDATE webhook_events SET status = 'processing', attempts = attempts + 1 WHERE id = ?`).run(event.id);

    try {
      const result = runTransaction(db, () => this.applyEvent(organizationId, event, envelope));

      if (result.terminal === 'ignored') {
        db.prepare(`UPDATE webhook_events SET status = 'ignored', last_error = ?, processed_at = datetime('now') WHERE id = ?`).run(
          result.reason,
          event.id
        );
        auditService.log({
          organizationId,
          action: `razorpay.webhook_${event.topic.replace(/\./g, '_')}_ignored`,
          entityType: 'webhook_event',
          entityId: event.id,
          details: { event: event.topic, reason: result.reason },
        });
        return { status: 'ignored', detail: { reason: result.reason } };
      }

      db.prepare(`UPDATE webhook_events SET status = 'processed', last_error = NULL, processed_at = datetime('now') WHERE id = ?`).run(event.id);

      telemetryService.recordEvent({
        organizationId,
        eventName: 'webhook.processed',
        subjectType: 'webhook_event',
        subjectId: event.id,
        outcome: 'processed',
        metadata: { provider: 'razorpay', event: event.topic },
        dedupeKey: `wh:razorpay:${event.provider_event_id}:processed`,
      });

      auditService.log({
        organizationId,
        action: `razorpay.webhook_${event.topic.replace(/\./g, '_')}`,
        entityType: 'webhook_event',
        entityId: event.id,
        details: { event: event.topic, outcome: 'processed', result: result.detail },
      });

      return { status: 'processed', detail: result.detail };
    } catch (err: any) {
      const message = err?.message || 'Unknown processing error';
      db.prepare(`UPDATE webhook_events SET status = 'failed', last_error = ? WHERE id = ?`).run(message, event.id);

      telemetryService.recordEvent({
        organizationId,
        eventName: 'webhook.failed',
        subjectType: 'webhook_event',
        subjectId: event.id,
        outcome: 'failed',
        metadata: { provider: 'razorpay', event: event.topic, errorCategory: message.slice(0, 120) },
      });

      // Re-throw so the durable queue applies its retry/backoff policy.
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Tenant association (verified gateway identifiers only)
  // -------------------------------------------------------------------------

  private associateOrganization(envelope: RazorpayWebhookEnvelope): string | null {
    const db = getDatabase();
    const payload = envelope.payload || {};
    const event = envelope.event || '';

    if (event.startsWith('payment.') || event === 'order.paid') {
      const payment = payload.payment?.entity;
      const orderId = event === 'order.paid' ? payload.order?.entity?.id : payment?.order_id;
      if (orderId) {
        const row = db
          .prepare(`SELECT organization_id FROM billing_orders WHERE gateway_order_id = ? LIMIT 1`)
          .get(orderId) as { organization_id: string } | undefined;
        if (row) return row.organization_id;
      }
      return null;
    }

    if (event.startsWith('refund.')) {
      const paymentId = payload.refund?.entity?.payment_id;
      if (paymentId) {
        const row = db
          .prepare(`SELECT organization_id FROM payment_transactions WHERE gateway_payment_id = ? LIMIT 1`)
          .get(paymentId) as { organization_id: string } | undefined;
        if (row) return row.organization_id;
      }
      return null;
    }

    if (event.startsWith('subscription.')) {
      const gatewaySubId = payload.subscription?.entity?.id;
      if (gatewaySubId) {
        const linked = db
          .prepare(`SELECT organization_id FROM subscriptions WHERE gateway_subscription_id = ? LIMIT 1`)
          .get(gatewaySubId) as { organization_id: string } | undefined;
        if (linked) return linked.organization_id;
      }
      // A subscription delivery may embed the payment that created it; the
      // order behind that payment is server-side proof of the tenant.
      const embeddedOrderId = payload.payment?.entity?.order_id;
      if (embeddedOrderId) {
        const row = db
          .prepare(`SELECT organization_id FROM billing_orders WHERE gateway_order_id = ? LIMIT 1`)
          .get(embeddedOrderId) as { organization_id: string } | undefined;
        if (row) return row.organization_id;
      }
      return null;
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // Event application (each runs inside the caller's transaction)
  // -------------------------------------------------------------------------

  private applyEvent(
    organizationId: string,
    event: WebhookEventRow,
    envelope: RazorpayWebhookEnvelope
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const payload = envelope.payload || {};
    switch (event.topic) {
      case 'payment.captured':
      case 'order.paid':
        return this.applyPaymentCaptured(organizationId, event, payload.payment?.entity, envelope);
      case 'payment.failed':
        return this.applyPaymentFailed(organizationId, event, payload.payment?.entity);
      case 'payment.authorized':
        // Authorization is not capture (especially under Indian regulations).
        // Recorded; it never moves money state or grants access.
        return { terminal: 'ignored', reason: 'authorization_only', detail: { action: 'recorded_no_state_change' } };
      case 'refund.created':
        return this.applyRefundCreated(organizationId, event, payload.refund?.entity);
      case 'refund.processed':
        return this.applyRefundProcessed(organizationId, event, payload.refund?.entity);
      case 'refund.failed':
        return this.applyRefundFailed(organizationId, event, payload.refund?.entity);
      default:
        if (event.topic.startsWith('subscription.')) {
          return this.applySubscriptionEvent(
            organizationId,
            event,
            payload.subscription?.entity,
            payload.payment?.entity,
            envelope
          );
        }
        return { terminal: 'ignored', reason: 'unsupported_event', detail: { action: 'ignored' } };
    }
  }

  private applyPaymentCaptured(
    organizationId: string,
    event: WebhookEventRow,
    payment: RazorpayPaymentEntity | undefined,
    envelope: RazorpayWebhookEnvelope
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    if (!payment?.id) throw new Error(`${event.topic} payload did not contain a payment id.`);
    if (!payment.order_id) throw new Error(`${event.topic} payload did not contain an order id.`);
    if (typeof payment.amount !== 'number' || payment.amount <= 0) {
      throw new Error(`${event.topic} payload contained an invalid amount.`);
    }
    if (payment.currency !== 'INR' && payment.currency !== 'USD') {
      throw new Error(`${event.topic} payload contained an unsupported currency '${payment.currency}'.`);
    }

    // Idempotency: the same gateway payment applied twice is a no-op.
    const existingTx = db
      .prepare(`SELECT id, billing_order_id FROM payment_transactions WHERE gateway_payment_id = ?`)
      .get(payment.id) as { id: string; billing_order_id: string | null } | undefined;
    if (existingTx) {
      return {
        terminal: 'processed',
        reason: 'duplicate_payment_delivery',
        detail: { action: 'already_applied', paymentTransactionId: existingTx.id },
      };
    }

    const order = db
      .prepare(`SELECT * FROM billing_orders WHERE gateway_order_id = ?`)
      .get(payment.order_id) as any;

    if (!order) {
      // Real money for an order Brandzy never created: record, never fabricate
      // a local order or grant access from it.
      return {
        terminal: 'ignored',
        reason: 'unknown_order',
        detail: { action: 'recorded_unmatched', gatewayOrderId: payment.order_id },
      };
    }

    if (order.organization_id !== organizationId) {
      throw new Error('Payment order belongs to a different organization than the webhook association.');
    }

    if (order.amount_minor_units !== payment.amount || order.currency !== payment.currency) {
      throw new Error(
        `Captured amount/currency (${payment.amount} ${payment.currency}) does not match order '${order.id}' (${order.amount_minor_units} ${order.currency}).`
      );
    }

    if (order.status === 'completed') {
      // The order already completed through another path (e.g. verify-payment)
      // without this gateway payment recorded: record the money truthfully but
      // do not extend the subscription a second time for the same order.
      const receiptNumber = `BRANDZY-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const transactionId = `txn_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO payment_transactions (
           id, organization_id, billing_order_id, gateway_payment_id,
           gateway_signature, amount_minor_units, currency, status,
           receipt_number, is_test_mode
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'verified', ?, 0)`
      ).run(
        transactionId,
        organizationId,
        order.id,
        payment.id,
        envelopeEventSignatureRef(envelope),
        payment.amount,
        payment.currency,
        receiptNumber
      );
      return {
        terminal: 'processed',
        reason: 'order_already_completed',
        detail: { action: 'transaction_recorded_no_extension', paymentTransactionId: transactionId },
      };
    }

    if (order.status !== 'pending' && order.status !== 'failed') {
      throw new Error(`Order '${order.id}' is in '${order.status}' state and cannot be completed.`);
    }

    const receiptNumber = `BRANDZY-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const transactionId = `txn_${crypto.randomUUID()}`;

    db.prepare(
      `UPDATE billing_orders SET status = 'completed', verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(order.id);

    db.prepare(
      `INSERT INTO payment_transactions (
         id, organization_id, billing_order_id, gateway_payment_id,
         gateway_signature, amount_minor_units, currency, status,
         receipt_number, is_test_mode
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'verified', ?, 0)`
    ).run(
      transactionId,
      organizationId,
      order.id,
      payment.id,
      envelopeEventSignatureRef(envelope),
      payment.amount,
      payment.currency,
      receiptNumber
    );

    this.extendSubscriptionForPayment(organizationId, order.plan_id, order.currency, order.id, envelope.created_at);

    return {
      terminal: 'processed',
      reason: 'captured',
      detail: { action: 'order_completed', orderId: order.id, paymentTransactionId: transactionId, receiptNumber },
    };
  }

  private applyPaymentFailed(
    organizationId: string,
    event: WebhookEventRow,
    payment: RazorpayPaymentEntity | undefined
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    if (!payment?.id) throw new Error(`${event.topic} payload did not contain a payment id.`);

    const existingTx = db
      .prepare(`SELECT id FROM payment_transactions WHERE gateway_payment_id = ?`)
      .get(payment.id) as { id: string } | undefined;
    if (existingTx) {
      return { terminal: 'processed', reason: 'duplicate_payment_delivery', detail: { action: 'already_applied' } };
    }

    const orderId = payment.order_id;
    const order = orderId
      ? (db.prepare(`SELECT * FROM billing_orders WHERE gateway_order_id = ?`).get(orderId) as any)
      : undefined;

    if (order && order.organization_id !== organizationId) {
      throw new Error('Failed payment order belongs to a different organization than the webhook association.');
    }

    // A failed attempt never activates or extends anything. Record the attempt
    // for audit; only a pending order transitions (to failed) so a later
    // successful retry can still complete it.
    const transactionId = `txn_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO payment_transactions (
         id, organization_id, billing_order_id, gateway_payment_id,
         gateway_signature, amount_minor_units, currency, status,
         receipt_number, is_test_mode
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', ?, 0)`
    ).run(
      transactionId,
      organizationId,
      order?.id || null,
      payment.id,
      null,
      typeof payment.amount === 'number' ? payment.amount : 0,
      payment.currency === 'USD' ? 'USD' : 'INR',
      `FAIL-${Date.now().toString().slice(-6)}`
    );

    if (order && order.status === 'pending') {
      db.prepare(`UPDATE billing_orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?`).run(order.id);
    }

    return {
      terminal: 'processed',
      reason: 'payment_failed_recorded',
      detail: {
        action: 'failure_recorded_no_entitlement',
        orderId: order?.id || null,
        errorCode: payment.error_code || null,
      },
    };
  }

  private applyRefundCreated(
    organizationId: string,
    event: WebhookEventRow,
    refund: RazorpayRefundEntity | undefined
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    if (!refund?.id || !refund.payment_id) {
      throw new Error(`${event.topic} payload did not contain a refund id and payment id.`);
    }

    const txn = db
      .prepare(`SELECT * FROM payment_transactions WHERE gateway_payment_id = ?`)
      .get(refund.payment_id) as any;
    if (!txn) {
      return { terminal: 'ignored', reason: 'unknown_payment', detail: { action: 'recorded_unmatched' } };
    }
    if (txn.organization_id !== organizationId) {
      throw new Error('Refund payment belongs to a different organization than the webhook association.');
    }

    db.prepare(
      `INSERT OR IGNORE INTO gateway_refunds (
         id, organization_id, payment_transaction_id, billing_order_id,
         gateway_refund_id, gateway_payment_id, amount_minor_units, currency,
         status, webhook_event_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    ).run(
      `rfd_${crypto.randomUUID()}`,
      organizationId,
      txn.id,
      txn.billing_order_id,
      refund.id,
      refund.payment_id,
      typeof refund.amount === 'number' ? refund.amount : 0,
      refund.currency === 'USD' ? 'USD' : 'INR',
      event.id
    );

    return { terminal: 'processed', reason: 'refund_created', detail: { action: 'refund_registered', gatewayRefundId: refund.id } };
  }

  private applyRefundProcessed(
    organizationId: string,
    event: WebhookEventRow,
    refund: RazorpayRefundEntity | undefined
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    if (!refund?.id || !refund.payment_id) {
      throw new Error(`${event.topic} payload did not contain a refund id and payment id.`);
    }
    if (typeof refund.amount !== 'number' || refund.amount <= 0) {
      throw new Error(`${event.topic} payload contained an invalid refund amount.`);
    }

    const txn = db
      .prepare(`SELECT * FROM payment_transactions WHERE gateway_payment_id = ?`)
      .get(refund.payment_id) as any;
    if (!txn) {
      return { terminal: 'ignored', reason: 'unknown_payment', detail: { action: 'recorded_unmatched' } };
    }
    if (txn.organization_id !== organizationId) {
      throw new Error('Refund payment belongs to a different organization than the webhook association.');
    }
    if (refund.currency && refund.currency !== txn.currency) {
      throw new Error(`Refund currency '${refund.currency}' does not match payment currency '${txn.currency}'.`);
    }

    // Idempotency: a refund row that already reached 'processed' is a no-op.
    // A 'pending' row (from refund.created) transitions exactly once.
    const existing = db
      .prepare(`SELECT id, status, amount_minor_units FROM gateway_refunds WHERE gateway_refund_id = ?`)
      .get(refund.id) as { id: string; status: string; amount_minor_units: number } | undefined;

    if (existing && existing.status === 'processed') {
      return { terminal: 'processed', reason: 'duplicate_refund_delivery', detail: { action: 'already_applied' } };
    }

    if (!existing) {
      db.prepare(
        `INSERT INTO gateway_refunds (
           id, organization_id, payment_transaction_id, billing_order_id,
           gateway_refund_id, gateway_payment_id, amount_minor_units, currency,
           status, webhook_event_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processed', ?)`
      ).run(
        `rfd_${crypto.randomUUID()}`,
        organizationId,
        txn.id,
        txn.billing_order_id,
        refund.id,
        refund.payment_id,
        refund.amount,
        txn.currency,
        event.id
      );
    } else {
      db.prepare(
        `UPDATE gateway_refunds SET status = 'processed', amount_minor_units = ?, webhook_event_id = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(refund.amount, event.id, existing.id);
    }

    const appliedAmount = existing && existing.status === 'pending' ? refund.amount : existing ? 0 : refund.amount;
    const newRefundedTotal = Number(txn.refunded_amount_minor_units || 0) + appliedAmount;

    db.prepare(`UPDATE payment_transactions SET refunded_amount_minor_units = ? WHERE id = ?`).run(newRefundedTotal, txn.id);

    // Full refund of the provisioning payment revokes the access it bought.
    // A partial refund is money truthfully recorded with no access change.
    const fullyRefunded = newRefundedTotal >= Number(txn.amount_minor_units);
    if (fullyRefunded && txn.status === 'verified') {
      db.prepare(`UPDATE payment_transactions SET status = 'refunded' WHERE id = ?`).run(txn.id);
      db.prepare(
        `UPDATE subscriptions SET status = 'cancelled', current_period_end = datetime('now'), updated_at = datetime('now')
         WHERE organization_id = ? AND source_order_id = ? AND status != 'cancelled'`
      ).run(organizationId, txn.billing_order_id);

      auditService.log({
        organizationId,
        action: 'billing.subscription_revoked_full_refund',
        entityType: 'payment_transaction',
        entityId: txn.id,
        details: { gatewayRefundId: refund.id, refundedTotal: newRefundedTotal },
      });
    }

    return {
      terminal: 'processed',
      reason: 'refund_processed',
      detail: {
        action: fullyRefunded ? 'full_refund_access_revoked' : 'partial_refund_recorded',
        gatewayRefundId: refund.id,
        refundedTotal: newRefundedTotal,
      },
    };
  }

  private applyRefundFailed(
    organizationId: string,
    event: WebhookEventRow,
    refund: RazorpayRefundEntity | undefined
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    if (!refund?.id) throw new Error(`${event.topic} payload did not contain a refund id.`);

    const existing = db
      .prepare(`SELECT id, status FROM gateway_refunds WHERE gateway_refund_id = ?`)
      .get(refund.id) as { id: string; status: string } | undefined;

    if (existing) {
      if (existing.status === 'processed') {
        // A processed refund is money already returned; a later 'failed' for
        // the same id is inconsistent gateway state — record, do not reverse.
        return { terminal: 'processed', reason: 'refund_already_processed', detail: { action: 'already_applied' } };
      }
      db.prepare(`UPDATE gateway_refunds SET status = 'failed', updated_at = datetime('now') WHERE id = ?`).run(existing.id);
      return { terminal: 'processed', reason: 'refund_failed', detail: { action: 'refund_marked_failed' } };
    }

    // Unknown refund id: nothing was ever applied, so there is nothing to
    // reverse. Record for visibility.
    return { terminal: 'ignored', reason: 'unknown_refund', detail: { action: 'recorded_unmatched' } };
  }

  private applySubscriptionEvent(
    organizationId: string,
    event: WebhookEventRow,
    subscription: RazorpaySubscriptionEntity | undefined,
    embeddedPayment: RazorpayPaymentEntity | undefined,
    envelope: RazorpayWebhookEnvelope
  ): { terminal: 'processed' | 'ignored'; reason: string; detail: Record<string, unknown> } {
    const db = getDatabase();
    if (!subscription?.id) throw new Error(`${event.topic} payload did not contain a subscription id.`);

    let local = db
      .prepare(`SELECT * FROM subscriptions WHERE gateway_subscription_id = ?`)
      .get(subscription.id) as any;

    // Link-on-first-sight: a delivery that embeds the provisioning payment
    // proves the tenant through the local order. The link is written once and
    // never moved between organizations.
    if (!local && embeddedPayment?.order_id) {
      const order = db
        .prepare(`SELECT * FROM billing_orders WHERE gateway_order_id = ?`)
        .get(embeddedPayment.order_id) as any;
      if (order && order.organization_id === organizationId) {
        const target = db
          .prepare(`SELECT * FROM subscriptions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`)
          .get(organizationId) as any;
        if (target && !target.gateway_subscription_id) {
          db.prepare(`UPDATE subscriptions SET gateway_subscription_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
            subscription.id,
            target.id
          );
          local = { ...target, gateway_subscription_id: subscription.id };
        }
      }
    }

    if (!local) {
      // No server-side link exists: record the event, change nothing. A
      // subscription row is never fabricated from a webhook.
      return { terminal: 'ignored', reason: 'subscription_not_linked', detail: { action: 'recorded_unlinked' } };
    }

    if (local.organization_id !== organizationId) {
      throw new Error('Subscription belongs to a different organization than the webhook association.');
    }

    const eventTime = typeof envelope.created_at === 'number' ? envelope.created_at * 1000 : Date.now();
    const localUpdatedAt = new Date(String(local.updated_at).replace(' ', 'T') + 'Z').getTime();

    switch (event.topic) {
      case 'subscription.authenticated':
      case 'subscription.activated':
      case 'subscription.resumed': {
        if (local.status === 'cancelled' && eventTime < localUpdatedAt) {
          return { terminal: 'ignored', reason: 'stale_event', detail: { action: 'skipped_stale' } };
        }
        const planId = this.resolvePlanId(local.plan_id);
        monetizationService.updateSubscriptionPlan(organizationId, planId, local.currency, {
          sourceOrderId: local.source_order_id || undefined,
          paymentVerifiedAt: new Date().toISOString(),
        });
        db.prepare(`UPDATE subscriptions SET gateway_subscription_id = ? WHERE organization_id = ?`).run(
          subscription.id,
          organizationId
        );
        this.extendPeriodFromPayload(organizationId, subscription);
        return { terminal: 'processed', reason: event.topic, detail: { action: 'subscription_activated' } };
      }

      case 'subscription.charged': {
        // Renewal: real money arrived. Stale deliveries must not resurrect a
        // subscription that was cancelled afterwards.
        if (local.status === 'cancelled' && eventTime < localUpdatedAt) {
          return { terminal: 'ignored', reason: 'stale_event', detail: { action: 'skipped_stale' } };
        }
        const planId = this.resolvePlanId(local.plan_id);
        monetizationService.updateSubscriptionPlan(organizationId, planId, local.currency, {
          sourceOrderId: local.source_order_id || undefined,
          paymentVerifiedAt: new Date().toISOString(),
        });
        this.extendPeriodFromPayload(organizationId, subscription);
        return { terminal: 'processed', reason: 'subscription_charged', detail: { action: 'period_extended' } };
      }

      case 'subscription.pending': {
        // A charge failed but Razorpay is still retrying. Access continues for
        // the paid period; only exhaustion ('halted') blocks the gate.
        return { terminal: 'processed', reason: 'subscription_pending', detail: { action: 'recorded_dunning' } };
      }

      case 'subscription.halted': {
        db.prepare(`UPDATE subscriptions SET status = 'past_due', updated_at = datetime('now') WHERE id = ?`).run(local.id);
        return { terminal: 'processed', reason: 'subscription_halted', detail: { action: 'marked_past_due' } };
      }

      case 'subscription.paused': {
        // The paid cycle the customer already bought continues; future charges stop.
        return { terminal: 'processed', reason: 'subscription_paused', detail: { action: 'recorded_no_state_change' } };
      }

      case 'subscription.cancelled': {
        // Immediate cancellation (ended_at set) ends access now. A scheduled
        // end-of-cycle cancellation keeps the paid period but the status still
        // fails the operational gate — an explicit, documented policy.
        if (subscription.ended_at) {
          db.prepare(
            `UPDATE subscriptions SET status = 'cancelled', current_period_end = datetime('now'), updated_at = datetime('now') WHERE id = ?`
          ).run(local.id);
        } else {
          db.prepare(`UPDATE subscriptions SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(local.id);
        }
        return { terminal: 'processed', reason: 'subscription_cancelled', detail: { action: 'subscription_cancelled' } };
      }

      case 'subscription.completed': {
        // All cycles invoiced; the current paid period simply runs out.
        return { terminal: 'processed', reason: 'subscription_completed', detail: { action: 'recorded_no_state_change' } };
      }

      case 'subscription.updated': {
        return { terminal: 'processed', reason: 'subscription_updated', detail: { action: 'recorded_no_state_change' } };
      }

      default:
        return { terminal: 'ignored', reason: 'unsupported_event', detail: { action: 'ignored' } };
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * Activates or extends the subscription for a verified payment.
   * The new period starts from the later of now and the existing period end,
   * so a delayed duplicate delivery can never shorten paid access.
   */
  private extendSubscriptionForPayment(
    organizationId: string,
    planId: string,
    currency: string,
    sourceOrderId: string,
    eventCreatedAt?: number
  ): void {
    const db = getDatabase();
    const before = db
      .prepare(`SELECT current_period_end, status FROM subscriptions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(organizationId) as { current_period_end: string; status: string } | undefined;

    const eventTime = typeof eventCreatedAt === 'number' ? eventCreatedAt * 1000 : Date.now();

    if (before?.status === 'cancelled') {
      const updatedAt = db
        .prepare(`SELECT updated_at FROM subscriptions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`)
        .get(organizationId) as { updated_at: string } | undefined;
      const cancelledAt = updatedAt ? new Date(String(updatedAt.updated_at).replace(' ', 'T') + 'Z').getTime() : 0;
      if (eventTime < cancelledAt) return; // stale: a cancelled sub stays cancelled.
    }

    monetizationService.updateSubscriptionPlan(organizationId, this.resolvePlanId(planId), currency as CurrencyCode, {
      sourceOrderId,
      paymentVerifiedAt: new Date().toISOString(),
    });

    // Never shorten an existing paid period with a delayed delivery.
    if (before?.current_period_end) {
      db.prepare(
        `UPDATE subscriptions SET current_period_end = CASE WHEN current_period_end < ? THEN ? ELSE current_period_end END
         WHERE organization_id = ?`
      ).run(before.current_period_end, before.current_period_end, organizationId);
    }
  }

  /** Extends the period from a gateway-supplied cycle end when it is newer. */
  private extendPeriodFromPayload(organizationId: string, subscription: RazorpaySubscriptionEntity): void {
    const iso = razorpayTimestampToIso(subscription.current_end);
    if (!iso) return;
    const db = getDatabase();
    db.prepare(
      `UPDATE subscriptions SET current_period_end = CASE WHEN current_period_end < ? THEN ? ELSE current_period_end END,
       updated_at = datetime('now') WHERE organization_id = ?`
    ).run(iso.replace('T', ' ').substring(0, 19), iso.replace('T', ' ').substring(0, 19), organizationId);
  }

  private resolvePlanId(planId: string): 'starter' | 'premium' | 'enterprise' {
    if (planId === 'starter' || planId === 'premium' || planId === 'enterprise') return planId;
    return 'starter';
  }

  /** Operator-facing sync status for an organization (no secrets, no signatures). */
  public getSyncStatus(organizationId: string) {
    const db = getDatabase();

    const counts = db
      .prepare(`SELECT status, COUNT(*) AS count FROM webhook_events WHERE organization_id = ? AND provider = 'razorpay' GROUP BY status`)
      .all(organizationId) as Array<{ status: string; count: number }>;

    const recent = db
      .prepare(
        `SELECT id, topic, status, attempts, last_error, received_at, processed_at
         FROM webhook_events WHERE organization_id = ? AND provider = 'razorpay'
         ORDER BY received_at DESC LIMIT 10`
      )
      .all(organizationId) as any[];

    const refunds = db
      .prepare(
        `SELECT gateway_refund_id, gateway_payment_id, amount_minor_units, currency, status, created_at
         FROM gateway_refunds WHERE organization_id = ? ORDER BY created_at DESC LIMIT 10`
      )
      .all(organizationId) as any[];

    const byStatus: Record<string, number> = {};
    for (const row of counts) byStatus[row.status] = row.count;

    return {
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
      recentRefunds: refunds,
      signingSecretConfigured: Boolean(this.resolveSigningSecret()),
    };
  }

  private recordRejected(rawBody: Buffer, headers: RazorpayWebhookHeaders, reason: string): void {
    try {
      const db = getDatabase();
      const payloadSha256 = crypto.createHash('sha256').update(rawBody).digest('hex');
      db.prepare(
        `INSERT OR IGNORE INTO webhook_events (
          id, organization_id, provider, provider_event_id, topic, external_account,
          payload_json, payload_sha256, signature_verified, status, last_error
        ) VALUES (?, NULL, 'razorpay', ?, 'unknown', NULL, ?, ?, 0, 'rejected', ?)`
      ).run(
        `whk_${crypto.randomUUID()}`,
        headers.eventId ? `rejected_${headers.eventId}` : `sha256_${payloadSha256}`,
        rawBody.toString('utf8').slice(0, 20_000),
        payloadSha256,
        reason
      );
    } catch (err) {
      console.error('[RAZORPAY_WEBHOOK] Failed to record rejected delivery:', err);
    }
  }
}

export const razorpayWebhookService = new RazorpayWebhookService();

/**
 * The payment proof stored on the transaction row references the gateway event
 * (not the secret or signature material). Webhook deliveries carry no
 * per-payment HMAC — authenticity comes from the delivery signature — so the
 * marker records which event created the row.
 */
function envelopeEventSignatureRef(envelope: RazorpayWebhookEnvelope): string {
  return `razorpay_webhook:${envelope.event || 'unknown'}:${envelope.created_at || 'undated'}`;
}

