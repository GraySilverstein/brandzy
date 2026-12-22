import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, jsonResponse } from "../../lib/wix-server";

const LeadSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  brandName: z.string().trim().max(140).optional().default(""),
  websiteUrl: z.string().trim().max(240).optional().default(""),
  message: z.string().trim().max(1500).optional().default(""),
  source: z.string().trim().max(60).optional().default("contact_page"),
});

export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = LeadSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Please provide a valid name and email.", details: parsed.error.flatten() }, 400);
  }

  try {
    const created = await elevatedData.insert("BrandzyLeads", {
      name: parsed.data.name,
      email: parsed.data.email.toLowerCase(),
      brandName: parsed.data.brandName,
      websiteUrl: parsed.data.websiteUrl,
      message: parsed.data.message,
      source: parsed.data.source,
      status: "new",
    });

    return jsonResponse({
      success: true,
      id: created._id,
      message: "Thanks — your request has been recorded.",
    }, 201);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to save request" },
      500
    );
  }
};
