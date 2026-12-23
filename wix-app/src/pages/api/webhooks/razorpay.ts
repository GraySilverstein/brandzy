import type { APIRoute } from "astro";
import { getBrandzySecret, jsonResponse } from "../../../lib/wix-server";
import { processRazorpayWebhook } from "../../../lib/webhook-processor";

export const POST: APIRoute = async ({ request }) => {
  const secret = await getBrandzySecret("RAZORPAY_WEBHOOK_SECRET");
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature") || "";
  const eventIdHeader = request.headers.get("x-razorpay-event-id") || "";

  const result = await processRazorpayWebhook({
    rawBody,
    signature,
    eventIdHeader,
    secret,
  });

  return jsonResponse(result.body, result.httpStatus);
};
