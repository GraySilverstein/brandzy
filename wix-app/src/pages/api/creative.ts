import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, isSafeHttpsUrl, jsonResponse } from "../../lib/wix-server";
import { AuthzError, assertTenantRecord, requireRole, resolveTenantContext } from "../../lib/authz";
import { callOpenRouter } from "../../lib/ai-orchestrator";

const CreateAssetSchema = z.object({
  title: z.string().trim().min(2).max(160),
  assetType: z.enum(["copy", "image", "video", "audio", "document"]).default("copy"),
  campaignId: z.string().max(120).optional().default(""),
  mediaUrl: z.string().max(500).refine(isSafeHttpsUrl, "mediaUrl must be HTTPS").optional().default(""),
  copyText: z.string().max(4000).optional().default(""),
  generateWithOpenRouter: z.boolean().optional().default(false),
  briefPrompt: z.string().max(1000).optional().default(""),
});

const PatchAssetSchema = z.object({
  id: z.string().min(1),
  mediaUrl: z.string().max(500).refine(isSafeHttpsUrl, "mediaUrl must be HTTPS").optional(),
  mediaFileId: z.string().max(200).optional(),
  approvalStatus: z.enum(["pending_review", "approved", "rejected"]).optional(),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyCreativeAssets")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
      assets: (res.items || []).map((a: any) => ({
        id: a._id,
        title: a.title,
        assetType: a.assetType,
        campaignId: a.campaignId || "",
        mimeType: a.mimeType || "",
        sizeBytes: a.sizeBytes ?? 0,
        mediaUrl: a.mediaUrl || "",
        copyText: a.copyText || "",
        provider: a.provider || "",
        isPrivate: Boolean(a.isPrivate),
        approvalStatus: a.approvalStatus || "pending_review",
        version: a.version ?? 1,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load creative assets" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const raw = await request.json().catch(() => null);
    const parsed = CreateAssetSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    let copyText = parsed.data.copyText;
    let provider = parsed.data.assetType === "copy" ? "manual" : "external-https";
    let aiNotice: string | null = null;

    if (parsed.data.generateWithOpenRouter && parsed.data.briefPrompt) {
      const aiRes = await callOpenRouter({
        orgId: ctx.orgId,
        actorMemberId: ctx.memberId,
        task: "creative_copy",
        providerLabel: "openrouter",
        prompt: `Write concise, ASCI-compliant e-commerce ad copy for: ${parsed.data.briefPrompt}`,
      });
      if (aiRes.ok) {
        copyText = aiRes.text;
        provider = aiRes.provider;
      } else {
        return jsonResponse(
          { error: aiRes.errorMessage || "Creative provider unavailable", code: aiRes.errorCode },
          503
        );
      }
    }

    const created: any = await elevatedData.insert("BrandzyCreativeAssets", {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      campaignId: parsed.data.campaignId,
      title: parsed.data.title,
      assetType: parsed.data.assetType,
      mimeType: parsed.data.assetType === "copy" ? "text/plain" : "",
      sizeBytes: copyText.length,
      mediaUrl: parsed.data.mediaUrl,
      mediaFileId: "",
      isPrivate: false,
      copyText,
      provider,
      approvalStatus: "pending_review",
      version: 1,
    });

    return jsonResponse(
      {
        asset: {
          id: created._id,
          title: created.title,
          assetType: created.assetType,
          mediaUrl: created.mediaUrl,
          copyText: created.copyText,
          provider: created.provider,
          approvalStatus: created.approvalStatus,
        },
        aiNotice,
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to create creative asset" }, 500);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const raw = await request.json().catch(() => null);
    const parsed = PatchAssetSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }
    const fetched: any = await elevatedData.get("BrandzyCreativeAssets", parsed.data.id);
    const existing = assertTenantRecord(fetched, ctx, "Creative asset");
    if (parsed.data.approvalStatus) requireRole(ctx, ["owner", "admin"]);

    const updated: any = await elevatedData.update("BrandzyCreativeAssets", {
      ...existing,
      mediaUrl: parsed.data.mediaUrl ?? existing.mediaUrl,
      mediaFileId: parsed.data.mediaFileId ?? existing.mediaFileId,
      approvalStatus: parsed.data.approvalStatus ?? existing.approvalStatus,
      version: Number(existing.version || 1) + 1,
    });
    return jsonResponse({
      asset: {
        id: updated._id,
        title: updated.title,
        mediaUrl: updated.mediaUrl,
        approvalStatus: updated.approvalStatus,
        version: updated.version,
      },
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to update creative asset" }, 500);
  }
};
