import type { APIRoute } from "astro";
import { z } from "zod";
import {
  elevatedData,
  getCurrentMemberSafe,
  getOrgIdForMember,
  jsonResponse,
} from "../../lib/wix-server";

const CreateCampaignSchema = z.object({
  title: z.string().trim().min(3).max(140),
  channel: z.enum(["Instagram", "Meta Ads", "Google Search", "Email Lifecycle", "WhatsApp", "Content SEO"]),
  objective: z.string().trim().min(5).max(300),
  budgetInr: z.number().min(0).max(50_000_000).default(25000),
  briefSummary: z.string().trim().max(1000).optional().default(""),
});

const PatchCampaignSchema = z.object({
  id: z.string().min(1),
  approvalStatus: z.enum(["draft", "pending_review", "approved", "rejected"]),
});

export const GET: APIRoute = async () => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const res = await elevatedData
      .query("BrandzyCampaigns")
      .eq("orgId", orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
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
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to fetch campaigns" },
      500
    );
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = CreateCampaignSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const created = await elevatedData.insert("BrandzyCampaigns", {
      orgId,
      ownerMemberId: member.id,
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

    return jsonResponse(
      {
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
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to create campaign" },
      500
    );
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = PatchCampaignSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  try {
    const existing: any = await elevatedData.get("BrandzyCampaigns", parsed.data.id);
    if (!existing || existing.orgId !== getOrgIdForMember(member)) {
      return jsonResponse({ error: "Campaign not found" }, 404);
    }

    const updated = await elevatedData.update("BrandzyCampaigns", {
      ...existing,
      approvalStatus: parsed.data.approvalStatus,
      status: parsed.data.approvalStatus === "approved" ? "approved_ready" : existing.status,
      planVersion: (existing.planVersion || 1) + 1,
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
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to update campaign approval" },
      500
    );
  }
};
