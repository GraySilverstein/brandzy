import { config } from '../config.js';

/**
 * Gemini model registry (Milestone: Gemini Intelligence).
 *
 * Sources: https://ai.google.dev/gemini-api/docs/models,
 * https://ai.google.dev/gemini-api/docs/pricing (Standard paid tier, USD per
 * 1M tokens, rates through Dec 31 2026 unless noted), and the @google/genai
 * SDK (https://github.com/googleapis/js-genai).
 *
 * Model IDs below are operator-overridable via GEMINI_* env vars and MUST be
 * confirmed for the project in Google AI Studio: Google rotates preview IDs
 * and gates some models per project. An unavailable ID fails closed at call
 * time (AIProviderError) — it never degrades to mock output.
 */
export type GeminiTask = 'primary' | 'reasoning' | 'transcription' | 'tts' | 'live';

export interface ModelEntry {
  task: GeminiTask;
  modelId: string;
  capabilities: string[];
  limitations: string[];
  /** USD per 1M tokens. Transcription/TTS audio billed per minute — see note. */
  inputPerMTokUsd: number;
  outputPerMTokUsd: number;
  availability: 'operator-verified' | 'preview';
  fallback: string;
}

const REGISTRY: Record<GeminiTask, ModelEntry> = {
  primary: {
    task: 'primary',
    modelId: config.GEMINI_PRIMARY_MODEL,
    capabilities: ['generateContent text', 'structured output (responseJsonSchema)', 'function calling', 'usageMetadata incl. thoughts/cached tokens'],
    limitations: ['No provider-side conversation memory when store=false — Brandzy reconstructs history'],
    inputPerMTokUsd: 0.3,
    outputPerMTokUsd: 2.5,
    availability: 'operator-verified',
    fallback: 'AI_FALLBACK_PROVIDER (explicit only; never silent mock)',
  },
  reasoning: {
    task: 'reasoning',
    modelId: config.GEMINI_REASONING_MODEL,
    capabilities: ['long-context reasoning', 'structured output', 'thought tokens surfaced via usageMetadata'],
    limitations: ['Higher latency/cost — routed only for complex strategy work'],
    inputPerMTokUsd: 1.25,
    outputPerMTokUsd: 10.0,
    availability: 'operator-verified',
    fallback: 'primary model',
  },
  transcription: {
    task: 'transcription',
    modelId: config.GEMINI_TRANSCRIPTION_MODEL,
    capabilities: ['audio transcription', 'multilingual incl. Indian languages', 'inline audio < 20MB, Files API above'],
    limitations: ['Audio billed ≈ $0.003/min input; verify per price page'],
    inputPerMTokUsd: 0.3,
    outputPerMTokUsd: 2.5,
    availability: 'operator-verified',
    fallback: 'none — returns labeled sample only via mock path',
  },
  tts: {
    task: 'tts',
    modelId: config.GEMINI_TTS_MODEL,
    capabilities: ['single-speaker TTS', '30 prebuilt voices (e.g. Kore, Puck, Zephyr)', '32 voices incl. multi-speaker on full TTS models'],
    limitations: ['Preview ID — confirm in AI Studio; audio billed per minute'],
    inputPerMTokUsd: 0.5,
    outputPerMTokUsd: 9.0,
    availability: 'preview',
    fallback: 'none — 501 until a verified TTS model is configured',
  },
  live: {
    task: 'live',
    modelId: config.GEMINI_LIVE_MODEL,
    capabilities: ['bidirectional streaming', 'ephemeral browser tokens via authTokens.create', 'interruption handling'],
    limitations: ['Preview ID — confirm in AI Studio; audio billed per minute both directions'],
    inputPerMTokUsd: 0.75,
    outputPerMTokUsd: 4.5,
    availability: 'preview',
    fallback: 'none — chunked voice notes + TTS playback until Live is keyed',
  },
};

export function getModel(task: GeminiTask): ModelEntry {
  return REGISTRY[task];
}

export function listModels(): ModelEntry[] {
  return Object.values(REGISTRY);
}

/** Estimated USD cost from token usage. Null inputs → null (never guessed). */
export function estimateCostUsd(
  task: GeminiTask,
  inputTokens: number | null | undefined,
  outputTokens: number | null | undefined
): number | null {
  if (inputTokens == null || outputTokens == null) return null;
  const m = REGISTRY[task];
  return (inputTokens * m.inputPerMTokUsd + outputTokens * m.outputPerMTokUsd) / 1_000_000;
}
