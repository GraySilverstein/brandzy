import {
  elevatedData,
  sha256Hex,
  verifyHmacSha256,
  verifyHmacSha256Base64,
  type ElevatedDataClient,
} from "./wix-server";

export interface WebhookProcessResult {
  httpStatus: number;
  body: Record<string, unknown>;
}

/**
 * Idempotent Razorpay webhook processor.
 * - Fails CLOSED (503) when RAZORPAY_WEBHOOK_SECRET is unset
 * - Rejects bad HMAC signatures (401)
 * - Deduplicates strictly by `razorpay:<eventId>` in `BrandzyWebhookEvents`
 * - Associates org strictly from `gatewayOrderId` in `BrandzyBillingOrders`
 * - Guards amount/currency mismatches; never grants paid access on failed/unknown orders
 */
export async function processRazorpayWebhook(params: {
  rawBody: string;
  signature: string;
  eventIdHeader?: string;
  secret: string | null;
  dataClient?: ElevatedDataClient;
}): Promise<WebhookProcessResult> {
  const dataClient = params.dataClient || elevatedData;
  if (!params.secret) {
    return {
      httpStatus: 503,
      body: { error: "RAZORPAY_WEBHOOK_SECRET is not configured (fail closed)." },
    };
  }

  const valid = await verifyHmacSha256(params.rawBody, params.secret, params.signature);
  if (!valid) {
    return { httpStatus: 401, body: { error: "Invalid Razorpay webhook signature." } };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(params.rawBody);
  } catch {
    return { httpStatus: 400, body: { error: "Invalid JSON payload." } };
  }

  const eventName = String(parsed?.event || "");
  if (!eventName) {
    return { httpStatus: 400, body: { error: "Missing webhook event name." } };
  }

  const supportedEvents = new Set([
    "payment.captured",
    "order.paid",
    "payment.failed",
    "payment.authorized",
    "refund.processed",
    "refund.failed",
  ]);

  const payloadHash = await sha256Hex(params.rawBody);
  const providerEventId = (params.eventIdHeader || "").trim() || payloadHash.slice(0, 32);
  const eventKey = `razorpay:${providerEventId}`;

  // Dedupe check
  const existingEvt = await dataClient
    .query("BrandzyWebhookEvents")
    .eq("eventKey", eventKey)
    .limit(1)
    .find();
  if (existingEvt.items?.[0]) {
    return { httpStatus: 200, body: { status: "duplicate", eventKey } };
  }

  if (!supportedEvents.has(eventName)) {
    await dataClient.insert("BrandzyWebhookEvents", {
      eventKey,
      provider: "razorpay",
      providerEventId,
      orgId: "",
      topic: eventName,
      status: "ignored_unsupported",
      attempts: 1,
      signatureValid: true,
      payloadHash,
      processedAt: new Date(),
    });
    return { httpStatus: 200, body: { status: "ignored_unsupported", event: eventName } };
  }

  const payment = parsed?.payload?.payment?.entity;
  const orderEntity = parsed?.payload?.order?.entity;
  const refund = parsed?.payload?.refund?.entity;
  const gatewayOrderId = String(payment?.order_id || orderEntity?.id || "");
  const gatewayPaymentId = String(payment?.id || refund?.payment_id || "");

  let billingOrder: any = null;
  if (gatewayOrderId) {
    const res = await dataClient
      .query("BrandzyBillingOrders")
      .eq("gatewayOrderId", gatewayOrderId)
      .limit(1)
      .find();
    billingOrder = res.items?.[0] || null;
  } else if (gatewayPaymentId) {
    const res = await dataClient
      .query("BrandzyBillingOrders")
      .eq("gatewayPaymentId", gatewayPaymentId)
      .limit(1)
      .find();
    billingOrder = res.items?.[0] || null;
  }

  if (!billingOrder) {
    await dataClient.insert("BrandzyWebhookEvents", {
      eventKey,
      provider: "razorpay",
      providerEventId,
      orgId: "",
      topic: eventName,
      status: "ignored_unassociated",
      attempts: 1,
      signatureValid: true,
      payloadHash,
      processedAt: new Date(),
    });
    return { httpStatus: 200, body: { status: "ignored_unassociated" } };
  }

  // Apply state transition
  let finalStatus = "processed";
  let lastError = "";

  if (eventName === "payment.captured" || eventName === "order.paid") {
    const paidAmount = Number(payment?.amount ?? orderEntity?.amount ?? -1);
    const paidCurrency = String(payment?.currency ?? orderEntity?.currency ?? "").toUpperCase();
    if (paidAmount !== Number(billingOrder.amountMinor) || paidCurrency !== String(billingOrder.currency || "INR").toUpperCase()) {
      finalStatus = "failed";
      lastError = "amount_or_currency_mismatch";
    } else if (billingOrder.status !== "completed") {
      const existingEnd = billingOrder.periodEnd ? new Date(billingOrder.periodEnd).getTime() : 0;
      const startFrom = Math.max(Date.now(), existingEnd);
      const nextPeriodEnd = new Date(startFrom + 30 * 24 * 60 * 60 * 1000);
      await dataClient.update("BrandzyBillingOrders", {
        ...billingOrder,
        status: "completed",
        gatewayPaymentId: gatewayPaymentId || billingOrder.gatewayPaymentId,
        periodEnd: nextPeriodEnd,
        receiptJson: JSON.stringify({ eventName, paidAmount, paidCurrency, capturedAt: new Date().toISOString() }),
      });
    }
  } else if (eventName === "payment.failed") {
    if (billingOrder.status === "pending") {
      await dataClient.update("BrandzyBillingOrders", {
        ...billingOrder,
        status: "failed",
      });
    }
  } else if (eventName === "refund.processed") {
    const refundAmount = Number(refund?.amount || 0);
    const cumulativeRefunded = Number(billingOrder.refundedMinor || 0) + refundAmount;
    const isFullRefund = cumulativeRefunded >= Number(billingOrder.amountMinor || 0);
    await dataClient.update("BrandzyBillingOrders", {
      ...billingOrder,
      refundedMinor: cumulativeRefunded,
      status: isFullRefund ? "refunded" : billingOrder.status,
    });
  }

  await dataClient.insert("BrandzyWebhookEvents", {
    eventKey,
    provider: "razorpay",
    providerEventId,
    orgId: String(billingOrder.orgId || ""),
    topic: eventName,
    status: finalStatus,
    attempts: 1,
    signatureValid: true,
    payloadHash,
    lastError,
    processedAt: new Date(),
  });

  return {
    httpStatus: 200,
    body: { status: finalStatus, eventKey, ...(lastError ? { reason: lastError } : {}) },
  };
}

