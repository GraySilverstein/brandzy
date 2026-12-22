import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateUser, optionalAuthenticate } from '../middleware/auth.js';
import { enforceTenantBoundary, requireTenant } from '../middleware/tenant.js';
import { validateBody } from '../middleware/validation.js';
import { createRateLimiter } from '../middleware/rate-limit.js';
import { customerPricingEngine } from '../pricing/engine.js';
import { pricingExplanationService, deterministicExplanation } from '../pricing/explanation.js';
import {
  FEATURE_LABELS,
  INTEGRATION_LABELS,
  PLAN_FEATURES,
  planDefinition,
  planPriceMinorUnits,
} from '../pricing/catalog.js';
import { AssessmentInputSchema, type Currency } from '../pricing/types.js';
import { masterIntelligenceEngine } from '../engine/master-intelligence-engine.js';

const router = Router();

// Anonymous assessments are allowed (public pricing page) but rate limited so
// the rule engine cannot be used as a free scraping endpoint.
const assessLimiter = createRateLimiter({
  prefix: 'pricing_assess',
  windowMs: 10 * 60 * 1000,
  max: 40,
});

const DecisionSchema = z.object({ decision: z.enum(['accepted', 'dismissed']) });

import { plansForRegion, standardPlansForRegion, type Region } from '../pricing/regional-catalog.js';
import { recommendRegionalPlan } from '../pricing/regional-pricebook.service.js';

const STANDARD_PLAN_IDS = ['starter', 'premium', 'enterprise'] as const;

/**
 * GET /api/pricing/catalog
 * Public, deterministic catalogue: the exact allowances and prices the backend
 * will quote. The pricing page renders from this instead of hardcoded copies.
 */
router.get('/catalog', (_req: Request, res: Response) => {
  const currency: Currency = 'INR';
  const plans = STANDARD_PLAN_IDS.map((planId) => {
    const definition = planDefinition(planId, currency);
    const price = planPriceMinorUnits(planId, currency);
    if (!definition) return null;
    return {
      planId,
      name: definition.name,
      currency,
      amountMinorUnits: price,
      sellable: price !== null && definition.pricingStatus === 'approved',
      pricingStatus: definition.pricingStatus,
      activeCampaignLimit: definition.activeCampaignLimit,
      connectedChannelsLimit: definition.connectedChannelsLimit,
      aiCallsIncluded: definition.aiCallsIncluded,
      motionCreditsIncluded: definition.motionCreditsIncluded,
      automatedUpliftEnabled: definition.automatedUpliftEnabled,
      features: PLAN_FEATURES[planId].map((feature) => ({ id: feature, label: FEATURE_LABELS[feature] })),
    };
  }).filter(Boolean);

  res.json({
    currency,
    plans,
    features: Object.entries(FEATURE_LABELS).map(([id, label]) => ({ id, label })),
    integrations: Object.entries(INTEGRATION_LABELS).map(([id, label]) => ({ id, label })),
    international: {
      currency: 'USD',
      available: false,
      note: 'International billing is quoted manually. Brandzy does not display an unapproved USD price as purchasable.',
    },
  });
});

/**
 * GET /api/pricing/regional/:region — public regional catalogue (no cost data).
 * India has 4 standard tiers + Enterprise custom; INTL has 5 + Enterprise custom.
 * Marketing Premium exists ONLY in INTL.
 */
router.get('/regional/:region', (req: Request, res: Response) => {
  const region = req.params.region === 'INTL' ? 'INTL' : 'IN';
  const plans = plansForRegion(region as Region).map((p) => ({
    planKey: p.planKey,
    displayName: p.displayName,
    productCategory: p.productCategory,
    region: p.region,
    currency: p.currency,
    monthlyMinorUnits: p.monthlyMinorUnits,
    annualMinorUnits: p.annualMinorUnits,
    billingProvider: p.billingProvider,
    custom: p.monthlyMinorUnits == null,
    entitlements: p.entitlements,
    seatLimit: p.seatLimit,
    designedFor: p.designedFor,
    exclusions: p.exclusions,
    upgradePath: p.upgradePath,
  }));
  res.json({
    region,
    plans,
    standardCount: standardPlansForRegion(region as Region).length,
    categories: ['marketing', 'business_brain', 'combined'],
    note: 'Annual pricing appears only when an approved annual figure is configured; none is configured yet. Internal figures stay internal.'
  });
});

/**
 * POST /api/pricing/regional/recommend — deterministic least-cost selection.
 * Public but rate-limited; AI explains but never sets prices.
 */
