import { config } from '../../config.js';
import { ConnectorAuthError, ConnectorRateLimitError } from '../../connectors/types.js';
import type {
  AIProviderAdapter,
  AIGenerationOptions,
  ProviderUsage,
  TranscriptionResult,
} from './ai-provider.interface.js';
import { AIProviderError } from './openai-compatible.adapter.js';

/**
 * Sarvam AI Saaras speech-to-text adapter.
 *
 * Model id `saaras:v4` (REST, batch, WebSocket) verified 2026-11-07; the
 * realtime partial-transcript stream is a separate beta route and is NOT
 * claimed here. Brandzy-internal language codes (hi, te, ...) are normalised
 * to the BCP-47 codes Sarvam requires (hi-IN, te-IN, ...) — verified live
 * 2026-11-10: bare `hi` is rejected with provider HTTP 400 while `hi-IN`,
 * `te-IN`, `en-IN` succeed and auto-detect (no hint) succeeds. Codes already
 * in BCP-47 form pass through unchanged; anything else is the provider's
 * to reject, not ours to second-guess — except that Telugu-English
 * code-switching accuracy specifically is UNVERIFIED (see provider catalog).
 *
 * No credentials ⇒ constructor throws. The adapter never returns sample
 * text: `verified` is always true on success.
 */

const STT_URL = 'https://api.sarvam.ai/speech-to-text';

/** Brandzy-internal code → Sarvam `language_code`. Live-verified 2026-11-10. */
const SARVAM_LANGUAGE_CODES: Record<string, string> = {
  'en-IN': 'en-IN',
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  bn: 'bn-IN',
  mr: 'mr-IN',
  gu: 'gu-IN',
  pa: 'pa-IN',
  or: 'or-IN',
  as: 'as-IN',
};

export function toSarvamLanguageCode(hint: string): string {
  const clean = hint.trim();
  if (clean.includes('-')) return clean;
  return SARVAM_LANGUAGE_CODES[clean] ?? clean;
}

export class SarvamAIAdapter implements AIProviderAdapter {
  public readonly providerName = 'sarvam';
  private lastUsage: ProviderUsage | null = null;

  constructor(
    private apiKey: string = config.SARVAM_API_KEY || '',
    private model: string = config.SARVAM_MODEL || 'saaras:v4',
    private timeoutMs = 60000
  ) {
    if (!apiKey) {
      throw new AIProviderError('Sarvam API key is missing. Set SARVAM_API_KEY or use a configured provider. Refusing to return sample text as transcription.', {
        statusCode: 500,
        provider: this.providerName,
      });
    }
  }

  public getLastUsage(): ProviderUsage | null {
    return this.lastUsage;
  }

  public async generateText(): Promise<never> {
    throw new AIProviderError('Sarvam adapter provides transcription only.', { statusCode: 500, provider: this.providerName });
  }

  public async generateStructured(): Promise<never> {
    throw new AIProviderError('Sarvam adapter provides transcription only.', { statusCode: 500, provider: this.providerName });
  }

  public async transcribeAudio(
    audioBuffer: Buffer,
    mimeType: string,
    options?: { correlationId?: string; languageHint?: string }
  ): Promise<TranscriptionResult> {
    if (!audioBuffer || audioBuffer.length === 0) {
      throw new AIProviderError('Empty audio buffer.', { statusCode: 400, provider: this.providerName });
    }
    if (audioBuffer.length > 25 * 1024 * 1024) {
      throw new AIProviderError('Audio exceeds the 25 MB single-request limit. Split the recording first.', {
        statusCode: 413,
        provider: this.providerName,
      });
    }
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audioBuffer)], { type: mimeType || 'audio/wav' }), 'audio.wav');
    form.append('model', this.model);
    if (options?.languageHint) form.append('language_code', toSarvamLanguageCode(options.languageHint));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(STT_URL, {
        method: 'POST',
        headers: { 'api-subscription-key': this.apiKey },
        body: form,
        signal: controller.signal,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { raw: text.slice(0, 500) };
      }
      if (res.status === 401 || res.status === 403) {
        throw new AIProviderError('Sarvam rejected the API key (HTTP ' + res.status + ').', { statusCode: 502, provider: this.providerName });
      }
      if (res.status === 429) {
        throw new AIProviderError('Sarvam rate limit reached.', { statusCode: 502, retryable: true, provider: this.providerName });
      }
      if (res.status < 200 || res.status >= 300 || typeof body?.transcript !== 'string') {
        throw new AIProviderError(`Sarvam transcription failed (HTTP ${res.status}).`, {
          statusCode: 502,
          retryable: res.status >= 500,
          provider: this.providerName,
        });
      }
      this.lastUsage = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        model: this.model,
        estimatedCostUsd: null,
      };
      return {
        text: body.transcript,
        durationSeconds: Number.isFinite(Number(body.duration))
          ? Math.max(1, Math.round(Number(body.duration)))
          : Math.max(1, Math.round(audioBuffer.length / 16000)),
        confidence: typeof body.confidence === 'number' ? body.confidence : null,
        language: typeof body.language_code === 'string' ? body.language_code : options?.languageHint,
        provider: this.providerName,
        verified: true,
      };
    } catch (err: any) {
      if (err instanceof AIProviderError) throw err;
      if (err instanceof ConnectorAuthError || err instanceof ConnectorRateLimitError) {
        throw new AIProviderError(err.message, { statusCode: 502, retryable: err instanceof ConnectorRateLimitError, provider: this.providerName });
      }
      if (err?.name === 'AbortError') {
        throw new AIProviderError(`Sarvam request timed out after ${this.timeoutMs}ms.`, { statusCode: 504, retryable: true, provider: this.providerName });
      }
      throw new AIProviderError(`Sarvam network error: ${err?.message || err}`, { statusCode: 502, retryable: true, provider: this.providerName });
    } finally {
      clearTimeout(timer);
    }
  }

  public async synthesizeSpeech(): Promise<never> {
    throw new AIProviderError('Sarvam adapter provides transcription only; synthesis stays on the configured TTS path.', {
      statusCode: 500,
      provider: this.providerName,
    });
  }

  public async createLiveEphemeralToken(): Promise<never> {
    throw new AIProviderError('Sarvam does not issue browser session tokens through this adapter.', {
      statusCode: 500,
      provider: this.providerName,
    });
  }

  public async generateWithTools(): Promise<never> {
    throw new AIProviderError('Sarvam adapter provides transcription only.', { statusCode: 500, provider: this.providerName });
  }
}

export type { AIGenerationOptions };
