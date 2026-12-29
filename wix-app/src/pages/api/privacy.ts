import type { APIRoute } from "astro";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";
import { enqueueJob } from "../../lib/jobs-engine";

/**
 * Member/owner-scoped data export (DPDP compliance) and erasure request enqueue.
 * Financial/audit/governance hash records are retained per statutory retention rules.
 */
export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const [campaigns, briefs, reports, conversations, assets, governance, products] = await Promise.all([
      elevatedData.query("BrandzyCampaigns").eq("orgId", ctx.orgId).limit(100).find(),
      elevatedData.query("BrandzyGrowthBriefs").eq("orgId", ctx.orgId).limit(100).find(),
      elevatedData.query("BrandzyDiscoveryReports").eq("orgId", ctx.orgId).limit(100).find(),
      elevatedData.query("BrandzyConversations").eq("orgId", ctx.orgId).limit(50).find(),
      elevatedData.query("BrandzyCreativeAssets").eq("orgId", ctx.orgId).limit(100).find(),
      elevatedData.query("BrandzyGovernanceRecords").eq("orgId", ctx.orgId).limit(100).find(),
      elevatedData.query("BrandzyProducts").eq("orgId", ctx.orgId).limit(100).find(),
    ]);

    return jsonResponse({
      exportedAt: new Date().toISOString(),
      orgId: ctx.orgId,
      memberId: ctx.memberId,
      data: {
        campaigns: campaigns.items || [],
        briefs: briefs.items || [],
        discoveryReports: reports.items || [],
        conversations: conversations.items || [],
        creativeAssets: assets.items || [],
        governanceRecords: governance.items || [],
        products: products.items || [],
      },
      retentionExceptions: ["BrandzyBillingOrders", "BrandzyCreditLedger", "BrandzyGovernanceRecords"],
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Privacy export failed" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const job = await enqueueJob(ctx.orgId, "dpdp_erasure", {
      requestedBy: ctx.memberId,
      requestedAt: new Date().toISOString(),
    });

    return jsonResponse(
      {
        status: "queued_for_review",
        jobId: job._id,
        note: "Operational erasure queued via dpdp_erasure job. Financial & append-only audit hashes are retained per statutory rules.",
      },
      202
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to queue erasure request" }, 500);
  }
};