router.post('/regional/recommend', assessLimiter, (req: Request, res: Response) => {
  const schema = z
    .object({
      region: z.enum(['IN', 'INTL']),
      campaignsPerMonth: z.number().int().min(0).max(100000).nullable().optional(),
      connectedChannels: z.number().int().min(0).max(100).nullable().optional(),
      aiActionsPerMonth: z.number().int().min(0).max(1000000).nullable().optional(),
      features: z.array(z.string().min(1).max(80)).max(40).default([]),
      integrations: z.array(z.string().min(1).max(40)).max(20).default([]),
      seats: z.number().int().min(0).max(1000).nullable().optional(),
      brands: z.number().int().min(0).max(1000).nullable().optional(),
    })
    .strict();
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'INVALID', message: parsed.error.issues[0]?.message ?? 'Invalid requirements.' } });
  const result = recommendRegionalPlan(parsed.data.region, {
    campaignsPerMonth: parsed.data.campaignsPerMonth ?? null,
    connectedChannels: parsed.data.connectedChannels ?? null,
    aiActionsPerMonth: parsed.data.aiActionsPerMonth ?? null,
    features: parsed.data.features,
    integrations: parsed.data.integrations,
    seats: parsed.data.seats ?? null,
    brands: parsed.data.brands ?? null,
  });
  res.json({ success: true, region: parsed.data.region, ...result, pricedBy: 'deterministic_rules' });
});

/** Best-effort authorized context; never blocks an assessment when absent. */
function loadContext(organizationId: string | null) {
  if (!organizationId) return null;
  try {
    return masterIntelligenceEngine.canonicalContext.getContext(organizationId);
  } catch {
    return null;
  }
}

/**
 * POST /api/pricing/assess
 * Body: assessment answers. Signed-in merchants additionally get their
 * authorized connected data merged in; anonymous visitors are priced from what
 * they typed and nothing else.
 */
router.post(
  '/assess',
  assessLimiter,
  optionalAuthenticate,
  // Tenant context is optional here: a signed-in merchant who selected a
  // workspace gets their connected data merged in, and every other request is
  // priced from declared answers only. A foreign organization header is still
  // rejected by requireTenant rather than silently ignored.
  (req: Request, res: Response, next) => {
    if (!req.user || !req.header('x-organization-id')) return next();
    return requireTenant(req, res, next);
  },
  validateBody(AssessmentInputSchema),
  async (req: Request, res: Response) => {
    try {
      const organizationId = req.organizationId ?? null;
      const input = req.body;
      const context = loadContext(organizationId);

      const recommendation = customerPricingEngine.assess(input, {
        organizationId,
        actorUserId: req.user?.id ?? null,
        context,
      });

      if (organizationId) {
        customerPricingEngine.record(recommendation, input, {
          organizationId,
          actorUserId: req.user?.id ?? null,
        });
      }

      const explanation = input.includeExplanation
        ? await pricingExplanationService.explain(organizationId, recommendation, req.correlationId)
        : deterministicExplanation(recommendation);

      res.status(201).json({
        persisted: Boolean(organizationId),
        recommendation,
        explanation,
      });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

/** GET /api/pricing/assessments/latest — the merchant's most recent assessment. */
router.get(
  '/assessments/latest',
  authenticateUser,
  enforceTenantBoundary(),
  (req: Request, res: Response) => {
    const latest = customerPricingEngine.latest(req.organizationId!);
    res.json(latest ?? null);
  }
);

router.get(
  '/assessments/:id',
  authenticateUser,
  enforceTenantBoundary(),
  (req: Request, res: Response) => {
    const recommendation = customerPricingEngine.get(req.organizationId!, req.params.id as string);
    if (!recommendation) {
      return res.status(404).json({ error: 'Pricing assessment not found for this organization.' });
    }
    res.json(recommendation);
  }
);

/**
 * POST /api/pricing/assessments/:id/explanation
 * Gemini explanation of an existing recommendation. Never changes the price.
 */
router.post(
  '/assessments/:id/explanation',
  authenticateUser,
  enforceTenantBoundary(),
  async (req: Request, res: Response) => {
    const recommendation = customerPricingEngine.get(req.organizationId!, req.params.id as string);
    if (!recommendation) {
      return res.status(404).json({ error: 'Pricing assessment not found for this organization.' });
    }
    const explanation = await pricingExplanationService.explain(
      req.organizationId!,
      recommendation,
      req.correlationId
    );
    res.json(explanation);
  }
);

/**
 * POST /api/pricing/assessments/:id/decision
 * Records accept/dismiss. No subscription is created: activation still requires
 * the verified payment path, and international checkout stays disabled.
 */
router.post(
  '/assessments/:id/decision',
  authenticateUser,
  enforceTenantBoundary(),
  validateBody(DecisionSchema),
  (req: Request, res: Response) => {
    try {
      const result = customerPricingEngine.recordDecision(
        req.organizationId!,
        req.params.id as string,
        req.body.decision,
        req.user?.id ?? null
      );
      res.json({
        ...result,
        subscriptionActivated: false,
        next: 'A paid plan is activated only after the payment step completes and the payment is verified.',
      });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ error: err.message, correlationId: req.correlationId });
    }
  }
);

export default router;
