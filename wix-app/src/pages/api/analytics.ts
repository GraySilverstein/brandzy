import type { APIRoute } from "astro";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, resolveTenantContext } from "../../lib/authz";

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const [obsRes, campRes, orderRes, aiRes] = await Promise.all([
      elevatedData.query("BrandzyAnalyticsObservations").eq("orgId", ctx.orgId).limit(50).find(),
      elevatedData.query("BrandzyCampaigns").eq("orgId", ctx.orgId).limit(50).find(),
      elevatedData.query("BrandzyOrders").eq("orgId", ctx.orgId).limit(50).find(),
      elevatedData.query("BrandzyAiUsage").eq("orgId", ctx.orgId).limit(50).find(),
    ]);

    const campaigns = campRes.items || [];
    const orders = orderRes.items || [];
    const aiLogs = aiRes.items || [];

    const totalRevenueMinor = orders.reduce((acc: number, o: any) => acc + Number(o.totalMinor || 0), 0);
    const totalBudgetMinor = campaigns.reduce((acc: number, c: any) => acc + Number(c.budgetMinor || 0), 0);
    const totalAiTokens = aiLogs.reduce(
      (acc: number, l: any) => acc + Number(l.promptTokens || 0) + Number(l.completionTokens || 0),
      0
    );

    return jsonResponse({
      orgId: ctx.orgId,
      summary: {
        ordersCount: orders.length,
        totalRevenueMinor,
        campaignsCount: campaigns.length,
        approvedCampaignsCount: campaigns.filter((c: any) => c.approvalStatus === "approved").length,
        plannedBudgetMinor: totalBudgetMinor,
        aiCallsCount: aiLogs.length,
        totalAiTokens,
        observationsCount: obsRes.items?.length || 0,
      },
      observations: (obsRes.items || []).map((o: any) => ({
        id: o._id,
        metricKey: o.metricKey,
        channel: o.channel,
        periodLabel: o.periodLabel,
        value: o.value,
        unit: o.unit,
        source: o.source,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to compute analytics" }, 500);
  }
};
