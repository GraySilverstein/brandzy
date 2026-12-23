import type { APIRoute } from "astro";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, resolveTenantContext } from "../../lib/authz";
import { getAiProviderStatus } from "../../lib/ai-orchestrator";

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const [providers, usageRes, ledgerRes] = await Promise.all([
      getAiProviderStatus(),
      elevatedData.query("BrandzyAiUsage").eq("orgId", ctx.orgId).descending("_createdDate").limit(25).find(),
      elevatedData.query("BrandzyCreditLedger").eq("orgId", ctx.orgId).limit(50).find(),
    ]);

    const creditBalance = (ledgerRes.items || []).reduce(
      (sum: number, e: any) => sum + Number(e.delta || 0),
      0
    );

    return jsonResponse({
      orgId: ctx.orgId,
      providers,
      creditBalance,
      usage: (usageRes.items || []).map((u: any) => ({
        id: u._id,
        provider: u.provider,
        model: u.model,
        task: u.task,
        promptTokens: u.promptTokens ?? 0,
        completionTokens: u.completionTokens ?? 0,
        durationMs: u.durationMs ?? 0,
        outcome: u.outcome,
        estimatedCostUsd: u.estimatedCostUsd ?? 0,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load AI status" }, 500);
  }
};
