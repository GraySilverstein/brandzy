import type { APIRoute } from "astro";
import { z } from "zod";
import {
  elevatedData,
  getCurrentMemberSafe,
  getOrgIdForMember,
  jsonResponse,
  sha256Hex,
} from "../../lib/wix-server";

const GovernanceSchema = z.object({
  title: z.string().trim().min(3).max(160),
  recordType: z.enum(["dpdp_consent", "asci_disclosure", "price_claim_check", "data_retention", "audit_event"]).default("asci_disclosure"),
  jurisdiction: z.string().trim().max(40).default("IN"),
  riskLevel: z.enum(["low", "medium", "high"]).default("low"),
  evidenceRef: z.string().trim().max(240).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
});

export const GET: APIRoute = async () => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const res = await elevatedData
      .query("BrandzyGovernanceRecords")
      .eq("orgId", orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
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
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to load governance records" },
      500
    );
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = GovernanceSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const payload = {
      orgId,
      actorMemberId: member.id,
      timestamp: new Date().toISOString(),
      ...parsed.data,
    };
    const appendOnlyHash = await sha256Hex(JSON.stringify(payload));

    const created = await elevatedData.insert("BrandzyGovernanceRecords", {
      orgId,
      actorMemberId: member.id,
      recordType: parsed.data.recordType,
      jurisdiction: parsed.data.jurisdiction,
      title: parsed.data.title,
      status: "recorded",
      riskLevel: parsed.data.riskLevel,
      evidenceRef: parsed.data.evidenceRef,
      payloadJson: JSON.stringify({ notes: parsed.data.notes }),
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
        note: "App-layer SHA-256 hash recorded (replaces SQLite immutability triggers in Option A).",
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to create governance record" },
      500
    );
  }
};
