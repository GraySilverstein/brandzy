import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";

const CreateOrgSchema = z.object({
  name: z.string().trim().min(2).max(120),
  currency: z.enum(["INR", "USD"]).default("INR"),
  region: z.enum(["IN", "INTL"]).default("IN"),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const active = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const memRes = await elevatedData
      .query("BrandzyMemberships")
      .eq("memberId", active.memberId)
      .eq("status", "active")
      .limit(20)
      .find();

    const organizations = [];
    for (const m of memRes.items || []) {
      const orgSlug = String((m as any).orgId);
      const oRes = await elevatedData.query("BrandzyOrganizations").eq("slug", orgSlug).limit(1).find();
      const org: any = oRes.items?.[0];
      organizations.push({
        orgId: orgSlug,
        name: org?.name || orgSlug,
        currency: org?.currency || "INR",
        region: org?.region || "IN",
        planKey: org?.planKey || "discovery",
        role: (m as any).role || "viewer",
      });
    }

    return jsonResponse({ active, organizations });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load organizations" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const active = await resolveTenantContext(member);
    requireRole(active, ["owner", "admin"]);

    const raw = await request.json().catch(() => null);
    const parsed = CreateOrgSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const slug = `org_${active.memberId.slice(0, 8)}_${Date.now().toString(36)}`;
    const org: any = await elevatedData.insert("BrandzyOrganizations", {
      name: parsed.data.name,
      ownerMemberId: active.memberId,
      slug,
      currency: parsed.data.currency,
      region: parsed.data.region,
      planKey: "discovery",
      status: "active",
      settingsJson: JSON.stringify({ approvalRequired: true, displayCurrency: parsed.data.currency }),
    });

    await elevatedData.insert("BrandzyMemberships", {
      membershipKey: `${slug}:${active.memberId}`,
      orgId: slug,
      memberId: active.memberId,
      role: "owner",
      status: "active",
      invitedBy: active.memberId,
    });

    return jsonResponse({
      organization: { orgId: slug, id: org._id, name: org.name, currency: org.currency, region: org.region, role: "owner" },
    }, 201);
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to create organization" }, 500);
  }
};
