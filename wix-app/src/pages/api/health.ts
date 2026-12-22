import type { APIRoute } from "astro";
import { elevatedData, jsonResponse, BRANDZY_JOB_TYPES } from "../../lib/wix-server";

export const GET: APIRoute = async () => {
  let cmsStatus: "ok" | "degraded" = "ok";
  let featureCount = 0;
  let errorMessage: string | null = null;

  try {
    featureCount = await elevatedData.query("BrandzyPlatformFeatures").count();
  } catch (err) {
    cmsStatus = "degraded";
    errorMessage = err instanceof Error ? err.message.slice(0, 120) : "Wix Data check failed";
  }

  return jsonResponse({
    status: cmsStatus === "ok" ? "ok" : "degraded",
    service: "Brandzy Wix Headless API",
    architecture: "Option A — 100% Wix-managed Headless (Astro + React 19)",
    platform: {
      cms: cmsStatus,
      featureCount,
      auth: "wix-members-ambient",
      secrets: "wix-secrets-manager + astro:env/server",
      realtime: "polling (SSE replaced for Workers compatibility)",
      scheduler: "HTTP cron trigger (/api/jobs, jobs.config unavailable on Headless Astro)",
      jobTypesCount: BRANDZY_JOB_TYPES.length,
      ...(errorMessage ? { error: errorMessage } : {}),
    },
    timestamp: new Date().toISOString(),
  });
};
