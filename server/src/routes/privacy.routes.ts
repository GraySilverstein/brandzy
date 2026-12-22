import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { privacyService, ConsentPurpose } from '../services/privacy.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const ConsentSchema = z.object({
  purpose: z.enum([
    'marketing_planning',
    'ai_strategy_generation',
    'voice_processing',
    'analytics_tracking',
    'commerce_integration',
  ]),
  consentNoticeVersion: z.string().min(1),
});

const WithdrawConsentSchema = z.object({
  purpose: z.enum([
    'marketing_planning',
    'ai_strategy_generation',
    'voice_processing',
    'analytics_tracking',
    'commerce_integration',
  ]),
});

const SubmitDSRSchema = z.object({
  requestType: z.enum(['access', 'correction', 'erasure']),
  details: z.record(z.string(), z.any()).optional(),
});

// POST /api/privacy/consent
router.post(
  '/consent',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(ConsentSchema),
  async (req: Request, res: Response) => {
    try {
      const ipAddress = req.ip || req.socket.remoteAddress;
      const result = await privacyService.recordConsent(
        req.organizationId!,
        req.user!.id,
        {
          purpose: req.body.purpose,
          consentNoticeVersion: req.body.consentNoticeVersion,
          ipAddress,
        },
        req.correlationId
      );
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// POST /api/privacy/consent/withdraw
router.post(
  '/consent/withdraw',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(WithdrawConsentSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await privacyService.withdrawConsent(
        req.organizationId!,
        req.user!.id,
        req.body.purpose,
        req.correlationId
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/privacy/consent
router.get('/consent', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const consents = await privacyService.getActiveConsents(req.organizationId!, req.user!.id);
    res.json(consents);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/privacy/dsr (Submit DSR request)
router.post(
  '/dsr',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(SubmitDSRSchema),
  async (req: Request, res: Response) => {
    try {
      const result = await privacyService.submitDataSubjectRequest(
        req.organizationId!,
        req.user!.id,
        req.body.requestType,
        req.body.details,
        req.correlationId
      );
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/privacy/dsr/export (Right of Access / Data Portability export)
router.get('/dsr/export', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const dump = await privacyService.exportUserData(req.organizationId!, req.user!.id);
    res.json(dump);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/privacy/dsr/:id/erase (Right to Erasure execution)
router.post(
  '/dsr/:id/erase',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    try {
      const result = await privacyService.executeErasureRequest(
        req.organizationId!,
        req.params.id as string,
        req.user!.id,
        req.correlationId
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
