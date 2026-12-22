import { z } from 'zod';
import { config } from '../config.js';
import { getDatabase } from '../db/connection.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { auditService } from './audit.service.js';

export type MotionProvider = 'none' | 'veo' | 'runway' | 'kling' | 'heygen' | 'wan';

export interface MotionStoryboard {
  productTitle: string;
  scenes: Array<{ shot: string; angle: string; action: string; durationSec: number }>;
  totalSec: number;
  aspectRatios: string[];
}

/**
 * Motion Studio (Phase 6) — provider-independent architecture.
 *
 * Gemini (via the AI orchestrator) directs storyboard and product context;
 * a dedicated video provider renders footage. No provider is live until the
 * operator configures MOTION_PROVIDER + credentials, so generation fails
 * closed with explicit blockers instead of fake videos. Credits are consumed
 * only when a real generation starts — never for storyboard planning.
 */
export class MotionService {
  public static status(): {
    provider: MotionProvider;
    configured: boolean;
    blockers: string[];
  } {
    const blockers: string[] = [];
    const provider = (config.MOTION_PROVIDER || 'none') as MotionProvider;
    if (provider === 'none') {
      blockers.push('MOTION_PROVIDER is not set. Choose heygen (preferred, with audio) or wan (product animation, no audio).');
    }
    if (provider === 'heygen' && !(config.HEYGEN_API_KEY || config.MOTION_API_KEY)) {
      blockers.push('HEYGEN_API_KEY (or MOTION_API_KEY) is missing for HeyGen.');
    }
    if (provider === 'wan' && !(config.WAN_API_KEY || config.MOTION_API_KEY)) {
      blockers.push('WAN_API_KEY (or MOTION_API_KEY) is missing for Wan.');
    }
    if (provider === 'veo' || provider === 'runway' || provider === 'kling') {
      blockers.push(`Video provider '${provider}' has no adapter yet; configure heygen or wan.`);
    }
    return { provider, configured: blockers.length === 0, blockers };
  }

  /**
   * Storyboard planning: grounded in the tenant's verified product record.
   * Costs one AI call (metered + credit-enforced); no video credits touched.
   */
  public static async planStoryboard(
    organizationId: string,
    userId: string,
    productId: string,
    correlationId?: string
  ): Promise<MotionStoryboard> {
    const db = getDatabase();
    const product = db
      .prepare(`SELECT id, title, description, category, price, currency FROM products WHERE organization_id = ? AND id = ?`)
      .get(organizationId, productId) as any;
    if (!product) {
      throw new Error('Product not found for this organization. Motion Studio only works with verified catalogue products.');
    }
    const prompt = `Create a 15-second product showcase storyboard for:
Product: ${product.title} (${product.category || 'general'}) — ${product.currency} ${product.price}
Description: ${(product.description || '').slice(0, 500)}
Rules: 4-6 shots, multi-angle coverage (hero, detail macro, lifestyle B-roll), each 2-4s, preserve exact product identity (no redesign, no invented variants). Return ONLY JSON: {"scenes":[{"shot":"...","angle":"...","action":"...","durationSec":3}],"aspectRatios":["16:9","9:16","1:1"]}.`;
    const schema = z.object({
      scenes: z.array(z.object({
        shot: z.string(),
        angle: z.string(),
        action: z.string(),
        durationSec: z.number().min(1).max(8),
      })).min(1).max(8),
      aspectRatios: z.array(z.string()).default(['16:9', '9:16', '1:1']),
    });
    const planned = await AIOrchestratorService.meteredCall({
      organizationId,
      kind: 'generateStructured',
      promptChars: prompt.length,
      correlationId,
      runWith: (adapter) => adapter.generateStructured(prompt, schema),
    });
    const totalSec = planned.scenes.reduce((n, s) => n + s.durationSec, 0);
    auditService.log({
      organizationId,
      userId,
      action: 'motion.storyboard_planned',
      entityType: 'product',
      entityId: productId,
      correlationId,
      details: { scenes: planned.scenes.length, totalSec },
    });
    return { productTitle: product.title, scenes: planned.scenes, totalSec, aspectRatios: planned.aspectRatios };
  }

