import { config } from '../../config.js';
import { fetchJsonTransport } from '../../connectors/http.js';
import { estimateMediaCost } from '../../ai/provider-catalog.js';
import type {
  GeneratedVideo,
  MediaCost,
  VideoAdapter,
  VideoGenerationOptions,
} from './media-provider.interface.js';
import { MediaProviderError } from './media-provider.interface.js';

/**
 * Wan 2.2 I2V Plus via Alibaba Model Studio (DashScope) — the alternative
 * video provider, suited to product-image animation.
 *
 * Verified 2026-11-07: model string `wan2.2-i2v-plus`, async task API
 * POST /api/v1/services/aigc/video-generation/video-synthesis, poll
 * GET .../tasks/{task_id}. International base `dashscope-intl.aliyuncs.com`,
 * China base `dashscope.aliyuncs.com`. Output is fixed at 5 seconds;
 * international list rates $0.02/s at 480p, $0.10/s at 1080p. NO AUDIO:
 * `hasAudio` is always false, so callers that need dialogue or ambience
 * must not route there silently.
 */

const INTL_BASE = 'https://dashscope-intl.aliyuncs.com';
const CN_BASE = 'https://dashscope.aliyuncs.com';

export class WanVideoAdapter implements VideoAdapter {
  public readonly providerName = 'wan';

  constructor(
    private apiKey: string = config.WAN_API_KEY || config.MOTION_API_KEY || '',
    private region: 'intl' | 'cn' = 'intl',
    private timeoutMs = 60000
  ) {
    if (!apiKey) {
      throw new MediaProviderError('Wan API key is missing. Set WAN_API_KEY (or MOTION_API_KEY); video generation stays unavailable rather than faked.', {
        statusCode: 500,
        provider: this.providerName,
      });
    }
  }

  private base(): string {
    return this.region === 'cn' ? CN_BASE : INTL_BASE;
  }

  public async generateVideo(options: VideoGenerationOptions): Promise<{ video: GeneratedVideo; cost: MediaCost }> {
    if (options.mode !== 'image_to_video') {
      throw new MediaProviderError('Wan 2.2 I2V Plus is image-to-video only; route text-to-video to the preferred provider.', {
        statusCode: 400,
        provider: this.providerName,
      });
    }
    if (!options.firstFrame) {
      throw new MediaProviderError('Wan I2V requires the product first frame; refusing to animate without it.', {
        statusCode: 400,
        provider: this.providerName,
      });
    }
    const prompt = options.prompt.trim().slice(0, 2000);
    if (!prompt) throw new MediaProviderError('Empty video prompt.', { statusCode: 400, provider: this.providerName });
    const resolution = options.resolution === '1080p' ? '1080p' : '480p';

    const post = fetchJsonTransport.postJson;
    const get = fetchJsonTransport.getJson;
    if (!post || !get) throw new MediaProviderError('JSON transport unavailable.', { statusCode: 500, provider: this.providerName });
    let submit: { status: number; body: any };
    try {
      submit = await post(
        `${this.base()}/api/v1/services/aigc/video-generation/video-synthesis`,
        {
          model: 'wan2.2-i2v-plus',
          input: { prompt, img_url: `data:${options.firstFrame.mimeType};base64,${options.firstFrame.base64}` },
          parameters: { resolution },
        },
        {
          timeoutMs: options.timeoutMs ?? this.timeoutMs,
          headers: { Authorization: `Bearer ${this.apiKey}` },
        }
      );
    } catch (err: any) {
      throw new MediaProviderError(`Wan submit failed: ${err?.message || err}`, {
        statusCode: 502,
        retryable: true,
        provider: this.providerName,
      });
    }
    const taskId = submit.body?.output?.task_id;
    if (submit.status < 200 || submit.status >= 300 || typeof taskId !== 'string') {
      throw new MediaProviderError(`Wan rejected the request (HTTP ${submit.status}).`, {
        statusCode: 502,
        retryable: submit.status === 429 || submit.status >= 500,
        provider: this.providerName,
      });
    }

    const url = await this.pollUntilDone(taskId, options);
    // Fixed 5-second output; 1080p lists at 5x the 480p rate.
    const estimated = (estimateMediaCost('video_alternative', 5) ?? 0) * (resolution === '1080p' ? 5 : 1);
    return {
      video: {
        videoUrl: url,
        thumbnailUrl: null,
        durationSec: 5,
        hasAudio: false,
        firstFrameSubmitted: true,
        model: 'wan2.2-i2v-plus',
        provider: this.providerName,
      },
      cost: {
        units: 5,
        unitKind: 'video_second',
        estimatedCostUsd: Math.round(estimated * 10000) / 10000,
        model: 'wan2.2-i2v-plus',
        provider: this.providerName,
      },
    };
  }

  private async pollUntilDone(taskId: string, options: VideoGenerationOptions): Promise<string> {
    const get = fetchJsonTransport.getJson;
    if (!get) throw new MediaProviderError('JSON transport unavailable.', { statusCode: 500, provider: this.providerName });
    const deadline = Date.now() + (options.timeoutMs ?? this.timeoutMs) * 10;
    const interval = Math.max(2000, options.pollIntervalMs ?? 5000);
    for (;;) {
      let res: { status: number; body: any };
      try {
        res = await get(
          `${this.base()}/api/v1/tasks/${encodeURIComponent(taskId)}`,
          { timeoutMs: 20000, headers: { Authorization: `Bearer ${this.apiKey}` } }
        );
      } catch (err: any) {
        throw new MediaProviderError(`Wan status poll failed: ${err?.message || err}`, {
          statusCode: 502,
          retryable: true,
          provider: this.providerName,
        });
      }
      const out = res.body?.output ?? {};
      const status = String(out.task_status ?? '').toUpperCase();
      if (status === 'SUCCEEDED') {
        const url = out.results?.[0]?.url;
        if (typeof url !== 'string') {
          throw new MediaProviderError('Wan reported success without a video URL.', { statusCode: 502, provider: this.providerName });
        }
        return url;
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
        throw new MediaProviderError(`Wan rendering failed: ${(out.message ?? status).toString().slice(0, 200)}`, {
          statusCode: 502,
          provider: this.providerName,
        });
      }
      if (Date.now() > deadline) {
        throw new MediaProviderError('Wan rendering did not finish before the wait budget expired; the task id is returned for later polling.', {
          statusCode: 504,
          retryable: true,
          provider: this.providerName,
        });
      }
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}
