/**
 * Brandzy AI provider catalog — verified model identifiers and observed rates.
 *
 * Verification date: 2026-11-07 (web-verified against provider docs and
 * OpenRouter listings; source URLs in the phase report).
 *
 * HARD RULES:
 *  - Model IDs here are routing defaults. Operators override via env
 *    (GEMINI_*, AI_*); an unavailable ID fails closed at call time and never
 *    degrades to mock output.
 *  - Prices are OBSERVED LIST RATES for pre-generation estimation and
 *    internal simulation only. They are not billing authority: provider
 *    invoices govern, OpenRouter rates vary by serving provider, and several
 *    Gemini rates are explicitly time-bounded (see notes). Never present
 *    these to a customer as a charge.
 *  - Anything marked `verified: false` was not confirmable and must not be
 *    relied on in copy, estimates, or routing decisions.
 */

export interface CatalogEntry {
  /** Exact model string to send in API calls. */
  modelId: string;
  /** Where the call goes. */
  route: string;
  /** Observed list price in own words (units vary by modality). */
  observedPrice: string;
  /** USD-normalised planning rate where one exists; null when not normalisable. */
  planningRateUsd?: { per: string; amount: number };
  capabilities: string[];
  limitations: string[];
  verified: boolean;
  verifiedAsOf: string;
}

const AS_OF = '2026-11-07';

