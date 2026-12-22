/**
 * Media generation provider contracts (image + video).
 *
 * Text intelligence goes through AIProviderAdapter; pixels and footage go
 * through these. The split keeps gateway cost accounting honest: a strategy
 * request, an image and a video second are different usage types with
 * different units and must never be tallied together.
 *
 * Every adapter fails closed without credentials and reports the units it
 * produced so the gateway can reconcile cost. No adapter synthesizes media
 * locally or returns placeholders.
 */

export class MediaProviderError extends Error {
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly provider: string;
  constructor(message: string, opts: { statusCode?: number; retryable?: boolean; provider?: string } = {}) {
    super(message);
    this.name = 'MediaProviderError';
    this.statusCode = opts.statusCode ?? 502;
    this.retryable = opts.retryable ?? false;
    this.provider = opts.provider ?? 'media';
  }
}

export type MediaUnitKind = 'image' | 'video_second' | 'audio_minute';

export interface MediaCost {
  units: number;
  unitKind: MediaUnitKind;
  /** Planning estimate in USD from the provider catalog. Never a charge. */
  estimatedCostUsd: number;
  model: string;
  provider: string;
}

export interface GeneratedImage {
  /** Base64 bytes when the provider returns them inline. */
  imageBase64: string | null;
  imageUrl: string | null;
  mimeType: string;
  width: number | null;
  height: number | null;
  model: string;
  provider: string;
}

export interface ImageGenerationOptions {
  /** Draft (turbo) or final (pro) quality tier. */
  tier?: 'draft' | 'final';
  /** e.g. '1024x1024'. Provider must reject unsupported sizes, not rescale silently. */
  size?: string;
  /** Reference images (product shots, brand assets). Never modified in place. */
  referenceImages?: Array<{ base64: string; mimeType: string; purpose: string }>;
  correlationId?: string;
  timeoutMs?: number;
}

export interface ImageAdapter {
  readonly providerName: string;
  generateImage(prompt: string, options?: ImageGenerationOptions): Promise<{ image: GeneratedImage; cost: MediaCost }>;
}

export type VideoMode = 'text_to_video' | 'image_to_video';

export interface VideoGenerationOptions {
  mode: VideoMode;
  prompt: string;
  /** First-frame product image for image_to_video. Required fidelity input. */
  firstFrame?: { base64: string; mimeType: string };
  /** Additional references (product angles, ambience). */
  references?: Array<{ base64: string; mimeType: string; kind: string }>;
  durationSec?: number;
  resolution?: '480p' | '768p' | '1080p';
  correlationId?: string;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export interface GeneratedVideo {
  videoUrl: string;
  thumbnailUrl: string | null;
  durationSec: number;
  /** True when the provider renders audio with the clip. */
  hasAudio: boolean;
  /** Echo of the fidelity contract: the request carried the product frame. */
  firstFrameSubmitted: boolean;
  model: string;
  provider: string;
}

export interface VideoAdapter {
  readonly providerName: string;
  generateVideo(options: VideoGenerationOptions): Promise<{ video: GeneratedVideo; cost: MediaCost }>;
}
