import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";

const SettingsSchema = z.object({
  displayCurrency: z.enum(["INR", "USD"]).optional(),
  region: z.enum(["IN", "INTL"]).optional(),
  approvalRequired: z.boolean().optional(),
  name: z.string().trim().min(2).max(120).optional(),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData.query("BrandzyOrganizations").eq("slug", ctx.orgId).limit(1).find();
    const org: any = res.items?.[0];
    let parsedSettings: Record<string, unknown> = { approvalRequired: true, displayCurrency: "INR" };
    if (org?.settingsJson) {
      try {
        parsedSettings = JSON.parse(org.settingsJson);
      } catch {
        // keep default
      }
    }
    return jsonResponse({
      orgId: ctx.orgId,
      name: org?.name || ctx.orgName,
      currency: org?.currency || "INR",
      region: org?.region || "IN",
      settings: parsedSettings,
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load settings" }, 500);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const raw = await request.json().catch(() => null);
    const parsed = SettingsSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);

    const res = await elevatedData.query("BrandzyOrganizations").eq("slug", ctx.orgId).limit(1).find();
    const org: any = res.items?.[0];
    if (!org) return jsonResponse({ error: "Organization record not found" }, 404);

    let prev: Record<string, unknown> = {};
    try {
      prev = JSON.parse(org.settingsJson || "{}");
    } catch {
      prev = {};
    }
    const nextSettings = {
      ...prev,
      ...(parsed.data.displayCurrency ? { displayCurrency: parsed.data.displayCurrency } : {}),
      ...(parsed.data.approvalRequired !== undefined ? { approvalRequired: parsed.data.approvalRequired } : {}),
    };

    const updated: any = await elevatedData.update("BrandzyOrganizations", {
      ...org,
      name: parsed.data.name ?? org.name,
      currency: parsed.data.displayCurrency ?? org.currency,
      region: parsed.data.region ?? org.region,
      settingsJson: JSON.stringify(nextSettings),
    });

    return jsonResponse({
      orgId: ctx.orgId,
      name: updated.name,
      currency: updated.currency,
      region: updated.region,
      settings: nextSettings,
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to update settings" }, 500);
  }
};
