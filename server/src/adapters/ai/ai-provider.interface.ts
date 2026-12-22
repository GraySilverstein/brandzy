import type { ZodSchema } from 'zod';

export interface AIGenerationOptions {
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  correlationId?: string;
}

export interface TranscriptionResult {
  text: string;
  durationSeconds: number;
  /**
   * Null when the provider reports no confidence (Whisper) or when the text
   * is a clearly-labeled sample rather than a transcription (mock).
   * Never present a mock sample as a confident transcription.
   */
  confidence: number | null;
  language?: string;
  /** Which adapter produced this result. */
  provider: string;
  /**
   * False when the text is a deterministic sample, NOT a transcription of the
   * audio. Only true when a real speech provider processed the bytes.
   */
  verified: boolean;
}

export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  model: string;
  /** Thinking-model reasoning tokens (Gemini usageMetadata.thoughtsTokenCount). */
  thoughtTokens?: number | null;
  /** Context-cached tokens (Gemini usageMetadata.cachedContentTokenCount). */
  cachedTokens?: number | null;
  /** Estimated USD from the model registry. Null when usage is unknown. */
  estimatedCostUsd?: number | null;
}

export interface AIProviderAdapter {
  readonly providerName: string;

  /**
   * Token usage reported by the provider for the most recent call, or null
   * when the provider/adapter does not surface usage (mock, Whisper).
   * Never estimated — null is honest, a guess would corrupt unit economics.
   */
  getLastUsage?(): ProviderUsage | null;

  generateText(prompt: string, options?: AIGenerationOptions): Promise<string>;

  generateStructured<T>(
    prompt: string,
    schema: ZodSchema<T>,
    options?: AIGenerationOptions
  ): Promise<T>;

  transcribeAudio(
    audioBuffer: Buffer,
    mimeType: string,
    options?: { correlationId?: string; languageHint?: string }
  ): Promise<TranscriptionResult>;

  /**
   * Optional: multi-turn tool use. The model proposes calls; the server-side
   * Tool Gateway executes them (never the model directly). Adapters without
   * function-calling support omit this method and callers must not assume it.
   */
  generateWithTools?(
    prompt: string,
    tools: ToolDeclaration[],
    options?: AIGenerationOptions & {
      maxRounds?: number;
      /**
       * Server-side executor (the Brandzy Tool Gateway). The adapter proposes
       * calls and awaits results; the model never executes anything itself.
       */
      execute?: (call: ToolCallRequest) => Promise<unknown>;
    }
  ): Promise<GenerateWithToolsResult>;

  /**
   * Optional: text-to-speech. Returns base64-encoded audio. Absent until a
   * verified speech model is configured — never synthesized client-side fake.
   */
  synthesizeSpeech?(
    text: string,
    options?: { voice?: string; languageCode?: string; correlationId?: string }
  ): Promise<SpeechResult>;

  /**
   * Optional: short-lived Live API token for browser WebSocket sessions.
   * The permanent API key never leaves the server.
   */
  createLiveEphemeralToken?(options?: { correlationId?: string }): Promise<LiveEphemeralToken>;
}

export interface ToolDeclaration {
  name: string;
  description: string;
  /** JSON Schema (subset) for arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolCallRequest {
  name: string;
  args: Record<string, unknown>;
}

export interface GenerateWithToolsResult {
  text: string;
  toolCalls: ToolCallRequest[];
}

export interface SpeechResult {
  audioBase64: string;
  mimeType: string;
  voice: string;
  provider: string;
}

export interface LiveEphemeralToken {
  token: string;
  expiresAt: string;
  model: string;
  provider: string;
}
