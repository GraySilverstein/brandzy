import { describe, it, expect } from "vitest";
import { BRANDZY_JOB_TYPES, isSafeHttpsUrl } from "../src/lib/wix-server";
import { enqueueJob, executeJobRecord } from "../src/lib/jobs-engine";
import { callGemini, callOpenRouter, parseCriticResponse } from "../src/lib/ai-orchestrator";
import { createInMemoryDataClient } from "./in-memory-wix";

describe("Background Jobs Engine (jobs-engine.ts)", () => {
  it("supports all 14 real Brandzy JobTypes from server/src/types/index.ts", () => {
    expect(BRANDZY_JOB_TYPES).toHaveLength(14);
    expect(BRANDZY_JOB_TYPES).toContain("growth_brief");
    expect(BRANDZY_JOB_TYPES).toContain("governance_freshness");
    expect(BRANDZY_JOB_TYPES).toContain("dpdp_erasure");
    expect(BRANDZY_JOB_TYPES).toContain("scheduled_publication");
  });

  it("generates a real Growth Brief via job execution", async () => {
    const db = createInMemoryDataClient();
    await db.insert("BrandzyCampaigns", { orgId: "org_x", title: "Launch", approvalStatus: "pending_review" });
    const job = await enqueueJob("org_x", "growth_brief", { ownerMemberId: "mem_1" }, db);
    const out = await executeJobRecord(job, db);
    expect(out.status).toBe("completed");
    expect(db.dump("BrandzyGrowthBriefs")).toHaveLength(1);
  });

  it("refuses scheduled_publication without owner approval and transitions to dead_letter after max attempts", async () => {
    const db = createInMemoryDataClient();
    const camp = await db.insert("BrandzyCampaigns", {
      orgId: "org_x",
      title: "Unapproved Campaign",
      approvalStatus: "pending_review",
    });
    const job = await enqueueJob("org_x", "scheduled_publication", { campaignId: camp._id }, db);
    const attempt1 = await executeJobRecord(job, db);
    expect(attempt1.status).toBe("retrying");

    const jobAfter1 = await db.get("BrandzyJobs", job._id!);
    const attempt2 = await executeJobRecord(jobAfter1, db);
    expect(attempt2.status).toBe("retrying");

    const jobAfter2 = await db.get("BrandzyJobs", job._id!);
    const attempt3 = await executeJobRecord(jobAfter2, db);
    expect(attempt3.status).toBe("dead_letter");
  });

  it("creates prioritized opportunity during reasoning_scheduled_scan", async () => {
    const db = createInMemoryDataClient();
    await db.insert("BrandzyCampaigns", { orgId: "org_y", title: "P1", approvalStatus: "pending_review" });
    const job = await enqueueJob("org_y", "reasoning_scheduled_scan", {}, db);
    const out = await executeJobRecord(job, db);
    expect(out.status).toBe("completed");
    expect(db.dump("BrandzyOpportunities")).toHaveLength(1);
  });
});

describe("AI Orchestrator & Nemotron Critic Contract", () => {
  it("fails honestly with provider_unconfigured when GEMINI_API_KEY is missing", async () => {
    const db = createInMemoryDataClient();
    const res = await callGemini({
      orgId: "org_a",
      actorMemberId: "mem_a",
      task: "test_turn",
      prompt: "Hello",
      deps: { getSecret: async () => null, dataClient: db },
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("provider_unconfigured");
    expect(db.dump("BrandzyAiUsage")).toHaveLength(1);
  });

  it("refuses Nemotron critic when NEMOTRON_ENABLED is not true", async () => {
    const db = createInMemoryDataClient();
    const res = await callOpenRouter({
      orgId: "org_a",
      actorMemberId: "mem_a",
      task: "governance_critic",
      providerLabel: "openrouter-nemotron",
      requireCriticFlag: true,
      prompt: "Review",
      deps: { getSecret: async (n) => (n === "OPENROUTER_API_KEY" ? "sk-test" : "false"), dataClient: db },
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("critic_disabled");
  });

  it("logs token usage and debit entry in BrandzyCreditLedger on live Gemini call", async () => {
    const db = createInMemoryDataClient();
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Verified strategic reply" }] } }],
          usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 300 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    const res = await callGemini({
      orgId: "org_a",
      actorMemberId: "mem_a",
      task: "business_brain_turn",
      prompt: "Prioritize channels",
      deps: { getSecret: async () => "gem-key", fetchImpl: mockFetch, dataClient: db },
    });
    expect(res.ok).toBe(true);
    expect(res.text).toBe("Verified strategic reply");
    expect(res.promptTokens).toBe(1200);
    expect(db.dump("BrandzyCreditLedger")).toHaveLength(1);
    expect(db.dump("BrandzyCreditLedger")[0].delta).toBe(-2);
  });

  it("validates strict Nemotron critic JSON and rejects mismatched assessment_id", () => {
    const valid = JSON.stringify({
      assessment_id: "gov_1",
      critic_status: "completed",
      overall_recommendation: "require_human_review",
      critic_findings: [
        {
          finding_id: "f1",
          category: "missing_evidence",
          severity: "medium",
          explanation: "Consent screenshot missing",
          provision_ids: [],
          evidence_ids: [],
          confidence: 0.85,
          recommended_action: "Attach timestamped consent log",
          requires_human_review: true,
        },
      ],
      review_summary: "Needs manual review",
      limitations: [],
      tool_execution_summary: { tools_called: ["verify_consent"], iterations_used: 1, failed_tool_calls: 0 },
    });
    expect(parseCriticResponse(`\`\`\`json\n${valid}\n\`\`\``, "gov_1").ok).toBe(true);
    expect(parseCriticResponse(valid, "gov_other")).toMatchObject({ ok: false, reason: "assessment_id_mismatch" });
    expect(parseCriticResponse("not json", "gov_1")).toMatchObject({ ok: false, reason: "no_json_object" });
  });

  it("enforces https-only URLs for creative assets", () => {
    expect(isSafeHttpsUrl("https://static.wixstatic.com/media/abc.png")).toBe(true);
    expect(isSafeHttpsUrl("http://insecure.example/a.png")).toBe(false);
    expect(isSafeHttpsUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeHttpsUrl("javascript:alert(1)")).toBe(false);
  });
});
