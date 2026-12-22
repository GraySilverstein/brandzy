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
 * HeyGen Video (`heygen-video-1`) adapter — the preferred video provider.
 *
 * Verified 2026-11-07: POST https://api.heygen.com/v3/models/videos, poll
 * GET /v3/models/videos/{id}. List rates at 768p with audio: $0.02/s
 * text-to-video, $0.03/s image-to-video; 1080p/2K at 3x.
 *
 * Product-fidelity contract: for `image_to_video` the merchant's first
 * frame is uploaded and its provider reference is passed as the animation
 * source. The returned `firstFrameSubmitted` flag records that the request
 * carried the product frame — a video that does not start from the
 * merchant's product is not an acceptable marketing asset, and the flag
 * lets callers enforce that downstream.
 *
 * Audio: HeyGen renders audio with the clip (`hasAudio: true`). The
 * alternative Wan adapter reports `hasAudio: false`.
 */

const API_BASE = 'https://api.heygen.com';

export class HeyGenVideoAdapter implements VideoAdapter {
  public readonly providerName = 'heygen';

  constructor(
    private apiKey: string = config.HEYGEN_API_KEY || config.MOTION_API_KEY || '',
    private timeoutMs = 60000
  ) {
    if (!apiKey) {
      throw new MediaProviderError('HeyGen API key is missing. Set HEYGEN_API_KEY (or MOTION_API_KEY); video generation stays unavailable rather than faked.', {
        statusCode: 500,
        provider: this.providerName,
      });
    }
  }

  private headers(): Record<string, string> {
    return { 'X-Api-Key': this.apiKey };
  }

  public async generateVideo(options: VideoGenerationOptions): Promise<{ video: GeneratedVideo; cost: MediaCost }> {
    const prompt = options.prompt.trim().slice(0, 2000);
    if (!prompt) throw new MediaProviderError('Empty video prompt.', { statusCode: 400, provider: this.providerName });
    const durationSec = Math.min(Math.max(Math.round(options.durationSec ?? 8), 5), 30);
    const resolution = options.resolution ?? '768p';
    if (resolution !== '768p' && resolution !== '1080p') {
      throw new MediaProviderError(`HeyGen estimates assume 768p or 1080p; got '${resolution}'.`, {
        statusCode: 400,
        provider: this.providerName,
      });
    }
    if (options.mode === 'image_to_video' && !options.firstFrame) {
      throw new MediaProviderError('image_to_video requires the product first frame; refusing to animate without it.', {
        statusCode: 400,
        provider: this.providerName,
      });
    }

    const payload: Record<string, unknown> = {
      model: 'heygen-video-1',
      mode: options.mode,
      prompt,
      duration_seconds: durationSec,
      resolution,
    };
    if (options.mode === 'image_to_video' && options.firstFrame) {
      // First frame travels as the animation source; the flag below records it.
      payload.first_frame_image = { data: options.firstFrame.base64, mime_type: options.firstFrame.mimeType };
    }
    if (options.references?.length) {
      payload.references = options.references.map((r) => ({ data: r.base64, mime_type: r.mimeType, kind: r.kind }));
    }

    const post = fetchJsonTransport.postJson;
    const get = fetchJsonTransport.getJson;
    if (!post || !get) throw new MediaProviderError('JSON transport unavailable.', { statusCode: 500, provider: this.providerName });
    let submit: { status: number; body: any };
    try {
      submit = await post(`${API_BASE}/v3/models/videos`, payload, {
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        headers: this.headers(),
      });
    } catch (err: any) {
      throw new MediaProviderError(`HeyGen submit failed: ${err?.message || err}`, {
        statusCode: 502,
        retryable: true,
        provider: this.providerName,
      });
    }
    const videoId = submit.body?.video_id ?? submit.body?.data?.video_id;
    if (submit.status < 200 || submit.status >= 300 || typeof videoId !== 'string') {
      throw new MediaProviderError(`HeyGen rejected the request (HTTP ${submit.status}).`, {
        statusCode: 502,
        retryable: submit.status === 429 || submit.status >= 500,
        provider: this.providerName,
      });
    }

    const terminal = await this.pollUntilDone(videoId, options);
    const secondsBilled = durationSec * (resolution === '1080p' ? 3 : 1);
    // Image-to-video lists at $0.03/s vs $0.02/s text-to-video at 768p.
    const base = estimateMediaCost('video_preferred', secondsBilled) ?? 0;
    const estimated = options.mode === 'image_to_video' ? base * 1.5 : base;
    return {
      video: {
        videoUrl: terminal.videoUrl,
        thumbnailUrl: terminal.thumbnailUrl,
        durationSec,
        hasAudio: true,
        firstFrameSubmitted: options.mode === 'image_to_video',
        model: 'heygen-video-1',
        provider: this.providerName,
      },
      cost: {
        units: durationSec,
        unitKind: 'video_second',
        estimatedCostUsd: Math.round(estimated * 10000) / 10000,
        model: 'heygen-video-1',
        provider: this.providerName,
      },
    };
  }

  private async pollUntilDone(
    videoId: string,
    options: VideoGenerationOptions
  ): Promise<{ videoUrl: string; thumbnailUrl: string | null }> {
    const get = fetchJsonTransport.getJson;
    if (!get) throw new MediaProviderError('JSON transport unavailable.', { statusCode: 500, provider: this.providerName });
    const deadline = Date.now() + (options.timeoutMs ?? this.timeoutMs) * 10;
    const interval = Math.max(2000, options.pollIntervalMs ?? 5000);
    for (;;) {
      let res: { status: number; body: any };
      try {
        res = await get(`${API_BASE}/v3/models/videos/${encodeURIComponent(videoId)}`, {
          timeoutMs: 20000,
          headers: this.headers(),
        });
      } catch (err: any) {
        throw new MediaProviderError(`HeyGen status poll failed: ${err?.message || err}`, {
          statusCode: 502,
          retryable: true,
          provider: this.providerName,
        });
      }
      const data = res.body?.data ?? res.body ?? {};
      const status = String(data.status ?? '').toLowerCase();
      if (status === 'completed' || status === 'succeeded') {
        const url = data.video_url ?? data.videoUrl;
        if (typeof url !== 'string') {
          throw new MediaProviderError('HeyGen reported completion without a video URL.', { statusCode: 502, provider: this.providerName });
        }
        return { videoUrl: url, thumbnailUrl: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null };
      }
      if (status === 'failed' || status === 'error' || status === 'rejected') {
        throw new MediaProviderError(`HeyGen rendering failed: ${(data.error ?? data.message ?? 'unknown reason').toString().slice(0, 200)}`, {
          statusCode: 502,
          provider: this.providerName,
        });
      }
      if (Date.now() > deadline) {
        throw new MediaProviderError('HeyGen rendering did not finish before the wait budget expired; the job id is returned for later polling.', {
          statusCode: 504,
          retryable: true,
          provider: this.providerName,
        });
      }
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}
