import type { APIRoute } from "astro";
import { elevatedData, getBrandzySecret, getCurrentMemberSafe, jsonResponse } from "../../../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../../../lib/authz";
import {
  SHOPIFY_STATE_TTL_MS,
  SHOP_DOMAIN_RE,
  buildShopifyAuthUrl,
  generateOAuthState,
} from "../../../../lib/shopify-oauth";

export const GET: APIRoute = async ({ request, url }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const shop = (url.searchParams.get("shop") || "").trim().toLowerCase();
    if (!SHOP_DOMAIN_RE.test(shop)) {
      return jsonResponse({ error: "Provide a valid *.myshopify.com domain." }, 400);
    }

    const clientId = await getBrandzySecret("SHOPIFY_API_KEY");
    const clientSecret = await getBrandzySecret("SHOPIFY_API_SECRET");
    if (!clientId || !clientSecret) {
      return jsonResponse(
        {
          error: "Shopify OAuth is not configured (SHOPIFY_API_KEY / SHOPIFY_API_SECRET unset in Wix Secrets Manager).",
          code: "SHOPIFY_OAUTH_NOT_CONFIGURED",
        },
        503
      );
    }

    const state = generateOAuthState();
    const redirectUri = `${url.origin}/api/integrations/shopify/callback`;
    await elevatedData.insert("BrandzyIdempotencyKeys", {
      scopedKey: `shopify_oauth_state:${state}`,
      orgId: ctx.orgId,
      endpoint: "shopify_oauth",
      statusCode: 200,
      responseJson: JSON.stringify({ shop, memberId: ctx.memberId, orgId: ctx.orgId }),
      expiresAt: new Date(Date.now() + SHOPIFY_STATE_TTL_MS),
    });

    const authorizeUrl = buildShopifyAuthUrl({ shop, clientId, redirectUri, state });
    return jsonResponse({ shop, authorizeUrl, expiresInSeconds: SHOPIFY_STATE_TTL_MS / 1000 });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Shopify OAuth init failed" }, 500);
  }
};
