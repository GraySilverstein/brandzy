import type { ZodSchema } from 'zod';
import type {
  AIProviderAdapter,
  AIGenerationOptions,
  GenerateWithToolsResult,
  ProviderUsage,
  ToolCallRequest,
  ToolDeclaration,
  TranscriptionResult,
} from './ai-provider.interface.js';

export class AIProviderError extends Error {
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly provider: string;
  constructor(message: string, opts: { statusCode?: number; retryable?: boolean; provider?: string } = {}) {
    super(message);
    this.name = 'AIProviderError';
    this.statusCode = opts.statusCode ?? 502;
    this.retryable = opts.retryable ?? false;
    this.provider = opts.provider ?? 'openai-compatible';
  }
}

/**
 * OpenAI-compatible chat + transcription adapter with explicit failure modes.
 *
 * Design rule: NEVER silently fall back to the deterministic mock. When a key
 * is configured, failures throw AIProviderError so callers surface them
 * honestly (HTTP 502 with provider status) instead of presenting mock output
 * as a real model result. The mock adapter is only used when the orchestrator
 * explicitly selects it (AI_PROVIDER=mock or no key configured).
 */
export class OpenAICompatibleAIAdapter implements AIProviderAdapter {
  // Widened to `string` so a sub-class can report the concrete gateway it
  // speaks to (e.g. `openrouter`), which is what cost telemetry attributes.
  public readonly providerName: string = 'openai-compatible';

  constructor(
    private apiKey: string,
    private baseUrl: string = 'https://api.openai.com/v1',
    private model: string = 'gpt-4o-mini',
    private timeoutMs: number = 20000,
    private maxRetries: number = 2,
    /** Static request headers (e.g. OpenRouter attribution). Never secrets. */
    private extraHeaders: Record<string, string> = {}
  ) {
    if (!apiKey) throw new AIProviderError('AI API key is missing for openai-compatible provider.', { statusCode: 500, provider: this.providerName });
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
    const ms = timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new AIProviderError(`AI provider request timed out after ${ms}ms.`, { statusCode: 504, retryable: true, provider: this.providerName });
      }
      throw new AIProviderError(`AI provider network error: ${err?.message || err}`, { statusCode: 502, retryable: true, provider: this.providerName });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One chat-completions round. Returns the assistant message verbatim so
   * tool-calling callers can read `tool_calls`; `content` may legitimately be
   * null/empty when the model only emits tool calls, so this deliberately does
   * not enforce a text body.
   */
  private async postChatMessage(payload: Record<string, unknown>): Promise<{ message: any; data: any }> {
    let lastErr: unknown = null;
    const attempts = Math.max(1, Math.min(4, this.maxRetries + 1));
    for (let attempt = 1; attempt <= attempts; attempt++) {
      let response: Response;
      try {
        response = await this.fetchWithTimeout(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            ...this.extraHeaders,
          },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        lastErr = err;
        if (err instanceof AIProviderError && err.retryable && attempt < attempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        throw err;
      }

      if (response.status === 401 || response.status === 403) {
        throw new AIProviderError('AI provider authentication failed (invalid or revoked API key).', { statusCode: 502, provider: this.providerName });
      }
      if (response.status === 429) {
        lastErr = new AIProviderError('AI provider rate limit exceeded.', { statusCode: 502, retryable: true, provider: this.providerName });
        if (attempt < attempts) {
          await new Promise((r) => setTimeout(r, 800 * attempt));
          continue;
        }
        throw lastErr;
      }
      if (response.status >= 500) {
        lastErr = new AIProviderError(`AI provider returned HTTP ${response.status}.`, { statusCode: 502, retryable: true, provider: this.providerName });
        if (attempt < attempts) {
          await new Promise((r) => setTimeout(r, 500 * attempt));
          continue;
        }
        throw lastErr;
      }
      if (!response.ok) {
        throw new AIProviderError(`AI provider returned HTTP ${response.status}.`, { statusCode: 502, provider: this.providerName });
      }

      let data: any;
      try {
        data = await response.json();
      } catch {
        throw new AIProviderError('AI provider returned a malformed (non-JSON) response.', { statusCode: 502, provider: this.providerName });
      }
      const message = data?.choices?.[0]?.message;
      if (!message || typeof message !== 'object') {
        throw new AIProviderError('AI provider returned an empty or malformed completion.', { statusCode: 502, provider: this.providerName });
      }
      // Capture provider-reported token usage for cost metering. Only set
      // when the provider actually reports numeric usage — never estimate.
      const u = data?.usage;
      this.lastUsage =
        u && Number.isFinite(u.prompt_tokens) && Number.isFinite(u.completion_tokens)
          ? {
              promptTokens: u.prompt_tokens,
              completionTokens: u.completion_tokens,
              totalTokens: Number.isFinite(u.total_tokens) ? u.total_tokens : u.prompt_tokens + u.completion_tokens,
              model: typeof data?.model === 'string' ? data.model : this.model,
            }
          : null;
      return { message, data };
    }
    throw lastErr instanceof Error ? lastErr : new AIProviderError('AI provider request failed.', { statusCode: 502, provider: this.providerName });
  }

  /** Text-only round: a completion with no content is an error here. */
  private async postChat(payload: Record<string, unknown>): Promise<any> {
    const { message, data } = await this.postChatMessage(payload);
    const content = message?.content;
    if (typeof content !== 'string' || content.length === 0) {
      throw new AIProviderError('AI provider returned an empty or malformed completion.', { statusCode: 502, provider: this.providerName });
    }
    return { content, raw: data };
  }

  private lastUsage: ProviderUsage | null = null;

  public getLastUsage(): ProviderUsage | null {
    return this.lastUsage;
  }

  public async generateText(prompt: string, options?: AIGenerationOptions): Promise<string> {
    const { content } = await this.postChat({
      model: this.model,
      messages: [
        { role: 'system', content: options?.systemPrompt || 'You are Brandzy AI marketing operator. Ground every claim in the provided business context. Never invent revenue, customers, or performance.' },
        { role: 'user', content: prompt },
      ],
      temperature: options?.temperature ?? 0.7,
      max_tokens: Math.min(options?.maxTokens ?? 1200, 4000),
    });
    return content;
  }

  public async generateStructured<T>(
    prompt: string,
    schema: ZodSchema<T>,
    options?: AIGenerationOptions
  ): Promise<T> {
    const text = await this.generateText(
      `${prompt}\n\nIMPORTANT: Return ONLY a valid JSON object matching the requested schema. Do not enclose in markdown or backticks.`,
      options
    );
    const cleanJson = text.replace(/^```json\s*/, '').replace(/```\s*$/, '').trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(cleanJson);
    } catch {
      throw new AIProviderError('AI provider returned malformed JSON for structured output.', { statusCode: 502, provider: this.providerName });
    }
    try {
      return schema.parse(parsed);
    } catch (err: any) {
      throw new AIProviderError(`AI provider output failed schema validation: ${err?.message || 'invalid shape'}`, { statusCode: 502, provider: this.providerName });
    }
  }

