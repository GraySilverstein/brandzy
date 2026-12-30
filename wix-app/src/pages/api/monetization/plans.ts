import type { APIRoute } from "astro";
import { fetchPlans } from "../../../wix/pricing-plans/plans";
import { BRANDZY_FALLBACK_PRICES, jsonResponse } from "../../../lib/wix-server";

export const GET: APIRoute = async () => {
  let livePlans: Awaited<ReturnType<typeof fetchPlans>> = [];
  let source: "wix-pricing-plans" | "fallback" = "wix-pricing-plans";

  try {
    livePlans = await fetchPlans({ limit: 20 });
    if (!livePlans.length) source = "fallback";
  } catch {
    source = "fallback";
  }

  return jsonResponse({
    source,
    currency: "INR",
    plans: BRANDZY_FALLBACK_PRICES,
    wixPlans: livePlans.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      price: p.price,
      free: p.free,
      billing: p.billing,
      perks: p.perks,
    })),
    timestamp: new Date().toISOString(),
  });
};
