import { GoogleGenAI, Type } from '@google/genai';
import { z, type ZodSchema } from 'zod';
import { config } from '../../config.js';
import { getModel, estimateCostUsd, type GeminiTask } from '../../services/gemini-registry.js';
import type {
  AIProviderAdapter,
  AIGenerationOptions,
  GenerateWithToolsResult,
  LiveEphemeralToken,
  ProviderUsage,
  SpeechResult,
  ToolCallRequest,
  ToolDeclaration,
  TranscriptionResult,
} from './ai-provider.interface.js';
import { AIProviderError } from './openai-compatible.adapter.js';

/**
 * Real Gemini provider adapter (primary Brandzy provider).
 *
 * Uses the official @google/genai SDK with generateContent:
 *  - text, structured output (responseJsonSchema from Zod), function calling
 *  - transcription via inline audio (< 20 MB), TTS, usageMetadata accounting
 *  - Live ephemeral tokens for browser WebSocket sessions (permanent key
 *    never leaves the server)
 *
 * Every failure mode throws AIProviderError — the adapter never falls back
 * to mock output. Callers (orchestrator) decide about explicit fallbacks.
 */
export class GeminiAIAdapter implements AIProviderAdapter {
  public readonly providerName = 'gemini';
  private readonly client: GoogleGenAI;
  private lastUsage: ProviderUsage | null = null;

  constructor(apiKey?: string, private readonly timeoutMs: number = config.GEMINI_TIMEOUT_MS) {
    const key = apiKey ?? config.GEMINI_API_KEY;
    if (!key) {
      throw new AIProviderError('GEMINI_API_KEY is missing. Configure the server-side key or use AI_PROVIDER=mock.', {
        statusCode: 500,
        provider: this.providerName,
      });
    }
    this.client = new GoogleGenAI({ apiKey: key });
  }

  public getLastUsage(): ProviderUsage | null {
    return this.lastUsage;
  }

  private rememberUsage(task: GeminiTask, model: string, usageMetadata: any): void {
    if (!usageMetadata) {
      this.lastUsage = null;
      return;
    }
    const promptTokens = Number(usageMetadata.promptTokenCount ?? 0);
    const completionTokens = Number(usageMetadata.candidatesTokenCount ?? 0);
    const thoughtTokens = usageMetadata.thoughtsTokenCount != null ? Number(usageMetadata.thoughtsTokenCount) : null;
    // Thought tokens are billed as output; include them in the total.
    const outputAll = completionTokens + (thoughtTokens ?? 0);
    this.lastUsage = {
      promptTokens,
      completionTokens: outputAll,
      totalTokens: promptTokens + outputAll,
      model,
      thoughtTokens,
      cachedTokens: usageMetadata.cachedContentTokenCount != null ? Number(usageMetadata.cachedContentTokenCount) : null,
      estimatedCostUsd: estimateCostUsd(task, promptTokens, outputAll),
    };
  }

  private normalizeError(err: any, op: string): never {
    const status = Number(err?.status ?? err?.statusCode ?? err?.code ?? 502);
    const message = String(err?.message || err);
    if (/API key|API_KEY|401|403|PERMISSION_DENIED|UNAUTHENTICATED/i.test(message) || status === 401 || status === 403) {
      throw new AIProviderError(`Gemini authentication failed during ${op}: invalid or revoked key.`, {
        statusCode: 502,
        provider: this.providerName,
      });
    }
    if (status === 404 || /NOT_FOUND|not found.*[Mm]odel/i.test(message)) {
      throw new AIProviderError(
        `Gemini model unavailable during ${op}. Confirm the model ID for this project in Google AI Studio.`,
        { statusCode: 502, provider: this.providerName }
      );
    }
    const retryable = status === 429 || status === 408 || status >= 500;
    throw new AIProviderError(`Gemini ${op} failed (status ${status}): ${message.slice(0, 300)}`, {
      statusCode: status >= 400 && status < 600 ? status : 502,
      retryable,
      provider: this.providerName,
    });
  }

