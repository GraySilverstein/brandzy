import { Router, type Request, type Response } from 'express';
import { shopifyWebhookService } from '../services/shopify-webhook.service.js';
import { razorpayWebhookService } from '../services/razorpay-webhook.service.js';
import { paddleWebhookService } from '../services/paddle-webhook.service.js';
import { woocommerceWebhookService } from '../services/woocommerce-webhook.service.js';
import { emailDeliveryService } from '../services/email-delivery.service.js';
import {
  verifyBrevoWebhook,
  BREVO_SIGNATURE_HEADER,
  BREVO_SECRET_HEADER,
} from '../adapters/email/brevo-webhook.verifier.js';
import { config } from '../config.js';
import { QueueService } from '../services/queue.service.js';

const router = Router();

/**
 * POST /api/webhooks/shopify
 *
 * Public endpoint (Shopify cannot present a Brandzy session), authenticated
 * exclusively by the HMAC signature over the raw request body.
 *
 * Ordering is deliberate:
 *   1. verify signature against raw bytes  -> reject if invalid
 *   2. associate the shop domain to an organization via a stored integration
 *   3. deduplicate on X-Shopify-Webhook-Id
 *   4. persist the receipt durably
 *   5. enqueue asynchronous processing
 *   6. acknowledge with 2xx
 *
 * The acknowledgement means "receipt recorded", never "business logic applied".
 * Shopify treats any 2xx as success and retries non-2xx up to eight times.
 */
/**
 * POST /api/webhooks/woocommerce?accountId=<id>
 *
 * Public by design: WooCommerce cannot present a Brandzy session. The delivery
 * is authenticated by the HMAC-SHA256 signature over the exact raw bytes using
 * the shared webhook secret, then deduplicated on the delivery id and applied
 * inline. A 2xx means applied or already applied — never merely queued.
 */
router.post('/woocommerce', (req: Request, res: Response) => {
  const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : undefined;
  const result = woocommerceWebhookService.receive(
    req.rawBody,
    {
      topic: req.header('x-wc-webhook-topic') || undefined,
      deliveryId: req.header('x-wc-webhook-delivery-id') || undefined,
      signature: req.header('x-wc-webhook-signature') || undefined,
      source: req.header('x-wc-webhook-source') || undefined,
    },
    accountId
  );
  res.status(result.httpStatus).json({
    status: result.outcome,
    reason: result.reason,
    webhookEventId: result.eventId,
    processed: result.processed,
  });
});

router.post('/shopify', (req: Request, res: Response) => {
  const result = shopifyWebhookService.receive(req.rawBody, {
    hmac: req.header('x-shopify-hmac-sha256') || undefined,
    topic: req.header('x-shopify-topic') || undefined,
    shopDomain: req.header('x-shopify-shop-domain') || undefined,
    webhookId: req.header('x-shopify-webhook-id') || undefined,
    eventId: req.header('x-shopify-event-id') || undefined,
    triggeredAt: req.header('x-shopify-triggered-at') || undefined,
    apiVersion: req.header('x-shopify-api-version') || undefined,
  });

  if (result.outcome !== 'accepted') {
    // 401/400 are returned deliberately for unauthenticated or malformed
    // deliveries. Duplicates and unassociated shops return 200 so Shopify
    // stops retrying something a retry cannot fix.
    res.status(result.httpStatus).json({
      status: result.outcome,
      reason: result.reason,
      webhookEventId: result.webhookEventId,
    });
    return;
  }

  const webhookEventId = result.webhookEventId!;
  const organizationId = result.organizationId!;

  try {
    const jobId = QueueService.enqueue(
      organizationId,
      'shopify_webhook',
      { webhookEventId },
      { maxAttempts: 5 }
    );
    shopifyWebhookService.markQueued(webhookEventId, jobId, req.correlationId);
    res.status(200).json({ status: 'accepted', webhookEventId, jobId });
  } catch (err: any) {
    // Durable enqueue failed. Process inline rather than acknowledging work
    // that would otherwise be stranded in 'received' state forever.
    console.error('[SHOPIFY_WEBHOOK] Queue enqueue failed, processing inline:', err?.message);
    try {
      const processed = shopifyWebhookService.processEvent(webhookEventId);
      res.status(200).json({ status: 'accepted', webhookEventId, processed: processed.status });
    } catch (processErr: any) {
      res.status(500).json({
        status: 'receipt_recorded_processing_failed',
        webhookEventId,
        reason: processErr?.message,
      });
    }
  }
});

/**
 * POST /api/webhooks/razorpay
 *
 * Public endpoint (Razorpay cannot present a Brandzy session), authenticated
 * exclusively by the HMAC-SHA256 signature over the raw request body, as
 * documented at https://razorpay.com/docs/webhooks/validate-test
 *
 * Same ordering as the Shopify pipeline: verify -> associate via verified
 * gateway identifiers -> deduplicate on X-Razorpay-Event-Id -> persist the
 * receipt durably -> enqueue -> acknowledge with 2xx.
 *
 * The acknowledgement means "receipt recorded", never "money applied".
 * Razorpay retries non-2xx deliveries and may deliver out of order.
 */
