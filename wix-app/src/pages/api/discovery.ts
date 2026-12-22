import type { APIRoute } from "astro";
import { z } from "zod";
import {
  elevatedData,
  getCurrentMemberSafe,
  getOrgIdForMember,
  jsonResponse,
} from "../../lib/wix-server";

const DiscoveryInput = z.object({
  brandName: z.string().trim().min(2).max(120),
  websiteUrl: z.string().trim().max(240).optional().default(""),
  industry: z.string().trim().min(2).max(80).default("D2C E-commerce"),
  monthlyRevenueBand: z.string().trim().max(80).default("Early / Pre-revenue"),
  primaryChannel: z.string().trim().max(80).default("Instagram & Meta"),
  primaryGoal: z.string().trim().min(5).max(300),
});

function computeDeterministicScore(input: z.infer<typeof DiscoveryInput>) {
  let score = 48;
  const findings: Array<{ area: string; status: "strong" | "focus"; note: string }> = [];

  if (input.websiteUrl && /^https?:\/\//i.test(input.websiteUrl)) {
    score += 14;
    findings.push({
      area: "Owned Web Presence",
      status: "strong",
      note: "Active web domain recorded for discovery crawl and landing-page readiness.",
    });
  } else {
    findings.push({
      area: "Owned Web Presence",
      status: "focus",
      note: "Add a canonical HTTPS store URL to unlock product-feed and conversion diagnostics.",
    });
  }

  if (input.primaryChannel.toLowerCase().includes("email") || input.primaryChannel.toLowerCase().includes("retention")) {
    score += 12;
    findings.push({
      area: "Retention Discipline",
      status: "strong",
      note: "Lifecycle retention focus reduces blended customer acquisition volatility.",
    });
  } else {
    score += 6;
    findings.push({
      area: "Retention Discipline",
      status: "focus",
      note: "Pair acquisition campaigns with lifecycle email/WhatsApp retention before scaling spend.",
    });
  }

  if (input.monthlyRevenueBand.toLowerCase().includes("pre") || input.monthlyRevenueBand.toLowerCase().includes("early")) {
    score += 6;
    findings.push({
      area: "Evidence & Pricing",
      status: "focus",
      note: "Validate unit economics and contribution margin before launching multi-channel paid ads.",
    });
  } else {
    score += 14;
    findings.push({
      area: "Evidence & Pricing",
      status: "strong",
      note: "Established revenue base supports cohort tracking and deterministic pricing tests.",
    });
  }

  findings.push({
    area: "Governance & Disclosures",
    status: "focus",
    note: "Ensure ASCI influencer/ad disclosures and DPDP consent banners are verified before publishing.",
  });

  return { readinessScore: Math.min(96, score), findings };
}

export const GET: APIRoute = async () => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({
      reports: [],
      authenticated: false,
      note: "Sign in to view saved Business Discovery history.",
    });
  }

  try {
    const orgId = getOrgIdForMember(member);
    const res = await elevatedData
      .query("BrandzyDiscoveryReports")
      .eq("orgId", orgId)
      .descending("_createdDate")
      .limit(20)
      .find();

    const reports = (res.items || []).map((item: any) => ({
      id: item._id,
      brandName: item.brandName,
      websiteUrl: item.websiteUrl || "",
      industry: item.industry || "",
      monthlyRevenueBand: item.monthlyRevenueBand || "",
      primaryChannel: item.primaryChannel || "",
      primaryGoal: item.primaryGoal || "",
      readinessScore: item.readinessScore ?? 0,
      findings: (() => {
        try {
          return JSON.parse(item.findingsJson || "[]");
        } catch {
          return [];
        }
      })(),
      status: item.status || "completed",
      createdDate: item._createdDate || null,
    }));

    return jsonResponse({ authenticated: true, reports });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to load discovery reports" },
      500
    );
  }
};

export const POST: APIRoute = async ({ request }) => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = DiscoveryInput.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  const member = await getCurrentMemberSafe();
  const orgId = getOrgIdForMember(member);
  const { readinessScore, findings } = computeDeterministicScore(parsed.data);

  try {
    const created = await elevatedData.insert("BrandzyDiscoveryReports", {
      orgId,
      ownerMemberId: member?.id || "anonymous",
      brandName: parsed.data.brandName,
      websiteUrl: parsed.data.websiteUrl,
      industry: parsed.data.industry,
      monthlyRevenueBand: parsed.data.monthlyRevenueBand,
      primaryChannel: parsed.data.primaryChannel,
      primaryGoal: parsed.data.primaryGoal,
      readinessScore,
      findingsJson: JSON.stringify(findings),
      status: "completed",
    });

    return jsonResponse(
      {
        report: {
          id: created._id,
          brandName: parsed.data.brandName,
          websiteUrl: parsed.data.websiteUrl,
          industry: parsed.data.industry,
          monthlyRevenueBand: parsed.data.monthlyRevenueBand,
          primaryChannel: parsed.data.primaryChannel,
          primaryGoal: parsed.data.primaryGoal,
          readinessScore,
          findings,
          status: "completed",
          persisted: true,
        },
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to persist discovery report" },
      500
    );
  }
};
