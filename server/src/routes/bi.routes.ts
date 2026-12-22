import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { BusinessIntelligenceService } from '../services/bi.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { voiceUpload } from '../middleware/upload.js';

const router = Router();

const UpdateProfileSchema = z.object({
  businessName: z.string().optional(),
  industry: z.string().optional(),
  mission: z.string().optional(),
  brandVoice: z.string().optional(),
  positioning: z.string().optional(),
  targetAudience: z.string().optional(),
  budgetConstraints: z.string().optional(),
  preferredChannels: z.array(z.string()).optional(),
  rawContext: z.string().optional(),
});

const ConversationSchema = z.object({
  message: z.string().min(1),
});

const AddFactSchema = z.object({
  profileId: z.string(),
  category: z.enum(['identity', 'product', 'audience', 'positioning', 'competitor', 'channel', 'constraint']),
  statement: z.string().min(2),
  factType: z.enum(['confirmed_fact', 'working_assumption']),
  source: z.enum(['onboarding', 'text_chat', 'voice', 'document', 'system_inference']),
  confidence: z.number().min(0).max(1).optional(),
});

// GET /api/bi/profile
router.get('/profile', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const profile = BusinessIntelligenceService.getCanonicalProfile(req.organizationId!);
    res.json(profile);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// PUT /api/bi/profile
router.put(
  '/profile',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(UpdateProfileSchema),
  async (req: Request, res: Response) => {
    try {
      const updated = BusinessIntelligenceService.updateProfile(
        req.organizationId!,
        req.user!.id,
        req.body
      );
      res.json(updated);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/bi/conversations
router.post(
  '/conversations',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ConversationSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await BusinessIntelligenceService.processConversationalText(
        req.organizationId!,
        req.user!.id,
        req.body.message
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/bi/voice
router.post(
  '/voice',
  authenticateUser,
  enforceTenantBoundary(),
  voiceUpload.single('audio'),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'Audio file is required', correlationId: req.correlationId });
      }

      const result = await BusinessIntelligenceService.processVoiceInput(
        req.organizationId!,
        req.user!.id,
        req.file.buffer,
        req.file.mimetype || 'audio/wav'
      );
      res.json(result);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/bi/facts
router.post(
  '/facts',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(AddFactSchema),
  async (req: Request, res: Response) => {
    try {
      const fact = BusinessIntelligenceService.addFact(
        req.organizationId!,
        req.body.profileId,
        req.body
      );
      res.status(201).json(fact);
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/bi/missing-info
router.get('/missing-info', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const missing = BusinessIntelligenceService.getMissingInformation(req.organizationId!);
    res.json(missing);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// GET /api/bi/impact-analysis
router.get('/impact-analysis', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const impact = BusinessIntelligenceService.detectImpactOnProfileChange(req.organizationId!);
    res.json(impact);
  } catch (err: any) {
    res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
  }
});

export default router;
