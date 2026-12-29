import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import {
  AuthzError,
  assertTenantRecord,
  checkIdempotency,
  requireRole,
  resolveTenantContext,
  saveIdempotency,
} from "../../lib/authz";

const CreateCampaignSchema = z.object({
  title: z.string().trim().min(3).max(140),
  channel: z.enum(["Instagram", "Meta Ads", "Google Search", "Email Lifecycle", "WhatsApp", "Content SEO"]),
  objective: z.string().trim().min(5).max(300),
  budgetInr: z.number().min(0).max(50_000_000).default(25000),
  briefSummary: z.string().trim().max(1000).optional().default(""),
});

const PatchCampaignSchema = z.object({
  id: z.string().min(1),
  action: z.enum(["approve", "reject", "edit"]).default("approve"),
  title: z.string().trim().min(3).max(140).optional(),
  objective: z.string().trim().min(5).max(300).optional(),
  budgetInr: z.number().min(0).max(50_000_000).optional(),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyCampaigns")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
      orgId: ctx.orgId,
      role: ctx.role,
      campaigns: (res.items || []).map((c: any) => ({
        id: c._id,
        title: c.title,
        channel: c.channel,
        objective: c.objective,
        status: c.status,
        approvalStatus: c.approvalStatus,
        budgetMinor: c.budgetMinor ?? 0,
        currency: c.currency || "INR",
        planVersion: c.planVersion ?? 1,
        briefSummary: c.briefSummary || "",
        createdDate: c._createdDate || null,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to fetch campaigns" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const idem = await checkIdempotency(ctx.orgId, "POST:/api/campaigns", request.headers.get("idempotency-key"));
    if (idem.hit) return jsonResponse(idem.body, idem.statusCode);

    const raw = await request.json().catch(() => null);
    const parsed = CreateCampaignSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const created: any = await elevatedData.insert("BrandzyCampaigns", {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      title: parsed.data.title,
      channel: parsed.data.channel,
      objective: parsed.data.objective,
      status: "planned",
      approvalStatus: "pending_review",
      budgetMinor: Math.round(parsed.data.budgetInr * 100),
      currency: "INR",
      planVersion: 1,
      briefSummary: parsed.data.briefSummary,
      isTemplate: false,
    });

    const responseBody = {
      campaign: {
        id: created._id,
        title: created.title,
        channel: created.channel,
        objective: created.objective,
        status: created.status,
        approvalStatus: created.approvalStatus,
        budgetMinor: created.budgetMinor,
        currency: created.currency,
        planVersion: created.planVersion,
        briefSummary: created.briefSummary,
      },
    };
    await saveIdempotency(ctx.orgId, "POST:/api/campaigns", idem.scopedKey, 201, responseBody);
    return jsonResponse(responseBody, 201);
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to create campaign" }, 500);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const raw = await request.json().catch(() => null);
    const parsed = PatchCampaignSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const fetched: any = await elevatedData.get("BrandzyCampaigns", parsed.data.id);
    const existing = assertTenantRecord(fetched, ctx, "Campaign");

    if (parsed.data.action === "approve" || parsed.data.action === "reject") {
      // Owner/admin gate for approval transitions
      requireRole(ctx, ["owner", "admin"]);
      const approvalStatus = parsed.data.action === "approve" ? "approved" : "rejected";
      const updated: any = await elevatedData.update("BrandzyCampaigns", {
        ...existing,
        approvalStatus,
        status: approvalStatus === "approved" ? "approved_ready" : "planned",
        planVersion: Number(existing.planVersion || 1) + 1,
      });
      return jsonResponse({
        campaign: {
          id: updated._id,
          title: updated.title,
          status: updated.status,
          approvalStatus: updated.approvalStatus,
          planVersion: updated.planVersion,
        },
      });
    }

    // Editing a campaign invalidates previous owner approval (original Brandzy invariant!)
    requireRole(ctx, ["owner", "admin", "editor"]);
    const updated: any = await elevatedData.update("BrandzyCampaigns", {
      ...existing,
      title: parsed.data.title ?? existing.title,
      objective: parsed.data.objective ?? existing.objective,
      budgetMinor: parsed.data.budgetInr !== undefined ? Math.round(parsed.data.budgetInr * 100) : existing.budgetMinor,
      approvalStatus: "pending_review",
      status: "draft",
      planVersion: Number(existing.planVersion || 1) + 1,
    });
    return jsonResponse({
      campaign: {
        id: updated._id,
        title: updated.title,
        objective: updated.objective,
        status: updated.status,
        approvalStatus: updated.approvalStatus,
        planVersion: updated.planVersion,
      },
      note: "Campaign edits invalidate prior owner approval and return plan to pending_review.",
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to update campaign" }, 500);
  }
};
