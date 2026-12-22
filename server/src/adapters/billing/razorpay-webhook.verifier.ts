import crypto from 'node:crypto';

/**
 * Razorpay webhook verification and event catalogue.
 *
 * References (official Razorpay docs):
 * - Validate & test webhooks: https://razorpay.com/docs/webhooks/validate-test
 * - All webhook events:        https://razorpay.com/docs/webhooks/all
 * - Subscription events:        https://razorpay.com/docs/webhooks/subscriptions
 *
 * - Signature header: `X-Razorpay-Signature`
 * - Algorithm: HMAC-SHA256, **hex-encoded** digest
 * - Key: the webhook secret configured on the Razorpay dashboard
 * - Message: the **raw request body bytes** (never a re-serialized object).
 *   Razorpay's docs are explicit: "Do Not Parse or Cast the Webhook Request
 *   Body". Key order and whitespace change the digest, so verification must run
 *   against `req.rawBody`.
 * - Dedupe key: `X-Razorpay-Event-Id` header, unique per event. Razorpay
 *   redelivers the same event on non-2xx and may deliver out of order.
 *
 * This module performs no I/O and holds no configuration; the service layer
 * owns the secret, tenant association, and persistence.
 */

export const RAZORPAY_SIGNATURE_HEADER = 'x-razorpay-signature';
export const RAZORPAY_EVENT_ID_HEADER = 'x-razorpay-event-id';

/**
 * Events Brandzy applies to billing state. Anything else is acknowledged,
 * recorded, and left untouched rather than guessed at.
 *
 * The checkout model is order-based (billing_orders + verify-payment), not
 * built on the Razorpay Subscriptions API, so subscription.* events only apply
 * when the gateway subscription id was previously linked server-side
 * (subscriptions.gateway_subscription_id) or the delivery embeds a payment
 * whose order_id resolves to a local order. Unlinked subscription events are
 * recorded and ignored — they can never fabricate a subscription.
 */
export const SUPPORTED_RAZORPAY_EVENTS = [
  // One-off order payments.
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'order.paid',
  // Refunds.
  'refund.created',
  'refund.processed',
  'refund.failed',
  // Recurring subscription lifecycle (only when linked; see above).
  'subscription.authenticated',
  'subscription.activated',
  'subscription.charged',
  'subscription.pending',
  'subscription.halted',
  'subscription.resumed',
  'subscription.paused',
  'subscription.cancelled',
  'subscription.completed',
  'subscription.updated',
] as const;

export type RazorpayEventName = (typeof SUPPORTED_RAZORPAY_EVENTS)[number];

export function isSupportedRazorpayEvent(event: string): event is RazorpayEventName {
  return (SUPPORTED_RAZORPAY_EVENTS as readonly string[]).includes(event);
}

/**
 * Verifies a Razorpay webhook signature against the raw request body.
 *
 * Returns false for every failure mode (missing header, missing secret, empty
 * body) so callers must treat false as "reject". Comparison is constant-time.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string | undefined,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;

  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  if (body.length === 0) return false;

  const expectedHex = crypto.createHmac('sha256', webhookSecret).update(body).digest('hex');

  const provided = signatureHeader.trim();
  if (provided.length !== expectedHex.length) return false;

  return crypto.timingSafeEqual(Buffer.from(expectedHex, 'utf8'), Buffer.from(provided, 'utf8'));
}

/** Minimal shapes of the Razorpay entities Brandzy reads. Unknown fields pass through untouched. */
export interface RazorpayPaymentEntity {
  id: string;
  order_id?: string | null;
  amount?: number;
  currency?: string;
  status?: string;
  captured?: boolean | string;
  error_code?: string | null;
  error_description?: string | null;
  created_at?: number;
}

export interface RazorpayRefundEntity {
  id: string;
  payment_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  speed_processed?: string;
  created_at?: number;
}

export interface RazorpaySubscriptionEntity {
  id: string;
  plan_id?: string;
  customer_id?: string;
  status?: string;
  current_start?: number | null;
  current_end?: number | null;
  ended_at?: number | null;
  paid_count?: number;
  remaining_count?: number;
  notes?: Record<string, unknown> | unknown[];
}

export interface RazorpayWebhookEnvelope {
  entity?: string;
  account_id?: string;
  event?: string;
  contains?: string[];
  created_at?: number;
  payload?: {
    payment?: { entity?: RazorpayPaymentEntity };
    refund?: { entity?: RazorpayRefundEntity };
    subscription?: { entity?: RazorpaySubscriptionEntity };
    order?: { entity?: { id?: string; amount?: number; currency?: string; status?: string } };
    [key: string]: unknown;
  };
}

/** Razorpay timestamps are unix seconds; convert defensively. */
export function razorpayTimestampToIso(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}
