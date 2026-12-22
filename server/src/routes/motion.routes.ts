import { Router, type Response } from 'express';
import { z } from 'zod';
import { motionService } from '../services/motion.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const StoryboardSchema = z.object({
  productId: z.string().min(1, 'productId is required'),
});

// GET /api/motion/status — provider state + blockers (no paid gate: shows upsell path)
router.get(
  '/status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    res.json({ success: true, ...motionService.status() });
  }
);

// POST /api/motion/storyboard — AI-planned, product-grounded storyboard
router.post(
  '/storyboard',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('motion_storyboard'),
  validateBody(StoryboardSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const board = await motionService.planStoryboard(
        req.organizationId!,
        req.user!.id,
        req.body.productId,
        req.correlationId
      );
      res.json({ success: true, storyboard: board });
    } catch (err: any) {
      const status = /not found/i.test(err?.message || '') ? 404 : 400;
      res.status(status).json({
        success: false,
        error: { code: 'MOTION_STORYBOARD_FAILED', message: err?.message || 'Storyboard planning failed', correlationId: req.correlationId },
      });
    }
  }
);

const GenerateSchema = z.object({
  mode: z.enum(['text_to_video', 'image_to_video']),
  prompt: z.string().min(1).max(2000),
  firstFrameBase64: z.string().max(15_000_000).optional(),
  firstFrameMimeType: z.string().max(100).optional(),
  durationSec: z.number().int().min(5).max(30).optional(),
  resolution: z.enum(['480p', '768p', '1080p']).optional(),
  idempotencyKey: z.string().max(120).optional(),
});

// POST /api/motion/generate — renders through the configured provider.
// Fails closed when no provider is live. Rendering footage is not
// publishing: campaigns still require explicit owner approval.
router.post(
  '/generate',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('motion_generate'),
  validateBody(GenerateSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const out = await motionService.requestVideo({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        mode: req.body.mode,
        prompt: req.body.prompt,
        firstFrameBase64: req.body.firstFrameBase64,
        firstFrameMimeType: req.body.firstFrameMimeType,
        durationSec: req.body.durationSec,
        resolution: req.body.resolution,
        idempotencyKey: req.body.idempotencyKey,
        correlationId: req.correlationId,
      });
      res.json({ success: true, video: out });
    } catch (err: any) {
      // Gateway errors carry their own status (402 budget, 409 duplicate);
      // provider-absence stays 501, everything else is a 400.
      const statusCode = typeof err?.statusCode === 'number' ? err.statusCode : null;
      const unavailable = /unavailable|not set|no adapter|missing/i.test(err?.message || '');
      const code = typeof err?.code === 'string' ? err.code : (unavailable ? 'MOTION_PROVIDER_UNAVAILABLE' : 'MOTION_GENERATE_FAILED');
      res.status(statusCode ?? (unavailable ? 501 : 400)).json({
        success: false,
        error: { code, message: err?.message || 'Video generation unavailable', correlationId: req.correlationId },
      });
    }
  }
);

export default router;
