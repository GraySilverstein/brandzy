import type { APIRoute } from "astro";
import { z } from "zod";
import {
  BRANDZY_FALLBACK_PRICES,
  elevatedData,
  getBrandzySecret,
  getCurrentMemberSafe,
  jsonResponse,
} from "../../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../../lib/authz";
import { createRazorpayOrder } from "../../../lib/razorpay-billing";

const CheckoutSchema = z.object({
  planKey: z.enum(["starter", "premium", "enterprise"]),
  currency: z.enum(["INR", "USD"]).default("INR"),
});

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const raw = await request.json().catch(() => null);
    const parsed = CheckoutSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const plan = BRANDZY_FALLBACK_PRICES[parsed.data.currency][parsed.data.planKey];
    const [keyId, keySecret] = await Promise.all([
      getBrandzySecret("RAZORPAY_KEY_ID"),
      getBrandzySecret("RAZORPAY_KEY_SECRET"),
    ]);

    const receipt = `bz_${ctx.orgId.slice(-8)}_${Date.now().toString(36)}`;
    const rzpRes = await createRazorpayOrder({
      keyId,
      keySecret,
      order: {
        amountMinor: plan.amountMinorUnits,
        currency: parsed.data.currency,
        receipt,
        notes: { orgId: ctx.orgId, planKey: parsed.data.planKey },
      },
    });

    if (!rzpRes.ok) {
      return jsonResponse({ error: rzpRes.error, code: "RAZORPAY_UNCONFIGURED" }, rzpRes.httpStatus);
    }

    const stored: any = await elevatedData.insert("BrandzyBillingOrders", {
      orgId: ctx.orgId,
      orderKey: receipt,
      provider: "razorpay",
      gatewayOrderId: rzpRes.order.id,
      gatewayPaymentId: "",
      planKey: parsed.data.planKey,
      amountMinor: rzpRes.order.amount,
      refundedMinor: 0,
      currency: rzpRes.order.currency,
      status: "pending",
      receiptJson: JSON.stringify({ receipt, initiatedBy: ctx.memberId }),
    });

    return jsonResponse(
      {
        orderId: rzpRes.order.id,
        localOrderId: stored._id,
        amountMinor: rzpRes.order.amount,
        currency: rzpRes.order.currency,
        keyId, // public Razorpay key ID only — keySecret NEVER leaves server
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Checkout initiation failed" }, 500);
  }
};
