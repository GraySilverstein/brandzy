import { z } from "zod";
import {
  elevatedData,
  getBrandzySecret,
  sha256Hex,
  type ElevatedDataClient,
} from "./wix-server";

/**
 * Brandzy AI Orchestrator — Option A (Cloudflare Workers compatible, fetch-only).
 *
 * Preserves the original architecture:
 * - Gemini (`GEMINI_API_KEY`) for primary reasoning & Business Brain synthesis
 * - OpenRouter (`OPENROUTER_API_KEY`) for creative drafting & explicit fallback
 * - NVIDIA Nemotron via OpenRouter (`openrouter-nemotron`) strictly as the
 *   independent Governance critic with Zod validation
 *
 * DESIGN RULE (from original codebase):
 * NEVER fabricate AI responses or claim mock output came from a live model.
 * When credentials are absent, return an explicit `unconfigured` status.
 */

export const CRITIC_CATEGORIES = [
  "missing_evidence",
  "unsupported_claim",
  "outdated_source",
  "jurisdiction_mismatch",
  "severity_mismatch",
  "incomplete_disclosure",
  "hallucinated_citation",
  "policy_gap",
] as const;

export const CRITIC_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export const CRITIC_RECOMMENDATIONS = [
  "approve_as_is",
  "revise_with_warnings",
  "require_human_review",
  "block_publication",
] as const;

export const criticFindingSchema = z.object({
  finding_id: z.string().max(120).nullable().default(null),
  category: z.enum(CRITIC_CATEGORIES),
  severity: z.enum(CRITIC_SEVERITIES),
  explanation: z.string().min(1).max(2000),
  provision_ids: z.array(z.string().max(120)).max(20).default([]),
  evidence_ids: z.array(z.string().max(160)).max(20).default([]),
  confidence: z.number().min(0).max(1),
  recommended_action: z.string().min(1).max(1000),
  requires_human_review: z.boolean().default(false),
});

export const criticResponseSchema = z.object({
  assessment_id: z.string().min(1).max(120),
  critic_status: z.enum(["completed", "incomplete", "unavailable"]),
  overall_recommendation: z.enum(CRITIC_RECOMMENDATIONS),
  critic_findings: z.array(criticFindingSchema).max(60),
  review_summary: z.string().max(4000),
  limitations: z.array(z.string().max(600)).max(30),
  tool_execution_summary: z.object({
    tools_called: z.array(z.string().max(80)).max(40),
    iterations_used: z.number().int().min(0).max(200),
    failed_tool_calls: z.number().int().min(0).max(200),
  }),
});

export type CriticResponse = z.infer<typeof criticResponseSchema>;

export function parseCriticResponse(
  raw: string,
  expectedAssessmentId: string
): { ok: true; value: CriticResponse } | { ok: false; reason: string; detail?: string } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: false, reason: "empty_response" };
  if (text.length > 200_000) return { ok: false, reason: "response_too_large" };

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return { ok: false, reason: "no_json_object" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text.slice(start, end + 1));
  } catch (err) {
    return { ok: false, reason: "invalid_json", detail: err instanceof Error ? err.message : undefined };
  }

  const validated = criticResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    return { ok: false, reason: "schema_mismatch", detail: JSON.stringify(validated.error.flatten()) };
  }
  if (validated.data.assessment_id !== expectedAssessmentId) {
    return { ok: false, reason: "assessment_id_mismatch" };
  }
  return { ok: true, value: validated.data };
}

export interface AiCallResult {
  ok: boolean;
  provider: "gemini" | "openrouter" | "openrouter-nemotron" | "none";
  model: string;
  text: string;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  estimatedCostUsd: number;
  errorCode?: "provider_unconfigured" | "critic_disabled" | "timeout" | "upstream_error";
  errorMessage?: string;
}

export interface AiOrchestratorDeps {
  getSecret?: (name: string) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  dataClient?: ElevatedDataClient;
}