export const PROVIDER_CATALOG: Record<string, CatalogEntry> = {
  stt_sarvam: {
    modelId: 'saaras:v4',
    route: 'POST https://api.sarvam.ai/speech-to-text (REST), POST /speech-to-text/job/v1 (batch), wss://api.sarvam.ai/speech-to-text/ws (streaming)',
    observedPrice: 'INR 0.49/min pay-as-you-go (Pro 0.45, Growth 0.41), billed per second; batch diarization INR 0.59/0.54/0.50',
    planningRateUsd: undefined,
    capabilities: ['22 Indian languages plus English', 'documented code-mix support (Hindi-English examples)', 'streaming, batch and realtime routes'],
    limitations: [
      'saarika:v2.5 is deprecated — not for new integrations',
      'Realtime partial-transcript streaming is a separate beta route (saaras:v3-realtime)',
      'Telugu-English code-switching performance specifically is UNVERIFIED (languages confirmed, that pairing is not)',
      'INR pricing is not USD-normalised here; convert at reconciliation time, never at estimate time',
    ],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  image_premium: {
    modelId: 'qwen/qwen-image-2.1-pro',
    route: 'POST https://openrouter.ai/api/v1/images with {model} (served by Alibaba Cloud International)',
    observedPrice: '$0.046 per generated image (1K and 2K variants)',
    planningRateUsd: { per: 'image', amount: 0.046 },
    capabilities: ['premium quality generation', '1K/2K variants at the same per-image rate'],
    limitations: ['OpenRouter rates can vary with provider routing — pin a provider for predictable billing'],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  image_budget: {
    modelId: 'qwen/qwen-image-2.1-turbo',
    route: 'POST https://openrouter.ai/api/v1/images with {model}',
    observedPrice: '$0.0184 per generated image (1K and 2K variants)',
    planningRateUsd: { per: 'image', amount: 0.0184 },
    capabilities: ['budget generation and drafts at ~40% of the Pro rate'],
    limitations: ['OpenRouter rates can vary with provider routing — pin a provider for predictable billing'],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  video_preferred: {
    modelId: 'heygen-video-1',
    route: 'POST https://api.heygen.com/v3/models/videos, poll GET /v3/models/videos/{video_id}',
    observedPrice: '$0.02/output-second text-to-video, $0.03/output-second image-to-video at 768p with audio; 1080p/2K at 3x',
    planningRateUsd: { per: 'video_second_t2v_768p', amount: 0.02 },
    capabilities: ['text_to_video (5-30s)', 'image_to_video with first-frame input', 'reference_to_video (5-15s, multi-reference)', 'generated audio with the clip'],
    limitations: [
      'Not the same product as HeyGen Video Agent (separate workflow, separate billing)',
      'A temporary $0.01/s launch rate expired — do not use promo rates in estimates',
    ],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  video_alternative: {
    modelId: 'wan2.2-i2v-plus',
    route: 'Alibaba Model Studio (DashScope) POST /api/v1/services/aigc/video-generation/video-synthesis (intl: dashscope-intl.aliyuncs.com)',
    observedPrice: '$0.02/video-second at 480p, $0.10/video-second at 1080p (Singapore/intl); output fixed at 5s',
    planningRateUsd: { per: 'video_second_480p', amount: 0.02 },
    capabilities: ['image-to-video with prompt', 'configurable via resolution'],
    limitations: ['No audio generation', 'Fixed 5-second output — cost per clip, not per timeline'],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  intelligence_routine: {
    modelId: 'gemini-3.8-flash',
    route: 'POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    observedPrice: '$0.75/M input, $3.75/M output through 2026-12-31; $1.50/$7.50 from 2027-01-01',
    planningRateUsd: { per: 'mtok_blended', amount: 0.75 },
    capabilities: ['routine reasoning and marketing operations', 'standard paid tier'],
    limitations: ['Rate changes on a known date — estimates must state which side of 2027-01-01 they assume'],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  intelligence_complex: {
    modelId: 'gemini-4-argon',
    route: 'POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    observedPrice: '$2/M input, $10/M output through 2026-11-30; $4/$20 from 2026-12-01',
    planningRateUsd: { per: 'mtok_blended', amount: 2 },
    capabilities: ['flagship reasoning for complex strategy work', 'thinking tokens included in usage'],
    limitations: ['No free tier', 'Rate changes on a known near-term date — re-verify before quoting or budgeting'],
    verified: true,
    verifiedAsOf: AS_OF,
  },
  governance_critic: {
    modelId: 'nvidia/nemotron-3-ultra-550b-a55b',
    route: 'POST https://openrouter.ai/api/v1/chat/completions with {model} (selective use: high-impact reviews, contradictions, governance)',
    observedPrice: 'from $0.40/M input + $1.76/M output (DeepInfra Flex); varies by serving provider',
    planningRateUsd: { per: 'mtok_blended', amount: 0.4 },
    capabilities: ['frontier reasoning for critique and governance review'],
    limitations: [
      'Invoke selectively — never on every interaction',
      'Cheaper siblings exist: nemotron-3-super-120b-a12b ($0.075/$0.40) for general reasoning, nemotron-3.5-lightning (from $0.025/$0.12) for throughput',
      'Content-safety sibling nemotron-3.5-content-safety ($0.20/$0.20) is the guardrail, not the critic',
    ],
    verified: true,
    verifiedAsOf: AS_OF,
  },
};

export function catalogEntry(key: string): CatalogEntry | null {
  return PROVIDER_CATALOG[key] ?? null;
}

/**
 * Pre-generation cost estimate from observed catalog rates.
 *
 * Returns a planning number for the operator to approve against, not a
 * charge. Unknown units or entries return null rather than a guess, and the
 * caller must refuse to proceed when the estimate is null and the feature
 * requires one.
 */
export function estimateMediaCost(
  entryKey: 'image_premium' | 'image_budget' | 'video_preferred' | 'video_alternative' | 'stt_sarvam',
  units: number
): number | null {
  if (!Number.isFinite(units) || units <= 0) return null;
  switch (entryKey) {
    case 'image_premium':
      return units * 0.046;
    case 'image_budget':
      return units * 0.0184;
    case 'video_preferred':
      // 768p text-to-video list rate; image-to-video and higher resolutions
      // cost more — the estimate states its assumption, callers adjust.
      return units * 0.02;
    case 'video_alternative':
      return units * 0.02;
    case 'stt_sarvam':
      // INR 0.49/min is not USD-normalised here; return null so callers
      // reconcile in INR instead of converting at estimate time.
      return null;
    default:
      return null;
  }
}
