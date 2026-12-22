import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { monetizationService, PLAN_DEFINITIONS } from '../services/monetization.service.js';
import { entitlementService } from '../services/entitlements.service.js';
import { authenticateUser } from '../middleware/auth.js';
import { enforceTenantBoundary, requireRole } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';

const router = Router();

const UpgradePlanSchema = z.object({
  planId: z.enum(['starter', 'premium', 'enterprise', 'studio']),
  currency: z.enum(['INR', 'USD']).default('INR'),
});

const DomainReferralSchema = z.object({
  suggestedDomain: z.string().min(4),
});

// GET /api/monetization/plans — public configured prices (no secrets).
// The single source of truth for plan display pricing; the landing page uses
// it so display currency never drifts from actual billing configuration.
router.get('/plans', async (_req: Request, res: Response) => {
  try {
    res.json({ plans: PLAN_DEFINITIONS });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/monetization/subscription
router.get('/subscription', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const sub = monetizationService.getSubscription(req.organizationId!);
    // Surface the real payment/entitlement state alongside the plan shape so
    // the client never infers "paid" from plan limits alone.
    const gate = entitlementService.evaluate(req.organizationId!, 'intelligence_run');
    res.json({
      ...sub,
      payment_verified: gate.payment.verified,
      operational_gate: {
        allowed: gate.allowed,
        blockers: gate.blockers,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/monetization/subscription/upgrade
//
// Plan changes are granted only after the backend has verified a payment. This
// route previously let any authenticated member move to Enterprise for free.
// The legitimate path is: POST /api/billing/checkout-order -> gateway checkout
// -> POST /api/billing/verify-payment (server-verified), which activates the
// plan. This route now exists only to re-affirm a plan that payment already
// paid for, and refuses everything else.
router.post(
  '/subscription/upgrade',
  authenticateUser,
  enforceTenantBoundary(),
  requireRole(['owner', 'admin']),
  validateBody(UpgradePlanSchema),
  async (req: Request, res: Response) => {
    try {
      const organizationId = req.organizationId!;
      const payment = entitlementService.getPaymentState(organizationId);

      if (!payment.verified) {
        res.status(402).json({
          success: false,
          error: {
            code: 'PAYMENT_REQUIRED',
            message:
              'A verified payment is required before a plan can be activated. Create a checkout order and complete server-side payment verification.',
            details: {
              nextSteps: [
                'POST /api/billing/checkout-order',
                'POST /api/billing/verify-payment',
              ],
            },
            correlationId: req.correlationId,
          },
        });
        return;
      }

      const sub = monetizationService.updateSubscriptionPlan(
        organizationId,
        req.body.planId,
        req.body.currency,
        { paymentVerifiedAt: payment.verifiedAt }
      );
      res.json(sub);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

// GET /api/monetization/referrals/shopify
// Deprecated compatibility shim: prefer the canonical GET /api/affiliate.
// Never invents a referral link; a referral is returned only for an approved,
// operator-configured programme. No frontend calls this route.
router.get('/referrals/shopify', authenticateUser, enforceTenantBoundary(), async (req: Request, res: Response) => {
  try {
    const evalResult = monetizationService.evaluateShopifyReferral(req.organizationId!);
    res.set('Deprecation', 'true');
    res.set('Link', '</api/affiliate>; rel="successor-version"');
    res.json(evalResult);
  } catch (err: any) {
    res.status(500).json({ error: err.message, correlationId: req.correlationId });
  }
});

// POST /api/monetization/referrals/domain
router.post(
  '/referrals/domain',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(DomainReferralSchema),
  async (req: Request, res: Response) => {
    try {
      const evalResult = monetizationService.evaluateDomainReferral(
        req.organizationId!,
        req.body.suggestedDomain
      );
      res.json(evalResult);
    } catch (err: any) {
      res.status(400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
