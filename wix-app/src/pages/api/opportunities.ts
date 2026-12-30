import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, assertTenantRecord, requireRole, resolveTenantContext } from "../../lib/authz";

const CreateOppSchema = z.object({
  title: z.string().trim().min(3).max(160),
  category: z.enum(["execution", "pricing", "retention", "compliance", "catalog"]).default("execution"),
  priorityScore: z.number().min(0).max(100).default(70),
  confidence: z.number().min(0).max(1).default(0.8),
  rationale: z.string().trim().min(5).max(800),
});

const PatchOppSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["open", "accepted", "dismissed", "completed"]),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyOpportunities")
      .eq("orgId", ctx.orgId)
      .descending("priorityScore")
      .limit(50)
      .find();

    return jsonResponse({
      opportunities: (res.items || []).map((o: any) => ({
        id: o._id,
        title: o.title,
        category: o.category,
        priorityScore: o.priorityScore ?? 0,
        confidence: o.confidence ?? 0,
        status: o.status || "open",
        rationale: o.rationale || "",
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load opportunities" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);
    const raw = await request.json().catch(() => null);
    const parsed = CreateOppSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const created: any = await elevatedData.insert("BrandzyOpportunities", {
      orgId: ctx.orgId,
      ...parsed.data,
      status: "open",
      actionPlanJson: "[]",
    });
    return jsonResponse({ opportunity: { id: created._id, ...parsed.data, status: "open" } }, 201);
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to create opportunity" }, 500);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);
    const raw = await request.json().catch(() => null);
    const parsed = PatchOppSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const fetched: any = await elevatedData.get("BrandzyOpportunities", parsed.data.id);
    const existing = assertTenantRecord(fetched, ctx, "Opportunity");
    const updated: any = await elevatedData.update("BrandzyOpportunities", {
      ...existing,
      status: parsed.data.status,
    });
    return jsonResponse({ opportunity: { id: updated._id, status: updated.status } });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to update opportunity" }, 500);
  }
};
