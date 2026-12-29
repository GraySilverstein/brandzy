/**
 * Meta (Facebook / Instagram) Graph API Publishing Adapter.
 *
 * SECURITY & HONESTY RULES:
 * - Never simulates or fakes a published post.
 * - Refuses to publish any campaign without explicit owner `approvalStatus === "approved"`.
 * - Fails closed (503) when META_APP_ID / META_APP_SECRET / page token are not configured.
 */

export const META_GRAPH_VERSION = "v21.0";
export const META_REQUIRED_SCOPES = [
  "pages_show_list",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
] as const;

export function buildMetaOAuthUrl(params: {
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const u = new URL(`https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`);
  u.searchParams.set("client_id", params.appId);
  u.searchParams.set("redirect_uri", params.redirectUri);
  u.searchParams.set("state", params.state);
  u.searchParams.set("scope", META_REQUIRED_SCOPES.join(","));
  u.searchParams.set("response_type", "code");
  return u.toString();
}

export interface PublishValidationResult {
  eligible: boolean;
  blockers: string[];
}

export function validatePublishEligibility(params: {
  approvalStatus: string;
  caption: string;
  platform: "instagram" | "facebook";
  mediaUrl?: string;
  hasAccessToken: boolean;
}): PublishValidationResult {
  const blockers: string[] = [];
  if (params.approvalStatus !== "approved") {
    blockers.push("Campaign lacks explicit owner approval (approvalStatus must be 'approved').");
  }
  if (!params.caption.trim()) {
    blockers.push("Caption / post copy cannot be empty.");
  }
  if (params.platform === "instagram" && (!params.mediaUrl || !params.mediaUrl.startsWith("https://"))) {
    blockers.push("Instagram publishing requires an HTTPS image or video URL.");
  }
  if (!params.hasAccessToken) {
    blockers.push("Meta page/Instagram access token is not configured in Wix Secrets Manager.");
  }
  return { eligible: blockers.length === 0, blockers };
}
