import type { APIRoute } from "astro";
import { getBrandzySecret, jsonResponse } from "../../../lib/wix-server";

async function verifyShopifyHmac(rawBody: string, secret: string, providedBase64: string): Promise<boolean> {
  if (!secret || !providedBase64) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const bytes = new Uint8Array(sig);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const computed = btoa(binary);
  if (computed.length !== providedBase64.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ providedBase64.charCodeAt(i);
  }
  return diff === 0;
}

export const POST: APIRoute = async ({ request }) => {
  const secret = await getBrandzySecret("SHOPIFY_WEBHOOK_SECRET");
  if (!secret) {
    return jsonResponse(
      { error: "SHOPIFY_WEBHOOK_SECRET is not configured in Wix Secrets Manager." },
      503
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-shopify-hmac-sha256") || "";
  const valid = await verifyShopifyHmac(rawBody, secret, signature);
  if (!valid) {
    return jsonResponse({ error: "Invalid webhook signature" }, 401);
  }

  return jsonResponse({ received: true, provider: "shopify", status: "verified" });
};
