import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";
import { callGemini } from "../../lib/ai-orchestrator";

const StrategySchema = z.object({
  objective: z.string().trim().min(5).max(400),
  horizonDays: z.number().int().min(7).max(365).default(90),
  useAi: z.boolean().optional().default(true),
});

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const raw = await request.json().catch(() => null);
    const parsed = StrategySchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const [profRes, discRes, prodRes, oppRes] = await Promise.all([
      elevatedData.query("BrandzyBusinessProfiles").eq("orgId", ctx.orgId).limit(1).find(),
      elevatedData.query("BrandzyDiscoveryReports").eq("orgId", ctx.orgId).descending("_createdDate").limit(1).find(),
      elevatedData.query("BrandzyProducts").eq("orgId", ctx.orgId).limit(10).find(),
      elevatedData.query("BrandzyOpportunities").eq("orgId", ctx.orgId).limit(10).find(),
    ]);

    const profile: any = profRes.items?.[0] || null;
    const latestDiscovery: any = discRes.items?.[0] || null;
    const context = {
      brandName: profile?.brandName || ctx.orgName,
      industry: profile?.industry || "E-commerce",
      positioning: profile?.positioning || "",
      readinessScore: latestDiscovery?.readinessScore ?? null,
      productsCount: prodRes.items?.length || 0,
      openOpportunities: (oppRes.items || []).filter((o: any) => o.status === "open").length,
      objective: parsed.data.objective,
      horizonDays: parsed.data.horizonDays,
    };

    let aiNarrative: string | null = null;
    let aiStatus: string = "skipped";
    if (parsed.data.useAi) {
      const aiRes = await callGemini({
        orgId: ctx.orgId,
        actorMemberId: ctx.memberId,
        task: "marketing_strategy",
        systemInstruction: "Generate a concise, evidence-grounded marketing strategy plan. Do not invent sales metrics.",
        prompt: `Context: ${JSON.stringify(context)}\nReturn 3 strategic pillars, channel mix, and owner approval checklist.`,
      });
      if (aiRes.ok) {
        aiNarrative = aiRes.text;
        aiStatus = "live_gemini";
      } else {
        aiStatus = aiRes.errorCode || "provider_unconfigured";
      }
    }

    const recommendations = [
      `Anchor ${parsed.data.horizonDays}-day execution on objective: "${parsed.data.objective}".`,
      context.productsCount === 0
        ? "Sync Shopify or add products in Catalog before allocating paid acquisition spend."
        : `Prioritize top ${Math.min(3, context.productsCount)} catalog SKUs with verified stock and margin.`,
      "Gate every campaign launch behind owner approval + ASCI/DPDP governance evidence.",
    ];

    const created: any = await elevatedData.insert("BrandzyGrowthBriefs", {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      title: `${parsed.data.horizonDays}-Day Strategy — ${context.brandName}`,
      periodLabel: `${parsed.data.horizonDays}d plan`,
      summary: aiNarrative || `Deterministic strategy scaffold (${aiStatus}) grounded in ${context.productsCount} product(s) and readiness score ${context.readinessScore ?? "N/A"}.`,
      recommendationsJson: JSON.stringify(recommendations),
      evidenceCount: (profile ? 1 : 0) + (latestDiscovery ? 1 : 0) + context.productsCount + context.openOpportunities,
      status: aiNarrative ? "ai_enriched" : "deterministic_draft",
    });

    return jsonResponse({
      strategy: {
        id: created._id,
        title: created.title,
        aiStatus,
        summary: created.summary,
        recommendations,
        contextUsed: context,
      },
    }, 201);
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Strategy generation failed" }, 500);
  }
};
