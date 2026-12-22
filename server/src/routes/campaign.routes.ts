import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { campaignService, CampaignLifecycleStatus } from '../services/campaign.service.js';
import { campaignPlanningService } from '../services/campaign-planning.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const CreateCampaignSchema = z.object({
  strategyId: z.string().optional(),
  name: z.string().min(2),
  objective: z.string().min(5),
  targetAudience: z.string().min(5),
  targetChannels: z.array(z.string()).min(1),
  productIds: z.array(z.string()).default([]),
  budgetAllocated: z.number().min(0).default(0),
  currency: z.string().default('USD'),
  startDate: z.string(),
  endDate: z.string(),
  // Phase 5 lineage: informational provenance, never an approval bypass.
  sourceRecommendationId: z.string().min(1).max(120).optional(),
  sourceOpportunityId: z.string().min(1).max(200).optional(),
  briefVersion: z.number().int().min(1).optional(),
});

const TransitionStatusSchema = z.object({
  targetStatus: z.enum([
    'draft',
    'review',
    'approved',
    'scheduled',
    'publishing',
    'published',
    'rejected',
    'cancelled',
    'failed',
  ]),
  reason: z.string().optional(),
});

const GenerateAssetSchema = z.object({
  assetType: z.enum(['caption', 'ad_copy', 'email_copy', 'graphic_prompt', 'story_concept']),
  channel: z.enum(['instagram', 'facebook', 'email', 'general']),
  promptOrContext: z.string().optional(),
});

const UpdateAssetSchema = z.object({
  content: z.string().min(1),
  metadata: z.record(z.string(), z.any()).optional(),
  // Reference only: Brandzy serves no private files from this URL. https-only
  // blocks file:// / loopback exfiltration if a client ever renders it.
  storageUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://'), { message: 'storageUrl must be an https:// URL' })
    .optional(),
});