async function logAiUsage(
  orgId: string,
  actorMemberId: string,
  task: string,
  result: AiCallResult,
  dataClient: ElevatedDataClient
) {
  try {
    await dataClient.insert("BrandzyAiUsage", {
      orgId,
      actorMemberId,
      provider: result.provider,
      model: result.model,
      task,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      durationMs: result.durationMs,
      outcome: result.ok ? "completed" : result.errorCode || "failed",
      estimatedCostUsd: result.estimatedCostUsd,
    });
    if (result.ok && (result.promptTokens + result.completionTokens) > 0) {
      const credits = Math.max(1, Math.ceil((result.promptTokens + result.completionTokens) / 1000));
      const entryKey = `${orgId}:ai:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
      const appendOnlyHash = await sha256Hex(`${entryKey}:${-credits}:${task}`);
      await dataClient.insert("BrandzyCreditLedger", {
        orgId,
        entryKey,
        delta: -credits,
        reason: `ai_${task}`,
        referenceId: `${result.provider}:${result.model}`,
        appendOnlyHash,
      });
    }
  } catch {
    // Telemetry failure must never mask the primary result
  }
}

export async function getAiProviderStatus(
  deps: Pick<AiOrchestratorDeps, "getSecret"> = {}
) {
  const getSecret = deps.getSecret || getBrandzySecret;
  const [geminiKey, openRouterKey, nemotronEnabled] = await Promise.all([
    getSecret("GEMINI_API_KEY"),
    getSecret("OPENROUTER_API_KEY"),
    getSecret("NEMOTRON_ENABLED"),
  ]);
  return {
    gemini: { configured: Boolean(geminiKey), defaultModel: "gemini-2.5-flash" },
    openrouter: { configured: Boolean(openRouterKey), defaultModel: "qwen/qwen-2.5-72b-instruct" },
    nemotronCritic: {
      configured: Boolean(openRouterKey),
      enabled: Boolean(openRouterKey) && String(nemotronEnabled).toLowerCase() === "true",
      defaultModel: "nvidia/llama-3.1-nemotron-70b-instruct",
    },
    timeoutBudgetMs: 11_000,
  };
}

/**
 * Calls Gemini with a strict 11s timeout budget (fits inside Wix 14s ceiling).
 */
export async function callGemini(params: {
  orgId: string;
  actorMemberId: string;
  task: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
  deps?: AiOrchestratorDeps;
}): Promise<AiCallResult> {
  const started = Date.now();
  const getSecret = params.deps?.getSecret || getBrandzySecret;
  const fetchImpl = params.deps?.fetchImpl || fetch;
  const dataClient = params.deps?.dataClient || elevatedData;
  const model = params.model || (await getSecret("GEMINI_PRIMARY_MODEL")) || "gemini-2.5-flash";

  const apiKey = await getSecret("GEMINI_API_KEY");
  if (!apiKey) {
    const res: AiCallResult = {
      ok: false,
      provider: "none",
      model,
      text: "",
      promptTokens: 0,
      completionTokens: 0,
      durationMs: Date.now() - started,
      estimatedCostUsd: 0,
      errorCode: "provider_unconfigured",
      errorMessage: "GEMINI_API_KEY is not configured in Wix Secrets Manager. Brandzy will not fabricate AI output.",
    };
    await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
    return res;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11_000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: params.prompt }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 1200 },
    };
    if (params.systemInstruction) {
      body.systemInstruction = { parts: [{ text: params.systemInstruction }] };
    }
    const resp = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const res: AiCallResult = {
        ok: false,
        provider: "gemini",
        model,
        text: "",
        promptTokens: 0,
        completionTokens: 0,
        durationMs: Date.now() - started,
        estimatedCostUsd: 0,
        errorCode: "upstream_error",
        errorMessage: `Gemini returned HTTP ${resp.status}`,
      };
      await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
      return res;
    }
    const json: any = await resp.json();
    const text = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
    const promptTokens = Number(json?.usageMetadata?.promptTokenCount || 0);
    const completionTokens = Number(json?.usageMetadata?.candidatesTokenCount || 0);
    const estimatedCostUsd = Number(((promptTokens * 0.3 + completionTokens * 2.5) / 1_000_000).toFixed(6));
    const res: AiCallResult = {
      ok: true,
      provider: "gemini",
      model,
      text,
      promptTokens,
      completionTokens,
      durationMs: Date.now() - started,
      estimatedCostUsd,
    };
    await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
    return res;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const res: AiCallResult = {
      ok: false,
      provider: "gemini",
      model,
      text: "",
      promptTokens: 0,
      completionTokens: 0,
      durationMs: Date.now() - started,
      estimatedCostUsd: 0,
      errorCode: isAbort ? "timeout" : "upstream_error",
      errorMessage: isAbort ? "AI request exceeded 11s Wix timeout budget; queue as background job." : (err instanceof Error ? err.message : "AI call failed"),
    };
    await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls OpenRouter (creative copy generation or Nemotron Governance Critic).
 */
export async function callOpenRouter(params: {
  orgId: string;
  actorMemberId: string;
  task: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
  providerLabel?: "openrouter" | "openrouter-nemotron";
  requireCriticFlag?: boolean;
  deps?: AiOrchestratorDeps;
}): Promise<AiCallResult> {
  const started = Date.now();
  const getSecret = params.deps?.getSecret || getBrandzySecret;
  const fetchImpl = params.deps?.fetchImpl || fetch;
  const dataClient = params.deps?.dataClient || elevatedData;
  const provider = params.providerLabel || "openrouter";
  const model =
    params.model ||
    (provider === "openrouter-nemotron"
      ? (await getSecret("OPENROUTER_NEMOTRON_MODEL")) || "nvidia/llama-3.1-nemotron-70b-instruct"
      : (await getSecret("OPENROUTER_CREATIVE_MODEL")) || "qwen/qwen-2.5-72b-instruct");

  if (params.requireCriticFlag) {
    const enabled = String((await getSecret("NEMOTRON_ENABLED")) || "").toLowerCase() === "true";
    if (!enabled) {
      const res: AiCallResult = {
        ok: false,
        provider,
        model,
        text: "",
        promptTokens: 0,
        completionTokens: 0,
        durationMs: Date.now() - started,
        estimatedCostUsd: 0,
        errorCode: "critic_disabled",
        errorMessage: "Governance critic is disabled (NEMOTRON_ENABLED is not true). Brandzy will not simulate a review.",
      };
      await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
      return res;
    }
  }

  const apiKey = await getSecret("OPENROUTER_API_KEY");
  if (!apiKey) {
    const res: AiCallResult = {
      ok: false,
      provider: "none",
      model,
      text: "",
      promptTokens: 0,
      completionTokens: 0,
      durationMs: Date.now() - started,
      estimatedCostUsd: 0,
      errorCode: "provider_unconfigured",
      errorMessage: "OPENROUTER_API_KEY is not configured in Wix Secrets Manager.",
    };
    await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
    return res;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11_000);
  try {
    const messages = [
      ...(params.systemInstruction ? [{ role: "system", content: params.systemInstruction }] : []),
      { role: "user", content: params.prompt },
    ];
    const resp = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "X-Title": "Brandzy",
      },
      body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: 1200 }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const res: AiCallResult = {
        ok: false,
        provider,
        model,
        text: "",
        promptTokens: 0,
        completionTokens: 0,
        durationMs: Date.now() - started,
        estimatedCostUsd: 0,
        errorCode: "upstream_error",
        errorMessage: `OpenRouter returned HTTP ${resp.status}`,
      };
      await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
      return res;
    }
    const json: any = await resp.json();
    const text = String(json?.choices?.[0]?.message?.content || "");
    const promptTokens = Number(json?.usage?.prompt_tokens || 0);
    const completionTokens = Number(json?.usage?.completion_tokens || 0);
    const estimatedCostUsd = Number(((promptTokens * 0.4 + completionTokens * 0.8) / 1_000_000).toFixed(6));
    const res: AiCallResult = {
      ok: true,
      provider,
      model,
      text,
      promptTokens,
      completionTokens,
      durationMs: Date.now() - started,
      estimatedCostUsd,
    };
    await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
    return res;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const res: AiCallResult = {
      ok: false,
      provider,
      model,
      text: "",
      promptTokens: 0,
      completionTokens: 0,
      durationMs: Date.now() - started,
      estimatedCostUsd: 0,
      errorCode: isAbort ? "timeout" : "upstream_error",
      errorMessage: isAbort ? "OpenRouter request timed out within 11s budget." : (err instanceof Error ? err.message : "OpenRouter call failed"),
    };
    await logAiUsage(params.orgId, params.actorMemberId, params.task, res, dataClient);
    return res;
  } finally {
    clearTimeout(timer);
  }
}
