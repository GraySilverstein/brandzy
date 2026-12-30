import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getBrandzySecret, getCurrentMemberSafe, jsonResponse } from "../../../lib/wix-server";
import { AuthzError, assertTenantRecord, requireRole, resolveTenantContext } from "../../../lib/authz";
import { verifyRazorpayCheckoutSignature } from "../../../lib/razorpay-billing";

const VerifySchema = z.object({
  localOrderId: z.string().min(1),
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
});

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const raw = await request.json().catch(() => null);
    const parsed = VerifySchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const keySecret = await getBrandzySecret("RAZORPAY_KEY_SECRET");
    if (!keySecret) {
      return jsonResponse({ error: "RAZORPAY_KEY_SECRET is not configured." }, 503);
    }

    const fetched: any = await elevatedData.get("BrandzyBillingOrders", parsed.data.localOrderId);
    const order = assertTenantRecord(fetched, ctx, "Billing order");

    if (order.gatewayOrderId !== parsed.data.razorpayOrderId) {
      return jsonResponse({ error: "Order ID mismatch." }, 400);
    }

    const valid = await verifyRazorpayCheckoutSignature({
      orderId: parsed.data.razorpayOrderId,
      paymentId: parsed.data.razorpayPaymentId,
      signature: parsed.data.razorpaySignature,
      keySecret,
    });
    if (!valid) {
      return jsonResponse({ error: "Invalid Razorpay payment signature." }, 401);
    }

    if (order.status === "completed") {
      return jsonResponse({ status: "already_verified", orderId: order._id });
    }

    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await elevatedData.update("BrandzyBillingOrders", {
      ...order,
      status: "completed",
      gatewayPaymentId: parsed.data.razorpayPaymentId,
      periodEnd,
    });

    return jsonResponse({
      status: "verified",
      orderId: order._id,
      planKey: order.planKey,
      periodEnd: periodEnd.toISOString(),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Payment verification failed" }, 500);
  }
};