/**
 * Idempotent Shopify webhook processor.
 * Tenant orgId is resolved ONLY from verified `storeDomain` in `BrandzyIntegrations`
 * (client-supplied X-Organization-Id is completely ignored).
 */
export async function processShopifyWebhook(params: {
  rawBody: string;
  hmacHeader: string;
  topic: string;
  shopDomain: string;
  webhookId?: string;
  secret: string | null;
  dataClient?: ElevatedDataClient;
}): Promise<WebhookProcessResult> {
  const dataClient = params.dataClient || elevatedData;
  if (!params.secret) {
    return {
      httpStatus: 503,
      body: { error: "SHOPIFY_WEBHOOK_SECRET is not configured (fail closed)." },
    };
  }

  const valid = await verifyHmacSha256Base64(params.rawBody, params.secret, params.hmacHeader);
  if (!valid) {
    return { httpStatus: 401, body: { error: "Invalid Shopify webhook HMAC signature." } };
  }

  if (!params.topic || !params.shopDomain) {
    return { httpStatus: 400, body: { error: "Missing Shopify topic or shop domain header." } };
  }

  const payloadHash = await sha256Hex(params.rawBody);
  const providerEventId = (params.webhookId || "").trim() || payloadHash.slice(0, 32);
  const eventKey = `shopify:${providerEventId}`;

  const dup = await dataClient
    .query("BrandzyWebhookEvents")
    .eq("eventKey", eventKey)
    .limit(1)
    .find();
  if (dup.items?.[0]) {
    return { httpStatus: 200, body: { status: "duplicate", eventKey } };
  }

  const normShop = params.shopDomain.trim().toLowerCase();
  const integRes = await dataClient
    .query("BrandzyIntegrations")
    .eq("provider", "shopify")
    .eq("storeDomain", normShop)
    .eq("status", "active")
    .limit(1)
    .find();
  const integration: any = integRes.items?.[0];

  if (!integration) {
    await dataClient.insert("BrandzyWebhookEvents", {
      eventKey,
      provider: "shopify",
      providerEventId,
      orgId: "",
      topic: params.topic,
      status: "ignored_unknown_shop",
      attempts: 1,
      signatureValid: true,
      payloadHash,
      processedAt: new Date(),
    });
    return { httpStatus: 200, body: { status: "ignored_unknown_shop" } };
  }

  let body: any = {};
  try {
    body = JSON.parse(params.rawBody);
  } catch {
    return { httpStatus: 400, body: { error: "Invalid JSON payload." } };
  }

  const orgId = String(integration.orgId);

  if (params.topic === "products/create" || params.topic === "products/update") {
    const extId = String(body.id || "");
    const existing = extId
      ? await dataClient.query("BrandzyProducts").eq("orgId", orgId).eq("externalId", extId).limit(1).find()
      : { items: [] };
    const priceMinor = Math.round(Number(body.variants?.[0]?.price || 0) * 100);
    const data = {
      orgId,
      sku: String(body.variants?.[0]?.sku || ""),
      title: String(body.title || "Shopify Product"),
      description: String(body.body_html || "").slice(0, 1000),
      priceMinor,
      currency: "INR",
      inventoryQty: Number(body.variants?.[0]?.inventory_quantity || 0),
      status: String(body.status || "active"),
      source: "shopify",
      externalId: extId,
    };
    if (existing.items?.[0]) {
      await dataClient.update("BrandzyProducts", { ...existing.items[0], ...data });
    } else {
      await dataClient.insert("BrandzyProducts", data);
    }
  } else if (params.topic === "products/delete") {
    const extId = String(body.id || "");
    if (extId) {
      const existing = await dataClient.query("BrandzyProducts").eq("orgId", orgId).eq("externalId", extId).limit(1).find();
      if (existing.items?.[0]) {
        await dataClient.update("BrandzyProducts", { ...existing.items[0], status: "discontinued" });
      }
    }
  } else if (params.topic.startsWith("orders/")) {
    const extOrderId = String(body.id || "");
    const orderRef = `shopify:${extOrderId}`;
    const existing = extOrderId
      ? await dataClient.query("BrandzyOrders").eq("orgId", orgId).eq("externalOrderId", extOrderId).limit(1).find()
      : { items: [] };
    const data = {
      orgId,
      orderRef,
      source: "shopify",
      externalOrderId: extOrderId,
      totalMinor: Math.round(Number(body.total_price || 0) * 100),
      currency: String(body.currency || "INR"),
      financialStatus: String(body.financial_status || "pending"),
      fulfillmentStatus: String(body.fulfillment_status || "unfulfilled"),
      lineItemsCount: Array.isArray(body.line_items) ? body.line_items.length : 0,
      providerUpdatedAt: body.updated_at ? new Date(body.updated_at) : new Date(),
    };
    if (existing.items?.[0]) {
      await dataClient.update("BrandzyOrders", { ...existing.items[0], ...data });
    } else {
      await dataClient.insert("BrandzyOrders", data);
    }
  }

  await dataClient.update("BrandzyIntegrations", {
    ...integration,
    lastWebhookAt: new Date(),
    verificationStatus: "verified",
  });

  await dataClient.insert("BrandzyWebhookEvents", {
    eventKey,
    provider: "shopify",
    providerEventId,
    orgId,
    topic: params.topic,
    status: "processed",
    attempts: 1,
    signatureValid: true,
    payloadHash,
    processedAt: new Date(),
  });

  return { httpStatus: 200, body: { status: "processed", eventKey, topic: params.topic } };
}