// GET /api/campaigns
router.get('/', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const status = req.query.status as CampaignLifecycleStatus | undefined;
    const campaigns = await campaignService.listCampaigns(req.organizationId!, status);
    res.json(campaigns);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/campaigns
router.post(
  '/',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(CreateCampaignSchema),
  async (req: Request, res: Response) => {
    try {
      const campaign = await campaignService.createCampaign(
        req.organizationId!,
        req.user!.id,
        req.body,
        req.correlationId
      );
      res.status(201).json(campaign);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/campaigns/:id
router.get('/:id', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const campaign = await campaignService.getCampaignById(req.organizationId!, req.params.id as string);
    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found', correlationId: req.correlationId });
    }
    res.json(campaign);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

/**
 * Approval and publish transitions require owner/admin. A publish request
 * never bypasses approval: 'scheduled' additionally requires a bound,
 * current plan version for NL drafts (approval invalidation on edit).
 */
const APPROVAL_GATED_TARGETS = ['approved', 'scheduled', 'publishing', 'published'];

const PlanFromTextSchema = z.object({
  text: z.string().min(3, 'Describe the campaign in a few words.').max(4000),
  campaignId: z.string().optional(),
  strategyId: z.string().optional(),
  clientRequestId: z.string().min(8).max(64).optional(),
});

/**
 * POST /api/campaigns/from-text
 * Shared natural-language pipeline: typed input AND corrected voice
 * transcripts enter here identically. Creates a versioned draft (never a
 * published campaign) or returns targeted clarification questions.
 * Draft creation is local work: it does not require payment/entitlement gates.
 * Publishing and external execution remain behind approval + gates.
 */
router.post(
  '/from-text',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(PlanFromTextSchema),
  async (req: Request, res: Response) => {
    try {
      const result = campaignPlanningService.planFromText(
        req.organizationId!,
        req.user!.id,
        req.body,
        req.correlationId
      );
      res.status(result.status === 'draft_created' ? 201 : 200).json({ success: true, ...result });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: { code: 'CAMPAIGN_PLANNING_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

const UpdateCampaignSchema = z.object({
  name: z.string().min(2).optional(),
  objective: z.string().min(5).optional(),
  targetAudience: z.string().min(3).optional(),
  targetChannels: z.array(z.string()).min(1).optional(),
  productIds: z.array(z.string()).optional(),
  budgetAllocated: z.number().min(0).optional(),
  currency: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

/**
 * PUT /api/campaigns/:id
 * Scoped edit of a draft/review/rejected campaign. Editing an approved
 * campaign requires owner/admin and invalidates the approval (status returns
 * to draft, approval binding cleared). Scheduled and later: immutable.
 */
router.put(
  '/:id',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UpdateCampaignSchema),
  async (req: Request, res: Response) => {
    try {
      const updated = await campaignService.updateCampaign(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        (req as any).tenant?.role || 'marketer',
        req.body,
        req.correlationId
      );
      res.json(updated);
    } catch (err: any) {
      const status = err.message.includes('not authorized') ? 403 : 400;
      res.status(status).json({
        success: false,
        error: { code: status === 403 ? 'INSUFFICIENT_PERMISSIONS' : 'CAMPAIGN_UPDATE_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

// POST /api/campaigns/:id/transition (Strict lifecycle state machine)
router.post(
  '/:id/transition',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(TransitionStatusSchema),
  async (req: Request, res: Response) => {
    try {
      if (APPROVAL_GATED_TARGETS.includes(req.body.targetStatus)) {
        const role = (req as any).tenant?.role;
        if (role !== 'owner' && role !== 'admin') {
          return res.status(403).json({
            success: false,
            error: {
              code: 'INSUFFICIENT_PERMISSIONS',
              message: `Role '${role}' cannot move a campaign to '${req.body.targetStatus}'. Required: owner, admin.`,
              correlationId: req.correlationId,
            },
          });
        }
      }
      const updated = await campaignService.transitionCampaignStatus(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.body.targetStatus,
        req.body.reason,
        req.correlationId
      );
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

/**
 * Stage 6 governance gateway: explicit approve / reject endpoints.
 * Owner/admin only — the AI has no user session and can never approve its
 * own recommendations. requestApproval (draft -> review) stays on the
 * generic transition endpoint; approval (review -> approved) and rejection
 * (review -> rejected, reason required) are first-class actions with an
 * append-only audit write recording the authenticated approver.
 */
router.post(
  '/:id/approve',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  async (req: Request, res: Response) => {
    try {
      const updated = await campaignService.approveAction(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.correlationId
      );
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

const RejectSchema = z.object({
  reason: z.string().min(3, 'A rejection reason is required.'),
});

router.post(
  '/:id/reject',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(RejectSchema),
  async (req: Request, res: Response) => {
    try {
      const updated = await campaignService.rejectAction(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.body.reason,
        req.correlationId
      );
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/campaigns/:id/assets/generate (Grounded AI creative asset generation)
router.post(
  '/:id/assets/generate',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(GenerateAssetSchema),
  async (req: Request, res: Response) => {
    try {
      const asset = await campaignService.generateCreativeAsset(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.body.assetType,
        req.body.channel,
        req.body.promptOrContext,
        req.correlationId
      );
      res.status(201).json(asset);
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/campaigns/:id/assets
router.get('/:id/assets', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const assets = await campaignService.listAssetsForCampaign(req.organizationId!, req.params.id as string);
    res.json(assets);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/campaigns/:id/assets/:assetId
router.get(
  '/:id/assets/:assetId',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const asset = await campaignService.getAssetById(req.organizationId!, req.params.assetId as string);
      if (!asset) {
        return res.status(404).json({ error: 'Asset not found', correlationId: req.correlationId });
      }
      res.json(asset);
    } catch (err: any) {
      res.status(500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/campaigns/:id/assets/:assetId/approve
router.post(
  '/:id/assets/:assetId/approve',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const asset = await campaignService.approveAsset(
        req.organizationId!,
        req.params.assetId as string,
        req.user!.id,
        req.correlationId
      );
      res.json(asset);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// PUT /api/campaigns/:id/assets/:assetId (Creates new version; invalidates approval if previously approved!)
router.put(
  '/:id/assets/:assetId',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UpdateAssetSchema),
  async (req: Request, res: Response) => {
    try {
      const asset = await campaignService.updateAssetContent(
        req.organizationId!,
        req.params.assetId as string,
        req.user!.id,
        req.body.content,
        req.body.metadata,
        req.body.storageUrl,
        req.correlationId
      );
      res.json(asset);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
