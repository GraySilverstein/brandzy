import type { APIRoute } from "astro";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyGrowthBriefs")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(15)
      .find();

    return jsonResponse({
      orgId: ctx.orgId,
      briefs: (res.items || []).map((b: any) => ({
        id: b._id,
        title: b.title,
        periodLabel: b.periodLabel,
        summary: b.summary,
        recommendations: (() => {
          try {
            return JSON.parse(b.recommendationsJson || "[]");
          } catch {
            return [];
          }
        })(),
        evidenceCount: b.evidenceCount ?? 0,
        status: b.status,
        createdDate: b._createdDate || null,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load growth briefs" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const [campaignsRes, discoveryRes, govRes] = await Promise.all([
      elevatedData.query("BrandzyCampaigns").eq("orgId", ctx.orgId).limit(50).find(),
      elevatedData.query("BrandzyDiscoveryReports").eq("orgId", ctx.orgId).limit(10).find(),
      elevatedData.query("BrandzyGovernanceRecords").eq("orgId", ctx.orgId).limit(20).find(),
    ]);

    const campaigns = campaignsRes.items || [];
    const reports = discoveryRes.items || [];
    const gov = govRes.items || [];
    const pendingApprovals = campaigns.filter((c: any) => c.approvalStatus !== "approved").length;
    const latestScore = reports[0]?.readinessScore ?? null;
    const evidenceCount = campaigns.length + reports.length + gov.length;

    const recommendations: string[] = [];
    if (reports.length === 0) {
      recommendations.push("Run a Business Discovery assessment to establish your readiness baseline.");
    } else if (latestScore !== null && Number(latestScore) < 75) {
      recommendations.push(`Raise readiness score from ${latestScore}/100 by completing retention & disclosure items.`);
    }
    if (pendingApprovals > 0) {
      recommendations.push(`Review ${pendingApprovals} campaign plan(s) waiting for owner approval before scheduling.`);
    }
    if (gov.length === 0) {
      recommendations.push("Log an India-first DPDP/ASCI Governance record before launching public paid ads.");
    }
    if (recommendations.length === 0) {
      recommendations.push("All active campaigns and governance baselines are aligned for execution.");
    }

    const periodLabel = new Date().toLocaleDateString("en-IN", { month: "short", year: "numeric" });
    const summary = `Assembled deterministically from ${campaigns.length} campaign(s), ${reports.length} discovery report(s), and ${gov.length} governance record(s).`;

    const created: any = await elevatedData.insert("BrandzyGrowthBriefs", {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      title: `Growth Brief — ${periodLabel}`,
      periodLabel,
      summary,
      recommendationsJson: JSON.stringify(recommendations),
      evidenceCount,
      status: "ready",
    });

    return jsonResponse(
      {
        brief: {
          id: created._id,
          title: created.title,
          periodLabel,
          summary,
          recommendations,
          evidenceCount,
          status: "ready",
        },
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to generate growth brief" }, 500);
  }
};
