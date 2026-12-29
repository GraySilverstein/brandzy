import type { APIRoute } from "astro";
import { z } from "zod";
import { files } from "@wix/media";
import { auth } from "@wix/essentials";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../../lib/authz";

const ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "video/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/webm",
  "text/csv",
  "application/pdf",
] as const;

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB direct upload URL limit per Wix Media docs

const UploadUrlSchema = z.object({
  fileName: z.string().trim().min(1).max(180).regex(/^[a-zA-Z0-9._-]+$/, "Filename may only contain letters, digits, ., _, -"),
  mimeType: z.enum(ALLOWED_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_BYTES),
  isPrivate: z.boolean().optional().default(false),
  campaignId: z.string().max(120).optional().default(""),
  title: z.string().trim().max(160).optional(),
});

/**
 * Generates an elevated Wix Media Manager upload URL for an authenticated Brandzy member.
 * Replaces legacy multer upload middleware without storing binaries inside CMS items.
 */
export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const raw = await request.json().catch(() => null);
    const parsed = UploadUrlSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Invalid upload request", details: parsed.error.flatten() }, 400);
    }

    const elevatedGenerate = auth.elevate(files.generateFileUploadUrl);
    const generated = await elevatedGenerate(parsed.data.mimeType, {
      fileName: parsed.data.fileName,
      private: parsed.data.isPrivate,
      filePath: `/brandzy/${ctx.orgId}`,
      labels: ["brandzy", ctx.orgId],
      externalInfo: { origin: "brandzy-headless", externalIds: [ctx.orgId, ctx.memberId] },
    });

    const asset: any = await elevatedData.insert("BrandzyCreativeAssets", {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      campaignId: parsed.data.campaignId,
      title: parsed.data.title || parsed.data.fileName,
      assetType: parsed.data.mimeType.startsWith("image/")
        ? "image"
        : parsed.data.mimeType.startsWith("video/")
          ? "video"
          : parsed.data.mimeType.startsWith("audio/")
            ? "audio"
            : "document",
      mimeType: parsed.data.mimeType,
      sizeBytes: parsed.data.sizeBytes,
      mediaUrl: "",
      mediaFileId: "",
      isPrivate: parsed.data.isPrivate,
      copyText: "",
      provider: "wix-media-manager",
      approvalStatus: "pending_review",
      version: 1,
    });

    return jsonResponse(
      {
        uploadUrl: generated.uploadUrl,
        assetId: asset._id,
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        maxBytes: MAX_BYTES,
        note: "PUT raw file bytes directly to uploadUrl with matching Content-Type header, then PATCH /api/creative with the returned media URL.",
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to generate Wix Media upload URL" }, 500);
  }
};
