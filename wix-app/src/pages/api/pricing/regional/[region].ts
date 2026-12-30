import type { APIRoute } from "astro";
import { BRANDZY_REGIONAL_PLANS, jsonResponse } from "../../../../lib/wix-server";

export const GET: APIRoute = async ({ params }) => {
  const region = (params.region || "IN").toUpperCase() === "INTL" ? "INTL" : "IN";
  return jsonResponse({
    region,
    currency: region === "IN" ? "INR" : "USD",
    plans: BRANDZY_REGIONAL_PLANS[region],
    source: "brandzy-regional-matrix",
    timestamp: new Date().toISOString(),
  });
};
