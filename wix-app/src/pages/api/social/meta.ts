import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getBrandzySecret, getCurrentMemberSafe, jsonResponse } from "../../../lib/wix-server";
import { AuthzError, assertTenantRecord, requireRole, resolveTenantContext } from "../../../lib/authz";
import { buildMetaOAuthUrl, validatePublishEligibility } from "../../../lib/meta-publishing";
import { generateOAuthState } from "../../../lib/shopify-oauth";

const CheckPublishSchema = z.object({
  campaignId: z.string().min(1),
  platform: z.enum(["instagram", "facebook"]),
  caption: z.string().trim().max(2200),
  mediaUrl: z.string().max(500).optional().default(""),
});

export const GET: APIRoute = async ({ request, url }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const appId = await getBrandzySecret("META_APP_ID");
    if (!appId) {
      return jsonResponse(
        {
          configured: false,
          error: "Meta publishing OAuth is not configured (META_APP_ID / META_APP_SECRET unset in Wix Secrets Manager).",
        },
        503
      );
    }

    const state = generateOAuthState();
    const authorizeUrl = buildMetaOAuthUrl({
      appId,
      redirectUri: `${url.origin}/api/social/meta/callback`,
      state,
    });
    return jsonResponse({ configured: true, authorizeUrl });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Meta OAuth init failed" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const raw = await request.json().catch(() => null);
    const parsed = CheckPublishSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const fetched: any = await elevatedData.get("BrandzyCampaigns", parsed.data.campaignId);
    const campaign = assertTenantRecord(fetched, ctx, "Campaign");
    const accessToken = await getBrandzySecret("META_PAGE_ACCESS_TOKEN");

    const check = validatePublishEligibility({
      approvalStatus: String(campaign.approvalStatus || ""),
      caption: parsed.data.caption,
      platform: parsed.data.platform,
      mediaUrl: parsed.data.mediaUrl,
      hasAccessToken: Boolean(accessToken),
    });

    if (!check.eligible) {
      const code = campaign.approvalStatus !== "approved" ? 403 : !accessToken ? 503 : 400;
      return jsonResponse({ eligible: false, blockers: check.blockers, simulated: false }, code);
    }

    return jsonResponse(
      {
        eligible: true,
        status: "ready_for_meta_graph_publish",
        platform: parsed.data.platform,
        simulated: false,
        note: "Publishing requires Meta App Review permissions (`instagram_content_publish` / `pages_manage_posts`).",
      },
      202
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Publish check failed" }, 500);
  }
};
