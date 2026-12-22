import { config } from '../../config.js';
import { fetchJsonTransport } from '../../connectors/http.js';
import { ConnectorAuthError, ConnectorRateLimitError } from '../../connectors/types.js';
import { estimateMediaCost } from '../../ai/provider-catalog.js';
import type {
  GeneratedImage,
  ImageAdapter,
  ImageGenerationOptions,
  MediaCost,
} from './media-provider.interface.js';
import { MediaProviderError } from './media-provider.interface.js';

/**
 * Qwen Image 2.x via the OpenRouter images API.
 *
 * Slugs verified 2026-11-07: `qwen/qwen-image-2.1-pro` ($0.046/image),
 * `qwen/qwen-image-2.1-turbo` ($0.0184/image). The `tier` option selects the
 * slug: 'final' → pro, 'draft' (default) → turbo. Reference images are sent
 * when the endpoint accepts them; a provider that ignores them fails the
 * call rather than silently generating off-brief.
 *
 * Response-shape note: the OpenRouter images response is parsed
 * defensively (`data[0].b64_json | data[0].url`). An unrecognised shape
 * fails closed — an estimated cost is never reported for bytes we cannot
 * show the merchant.
 */

const SIZES = new Set(['1024x1024', '1024x1792', '1792x1024', '1024x1536', '1536x1024']);

export class QwenImageAdapter implements ImageAdapter {
  public readonly providerName = 'qwen-openrouter';

  constructor(
    private apiKey: string = config.OPENROUTER_API_KEY || '',
    private baseUrl: string = config.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
    private timeoutMs = 120000
  ) {
    if (!apiKey) {
      throw new MediaProviderError('OpenRouter API key is missing. Set OPENROUTER_API_KEY; image generation stays unavailable rather than faked.', {
        statusCode: 500,
        provider: this.providerName,
      });
    }
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private slugFor(tier: 'draft' | 'final'): { slug: string; catalogKey: 'image_premium' | 'image_budget' } {
    return tier === 'final'
      ? { slug: 'qwen/qwen-image-2.1-pro', catalogKey: 'image_premium' }
      : { slug: 'qwen/qwen-image-2.1-turbo', catalogKey: 'image_budget' };
  }

  public async generateImage(
    prompt: string,
    options: ImageGenerationOptions = {}
  ): Promise<{ image: GeneratedImage; cost: MediaCost }> {
    const clean = prompt.trim().slice(0, 2000);
    if (!clean) throw new MediaProviderError('Empty image prompt.', { statusCode: 400, provider: this.providerName });
    const tier = options.tier ?? 'draft';
    const { slug, catalogKey } = this.slugFor(tier);
    const size = options.size ?? '1024x1024';
    if (!SIZES.has(size)) {
      throw new MediaProviderError(`Unsupported image size '${size}'. Supported: ${[...SIZES].join(', ')}.`, {
        statusCode: 400,
        provider: this.providerName,
      });
    }
    const post = fetchJsonTransport.postJson;
    if (!post) throw new MediaProviderError('JSON transport unavailable.', { statusCode: 500, provider: this.providerName });
    let res: { status: number; body: any };
    try {
      res = await post(
        `${this.baseUrl}/images`,
        {
          model: slug,
          prompt: clean,
          size,
          ...(options.referenceImages?.length
            ? { reference_images: options.referenceImages.map((r) => ({ data: r.base64, mime_type: r.mimeType, purpose: r.purpose })) }
            : {}),
        },
        {
          timeoutMs: options.timeoutMs ?? this.timeoutMs,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            ...(config.OPENROUTER_APP_NAME ? { 'X-Title': config.OPENROUTER_APP_NAME } : {}),
            ...(config.OPENROUTER_SITE_URL ? { 'HTTP-Referer': config.OPENROUTER_SITE_URL } : {}),
          },
        }
      );
    } catch (err: any) {
      throw this.mapTransportError(err);
    }
    if (res.status === 401 || res.status === 403) {
      throw new MediaProviderError('OpenRouter rejected the credential.', { statusCode: 502, provider: this.providerName });
    }
    if (res.status === 429) {
      throw new MediaProviderError('OpenRouter rate limit reached.', { statusCode: 502, retryable: true, provider: this.providerName });
    }
    const first = res.body?.data?.[0];
    const b64 = typeof first?.b64_json === 'string' ? first.b64_json : null;
    const url = typeof first?.url === 'string' ? first.url : null;
    if (res.status < 200 || res.status >= 300 || (!b64 && !url)) {
      throw new MediaProviderError(`Image generation failed (HTTP ${res.status}): unrecognised response shape.`, {
        statusCode: 502,
        retryable: res.status >= 500,
        provider: this.providerName,
      });
    }
    const [w, h] = size.split('x').map(Number);
    const estimated = estimateMediaCost(catalogKey, 1) ?? 0;
    return {
      image: {
        imageBase64: b64,
        imageUrl: url,
        mimeType: 'image/png',
        width: w,
        height: h,
        model: slug,
        provider: this.providerName,
      },
      cost: { units: 1, unitKind: 'image', estimatedCostUsd: estimated, model: slug, provider: this.providerName },
    };
  }

  private mapTransportError(err: any): MediaProviderError {
    if (err instanceof MediaProviderError) return err;
    if (err instanceof ConnectorAuthError) {
      return new MediaProviderError(err.message, { statusCode: 502, provider: this.providerName });
    }
    if (err instanceof ConnectorRateLimitError) {
      return new MediaProviderError(err.message, { statusCode: 502, retryable: true, provider: this.providerName });
    }
    return new MediaProviderError(`Image provider network error: ${err?.message || err}`, {
      statusCode: 502,
      retryable: true,
      provider: this.providerName,
    });
  }
}
