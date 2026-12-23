import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse, sha256Hex } from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";
import { callOpenRouter, parseCriticResponse } from "../../lib/ai-orchestrator";

const GovernanceSchema = z.object({
  title: z.string().trim().min(3).max(160),
  recordType: z
    .enum(["dpdp_consent", "asci_disclosure", "price_claim_check", "data_retention", "audit_event", "critic_review"])
    .default("asci_disclosure"),
  jurisdiction: z.string().trim().max(40).default("IN"),
  riskLevel: z.enum(["low", "medium", "high"]).default("low"),
  evidenceRef: z.string().trim().max(240).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  runCritic: z.boolean().optional().default(false),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyGovernanceRecords")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
      orgId: ctx.orgId,
      records: (res.items || []).map((r: any) => ({
        id: r._id,
        title: r.title,
        recordType: r.recordType,
        jurisdiction: r.jurisdiction,
        status: r.status,
        riskLevel: r.riskLevel,
        evidenceRef: r.evidenceRef || "",
        appendOnlyHash: r.appendOnlyHash || "",
        createdDate: r._createdDate || null,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load governance records" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    const raw = await request.json().catch(() => null);
    const parsed = GovernanceSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const payload = {
      orgId: ctx.orgId,
      actorMemberId: ctx.memberId,
      timestamp: new Date().toISOString(),
      title: parsed.data.title,
      recordType: parsed.data.recordType,
      jurisdiction: parsed.data.jurisdiction,
      riskLevel: parsed.data.riskLevel,
      evidenceRef: parsed.data.evidenceRef,
    };
    const appendOnlyHash = await sha256Hex(JSON.stringify(payload));

    let criticOutcome: Record<string, unknown> | null = null;
    if (parsed.data.runCritic) {
      const assessmentId = `gov_${Date.now()}`;
      const aiRes = await callOpenRouter({
        orgId: ctx.orgId,
        actorMemberId: ctx.memberId,
        task: "governance_critic",
        providerLabel: "openrouter-nemotron",
        requireCriticFlag: true,
        prompt: `Return strict JSON criticResponseSchema for assessment_id="${assessmentId}". Review governance item "${parsed.data.title}" (${parsed.data.recordType}, jurisdiction=${parsed.data.jurisdiction}). Notes: ${parsed.data.notes}`,
      });
      if (!aiRes.ok) {
        criticOutcome = { status: aiRes.errorCode || "unavailable", message: aiRes.errorMessage };
      } else {
        const checked = parseCriticResponse(aiRes.text, assessmentId);
        criticOutcome = checked.ok
          ? { status: "completed", review: checked.value }
          : { status: "invalid_schema", reason: checked.reason };
      }
    }

    const created: any = await elevatedData.insert("BrandzyGovernanceRecords", {
      orgId: ctx.orgId,
      actorMemberId: ctx.memberId,
      recordType: parsed.data.recordType,
      jurisdiction: parsed.data.jurisdiction,
      title: parsed.data.title,
      status: "recorded",
      riskLevel: parsed.data.riskLevel,
      evidenceRef: parsed.data.evidenceRef,
      payloadJson: JSON.stringify({ notes: parsed.data.notes, criticOutcome }),
      appendOnlyHash,
    });

    return jsonResponse(
      {
        record: {
          id: created._id,
          title: created.title,
          recordType: created.recordType,
          jurisdiction: created.jurisdiction,
          riskLevel: created.riskLevel,
          status: created.status,
          appendOnlyHash,
        },
        criticOutcome,
        note: "App-layer SHA-256 hash recorded (replaces 7 SQLite immutability triggers in Option A).",
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to create governance record" }, 500);
  }
};
