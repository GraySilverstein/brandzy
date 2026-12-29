import { describe, it, expect } from "vitest";
import { computeHmacSha256Base64, computeHmacSha256Hex } from "../src/lib/wix-server";
import { processRazorpayWebhook, processShopifyWebhook } from "../src/lib/webhook-processor";
import { createInMemoryDataClient } from "./in-memory-wix";

describe("Razorpay Webhook Security & Idempotency", () => {
  const secret = "rzp_test_secret_123";

  it("fails closed with 503 when secret is unconfigured", async () => {
    const db = createInMemoryDataClient();
    const res = await processRazorpayWebhook({
      rawBody: "{}",
      signature: "deadbeef",
      secret: null,
      dataClient: db,
    });
    expect(res.httpStatus).toBe(503);
  });

  it("rejects invalid HMAC signature with 401", async () => {
    const db = createInMemoryDataClient();
    const res = await processRazorpayWebhook({
      rawBody: JSON.stringify({ event: "payment.captured" }),
      signature: "0000",
      secret,
      dataClient: db,
    });
    expect(res.httpStatus).toBe(401);
  });

  it("activates billing order on exact captured payment and dedupes retries", async () => {
    const db = createInMemoryDataClient();
    const order = await db.insert("BrandzyBillingOrders", {
      orgId: "org_alice",
      orderKey: "ord_1",
      provider: "razorpay",
      gatewayOrderId: "order_rzp_1",
      amountMinor: 299900,
      refundedMinor: 0,
      currency: "INR",
      status: "pending",
    });

    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: { id: "pay_1", order_id: "order_rzp_1", amount: 299900, currency: "INR" },
        },
      },
    });
    const sig = await computeHmacSha256Hex(rawBody, secret);

    const first = await processRazorpayWebhook({
      rawBody,
      signature: sig,
      eventIdHeader: "evt_001",
      secret,
      dataClient: db,
    });
    expect(first.httpStatus).toBe(200);
    expect(first.body.status).toBe("processed");
    expect((await db.get("BrandzyBillingOrders", order._id!))?.status).toBe("completed");

    const dup = await processRazorpayWebhook({
      rawBody,
      signature: sig,
      eventIdHeader: "evt_001",
      secret,
      dataClient: db,
    });
    expect(dup.body.status).toBe("duplicate");
  });

  it("blocks amount/currency mismatch without granting paid access", async () => {
    const db = createInMemoryDataClient();
    const order = await db.insert("BrandzyBillingOrders", {
      orgId: "org_alice",
      orderKey: "ord_2",
      gatewayOrderId: "order_rzp_2",
      amountMinor: 299900,
      refundedMinor: 0,
      currency: "INR",
      status: "pending",
    });

    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: { id: "pay_bad", order_id: "order_rzp_2", amount: 100, currency: "INR" },
        },
      },
    });
    const sig = await computeHmacSha256Hex(rawBody, secret);
    const res = await processRazorpayWebhook({
      rawBody,
      signature: sig,
      eventIdHeader: "evt_bad",
      secret,
      dataClient: db,
    });
    expect(res.body.status).toBe("failed");
    expect(res.body.reason).toBe("amount_or_currency_mismatch");
    expect((await db.get("BrandzyBillingOrders", order._id!))?.status).toBe("pending");
  });

  it("marks billing order refunded on full refund.processed", async () => {
    const db = createInMemoryDataClient();
    const order = await db.insert("BrandzyBillingOrders", {
      orgId: "org_alice",
      orderKey: "ord_3",
      gatewayOrderId: "order_rzp_3",
      gatewayPaymentId: "pay_3",
      amountMinor: 89900,
      refundedMinor: 0,
      currency: "INR",
      status: "completed",
    });

    const rawBody = JSON.stringify({
      event: "refund.processed",
      payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_3", amount: 89900 } } },
    });
    const sig = await computeHmacSha256Hex(rawBody, secret);
    const res = await processRazorpayWebhook({
      rawBody,
      signature: sig,
      eventIdHeader: "evt_rfnd",
      secret,
      dataClient: db,
    });
    expect(res.body.status).toBe("processed");
    expect((await db.get("BrandzyBillingOrders", order._id!))?.status).toBe("refunded");
  });
});

describe("Shopify Webhook Security & Shop-Domain Binding", () => {
  const secret = "shp_test_secret_456";

  it("upserts products bound strictly to verified shop domain and dedupes", async () => {
    const db = createInMemoryDataClient();
    await db.insert("BrandzyIntegrations", {
      orgId: "org_solace",
      integrationKey: "org_solace:shopify",
      provider: "shopify",
      storeDomain: "solace.myshopify.com",
      status: "active",
    });

    const rawBody = JSON.stringify({
      id: 9911,
      title: "Rose Mist",
      status: "active",
      variants: [{ sku: "RM-01", price: "799.00", inventory_quantity: 12 }],
    });
    const hmac = await computeHmacSha256Base64(rawBody, secret);

    const res = await processShopifyWebhook({
      rawBody,
      hmacHeader: hmac,
      topic: "products/update",
      shopDomain: "solace.myshopify.com",
      webhookId: "wh_1",
      secret,
      dataClient: db,
    });
    expect(res.httpStatus).toBe(200);
    expect(res.body.status).toBe("processed");
    expect(db.dump("BrandzyProducts")[0].orgId).toBe("org_solace");
    expect(db.dump("BrandzyProducts")[0].priceMinor).toBe(79900);

    const dup = await processShopifyWebhook({
      rawBody,
      hmacHeader: hmac,
      topic: "products/update",
      shopDomain: "solace.myshopify.com",
      webhookId: "wh_1",
      secret,
      dataClient: db,
    });
    expect(dup.body.status).toBe("duplicate");
  });

  it("ignores unknown shop domains safely without creating orphan records", async () => {
    const db = createInMemoryDataClient();
    const rawBody = JSON.stringify({ id: 42, title: "Ghost Product" });
    const hmac = await computeHmacSha256Base64(rawBody, secret);
    const res = await processShopifyWebhook({
      rawBody,
      hmacHeader: hmac,
      topic: "products/create",
      shopDomain: "unknown.myshopify.com",
      webhookId: "wh_unk",
      secret,
      dataClient: db,
    });
    expect(res.body.status).toBe("ignored_unknown_shop");
    expect(db.dump("BrandzyProducts")).toHaveLength(0);
  });
});
