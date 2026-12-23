import type { APIRoute } from "astro";
import { orders } from "@wix/pricing-plans";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, resolveTenantContext } from "../../lib/authz";

/**
 * Evaluates authenticated member entitlements against BOTH:
 * 1) Live Wix Pricing Plans V3 active member orders
 * 2) Verified Razorpay/billing records in `BrandzyBillingOrders`
 */
export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));

    let activeWixOrders: Array<{ id: string; planName: string; status: string }> = [];
    try {
      const list = await orders.memberListOrders();
      activeWixOrders = (list.orders || [])
        .filter((o: any) => o.status === "ACTIVE")
        .map((o: any) => ({
          id: String(o._id || ""),
          planName: String(o.planName || ""),
          status: String(o.status || ""),
        }));
    } catch {
      activeWixOrders = [];
    }

    const billingRes = await elevatedData
      .query("BrandzyBillingOrders")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(10)
      .find();

    const verifiedPaidOrders = (billingRes.items || []).filter(
      (b: any) => b.status === "completed" && (!b.periodEnd || new Date(b.periodEnd).getTime() > Date.now())
    );

    const hasPaidAccess = activeWixOrders.some((o) => !o.planName.toLowerCase().includes("discovery")) || verifiedPaidOrders.length > 0;

    return jsonResponse({
      orgId: ctx.orgId,
      role: ctx.role,
      planTier: hasPaidAccess ? "paid_active" : "discovery_free",
      hasPaidAccess,
      activeWixOrders,
      billingOrdersCount: billingRes.items?.length || 0,
      note: "Paid plan access is granted only by active Wix Pricing Plans orders or HMAC-verified payment webhooks.",
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to evaluate entitlements" }, 500);
  }
};
