import { Router, type Response } from 'express';
import { z } from 'zod';
import { billingService } from '../services/billing.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import type { AuthenticatedRequest } from '../types/index.js';

const router = Router();

const RecommendPackageSchema = z.object({
  businessCategory: z.string().optional(),
  stage: z.string().optional(),
  currency: z.enum(['INR', 'USD']).default('INR'),
  scale: z.string().optional(),
  expectedCampaigns: z.number().optional(),
});

const CheckoutOrderSchema = z.object({
  // 'studio' is accepted by validation so the request reaches the explicit
  // pricing-status gate (clear "not available yet" error) instead of a
  // generic schema rejection.
  planId: z.enum(['starter', 'premium', 'enterprise', 'studio']),
  currency: z.enum(['INR', 'USD']).default('INR'),
});

const VerifyPaymentSchema = z.object({
  orderId: z.string().min(1, 'Order ID is required'),
  gatewayPaymentId: z.string().min(1, 'Payment ID is required'),
  gatewaySignature: z.string().optional(),
  isTestMode: z.boolean().optional(),
});

/**
 * GET /api/billing/gateway-status
 * Reports payment gateway configuration and blockers.
 */
router.get('/gateway-status', async (req: any, res: Response) => {
  try {
    const status = billingService.getGatewayConfigStatus();
    res.json(status);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

/**
 * POST /api/billing/recommend-package
 * Computes deterministic package recommendation with transparent arithmetic.
 */
router.post(
  '/recommend-package',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(RecommendPackageSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = billingService.recommendPackage(req.organizationId!, req.body, { userId: req.user?.id });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: {
          code: 'RECOMMENDATION_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * POST /api/billing/checkout-order
 * Creates a formal pending checkout order.
 */
router.post(
  '/checkout-order',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(CheckoutOrderSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const order = billingService.createCheckoutOrder(
        req.organizationId!,
        req.user!.id,
        req.body.planId,
        req.body.currency
      );
      res.status(201).json({
        success: true,
        order,
      });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: {
          code: 'ORDER_CREATION_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * POST /api/billing/verify-payment
 * Genuine Server-Side Payment Verification.
 * Never allows frontend redirect to count as payment proof.
 */
router.post(
  '/verify-payment',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(VerifyPaymentSchema),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = billingService.verifyPayment(
        req.organizationId!,
        req.user!.id,
        req.body,
        req.correlationId
      );
      res.status(200).json(result);
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: {
          code: 'PAYMENT_VERIFICATION_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

/**
 * POST /api/billing/subscription/cancel — owner only.
 * Schedules end-of-period cancellation; paid access continues until
 * current_period_end. Never fabricates gateway operations: Brandzy bills
 * one-time Razorpay orders, so there is no upstream recurring
 * subscription to cancel.
 */
router.post(
  '/subscription/cancel',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const subscription = billingService.cancelSubscription(req.organizationId!, req.user!.id, req.correlationId);
      res.json({ success: true, subscription });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'SUBSCRIPTION_CANCEL_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * POST /api/billing/subscription/resume — owner only.
 * Clears a scheduled cancellation while the paid period is still current.
 */
router.post(
  '/subscription/resume',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const subscription = billingService.resumeSubscription(req.organizationId!, req.user!.id, req.correlationId);
      res.json({ success: true, subscription });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({
        success: false,
        error: { code: err.code || 'SUBSCRIPTION_RESUME_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * GET /api/billing/usage
 * Current AI-call and video-credit balances for the Settings usage view.
 */
router.get(
  '/usage',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { CreditService } = await import('../services/credit.service.js');
      res.json({
        success: true,
        usage: {
          aiCalls: CreditService.balance(req.organizationId!, 'ai_call'),
          videoCredits: CreditService.balance(req.organizationId!, 'video_credit'),
        },
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { code: 'USAGE_FAILED', message: err.message, correlationId: req.correlationId },
      });
    }
  }
);

/**
 * GET /api/billing/status
 * Returns organization billing, subscription, and verified transaction status.
 */
router.get(
  '/status',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const status = billingService.getBillingStatus(req.organizationId!);
      res.json(status);
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: {
          code: 'BILLING_STATUS_FAILED',
          message: err.message,
          correlationId: req.correlationId,
        },
      });
    }
  }
);

export default router;
