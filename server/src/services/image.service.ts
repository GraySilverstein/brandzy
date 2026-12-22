import { config } from '../config.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { auditService } from './audit.service.js';
import { QwenImageAdapter } from '../adapters/media/qwen-image.adapter.js';

/**
 * Marketing image generation (Qwen Image via OpenRouter).
 *
 * `tier: 'draft'` routes to the Turbo slug for cheap iteration; `'final'`
 * routes to the Pro slug. One `ai_call` credit is consumed when a real
 * generation starts — drafts and finals cost the same credit, the provider
 * invoice distinguishes the USD. Every generation rides a metered gateway
 * call (budget + idempotency + per-feature accounting), and reference
 * images are passed through to the provider, never modified locally.
 *
 * Brand-consistency note: the adapter reports what the provider returned;
 * matching house style across a campaign is the merchant's review step,
 * not something this service asserts.
 */

export type ImageTier = 'draft' | 'final';

export interface ImageRequest {
  organizationId: string;
  userId: string;
  prompt: string;
  tier?: ImageTier;
  size?: string;
  referenceImages?: Array<{ base64: string; mimeType: string; purpose: string }>;
  campaignId?: string;
  idempotencyKey?: string;
  correlationId?: string;
}

export class ImageService {
  public static status(): { configured: boolean; blockers: string[] } {
    const blockers: string[] = [];
    if (!config.OPENROUTER_API_KEY) {
      blockers.push('OPENROUTER_API_KEY is missing. Image generation stays unavailable rather than faked.');
    }
    return { configured: blockers.length === 0, blockers };
  }

  public static async generate(input: ImageRequest): Promise<{
    imageBase64: string | null;
    imageUrl: string | null;
    mimeType: string;
    width: number | null;
    height: number | null;
    model: string;
    tier: ImageTier;
    estimatedCostUsd: number;
  }> {
    const s = this.status();
    if (!s.configured) throw new Error(`Image generation is unavailable: ${s.blockers.join(' ')}`);
    const cleanPrompt = input.prompt.trim().slice(0, 2000);
    if (!cleanPrompt) throw new Error('An image prompt is required.');
    const tier = input.tier ?? 'draft';
    const feature = tier === 'final' ? 'media_image_premium' : 'media_image_budget';

    const preEstimate =
      AIOrchestratorService.estimateGenerationCost({
        kind: 'generateImage',
        mediaEntry: tier === 'final' ? 'image_premium' : 'image_budget',
        mediaUnits: 1,
      }) ?? 0;

    // Idempotent replay before spending anything: a completed job with this
    // key returns its stored result with no new quota or provider call.
    if (input.idempotencyKey) {
      const replay = AIOrchestratorService.findCompletedJob(input.organizationId, input.idempotencyKey);
      if (replay) {
        const { image, cost } = replay.result as any;
        auditService.log({
          organizationId: input.organizationId,
          userId: input.userId,
          action: 'media.image_replayed',
          entityType: 'product',
          entityId: input.campaignId ?? 'standalone',
          correlationId: input.correlationId,
          details: { tier, model: image?.model ?? null, estimatedCostUsd: cost?.estimatedCostUsd ?? null, preEstimateUsd: preEstimate },
        });
        return {
          imageBase64: image.imageBase64,
          imageUrl: image.imageUrl,
          mimeType: image.mimeType,
          width: image.width,
          height: image.height,
          model: image.model,
          tier,
          estimatedCostUsd: cost?.estimatedCostUsd ?? preEstimate,
        };
      }
    }

    try {
      const { image, cost } = await AIOrchestratorService.meteredCall({
        organizationId: input.organizationId,
        kind: 'generateImage',
        feature,
        userId: input.userId,
        campaignId: input.campaignId,
        correlationId: input.correlationId,
        idempotencyKey: input.idempotencyKey,
        // One ai_call quota rides the gateway claim (previously this path
        // consumed pre-call AND the gateway consumed post-call — double
        // charging one image). Refunded automatically if the job fails.
        consumeCredit: { kind: 'ai_call', amount: 1, reason: `media_image:${tier}` },
        estimatedCostUsd: preEstimate,
        runWith: () =>
          new QwenImageAdapter().generateImage(cleanPrompt, {
            tier,
            size: input.size,
            referenceImages: input.referenceImages,
            correlationId: input.correlationId,
          }),
      });
      auditService.log({
        organizationId: input.organizationId,
        userId: input.userId,
        action: 'media.image_generated',
        entityType: 'product',
        entityId: input.campaignId ?? 'standalone',
        correlationId: input.correlationId,
        details: { tier, model: image.model, estimatedCostUsd: cost.estimatedCostUsd, preEstimateUsd: preEstimate },
      });
      return {
        imageBase64: image.imageBase64,
        imageUrl: image.imageUrl,
        mimeType: image.mimeType,
        width: image.width,
        height: image.height,
        model: image.model,
        tier,
        estimatedCostUsd: cost.estimatedCostUsd,
      };
    } catch (err: any) {
      auditService.log({
        organizationId: input.organizationId,
        userId: input.userId,
        action: 'media.image_failed',
        entityType: 'product',
        entityId: input.campaignId ?? 'standalone',
        correlationId: input.correlationId,
        details: { tier, error: String(err?.message ?? err).slice(0, 200) },
      });
      throw err;
    }
  }
}

export const imageService = ImageService;
