import type { APIRoute } from "astro";
import { z } from "zod";
import { elevatedData, getCurrentMemberSafe, jsonResponse } from "../../lib/wix-server";
import { AuthzError, assertTenantRecord, resolveTenantContext } from "../../lib/authz";
import { callGemini } from "../../lib/ai-orchestrator";

const MessageSchema = z.object({
  conversationId: z.string().optional(),
  prompt: z.string().trim().min(2).max(1600),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const res = await elevatedData
      .query("BrandzyConversations")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(15)
      .find();

    return jsonResponse({
      transport: "polling",
      orgId: ctx.orgId,
      conversations: (res.items || []).map((c: any) => ({
        id: c._id,
        title: c.title,
        mode: c.mode || "brain",
        status: c.status || "active",
        messages: (() => {
          try {
            return JSON.parse(c.messagesJson || "[]");
          } catch {
            return [];
          }
        })(),
        createdDate: c._createdDate || null,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load conversations" }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    const raw = await request.json().catch(() => null);
    const parsed = MessageSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const [campaignsRes, discoveryRes, govRes] = await Promise.all([
      elevatedData.query("BrandzyCampaigns").eq("orgId", ctx.orgId).limit(20).find(),
      elevatedData.query("BrandzyDiscoveryReports").eq("orgId", ctx.orgId).limit(5).find(),
      elevatedData.query("BrandzyGovernanceRecords").eq("orgId", ctx.orgId).limit(10).find(),
    ]);

    const cCount = campaignsRes.items?.length || 0;
    const dScore = discoveryRes.items?.[0]?.readinessScore;
    const gCount = govRes.items?.length || 0;
    const contextSummary = `Org ${ctx.orgId}: ${cCount} campaign(s), ${gCount} governance record(s)${dScore !== undefined ? `, latest Discovery readiness ${dScore}/100` : ""}.`;

    const aiRes = await callGemini({
      orgId: ctx.orgId,
      actorMemberId: ctx.memberId,
      task: "business_brain_turn",
      systemInstruction: "You are Brandzy Business Brain. Be concise, evidence-grounded, and remind owners that publishing requires explicit approval.",
      prompt: `${contextSummary}\n\nOwner question: ${parsed.data.prompt}`,
    });

    const assistantText = aiRes.ok
      ? aiRes.text
      : `Live AI provider unavailable (${aiRes.errorCode || "unconfigured"}). ${aiRes.errorMessage || "Add GEMINI_API_KEY in Wix Secrets Manager."} Verified context snapshot — ${contextSummary}`;

    const now = new Date().toISOString();
    const userMsg = { role: "user", text: parsed.data.prompt, at: now };
    const assistantMsg = {
      role: "assistant",
      text: assistantText,
      provider: aiRes.provider,
      model: aiRes.model,
      liveAi: aiRes.ok,
      at: now,
    };

    if (parsed.data.conversationId) {
      const fetched: any = await elevatedData.get("BrandzyConversations", parsed.data.conversationId);
      const existing = assertTenantRecord(fetched, ctx, "Conversation");
      let msgs: any[] = [];
      try {
        msgs = JSON.parse(existing.messagesJson || "[]");
      } catch {
        msgs = [];
      }
      msgs.push(userMsg, assistantMsg);
      const updated: any = await elevatedData.update("BrandzyConversations", {
        ...existing,
        messagesJson: JSON.stringify(msgs.slice(-40)),
      });
      return jsonResponse({
        transport: "polling",
        liveAi: aiRes.ok,
        provider: aiRes.provider,
        conversation: { id: updated._id, title: updated.title, messages: msgs.slice(-40) },
      });
    }

    const title = parsed.data.prompt.slice(0, 64);
    const messages = [userMsg, assistantMsg];
    const created: any = await elevatedData.insert("BrandzyConversations", {
      orgId: ctx.orgId,
      ownerMemberId: ctx.memberId,
      title,
      mode: "brain",
      messagesJson: JSON.stringify(messages),
      status: "active",
    });

    return jsonResponse(
      {
        transport: "polling",
        liveAi: aiRes.ok,
        provider: aiRes.provider,
        conversation: { id: created._id, title, messages },
      },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to save conversation turn" }, 500);
  }
};