  /**
   * Multi-turn tool calling over the OpenAI-compatible wire format (used by
   * OpenRouter). The model only proposes calls; `options.execute` is the Brandzy
   * gateway, so nothing the model asks for runs by itself. Arguments that are
   * not valid JSON are dropped to `{}` and the gateway rejects them on schema
   * validation — never repaired into something plausible.
   */
  public async generateWithTools(
    prompt: string,
    tools: ToolDeclaration[],
    options?: AIGenerationOptions & {
      maxRounds?: number;
      execute?: (call: ToolCallRequest) => Promise<unknown>;
    }
  ): Promise<GenerateWithToolsResult> {
    const maxRounds = Math.max(1, Math.min(12, options?.maxRounds ?? 4));
    const messages: any[] = [
      {
        role: 'system',
        content:
          options?.systemPrompt ||
          'You are a constrained AI critic inside Brandzy. Use the provided tools to verify claims. Never invent identifiers, legal text or business evidence.',
      },
      { role: 'user', content: prompt },
    ];
    const allCalls: ToolCallRequest[] = [];
    const declared = tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));

    for (let round = 1; round <= maxRounds; round++) {
      const { message } = await this.postChatMessage({
        model: this.model,
        messages,
        temperature: options?.temperature ?? 0.2,
        max_tokens: Math.min(options?.maxTokens ?? 1200, 8000),
        ...(declared.length > 0 ? { tools: declared, tool_choice: 'auto' } : {}),
      });

      const text = typeof message?.content === 'string' ? message.content : '';
      const rawCalls: any[] = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
      const calls: ToolCallRequest[] = rawCalls.map((raw: any) => {
        let args: Record<string, unknown> = {};
        try {
          const parsed = typeof raw?.function?.arguments === 'string' ? JSON.parse(raw.function.arguments) : raw?.function?.arguments;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
        } catch {
          args = {};
        }
        return { name: String(raw?.function?.name ?? ''), args };
      });

      if (calls.length === 0) return { text, toolCalls: allCalls };

      // Echo the assistant turn (including tool_calls) before supplying results.
      messages.push({ role: 'assistant', content: text || null, tool_calls: rawCalls });

      if (!options?.execute) {
        return { text, toolCalls: [...allCalls, ...calls] };
      }

      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        allCalls.push(call);
        let result: unknown;
        try {
          result = await options.execute(call);
        } catch (toolErr: any) {
          result = { error: toolErr?.message || String(toolErr) };
        }
        messages.push({
          role: 'tool',
          tool_call_id: String(rawCalls[i]?.id ?? `call_${round}_${i}`),
          content: JSON.stringify(result ?? null),
        });
      }
    }

    // Round budget exhausted: report proposals, never a fabricated completion.
    return { text: '', toolCalls: allCalls };
  }

  public async transcribeAudio(
    audioBuffer: Buffer,
    mimeType: string,
    _options?: { correlationId?: string }
  ): Promise<TranscriptionResult> {
    const formData = new FormData();
    const blob = new Blob([audioBuffer], { type: mimeType });
    formData.append('file', blob, 'audio.wav');
    formData.append('model', 'whisper-1');

    let response: Response;
    try {
      response = await this.fetchWithTimeout(`${this.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: formData,
      });
    } catch (err) {
      throw err;
    }

    if (response.status === 401 || response.status === 403) {
      throw new AIProviderError('Speech provider authentication failed (invalid API key).', { statusCode: 502, provider: this.providerName });
    }
    if (!response.ok) {
      throw new AIProviderError(`Speech provider returned HTTP ${response.status}.`, { statusCode: 502, retryable: response.status >= 500 || response.status === 429, provider: this.providerName });
    }
    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new AIProviderError('Speech provider returned a malformed response.', { statusCode: 502, provider: this.providerName });
    }
    if (typeof data?.text !== 'string' || data.text.length === 0) {
      throw new AIProviderError('Speech provider returned empty transcription.', { statusCode: 502, provider: this.providerName });
    }
    return {
      // Whisper returns no word confidence; null is honest, 0.95 would be fabricated.
      text: data.text,
      durationSeconds: Math.max(5, Math.round(audioBuffer.length / 16000)),
      confidence: null,
      language: 'en',
      provider: 'whisper-1',
      verified: true,
    };
  }
}
