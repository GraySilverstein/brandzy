import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";

const ConnectSchema = z.object({
  provider: z.enum(["shopify", "razorpay", "paddle", "woocommerce", "brevo", "meta", "instagram", "google_ads"]),
  category: z.enum(["commerce", "billing", "email", "social", "analytics"]).default("commerce"),
  storeDomain: z.string().trim().max(200).optional().default(""),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const res = await elevatedData
      .query("BrandzyIntegrations")
      .eq("orgId", ctx.orgId)
      .limit(50)
      .find();

    return jsonResponse({
      integrations: (res.items || []).map((i: any) => ({
        id: i._id,
        provider: i.provider,
        category: i.category,
        status: i.status,
        storeDomain: i.storeDomain || "",
        verificationStatus: i.verificationStatus || "unverified",
        lastSyncAt: i.lastSyncAt || null,
        lastWebhookAt: i.lastWebhookAt || null,
        // Tokens/secrets are NEVER stored in CMS metadata or returned to clients.
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load integrations" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const raw = await request.json().catch(() => null);
    const parsed = ConnectSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const integrationKey = `${ctx.orgId}:${parsed.data.provider}`;
    const existing = await elevatedData
      .query("BrandzyIntegrations")
      .eq("integrationKey", integrationKey)
      .limit(1)
      .find();

    const normDomain = parsed.data.storeDomain.toLowerCase();
    if (existing.items?.[0]) {
      const updated: any = await elevatedData.update("BrandzyIntegrations", {
        ...existing.items[0],
        storeDomain: normDomain || (existing.items[0] as any).storeDomain,
        status: "configured_pending_secret",
      });
      return jsonResponse({ integration: { id: updated._id, provider: updated.provider, status: updated.status, storeDomain: updated.storeDomain } });
    }

    const created: any = await elevatedData.insert("BrandzyIntegrations", {
      orgId: ctx.orgId,
      integrationKey,
      provider: parsed.data.provider,
      category: parsed.data.category,
      status: "configured_pending_secret",
      storeDomain: normDomain,
      verificationStatus: "pending_webhook_or_oauth",
      metadataJson: "{}",
    });

    return jsonResponse(
      {
        integration: {
          id: created._id,
          provider: created.provider,
          category: created.category,
          status: created.status,
          storeDomain: created.storeDomain,
        },
        note: "Store provider secrets strictly in Wix Secrets Manager (never in client requests).",
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to save integration" }, 500);
  }
};
