import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../middleware/errorHandler.js';
import { OpenAICompatibleAIAdapter } from '../adapters/ai/openai-compatible.adapter.js';
import type { AIProviderAdapter, ProviderUsage } from '../adapters/ai/ai-provider.interface.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { auditService } from './audit.service.js';

/**
 * Creative intelligence gateway (Stage 11).
 *
 * Operational work stays on the product's reasoning provider; open-ended
 * writing — emails, ad copy, social posts, product descriptions — is routed
 * to an open-weight Qwen model through OpenRouter. The two paths share one
 * metered executor (`AIOrchestratorService.meteredCall`), so budget limits,
 * credit accounting, `cost_telemetry` and Langfuse tracing behave identically
 * and the spend is attributed to the requesting organization.
 *
 * The gateway never invents a result: without an OpenRouter key the route
 * answers 503 with setup guidance, and provider failures surface as errors
 * instead of falling back to canned copy.
 */

export const CREATIVE_PROVIDER = 'openrouter';

export type CreativeFormat = 'email' | 'ad_copy' | 'social_post' | 'product_description';

export const CreativeFormatSchema = z.enum(['email', 'ad_copy', 'social_post', 'product_description']);

export const CREATIVE_FORMAT_GUIDANCE: Record<CreativeFormat, string> = {
  email: 'a marketing email: one subject line, a short greeting, 2-3 tight body paragraphs and one call to action',
  ad_copy: 'paid-ad copy: a headline, one supporting line and a call to action',
  social_post: 'a social post: a hook line, 2-4 short lines of body copy, and 3-5 relevant hashtags',
  product_description: 'a product description: one benefit-led opening line followed by 2-3 sentences of detail',
};

const SYSTEM_PROMPT =
  'You are Brandzy, a senior direct-response copywriter for small e-commerce brands. ' +
  'Write specific, concrete copy in the requested format and tone. Never invent prices, discounts, ' +
  'statistics, reviews, certifications or guarantees that were not supplied. If the brief is thin, ' +
  'write copy that is compelling without fabricating facts. Return only the copy itself — no preamble, ' +
  'no explanation, no markdown fences.';

/**
 * Reports the concrete OpenRouter gateway as the provider so `cost_telemetry`
 * attributes creative spend to OpenRouter rather than a generic
 * openai-compatible backend.
 */
class OpenRouterCreativeAdapter extends OpenAICompatibleAIAdapter {
  public readonly providerName: string = CREATIVE_PROVIDER;
}

export function creativeModelId(): string {
  return config.OPENROUTER_CREATIVE_MODEL;
}

export function isCreativeConfigured(): boolean {
  return Boolean(config.OPENROUTER_API_KEY);
}

/**
 * Builds the adapter for one draft. Throws a 503 AppError when the gateway is
 * unconfigured so the route can report setup guidance instead of writing
 * sample copy.
 */
export function buildCreativeAdapter(): AIProviderAdapter {
  if (!config.OPENROUTER_API_KEY) {
    throw new AppError(
      503,
      'CREATIVE_UNAVAILABLE',
      'Creative drafting is not configured (OPENROUTER_API_KEY unset). Add the key on the server; Brandzy will not fabricate copy.'
    );
  }
  const headers: Record<string, string> = { 'X-Title': config.OPENROUTER_APP_NAME || 'Brandzy' };
  if (config.OPENROUTER_SITE_URL) headers['HTTP-Referer'] = config.OPENROUTER_SITE_URL;
  return new OpenRouterCreativeAdapter(
    config.OPENROUTER_API_KEY,
    config.OPENROUTER_BASE_URL,
    creativeModelId(),
    config.CREATIVE_TIMEOUT_MS,
    1,
    headers
  );
}

export interface CreativeDraftInput {
  organizationId: string;
  userId: string;
  topic: string;
  format: CreativeFormat;
  tone?: string;
  audience?: string;
  correlationId?: string;
}

export interface CreativeDraftResult {
  text: string;
  provider: typeof CREATIVE_PROVIDER;
  model: string;
  format: CreativeFormat;
  tone: string | null;
  usage: ProviderUsage | null;
}

function buildPrompt(input: CreativeDraftInput): string {
  return [
    `Write ${CREATIVE_FORMAT_GUIDANCE[input.format]}.`,
    `Topic / brief: ${input.topic}`,
    input.audience ? `Audience: ${input.audience}` : null,
    input.tone ? `Tone: ${input.tone}` : null,
    'Keep it under 220 words. Do not invent facts, prices or claims that are not in the brief.',
  ]
    .filter(Boolean)
    .join('\n');
}

export class OpenRouterCreativeService {
  /** Honest configuration state for operators and health checks. */
  public status(): { configured: boolean; provider: string; model: string; baseUrl: string } {
    return {
      configured: isCreativeConfigured(),
      provider: CREATIVE_PROVIDER,
      model: creativeModelId(),
      baseUrl: config.OPENROUTER_BASE_URL,
    };
  }

  /**
   * One metered creative generation. Token usage reported by OpenRouter is
   * written to `cost_telemetry` by the shared metered executor.
   */
  public async draft(input: CreativeDraftInput): Promise<CreativeDraftResult> {
    const topic = input.topic.trim();
    if (topic.length < 3) {
      throw new AppError(400, 'EMPTY_BRIEF', 'A topic or brief is required to draft creative copy.');
    }

    const adapter = buildCreativeAdapter();
    const model = creativeModelId();
    const prompt = buildPrompt({ ...input, topic });

    const text = await AIOrchestratorService.meteredCall({
      organizationId: input.organizationId,
      userId: input.userId,
      kind: 'generateText',
      feature: 'creative_draft',
      promptChars: prompt.length,
      correlationId: input.correlationId,
      adapter,
      modelLabel: model,
      runWith: (active: AIProviderAdapter) =>
        active.generateText(prompt, {
          systemPrompt: SYSTEM_PROMPT,
          maxTokens: config.CREATIVE_MAX_OUTPUT_TOKENS,
          temperature: 0.8,
          correlationId: input.correlationId,
        }),
    });

    const usage = adapter.getLastUsage?.() ?? null;

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'creative.draft_generated',
      entityType: 'creative_draft',
      entityId: `draft_${Date.now()}`,
      correlationId: input.correlationId,
      details: {
        provider: CREATIVE_PROVIDER,
        model: usage?.model || model,
        format: input.format,
        topicChars: topic.length,
        outputChars: text.length,
      },
    });

    return {
      text,
      provider: CREATIVE_PROVIDER,
      model: usage?.model || model,
      format: input.format,
      tone: input.tone ?? null,
      usage,
    };
  }
}

export const openRouterCreativeService = new OpenRouterCreativeService();