  /**
   * Video generation entrypoint. `heygen` (preferred, with audio) and `wan`
   * (image animation, no audio) are live through their adapters; `veo`,
   * `runway` and `kling` remain explicit not-implemented blockers rather
   * than silent dead ends.
   *
   * Order of operations is deliberate: configuration check, cost estimate,
   * video_credit consumption, then the provider call inside a metered gateway
   * invocation (budget + idempotency + telemetry). Credits are consumed when
   * a real generation starts — never for planning, never twice for a
   * replayed idempotency key (the gateway dedupes the accounting event).
   * This never approves, publishes, or spends campaign budget: rendering
   * footage is not publishing it.
   */
  public static async requestVideo(input: {
    organizationId: string;
    userId: string;
    mode: 'text_to_video' | 'image_to_video';
    prompt: string;
    firstFrameBase64?: string;
    firstFrameMimeType?: string;
    durationSec?: number;
    resolution?: '480p' | '768p' | '1080p';
    idempotencyKey?: string;
    correlationId?: string;
  }): Promise<{
    videoUrl: string;
    thumbnailUrl: string | null;
    durationSec: number;
    hasAudio: boolean;
    firstFrameSubmitted: boolean;
    model: string;
    provider: string;
    estimatedCostUsd: number;
  }> {
    const s = this.status();
    if (!s.configured) {
      throw new Error(
        `Motion Studio video generation is unavailable: ${s.blockers.join(' ')} ` +
        `Storyboard planning works today; rendering unlocks after provider configuration.`
      );
    }
    const provider = s.provider;
    const cleanPrompt = input.prompt.trim().slice(0, 2000);
    if (!cleanPrompt) throw new Error('A video prompt is required.');
    if (input.mode === 'image_to_video' && !input.firstFrameBase64) {
      throw new Error('Product first frame is required for image-to-video: a video that does not start from the merchant\'s product is not an acceptable asset.');
    }
    const durationSec = provider === 'wan' ? 5 : Math.min(Math.max(Math.round(input.durationSec ?? 8), 5), 30);
    const feature = `media_video_${provider}`;
    const estimated =
      AIOrchestratorService.estimateGenerationCost({
        kind: 'generateVideo',
        mediaEntry: provider === 'wan' ? 'video_alternative' : 'video_preferred',
        mediaUnits: durationSec * (input.mode === 'image_to_video' && provider === 'heygen' ? 1.5 : 1),
      }) ?? 0;

    // Idempotent replay before spending anything: a completed job with this
    // key returns its stored result with no new quota or provider call.
    if (input.idempotencyKey) {
      const replay = AIOrchestratorService.findCompletedJob(input.organizationId, input.idempotencyKey);
      if (replay) {
        const { video, cost } = replay.result as any;
        auditService.log({
          organizationId: input.organizationId,
          userId: input.userId,
          action: 'motion.video_replayed',
          entityType: 'product',
          entityId: input.idempotencyKey,
          correlationId: input.correlationId,
          details: { provider, estimatedCostUsd: cost?.estimatedCostUsd ?? null, preEstimateUsd: estimated },
        });
        return {
          videoUrl: video.videoUrl,
          thumbnailUrl: video.thumbnailUrl,
          durationSec: video.durationSec,
          hasAudio: video.hasAudio,
          firstFrameSubmitted: video.firstFrameSubmitted,
          model: video.model,
          provider: video.provider,
          estimatedCostUsd: cost?.estimatedCostUsd ?? estimated,
        };
      }
    }

    try {
      const { video, cost } = await AIOrchestratorService.meteredCall({
        organizationId: input.organizationId,
        kind: 'generateVideo',
        feature,
        userId: input.userId,
        correlationId: input.correlationId,
        idempotencyKey: input.idempotencyKey,
        // Quota rides the gateway claim: one logical generation consumes one
        // video_credit, refunded automatically if the job fails.
        consumeCredit: { kind: 'video_credit', amount: 1, reason: `motion_generate:${provider}` },
        estimatedCostUsd: estimated,
        runWith: () => this.renderWith(provider, input, cleanPrompt, durationSec),
      });
      auditService.log({
        organizationId: input.organizationId,
        userId: input.userId,
        action: 'motion.video_generated',
        entityType: 'product',
        entityId: input.idempotencyKey ?? 'standalone',
        correlationId: input.correlationId,
        details: {
          provider,
          model: video.model,
          durationSec: video.durationSec,
          hasAudio: video.hasAudio,
          firstFrameSubmitted: video.firstFrameSubmitted,
          estimatedCostUsd: cost.estimatedCostUsd,
          preEstimateUsd: estimated,
        },
      });
      return {
        videoUrl: video.videoUrl,
        thumbnailUrl: video.thumbnailUrl,
        durationSec: video.durationSec,
        hasAudio: video.hasAudio,
        firstFrameSubmitted: video.firstFrameSubmitted,
        model: video.model,
        provider: video.provider,
        estimatedCostUsd: cost.estimatedCostUsd,
      };
    } catch (err: any) {
      auditService.log({
        organizationId: input.organizationId,
        userId: input.userId,
        action: 'motion.video_failed',
        entityType: 'product',
        entityId: input.idempotencyKey ?? 'standalone',
        correlationId: input.correlationId,
        details: { provider, error: String(err?.message ?? err).slice(0, 200) },
      });
      throw err;
    }
  }

  private static async renderWith(
    provider: MotionProvider,
    input: {
      mode: 'text_to_video' | 'image_to_video';
      firstFrameBase64?: string;
      firstFrameMimeType?: string;
      resolution?: '480p' | '768p' | '1080p';
      correlationId?: string;
    },
    prompt: string,
    durationSec: number
  ) {
    if (provider === 'heygen') {
      const { HeyGenVideoAdapter } = await import('../adapters/media/heygen.adapter.js');
      return new HeyGenVideoAdapter().generateVideo({
        mode: input.mode,
        prompt,
        firstFrame: input.firstFrameBase64
          ? { base64: input.firstFrameBase64, mimeType: input.firstFrameMimeType ?? 'image/png' }
          : undefined,
        durationSec,
        resolution: input.resolution === '480p' ? '768p' : (input.resolution ?? '768p'),
        correlationId: input.correlationId,
      });
    }
    if (provider === 'wan') {
      const { WanVideoAdapter } = await import('../adapters/media/wan.adapter.js');
      return new WanVideoAdapter().generateVideo({
        mode: 'image_to_video',
        prompt,
        firstFrame: input.firstFrameBase64
          ? { base64: input.firstFrameBase64, mimeType: input.firstFrameMimeType ?? 'image/png' }
          : undefined,
        resolution: input.resolution === '1080p' ? '1080p' : '480p',
        correlationId: input.correlationId,
      });
    }
    throw new Error(`Video provider '${provider}' has no adapter yet; configure heygen or wan.`);
  }
}

export const motionService = MotionService;
