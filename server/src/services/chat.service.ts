import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { BusinessIntelligenceService } from './bi.service.js';
import { ToolGatewayService, listToolDeclarations } from './tool-gateway.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';
import type { DecisionTrace } from '../engine/intelligence-schemas.js';
import { SCHEMA_VERSION } from '../engine/intelligence-schemas.js';

/**
 * Brandzy conversational intelligence (Gemini reasons, Brandzy owns everything).
 *
 * - History is Brandzy-owned (conversations tables), reconstructed per turn —
 *   the provider is treated as stateless (store=false posture).
 * - Identity/tenant come from the server session; the model never supplies
 *   organizationId, userId, or roles.
 * - Every turn records a DecisionTrace: context, tools, rationale, cost.
 * - Tool execution goes through the Tool Gateway (risk-classified, audited).
 */

export interface ChatTurnInput {
  message: string;
  conversationId?: string;
  language?: string;
  callerRole: string;
}

export interface ChatTurnResult {
  conversationId: string;
  reply: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  decisionTrace: DecisionTrace;
}

const HISTORY_LIMIT = 12;

function historyText(organizationId: string, conversationId: string): string {
  const rows = getDatabase()
    .prepare(
      `SELECT role, content FROM conversation_messages
       WHERE organization_id = ? AND conversation_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(organizationId, conversationId, HISTORY_LIMIT) as Array<{ role: string; content: string }>;
  return rows
    .reverse()
    .map((r) => `${r.role === 'user' ? 'User' : 'Brandzy'}: ${r.content.slice(0, 1500)}`)
    .join('\n');
}

export class ChatService {
  public static startConversation(organizationId: string, userId: string, title: string, language: string): string {
    const id = `conv_${crypto.randomUUID()}`;
    getDatabase()
      .prepare(
        `INSERT INTO conversations (id, organization_id, user_id, title, language)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, organizationId, userId, title.slice(0, 120) || 'Conversation', language || 'en');
    return id;
  }

  public static listConversations(organizationId: string, userId: string): unknown[] {
    return getDatabase()
      .prepare(
        `SELECT id, title, language, updated_at, created_at FROM conversations
         WHERE organization_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 50`
      )
      .all(organizationId, userId);
  }

  public static getMessages(organizationId: string, conversationId: string): unknown[] {
    return getDatabase()
      .prepare(
        `SELECT role, content, tool_calls_json, created_at FROM conversation_messages
         WHERE organization_id = ? AND conversation_id = ? ORDER BY created_at ASC LIMIT 200`
      )
      .all(organizationId, conversationId);
  }

  public static deleteConversation(organizationId: string, userId: string, conversationId: string): boolean {
    const db = getDatabase();
    const conv = db
      .prepare(`SELECT id FROM conversations WHERE organization_id = ? AND user_id = ? AND id = ?`)
      .get(organizationId, userId, conversationId) as { id: string } | undefined;
    if (!conv) return false;
    // Explicit Brandzy-side deletion. If the operator enabled provider-side
    // interaction storage, provider retention is governed separately —
    // default posture is store=false, so nothing persists provider-side.
    db.prepare(`DELETE FROM conversation_messages WHERE conversation_id = ?`).run(conversationId);
    db.prepare(`DELETE FROM conversations WHERE id = ?`).run(conversationId);
    auditService.log({
      organizationId, userId, action: 'conversation.deleted',
      entityType: 'conversation', entityId: conversationId, details: {},
    });
    return true;
  }

  public static async sendMessage(
    organizationId: string,
    userId: string,
    input: ChatTurnInput,
    correlationId?: string
  ): Promise<ChatTurnResult> {
    const message = input.message.trim().slice(0, 4000);
    if (!message) throw new Error('Message is empty.');
    let conversationId = input.conversationId;
    if (conversationId) {
      const conv = getDatabase()
        .prepare(`SELECT id FROM conversations WHERE organization_id = ? AND user_id = ? AND id = ?`)
        .get(organizationId, userId, conversationId) as { id: string } | undefined;
      if (!conv) throw new Error('Conversation not found for this organization and user.');
    } else {
      conversationId = this.startConversation(organizationId, userId, message.slice(0, 60), input.language || 'en');
    }
    const cid = conversationId as string;

    const profile = BusinessIntelligenceService.getCanonicalProfile(organizationId) as any;
    // W6 read path: merchant-confirmed memory is re-attached every turn so
    // durable constraints survive beyond the 12-turn window. Reads only —
    // chat text never writes memory here.
    const memory = merchantMemoryService.buildContextBlock(organizationId, message);
    const systemPrompt =
      'You are Brandzy, a knowledgeable marketing operator for small e-commerce brands. ' +
      'Speak naturally like texting a smart colleague — never mention tools, models, or function names. ' +
      'Use the provided business context and tool results; ground every factual claim; mark unknowns as unknown. ' +
      'Never claim to publish, spend, or change billing — those need explicit owner approval in the app. ' +
      (input.language && input.language !== 'en' ? `Respond in the user's preferred language (${input.language}); support code-switching naturally.` : 'Respond in English unless the user writes in another language, then mirror it.') +
      `\nBusiness context (verified): ${JSON.stringify(profile?.profile ?? {}).slice(0, 3000)}` +
      (memory.text ? `\n${memory.text}` : '') +
      `\nConversation so far:\n${historyText(organizationId, cid)}`;

    const tools = listToolDeclarations();
    const started = Date.now();
    const ctx = { organizationId, userId, correlationId };
    const outcome = await AIOrchestratorService.meteredCall({
      organizationId,
      kind: 'generateWithTools',
      promptChars: message.length,
      correlationId,
      runWith: (adapter) => {
        if (typeof adapter.generateWithTools !== 'function') {
          throw new Error('Active provider does not support tool-aware chat.');
        }
        return adapter.generateWithTools(message, tools, {
          systemPrompt,
          maxTokens: 2000,
          execute: (call) => ToolGatewayService.execute(ctx, call, input.callerRole),
        });
      },
    });

    const adapter = AIOrchestratorService.getAdapter();
    const usage = adapter.getLastUsage?.() || null;
    const db = getDatabase();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, organization_id, role, content, tool_calls_json, usage_json)
       VALUES (?, ?, ?, 'user', ?, '[]', '{}')`
    ).run(`msg_${crypto.randomUUID()}`, cid, organizationId, message);
    db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, organization_id, role, content, tool_calls_json, usage_json)
       VALUES (?, ?, ?, 'assistant', ?, ?, ?)`
    ).run(
      `msg_${crypto.randomUUID()}`, cid, organizationId,
      outcome.text.slice(0, 8000),
      JSON.stringify(outcome.toolCalls.map((t) => t.name)),
      JSON.stringify(usage ?? {})
    );
    db.prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(now, cid);

    const decisionTrace: DecisionTrace = {
      schemaVersion: SCHEMA_VERSION,
      decisionId: `dec_${crypto.randomUUID()}`,
      taskKind: 'conversational_turn',
      modelUsed: usage?.model || adapter.providerName || 'unknown',
      contextSummary: `profile:${profile?.profile?.business_name || 'unconfirmed'} history:${historyText(organizationId, cid).length}chars memory:${memory.factCount}f/${memory.preferenceCount}p/conflicts:${memory.conflictCount}`,
      recommendation: outcome.text.slice(0, 500),
      rationale: `Grounded in canonical profile + ${outcome.toolCalls.length} tool result(s); memory keys: ${memory.usedKeys.slice(0, 6).join(', ') || 'none'}; policy: no external action without approval.`,
      policiesEvaluated: ['tenant-isolation', 'tool-risk-gating', 'approval-governance', 'no-mock-as-real'],
      toolsInvoked: outcome.toolCalls.map((t) => t.name),
      requestedAction: null,
      executionOutcome: `reply:${outcome.text.length}chars in ${Date.now() - started}ms`,
      estimatedCostUsd: usage?.estimatedCostUsd ?? null,
    };
    auditService.log({
      organizationId, userId, action: 'conversation.turn',
      entityType: 'conversation', entityId: cid, correlationId,
      details: {
        tools: decisionTrace.toolsInvoked, model: decisionTrace.modelUsed,
        estimatedCostUsd: decisionTrace.estimatedCostUsd, durationMs: Date.now() - started,
      },
    });
    return { conversationId: cid, reply: outcome.text, toolCalls: outcome.toolCalls, decisionTrace };
  }
}

export const chatService = ChatService;
