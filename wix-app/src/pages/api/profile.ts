import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, isSafeHttpsUrl, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";

const ProfileSchema = z.object({
  brandName: z.string().trim().min(2).max(140),
  websiteUrl: z.string().trim().max(260).refine(isSafeHttpsUrl, "Website URL must use HTTPS").optional().default(""),
  industry: z.string().trim().min(2).max(80).default("D2C E-commerce"),
  positioning: z.string().trim().max(800).optional().default(""),
  targetAudience: z.string().trim().max(600).optional().default(""),
  facts: z.record(z.string(), z.unknown()).optional(),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyBusinessProfiles")
      .eq("orgId", ctx.orgId)
      .limit(1)
      .find();
    const row: any = res.items?.[0];
    if (!row) {
      return jsonResponse({ orgId: ctx.orgId, profile: null });
    }
    let facts: Record<string, unknown> = {};
    try {
      facts = JSON.parse(row.factsJson || "{}");
    } catch {
      facts = {};
    }
    return jsonResponse({
      orgId: ctx.orgId,
      profile: {
        id: row._id,
        brandName: row.brandName,
        websiteUrl: row.websiteUrl || "",
        industry: row.industry || "",
        positioning: row.positioning || "",
        targetAudience: row.targetAudience || "",
        facts,
      },
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load business profile" }, 500);
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);
    const raw = await request.json().catch(() => null);
    const parsed = ProfileSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const res = await elevatedData
      .query("BrandzyBusinessProfiles")
      .eq("orgId", ctx.orgId)
      .limit(1)
      .find();
    const existing: any = res.items?.[0];
    const data = {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      brandName: parsed.data.brandName,
      websiteUrl: parsed.data.websiteUrl,
      industry: parsed.data.industry,
      positioning: parsed.data.positioning,
      targetAudience: parsed.data.targetAudience,
      factsJson: JSON.stringify(parsed.data.facts || {}),
    };

    const saved: any = existing
      ? await elevatedData.update("BrandzyBusinessProfiles", { ...existing, ...data })
      : await elevatedData.insert("BrandzyBusinessProfiles", data);

    return jsonResponse({
      orgId: ctx.orgId,
      profile: {
        id: saved._id,
        ...parsed.data,
      },
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to save business profile" }, 500);
  }
};