router.post('/razorpay', (req: Request, res: Response) => {
  const result = razorpayWebhookService.receive(req.rawBody, {
    signature: req.header('x-razorpay-signature') || undefined,
    eventId: req.header('x-razorpay-event-id') || undefined,
  });

  if (result.outcome !== 'accepted') {
    // 401/400 for unauthenticated or malformed deliveries; 503 when the
    // signing secret is missing (fail closed). Duplicates, unassociated, and
    // unsupported events return 200 so the gateway stops retrying something
    // a retry cannot fix.
    res.status(result.httpStatus).json({
      status: result.outcome,
      reason: result.reason,
      webhookEventId: result.webhookEventId,
    });
    return;
  }

  const webhookEventId = result.webhookEventId!;
  const organizationId = result.organizationId!;

  try {
    const jobId = QueueService.enqueue(
      organizationId,
      'razorpay_webhook',
      { webhookEventId },
      { maxAttempts: 5 }
    );
    razorpayWebhookService.markQueued(webhookEventId, jobId, req.correlationId);
    res.status(200).json({ status: 'accepted', webhookEventId, jobId });
  } catch (err: any) {
    // Durable enqueue failed. Process inline rather than acknowledging work
    // that would otherwise be stranded in 'received' state forever.
    console.error('[RAZORPAY_WEBHOOK] Queue enqueue failed, processing inline:', err?.message);
    try {
      const processed = razorpayWebhookService.processEvent(webhookEventId);
      res.status(200).json({ status: 'accepted', webhookEventId, processed: processed.status });
    } catch (processErr: any) {
      res.status(500).json({
        status: 'receipt_recorded_processing_failed',
        webhookEventId,
        reason: processErr?.message,
      });
    }
  }
});

/**
 * POST /api/webhooks/paddle
 *
 * Public endpoint (Paddle cannot present a Brandzy session), authenticated
 * exclusively by the HMAC-SHA256 signature over the raw request body.
 * Same ordering as Razorpay: verify -> associate -> deduplicate -> persist
 * -> enqueue -> acknowledge with 2xx. Acknowledgement means receipt recorded,
 * never money applied. Paddle retries non-2xx and may deliver out of order.
 */
router.post('/paddle', (req: Request, res: Response) => {
  const result = paddleWebhookService.receive(req.rawBody, {
    signature: req.header('paddle-signature') || req.header('x-paddle-signature') || undefined,
    eventId: req.header('x-paddle-event-id') || undefined,
  });
  if (result.outcome !== 'accepted') {
    res.status(result.httpStatus).json({ status: result.outcome, reason: result.reason, webhookEventId: result.webhookEventId });
    return;
  }
  const webhookEventId = result.webhookEventId!;
  const organizationId = result.organizationId!;
  try {
    const jobId = QueueService.enqueue(organizationId, 'paddle_webhook', { webhookEventId }, { maxAttempts: 5 });
    paddleWebhookService.markQueued(webhookEventId);
    res.status(200).json({ status: 'accepted', webhookEventId, jobId });
  } catch (err: any) {
    console.error('[PADDLE_WEBHOOK] Queue enqueue failed, processing inline:', err?.message);
    try {
      const processed = paddleWebhookService.processEvent(webhookEventId);
      res.status(200).json({ status: 'accepted', webhookEventId, processed: processed.status });
    } catch (processErr: any) {
      res.status(500).json({ status: 'receipt_recorded_processing_failed', webhookEventId, reason: processErr?.message });
    }
  }
});

/**
 * POST /api/webhooks/brevo
 *
 * Brevo delivery-event webhook: sent, delivered, opened, clicked, bounced,
 * complaint, unsubscribed. Public by design (Brevo holds no Brandzy session),
 * authenticated only by the credential the operator configured on the Brevo
 * webhook — see brevo-webhook.verifier.ts for why that is a shared secret and
 * not an HMAC signature: Brevo signs nothing.
 *
 * Ordering mirrors the other provider webhooks: authenticate -> validate ->
 * persist -> acknowledge 2xx. The acknowledgement means "events recorded",
 * never "campaign outcome applied". Brevo batches up to 200 events in one POST,
 * so both a single object and an array are accepted.
 *
 * Idempotency lives in the schema: UNIQUE(provider_message_id, event), so a
 * retried delivery is answered `duplicate_ignored` and cannot double-count.
 */
router.post('/brevo', (req: Request, res: Response) => {
  const verification = verifyBrevoWebhook({
    rawBody: req.rawBody,
    signatureHeader: req.header(BREVO_SIGNATURE_HEADER) || undefined,
    secretHeader: req.header(BREVO_SECRET_HEADER) || undefined,
    querySecret: typeof req.query.secret === 'string' ? req.query.secret : undefined,
    authorizationHeader: req.header('authorization') || undefined,
    expectedSecret: config.BREVO_WEBHOOK_SECRET,
  });

  if (verification === 'missing_config') {
    // Fail closed: an unauthenticated public write endpoint must not run.
    res.status(503).json({ status: 'rejected', reason: 'BREVO_WEBHOOK_SECRET is not configured.' });
    return;
  }
  if (verification !== 'verified') {
    res.status(401).json({ status: 'rejected', reason: 'Invalid webhook credential.' });
    return;
  }

  const payload: unknown = req.body;
  const isEmpty =
    payload === undefined ||
    payload === null ||
    (Array.isArray(payload) ? payload.length === 0 : typeof payload !== 'object');
  if (isEmpty) {
    res.status(400).json({ status: 'rejected', reason: 'Empty webhook payload.' });
    return;
  }

  const summary = emailDeliveryService.ingest(payload);

  // Nothing could be understood: tell Brevo so the delivery is not silently
  // swallowed. Anything understood — including unknown event names, which are
  // stored as `ignored` — is acknowledged so retries stop.
  if (summary.received > 0 && summary.failed === summary.received) {
    res.status(400).json({ status: 'rejected', reason: 'No event carried a message-id and event name.' });
    return;
  }

  const status =
    summary.received === 1
      ? summary.duplicates === 1
        ? 'duplicate_ignored'
        : summary.ignored === 1
          ? 'ignored'
          : 'recorded'
      : 'accepted';

  res.status(200).json({ status, ...summary });
});

export default router;
