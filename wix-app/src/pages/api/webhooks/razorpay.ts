import type { APIRoute } from "astro";
import { getBrandzySecret, jsonResponse, verifyHmacSha256 } from "../../../lib/wix-server";

export const POST: APIRoute = async ({ request }) => {
  const secret = await getBrandzySecret("RAZORPAY_WEBHOOK_SECRET");
  if (!secret) {
    return jsonResponse(
      { error: "RAZORPAY_WEBHOOK_SECRET is not configured in Wix Secrets Manager." },
      503
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature") || "";
  const valid = await verifyHmacSha256(rawBody, secret, signature);
  if (!valid) {
    return jsonResponse({ error: "Invalid webhook signature" }, 401);
  }

  return jsonResponse({ received: true, provider: "razorpay", status: "verified" });
};