  private async withTimeout<T>(op: string, work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new AIProviderError(`Gemini ${op} timed out after ${this.timeoutMs}ms.`, {
              statusCode: 504,
              retryable: true,
              provider: this.providerName,
            })
          );
        }, this.timeoutMs);
      });
      return await Promise.race([work, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async withRetries<T>(op: string, work: () => Promise<T>, maxRetries = 2): Promise<T> {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= Math.max(1, maxRetries + 1); attempt++) {
      try {
        return await this.withTimeout(op, work());
      } catch (err) {
        lastErr = err;
        if (err instanceof AIProviderError && err.retryable && attempt <= maxRetries) {
          await new Promise((r) => setTimeout(r, 500 * attempt));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  public async generateText(prompt: string, options?: AIGenerationOptions): Promise<string> {
    const model = config.GEMINI_PRIMARY_MODEL;
    try {
      const response = await this.withRetries('generateText', () =>
        this.client.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(options?.systemPrompt ? { systemInstruction: options.systemPrompt } : {}),
            ...(options?.maxTokens ? { maxOutputTokens: options.maxTokens } : { maxOutputTokens: config.GEMINI_MAX_OUTPUT_TOKENS }),
            ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
          },
        })
      );
      this.rememberUsage('primary', model, (response as any).usageMetadata);
      return (response as any).text ?? '';
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      this.normalizeError(err, 'generateText');
    }
  }

  public async generateStructured<T>(prompt: string, schema: ZodSchema<T>, options?: AIGenerationOptions): Promise<T> {
    // Route complex strategy work to the reasoning model when the caller
    // signals it via maxTokens budget pressure is not available; callers
    // choose explicitly through generateWithTools or model override below.
    const model = options?.maxTokens && options.maxTokens > 6000 ? config.GEMINI_REASONING_MODEL : config.GEMINI_PRIMARY_MODEL;
    const task: GeminiTask = model === config.GEMINI_REASONING_MODEL ? 'reasoning' : 'primary';
    let jsonSchema: Record<string, unknown>;
    try {
      // Zod 4 native JSON Schema. zod-to-json-schema v3 does not understand
      // Zod 4 schemas and silently emits an empty `{ $schema }` object,
      // leaving Gemini unconstrained so every structured call then fails the
      // Zod validation below and degrades to the deterministic fallback.
      jsonSchema = z.toJSONSchema(schema as any) as Record<string, unknown>;
    } catch (err: any) {
      throw new AIProviderError(`Untranslatable response schema: ${err?.message || err}`, {
        statusCode: 500,
        provider: this.providerName,
      });
    }
    try {
      const response = await this.withRetries('generateStructured', () =>
        this.client.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(options?.systemPrompt ? { systemInstruction: options.systemPrompt } : {}),
            responseMimeType: 'application/json',
            responseJsonSchema: jsonSchema as any,
            ...(options?.maxTokens ? { maxOutputTokens: options.maxTokens } : { maxOutputTokens: config.GEMINI_MAX_OUTPUT_TOKENS }),
            ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
          },
        })
      );
      this.rememberUsage(task, model, (response as any).usageMetadata);
      const text = (response as any).text ?? '';
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new AIProviderError('Gemini returned non-JSON for a structured request.', {
          statusCode: 502,
          retryable: true,
          provider: this.providerName,
        });
      }
      // Zod is the final authority — an invalid payload is a provider
      // failure, never stored or acted upon.
      return schema.parse(parsed);
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      // Zod validation errors surface here: invalid model output is a 502,
      // retryable once by the orchestrator when configured.
      const retryable = (err as any)?.name === 'ZodError';
      if (retryable) {
        throw new AIProviderError(`Gemini output failed schema validation: ${(err as any).message?.slice(0, 300)}`, {
          statusCode: 502,
          retryable: true,
          provider: this.providerName,
        });
      }
      this.normalizeError(err, 'generateStructured');
    }
  }

  public async generateWithTools(
    prompt: string,
    tools: ToolDeclaration[],
    options?: AIGenerationOptions & { maxRounds?: number; execute?: (call: ToolCallRequest) => Promise<unknown> }
  ): Promise<GenerateWithToolsResult> {
    const model = config.GEMINI_PRIMARY_MODEL;
    const maxRounds = Math.max(1, Math.min(12, options?.maxRounds ?? config.GEMINI_MAX_TOOL_ROUNDS));
    const functionDeclarations = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters as any,
    }));
    // Conversation state is Brandzy-owned: we rebuild `contents` each round
    // from our own history (works with store=false by design).
    const contents: any[] = [{ role: 'user', parts: [{ text: prompt }] }];
    const allCalls: ToolCallRequest[] = [];
    try {
      for (let round = 1; round <= maxRounds; round++) {
        const response: any = await this.withRetries('generateWithTools', () =>
          this.client.models.generateContent({
            model,
            contents,
            config: {
              ...(options?.systemPrompt ? { systemInstruction: options.systemPrompt } : {}),
              tools: [{ functionDeclarations }],
              maxOutputTokens: options?.maxTokens ?? config.GEMINI_MAX_OUTPUT_TOKENS,
              ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
            },
          })
        );
        this.rememberUsage('primary', model, response.usageMetadata);
        const calls: ToolCallRequest[] = (response.functionCalls ?? []).map((c: any) => ({
          name: String(c.name),
          args: (c.args ?? {}) as Record<string, unknown>,
        }));
        const text: string = response.text ?? '';
        // Record the model's turn for the next round. Gemini 3 attaches a
        // `thoughtSignature` to each functionCall part and rejects the
        // follow-up turn when it is missing (HTTP 400 "Function call is
        // missing a thought_signature"), so the raw candidate parts are
        // echoed verbatim instead of being rebuilt from `functionCalls`.
        const rawParts: any[] = (response?.candidates?.[0]?.content?.parts ?? []) as any[];
        const modelParts: any[] =
          rawParts.length > 0
            ? rawParts.filter((p) => p?.text || p?.functionCall).map((p) => ({ ...p }))
            : [
                ...(text ? [{ text }] : []),
                ...(response.functionCalls ?? []).map((c: any) => ({ functionCall: c })),
              ];
        if (modelParts.length > 0) contents.push({ role: 'model', parts: modelParts });
        if (calls.length === 0) return { text, toolCalls: allCalls };
        if (!options?.execute) {
          // No executor: report proposals; the Tool Gateway runs them and
          // re-invokes with results through a follow-up call.
          return { text, toolCalls: [...allCalls, ...calls] };
        }
        for (const call of calls) {
          allCalls.push(call);
          let result: unknown;
          try {
            result = await options.execute(call);
          } catch (toolErr: any) {
            result = { error: toolErr?.message || String(toolErr) };
          }
          contents.push({
            role: 'user',
            parts: [{ functionResponse: { name: call.name, response: { result } } }],
          });
        }
      }
      return { text: '', toolCalls: allCalls };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      this.normalizeError(err, 'generateWithTools');
    }
  }

  public async transcribeAudio(
    audioBuffer: Buffer,
    mimeType: string,
    options?: { correlationId?: string; languageHint?: string }
  ): Promise<TranscriptionResult> {
    const MAX_INLINE = 20 * 1024 * 1024;
    if (audioBuffer.length === 0) throw new AIProviderError('Empty audio buffer.', { statusCode: 400, provider: this.providerName });
    if (audioBuffer.length > MAX_INLINE) {
      throw new AIProviderError('Audio exceeds the 20 MB inline limit. Split voice notes before uploading.', {
        statusCode: 413,
        provider: this.providerName,
      });
    }
    const model = config.GEMINI_TRANSCRIPTION_MODEL;
    const schema = {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING },
        languageCode: { type: Type.STRING },
      },
      required: ['text'],
    };
    try {
      const response: any = await this.withRetries('transcribeAudio', () =>
        this.client.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType, data: audioBuffer.toString('base64') } },
                {
                  text:
                    'Transcribe this audio verbatim. Do not clean up, summarize, or change the meaning. ' +
                    (options?.languageHint ? `The speaker may use this language: ${options.languageHint}. ` : '') +
                    'Detect code-switching (e.g. Hinglish) and transcribe words as spoken. ' +
                    'Return JSON: {"text": "<verbatim transcript>", "languageCode": "<bcp47 or null>"}.',
                },
              ],
            },
          ],
          config: { responseMimeType: 'application/json', responseJsonSchema: schema },
        })
      );
      this.rememberUsage('transcription', model, response.usageMetadata);
      let parsed: { text?: string; languageCode?: string };
      try {
        parsed = JSON.parse(response.text ?? '{}');
      } catch {
        throw new AIProviderError('Transcription model returned unparseable output.', {
          statusCode: 502,
          retryable: true,
          provider: this.providerName,
        });
      }
      return {
        text: String(parsed.text ?? ''),
        durationSeconds: Math.max(1, Math.round(audioBuffer.length / 16000)),
        // Gemini's basic transcription does not report word confidence —
        // null is honest; never invent a score.
        confidence: null,
        language: parsed.languageCode || options?.languageHint,
        provider: this.providerName,
        verified: true,
      };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      this.normalizeError(err, 'transcribeAudio');
    }
  }

  public async synthesizeSpeech(
    text: string,
    options?: { voice?: string; languageCode?: string; correlationId?: string }
  ): Promise<SpeechResult> {
    const clean = text.trim().slice(0, 5000);
    if (!clean) throw new AIProviderError('Nothing to speak: empty text.', { statusCode: 400, provider: this.providerName });
    const model = config.GEMINI_TTS_MODEL;
    const voice = options?.voice || 'Kore';
    try {
      const response: any = await this.withRetries('synthesizeSpeech', () =>
        this.client.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: `Say in ${options?.languageCode || 'the same language as the text'}: ${clean}` }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
          } as any,
        })
      );
      this.rememberUsage('tts', model, response.usageMetadata);
      const parts: any[] = response.candidates?.[0]?.content?.parts ?? [];
      const audio = parts.map((p) => p.inlineData?.data).find(Boolean);
      if (!audio) {
        throw new AIProviderError('TTS model returned no audio.', { statusCode: 502, retryable: true, provider: this.providerName });
      }
      return { audioBase64: String(audio), mimeType: 'audio/wav', voice, provider: this.providerName };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      this.normalizeError(err, 'synthesizeSpeech');
    }
  }

  public async createLiveEphemeralToken(options?: { correlationId?: string }): Promise<LiveEphemeralToken> {
    const model = config.GEMINI_LIVE_MODEL;
    try {
      // Ephemeral tokens constrain the browser session without exposing the
      // permanent key. SDK surface: authTokens.create.
      const client: any = this.client;
      if (typeof client.authTokens?.create !== 'function') {
        throw new AIProviderError('This @google/genai version does not expose ephemeral Live tokens.', {
          statusCode: 501,
          provider: this.providerName,
        });
      }
      const token: any = await this.withTimeout('createLiveEphemeralToken', client.authTokens.create({ config: { uses: 1 } } as any));
      const value = String(token?.name ?? token?.token ?? '');
      if (!value) throw new AIProviderError('Live token mint returned empty.', { statusCode: 502, provider: this.providerName });
      return { token: value, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(), model, provider: this.providerName };
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      this.normalizeError(err, 'createLiveEphemeralToken');
    }
  }
}
