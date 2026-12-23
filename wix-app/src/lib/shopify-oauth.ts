import { computeHmacSha256Hex, timingSafeEqualStr } from "./wix-server";

export const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;
export const APPROVED_SHOPIFY_SCOPES = ["read_products", "read_orders", "read_inventory"] as const;
export const SHOPIFY_STATE_TTL_MS = 10 * 60 * 1000;

export function buildShopifyAuthUrl(params: {
  shop: string;
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const normShop = params.shop.trim().toLowerCase();
  if (!SHOP_DOMAIN_RE.test(normShop)) {
    throw new Error("Invalid Shopify store domain (must end with .myshopify.com).");
  }
  const u = new URL(`https://${normShop}/admin/oauth/authorize`);
  u.searchParams.set("client_id", params.clientId);
  u.searchParams.set("scope", APPROVED_SHOPIFY_SCOPES.join(","));
  u.searchParams.set("redirect_uri", params.redirectUri);
  u.searchParams.set("state", params.state);
  return u.toString();
}

export async function verifyShopifyCallbackHmac(
  searchParams: URLSearchParams,
  clientSecret: string
): Promise<boolean> {
  const provided = searchParams.get("hmac") || "";
  if (!provided || !clientSecret) return false;
  const pairs: string[] = [];
  searchParams.forEach((value, key) => {
    if (key === "hmac" || key === "signature") return;
    pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const message = pairs.join("&");
  const computed = await computeHmacSha256Hex(message, clientSecret);
  return timingSafeEqualStr(computed, provided.toLowerCase());
}

/** Generate cryptographically random 256-bit hex OAuth state token. */
export function generateOAuthState(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Verifies required scopes were granted during Shopify token exchange.
 */
export function hasRequiredShopifyScopes(grantedScopeStr: string): boolean {
  const granted = new Set(
    (grantedScopeStr || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  return APPROVED_SHOPIFY_SCOPES.every((s) => granted.has(s));
}
