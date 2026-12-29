import type { APIRoute } from "astro";
import { getBrandzySecret, jsonResponse } from "../../../lib/wix-server";
import { processShopifyWebhook } from "../../../lib/webhook-processor";

export const POST: APIRoute = async ({ request }) => {
  const secret = await getBrandzySecret("SHOPIFY_WEBHOOK_SECRET");
  const rawBody = await request.text();
  const hmacHeader = request.headers.get("x-shopify-hmac-sha256") || "";
  const topic = request.headers.get("x-shopify-topic") || "";
  const shopDomain = request.headers.get("x-shopify-shop-domain") || "";
  const webhookId = request.headers.get("x-shopify-webhook-id") || "";

  const result = await processShopifyWebhook({
    rawBody,
    hmacHeader,
    topic,
    shopDomain,
    webhookId,
    secret,
  });

  return jsonResponse(result.body, result.httpStatus);
};
