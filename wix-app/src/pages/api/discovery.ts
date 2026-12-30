import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, resolveTenantContext } from "../../lib/authz";
import { SsrfGuardError, fetchBrandSignalsSafe, type ExtractedBrandSignals } from "../../lib/ssrf";

const DiscoveryInput = z.object({
  brandName: z.string().trim().min(2).max(120),
  websiteUrl: z.string().trim().max(260).optional().default(""),
  industry: z.string().trim().min(2).max(80).default("D2C E-commerce"),
  monthlyRevenueBand: z.string().trim().max(80).default("Early / Pre-revenue"),
  primaryChannel: z.string().trim().max(80).default("Instagram & Meta"),
  primaryGoal: z.string().trim().min(5).max(300),
  saveProfile: z.boolean().optional().default(true),
});

function buildEvidenceFindings(
  input: z.infer<typeof DiscoveryInput>,
  signals: ExtractedBrandSignals | null
) {
  let score = 35;
  const findings: Array<{ area: string; status: "strong" | "focus"; evidenceSource: string; note: string }> = [];

  if (signals?.reachable) {
    score += 18;
    findings.push({
      area: "Live Website Analysis",
      status: "strong",
      evidenceSource: "ssrf_safe_fetch",
      note: `Fetched ${signals.url} (${signals.wordCountSample} sampled words${signals.title ? `, title: "${signals.title}"` : ""}).`,
    });
    if (signals.hasPricingSignals) {
      score += 10;
      findings.push({
        area: "Commerce & Offer Signals",
        status: "strong",
        evidenceSource: "html_extraction",
        note: `Detected commercial/checkout signals${signals.detectedCurrencies.length ? ` (${signals.detectedCurrencies.join(", ")})` : ""}.`,
      });
    } else {
      findings.push({
        area: "Commerce & Offer Signals",
        status: "focus",
        evidenceSource: "html_extraction",
        note: "No explicit pricing/cart/checkout cues detected on homepage HTML.",
      });
    }
    if (signals.hasComplianceLinks) {
      score += 10;
      findings.push({
        area: "Legal & Compliance Footprint",
        status: "strong",
        evidenceSource: "html_extraction",
        note: "Privacy / terms / refund policy references detected on site.",
      });
    } else {
      findings.push({
        area: "Legal & Compliance Footprint",
        status: "focus",
        evidenceSource: "html_extraction",
        note: "Add visible Privacy Policy, Terms, and Refund links for DPDP & consumer protection readiness.",
      });
    }
    if (signals.socialLinks.length > 0) {
      score += 7;
      findings.push({
        area: "Channel Footprint",
        status: "strong",
        evidenceSource: "html_extraction",
        note: `Found ${signals.socialLinks.length} social profile link(s) on homepage.`,
      });
    }
  } else if (input.websiteUrl) {
    findings.push({
      area: "Live Website Analysis",
      status: "focus",
      evidenceSource: "ssrf_safe_fetch",
      note: `Could not fetch ${input.websiteUrl}: ${signals?.extractionError || "unreachable"}. No data was fabricated.`,
    });
  } else {
    findings.push({
      area: "Owned Web Presence",
      status: "focus",
      evidenceSource: "user_input",
      note: "Supply an HTTPS store URL to run live SSRF-safe HTML/OpenGraph/JSON-LD extraction.",
    });
  }

  if (input.primaryChannel.toLowerCase().includes("email") || input.primaryChannel.toLowerCase().includes("retention")) {
    score += 10;
    findings.push({
      area: "Retention Discipline",
      status: "strong",
      evidenceSource: "user_input",
      note: "Lifecycle retention focus reduces blended CAC volatility.",
    });
  } else {
    score += 4;
    findings.push({
      area: "Retention Discipline",
      status: "focus",
      evidenceSource: "user_input",
      note: "Pair acquisition campaigns with email/WhatsApp retention workflows.",
    });
  }

  if (!input.monthlyRevenueBand.toLowerCase().includes("pre") && !input.monthlyRevenueBand.toLowerCase().includes("early")) {
    score += 6;
  }

  return { readinessScore: Math.min(98, score), findings };
}

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ authenticated: false, reports: [] });
  }
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyDiscoveryReports")
      .eq("orgId", ctx.orgId)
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

    return jsonResponse({ authenticated: true, orgId: ctx.orgId, reports });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load discovery reports" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const raw = await request.json().catch(() => null);
  const parsed = DiscoveryInput.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  // Real SSRF-safe extraction when a URL is provided
  let signals: ExtractedBrandSignals | null = null;
  if (parsed.data.websiteUrl.trim()) {
    try {
      signals = await fetchBrandSignalsSafe(parsed.data.websiteUrl.trim());
    } catch (err) {
      if (err instanceof SsrfGuardError) {
        return jsonResponse({ error: err.message, code: "SSRF_BLOCKED" }, 400);
      }
    }
  }

  const member = await getCurrentMemberSafe();
  let orgId = "public_preview";
  let ownerMemberId = "anonymous";
  if (member) {
    try {
      const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
      orgId = ctx.orgId;
      ownerMemberId = ctx.memberId;
    } catch (err) {
      if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
  }

  const { readinessScore, findings } = buildEvidenceFindings(parsed.data, signals);
  const status = signals && !signals.reachable ? "completed_with_warnings" : "completed";

  try {
    const created: any = await elevatedData.insert("BrandzyDiscoveryReports", {
      orgId,
      ownerMemberId,
      brandName: parsed.data.brandName,
      websiteUrl: signals?.url || parsed.data.websiteUrl,
      industry: parsed.data.industry,
      monthlyRevenueBand: parsed.data.monthlyRevenueBand,
      primaryChannel: parsed.data.primaryChannel,
      primaryGoal: parsed.data.primaryGoal,
      readinessScore,
      findingsJson: JSON.stringify(findings),
      status,
    });

    // Update authenticated member's Business Profile with extracted signals
    if (member && parsed.data.saveProfile && orgId !== "public_preview") {
      const profRes = await elevatedData.query("BrandzyBusinessProfiles").eq("orgId", orgId).limit(1).find();
      const existing: any = profRes.items?.[0];
      const profileData = {
        orgId,
        ownerMemberId,
        brandName: parsed.data.brandName,
        websiteUrl: signals?.url || parsed.data.websiteUrl,
        industry: parsed.data.industry,
        positioning: existing?.positioning || signals?.description || "",
        targetAudience: existing?.targetAudience || "",
        factsJson: JSON.stringify({
          lastDiscoveryId: created._id,
          readinessScore,
          extractedSignals: signals,
        }),
      };
      if (existing) {
        await elevatedData.update("BrandzyBusinessProfiles", { ...existing, ...profileData });
      } else {
        await elevatedData.insert("BrandzyBusinessProfiles", profileData);
      }
    }

    return jsonResponse(
      {
        report: {
          id: created._id,
          brandName: parsed.data.brandName,
          websiteUrl: signals?.url || parsed.data.websiteUrl,
          industry: parsed.data.industry,
          readinessScore,
          findings,
          extractedSignals: signals,
          status,
          persisted: true,
        },
      },
      201
    );
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to persist discovery report" }, 500);
  }
};
