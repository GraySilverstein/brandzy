import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";

const ProductSchema = z.object({
  title: z.string().trim().min(2).max(160),
  sku: z.string().trim().max(80).optional().default(""),
  description: z.string().trim().max(1000).optional().default(""),
  priceInr: z.number().min(0).max(10_000_000),
  inventoryQty: z.number().int().min(0).max(1_000_000).default(0),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyProducts")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
      products: (res.items || []).map((p: any) => ({
        id: p._id,
        sku: p.sku || "",
        title: p.title,
        description: p.description || "",
        priceMinor: p.priceMinor ?? 0,
        currency: p.currency || "INR",
        inventoryQty: p.inventoryQty ?? 0,
        status: p.status || "active",
        source: p.source || "manual",
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load products" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const raw = await request.json().catch(() => null);
    const parsed = ProductSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const created: any = await elevatedData.insert("BrandzyProducts", {
      orgId: ctx.orgId,
      sku: parsed.data.sku,
      title: parsed.data.title,
      description: parsed.data.description,
      priceMinor: Math.round(parsed.data.priceInr * 100),
      currency: "INR",
      inventoryQty: parsed.data.inventoryQty,
      status: "active",
      source: "manual",
      externalId: "",
      priceHistoryJson: JSON.stringify([{ priceMinor: Math.round(parsed.data.priceInr * 100), at: new Date().toISOString() }]),
    });

    return jsonResponse({
      product: {
        id: created._id,
        title: created.title,
        sku: created.sku,
        priceMinor: created.priceMinor,
        currency: created.currency,
        inventoryQty: created.inventoryQty,
        status: created.status,
      },
    }, 201);
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to create product" }, 500);
  }
};
