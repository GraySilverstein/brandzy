import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { requireOperationalAccess } from '../services/entitlements.service.js';
import {
  openRouterCreativeService,
  CreativeFormatSchema,
} from '../services/openrouter.service.js';
import { brevoService, BrevoDispatchError } from '../services/brevo.service.js';
import { campaignAnalyticsService } from '../services/campaign-analytics.service.js';
import { auditService } from '../services/audit.service.js';
import { config } from '../config.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const DraftSchema = z.object({
  prompt: z.string().min(3).max(2000),
  format: CreativeFormatSchema.default('ad_copy'),
  tone: z.string().max(80).optional(),
  audience: z.string().max(200).optional(),
});

const AnalyticsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const SendSchema = z.object({
  subject: z.string().trim().min(1).max(300),
  htmlContent: z.string().min(1).max(100_000),
  textContent: z.string().max(100_000).optional(),
  recipients: z.array(z.string().trim().email()).min(1).max(50),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
});

/**
 * GET /api/creative/status — honest gateway state (provider, model, whether
 * a key is configured). Never returns credentials.
 */
router.get('/status', authenticateUser, enforceTenantBoundary(), (req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, ...openRouterCreativeService.status(), organizationId: req.organizationId });
});

/**
 * POST /api/creative/draft — marketing copy from the OpenRouter/Qwen gateway.
 *
 * Tenant isolation: the organization and user come from the authenticated
 * session, so spend is metered to the caller's organization. The same
 * operational gate as the other generative surfaces applies (verified payment
 * plus the strategy consents), and every call is written to `cost_telemetry`
 * by the shared metered executor.
 */
router.post(
  '/draft',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('intelligence_run'),
  validateBody(DraftSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await openRouterCreativeService.draft({
        organizationId: req.organizationId!,
        userId: req.user!.id,
        topic: req.body.prompt,
        format: req.body.format,
        tone: req.body.tone,
        audience: req.body.audience,
        correlationId: req.correlationId,
      });
      res.status(201).json({ success: true, ...result });
    } catch (err: any) {
      const status = err?.statusCode || 502;
      res.status(status).json({
        success: false,
        error: {
          code: err?.code || 'CREATIVE_DRAFT_FAILED',
          message: err?.message || 'Creative drafting failed.',
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * POST /api/creative/send — dispatch a finalized marketing email via Brevo.
 *
 * Authorization: the caller must be an owner/admin of the organization the
 * session is scoped to (a member cannot speak for the brand), and the same
 * operational gate as drafting applies. Recipients are explicit in the body —
 * there is no contact-list expansion, so the send can never reach an audience
 * the operator did not type.
 *
 * Lineage: every attempt, succeeded or not, writes an audit row
 * (`email.dispatched` / `email.dispatch_failed`) carrying Brevo's message id.
 * Recipient addresses are PII and are never written to the audit trail — only
 * a count. A missing or invalid API key fails closed with a 503/502 and an
 * audit row; it never crashes the request pipeline.
 */
router.post(
  '/send',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  requireOperationalAccess('intelligence_run'),
  validateBody(SendSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    const organizationId = req.organizationId!;
    const userId = req.user!.id;
    const subject: string = req.body.subject;
    const htmlContent: string = req.body.htmlContent;
    const textContent: string | undefined = req.body.textContent;
    const recipients: string[] = req.body.recipients;
    const tags: string[] | undefined = req.body.tags;
    const dispatchId = `mail_${crypto.randomUUID()}`;
    const baseDetails = {
      provider: 'brevo',
      dispatchId,
      recipientCount: recipients.length,
      subjectChars: subject.length,
      subjectHash: crypto.createHash('sha256').update(subject).digest('hex').slice(0, 16),
      tags: tags || [],
    };

    try {
      const result = await brevoService.sendEmail(
        subject,
        htmlContent,
        { name: config.BREVO_SENDER_NAME, email: config.BREVO_SENDER_EMAIL || '' },
        recipients,
        { textContent, tags }
      );

      auditService.log({
        organizationId,
        userId,
        action: 'email.dispatched',
        entityType: 'email',
        entityId: result.messageId,
        correlationId: req.correlationId,
        details: { ...baseDetails, messageId: result.messageId },
      });

      res.status(201).json({
        success: true,
        dispatchId,
        provider: result.provider,
        messageId: result.messageId,
        recipientCount: result.recipientCount,
      });
    } catch (err: any) {
      const dispatchError =
        err instanceof BrevoDispatchError
          ? err
          : new BrevoDispatchError(err?.message || 'Brevo dispatch failed.', { code: 'BREVO_REJECTED' });
      const status = dispatchError.statusCode;
      // Redact anything that looks like an address before it reaches the trail.
      const safeFailureReason = String(dispatchError.message || '')
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[redacted-email]')
        .slice(0, 300);

      auditService.log({
        organizationId,
        userId,
        action: 'email.dispatch_failed',
        entityType: 'email',
        entityId: dispatchId,
        correlationId: req.correlationId,
        details: {
          ...baseDetails,
          errorCode: dispatchError.code,
          errorStatus: status,
          retryable: dispatchError.retryable,
          failureReason: safeFailureReason,
        },
      });

      res.status(status).json({
        success: false,
        dispatchId,
        error: {
          code: dispatchError.code,
          message: dispatchError.message,
          retryable: dispatchError.retryable,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * GET /api/creative/analytics — delivery metrics per dispatch.
 *
 * Read-only and strictly org-scoped: the organization comes from the verified
 * session/tenant boundary, never from the query string, so one tenant can
 * never read another's delivery telemetry. Numbers are whatever Brevo's
 * webhook has recorded in `email_events` — this route never estimates, and a
 * campaign with no events has no row rather than a synthetic zero.
 */
router.get(
  '/analytics',
  authenticateUser,
  enforceTenantBoundary(),
  requireOperationalAccess('intelligence_run'),
  (req: AuthenticatedRequest, res: Response) => {
    const parsed = AnalyticsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'limit must be an integer between 1 and 100.',
          correlationId: req.correlationId,
        },
      });
      return;
    }

    try {
      const summary = campaignAnalyticsService.summary(req.organizationId!, { limit: parsed.data.limit });
      res.json({ success: true, ...summary });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: {
          code: 'ANALYTICS_UNAVAILABLE',
          message: 'Delivery analytics could not be read.',
          correlationId: req.correlationId,
        },
      });
    }
  }
);

export default router;
