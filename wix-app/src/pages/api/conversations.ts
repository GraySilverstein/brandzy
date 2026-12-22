import type { APIRoute } from "astro";
import { z } from "zod";
import {
  elevatedData,
  getCurrentMemberSafe,
  getOrgIdForMember,
  jsonResponse,
} from "../../lib/wix-server";

const MessageSchema = z.object({
  conversationId: z.string().optional(),
  prompt: z.string().trim().min(2).max(1200),
});

/**
 * Polling-based Business Brain conversations endpoint.
 * Replaces legacy SSE stream (conversation.routes.ts) for Cloudflare Workers compatibility.
 */
export const GET: APIRoute = async () => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const res = await elevatedData
      .query("BrandzyConversations")
      .eq("orgId", orgId)
      .descending("_createdDate")
      .limit(15)
      .find();

    return jsonResponse({
      transport: "polling",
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
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to load conversations" },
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

  const parsed = MessageSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const [campaignsRes, discoveryRes, govRes] = await Promise.all([
      elevatedData.query("BrandzyCampaigns").eq("orgId", orgId).limit(20).find(),
      elevatedData.query("BrandzyDiscoveryReports").eq("orgId", orgId).limit(5).find(),
      elevatedData.query("BrandzyGovernanceRecords").eq("orgId", orgId).limit(10).find(),
    ]);

    const cCount = campaignsRes.items?.length || 0;
    const dScore = discoveryRes.items?.[0]?.readinessScore;
    const gCount = govRes.items?.length || 0;
    const reply = `Context snapshot: ${cCount} campaign(s), ${gCount} governance record(s)${dScore !== undefined ? `, latest Discovery readiness ${dScore}/100` : ""}. Based on "${parsed.data.prompt}", prioritize owner approval on pending plans and verify ASCI/DPDP disclosures before scaling spend. (Live Gemini LLM synthesis activates once GEMINI_API_KEY is added to Wix Secrets Manager.)`;

    const now = new Date().toISOString();
    const userMsg = { role: "user", text: parsed.data.prompt, at: now };
    const assistantMsg = { role: "assistant", text: reply, at: now };

    if (parsed.data.conversationId) {
      const existing: any = await elevatedData.get("BrandzyConversations", parsed.data.conversationId);
      if (existing && existing.orgId === orgId) {
        let msgs: any[] = [];
        try {
          msgs = JSON.parse(existing.messagesJson || "[]");
        } catch {
          msgs = [];
        }
        msgs.push(userMsg, assistantMsg);
        const updated = await elevatedData.update("BrandzyConversations", {
          ...existing,
          messagesJson: JSON.stringify(msgs.slice(-40)),
        });
        return jsonResponse({
          transport: "polling",
          conversation: { id: updated._id, title: updated.title, messages: msgs.slice(-40) },
        });
      }
    }

    const title = parsed.data.prompt.slice(0, 64);
    const messages = [userMsg, assistantMsg];
    const created = await elevatedData.insert("BrandzyConversations", {
      orgId,
      ownerMemberId: member.id,
      title,
      mode: "brain",
      messagesJson: JSON.stringify(messages),
      status: "active",
    });

    return jsonResponse(
      {
        transport: "polling",
        conversation: { id: created._id, title, messages },
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to save conversation turn" },
      500
    );
  }
};
