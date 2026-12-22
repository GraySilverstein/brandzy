import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { customerPricingEngine } from '../src/pricing/engine.js';
import {
  deterministicExplanation,
  findUnapprovedAmounts,
  pricingExplanationService,
  validateExplanation,
} from '../src/pricing/explanation.js';
import type { AssessmentInput, PricingRecommendation } from '../src/pricing/types.js';

/**
 * Customer-centric dynamic pricing.
 *
 * The product rule these tests protect: the recommendation follows the
 * customer's business requirements, a standard plan is recommended when one
 * already covers them, and no price is ever shown without an approved,
 * validated configuration.
 */

let app: any;

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function register(label: string) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      email: `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@example.com`,
      password: 'Password123!',
      fullName: `${label} Owner`,
      organizationName: `${label} Trading`,
      termsAccepted: true,
      termsVersion: 'v1.0-2026-10-30',
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    token: res.body.token as string,
    organizationId: res.body.organization.id as string,
    userId: res.body.user.id as string,
  };
}

const smallBusiness: AssessmentInput = {
  currency: 'INR',
  businessStage: 'early_stage',
  campaignsPerMonth: 2,
  channels: ['instagram'],
  integrations: ['instagram'],
  aiNeeds: ['content_generation'],
  businessName: 'Harbour Coffee',
};

const growingBrand: AssessmentInput = {
  currency: 'INR',
  businessStage: 'growing_brand',
  campaignsPerMonth: 12,
  channels: ['instagram', 'facebook', 'tiktok', 'email', 'website'],
  integrations: ['instagram', 'facebook', 'meta_ads', 'brevo'],
  advertising: true,
  aiNeeds: ['content_generation', 'business_intelligence', 'performance_analysis'],
};

describe('Dynamic pricing: deterministic assessment engine', () => {
  it('recommends the smallest standard plan that covers the requirements', () => {
    const recommendation = customerPricingEngine.assess(smallBusiness);
    expect(recommendation.configuration.kind).toBe('standard_plan');
    expect(recommendation.configuration.planId).toBe('starter');
    expect(recommendation.configuration.monthlyPriceMinorUnits).toBe(89900);
    expect(recommendation.validation.valid).toBe(true);
    expect(recommendation.reasons.map((r) => r.requirement)).toContain('campaign_volume');
  });

  it('upgrades to Premium when campaign volume exceeds the Starter allowance', () => {
    const recommendation = customerPricingEngine.assess(growingBrand);
    expect(recommendation.configuration.planId).toBe('premium');
    expect(recommendation.configuration.monthlyPriceMinorUnits).toBe(299900);
    // The reason must reference the real requirement, not a margin calculation.
    const comparison = recommendation.reasons.find((r) => r.requirement === 'plan_comparison');
    expect(comparison?.statement).toMatch(/Starter allows 3 active campaigns/i);
    expect(JSON.stringify(recommendation)).not.toMatch(/margin/i);
  });

  it('builds a tailored configuration only when every standard plan is too small', () => {
    const recommendation = customerPricingEngine.assess({
      currency: 'INR',
      businessStage: 'enterprise',
      campaignsPerMonth: 150,
      channels: ['instagram', 'facebook', 'tiktok', 'email', 'website'],
      integrations: ['shopify', 'instagram', 'facebook', 'tiktok', 'brevo', 'website_analytics'],
      aiNeeds: ['business_intelligence', 'content_generation'],
    });

    const config = recommendation.configuration;
    expect(config.kind).toBe('tailored_configuration');
    const sum = config.priceLines.reduce((total, line) => total + line.amountMinorUnits, 0);
    expect(config.monthlyPriceMinorUnits).toBe(sum);
    expect(config.monthlyPriceMinorUnits!).toBeGreaterThan(799900);
    expect(config.priceLines.every((line) => line.amountMinorUnits > 0)).toBe(true);
  });

  it('returns an unpriced recommendation when the data needed to price is missing', () => {
    const recommendation = customerPricingEngine.assess({ currency: 'INR' });
    expect(recommendation.configuration.kind).toBe('insufficient_information');
    expect(recommendation.configuration.monthlyPriceMinorUnits).toBeNull();
    expect(recommendation.configuration.priceLines).toHaveLength(0);
    expect(recommendation.missingInformation).toEqual(
      expect.arrayContaining(['Approximate campaigns per month', 'Channels you publish to'])
    );
    expect(recommendation.evidence.quality).toBe('insufficient');
  });

  it('never invents an international price', () => {
    const recommendation = customerPricingEngine.assess({ ...smallBusiness, currency: 'USD' });
    expect(recommendation.configuration.kind).toBe('custom_quote');
    expect(recommendation.configuration.monthlyPriceMinorUnits).toBeNull();
  });

  it('produces identical prices for identical requirements', () => {
    const first = customerPricingEngine.assess(growingBrand);
    const second = customerPricingEngine.assess(growingBrand);
    expect(second.configuration.monthlyPriceMinorUnits).toBe(first.configuration.monthlyPriceMinorUnits);
    expect(second.configuration.planId).toBe(first.configuration.planId);
    expect(second.reasons).toEqual(first.reasons);
  });

  it('rejects a tampered price instead of trusting it', () => {
    const recommendation = customerPricingEngine.assess(smallBusiness);
    const { requirements } = customerPricingEngine.deriveRequirements(smallBusiness);
    const tampered: PricingRecommendation = {
      ...recommendation,
      configuration: { ...recommendation.configuration, monthlyPriceMinorUnits: 1 },
    };
    const validation = customerPricingEngine.validate(tampered, requirements);
    expect(validation.valid).toBe(false);
    expect(validation.issues.join(' ')).toMatch(/does not match the approved catalogue price/);
  });
});

describe('Dynamic pricing: explanation guardrails', () => {
  it('flags model copy that states an amount Brandzy did not quote', () => {
    const recommendation = customerPricingEngine.assess(growingBrand);
    expect(findUnapprovedAmounts('Yours for ₹1,499 per month.', recommendation)).toEqual(['₹1,499']);
    const issues = validateExplanation(
      { headline: 'Great value', summary: 'Yours for $29 per month.', whyThisFits: ['Cheap'] },
      recommendation
    );
    expect(issues.length).toBeGreaterThan(0);
  });

  it('never presents a deterministic mock as model reasoning', async () => {
    const recommendation = customerPricingEngine.assess(growingBrand);
    const explanation = await pricingExplanationService.explain('org_test_pricing', recommendation);
    // No provider key in the test environment: the honest answer is deterministic copy.
    expect(explanation.modelGenerated).toBe(false);
    expect(explanation.whyThisFits.length).toBeGreaterThan(0);
  });

  it('falls back to deterministic copy that quotes the approved price', () => {
    const recommendation = customerPricingEngine.assess(growingBrand);
    const explanation = deterministicExplanation(recommendation);
    expect(explanation.summary).toContain('₹2,999');
    expect(findUnapprovedAmounts(`${explanation.headline}\n${explanation.summary}`, recommendation)).toEqual([]);
  });
});

describe('Dynamic pricing: HTTP surface', () => {
  beforeAll(() => {
    app = setupTestEnvironment().app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('serves the public catalogue from the backend pricing rules', async () => {
    const res = await request(app).get('/api/pricing/catalog');
    expect(res.status).toBe(200);
    const plans = res.body.plans;
    expect(plans.map((p: any) => p.planId)).toEqual(['starter', 'premium', 'enterprise']);
    expect(plans[0].amountMinorUnits).toBe(89900);
    expect(plans[1].amountMinorUnits).toBe(299900);
    expect(res.body.international.available).toBe(false);
  });

  it('prices an anonymous assessment without persisting tenant data', async () => {
    const res = await request(app).post('/api/pricing/assess').send(smallBusiness);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.persisted).toBe(false);
    expect(res.body.recommendation.configuration.planId).toBe('starter');
    expect(res.body.explanation.modelGenerated).toBe(false);
  });

  it('persists an authenticated assessment and isolates it per organization', async () => {
    const a = await register('PricingA');
    const b = await register('PricingB');

    const assess = await request(app)
      .post('/api/pricing/assess')
      .set(bearer(a.token))
      .set('X-Organization-Id', a.organizationId)
      .send(growingBrand);

    expect(assess.status, JSON.stringify(assess.body)).toBe(201);
    expect(assess.body.persisted).toBe(true);
    const id = assess.body.recommendation.id as string;

    const latest = await request(app)
      .get('/api/pricing/assessments/latest')
      .set(bearer(a.token))
      .set('X-Organization-Id', a.organizationId);
    expect(latest.status).toBe(200);
    expect(latest.body.recommendation.id).toBe(id);

    const foreign = await request(app)
      .get(`/api/pricing/assessments/${id}`)
      .set(bearer(b.token))
      .set('X-Organization-Id', b.organizationId);
    expect(foreign.status).toBe(404);

    const foreignDecision = await request(app)
      .post(`/api/pricing/assessments/${id}/decision`)
      .set(bearer(b.token))
      .set('X-Organization-Id', b.organizationId)
      .send({ decision: 'accepted' });
    expect(foreignDecision.status).toBe(404);

    const decision = await request(app)
      .post(`/api/pricing/assessments/${id}/decision`)
      .set(bearer(a.token))
      .set('X-Organization-Id', a.organizationId)
      .send({ decision: 'accepted' });
    expect(decision.status).toBe(200);
    expect(decision.body.subscriptionActivated).toBe(false);

    // Accepting a recommendation must not mint a paid subscription.
    const subscription = await request(app)
      .get('/api/monetization/subscription')
      .set(bearer(a.token))
      .set('X-Organization-Id', a.organizationId);
    expect(subscription.status).toBe(200);
    expect(subscription.body.is_paid).toBe(false);
  });

  it('rejects a foreign organization header on assessment instead of merging its data', async () => {
    const a = await register('PricingC');
    const b = await register('PricingD');
    const res = await request(app)
      .post('/api/pricing/assess')
      .set(bearer(a.token))
      .set('X-Organization-Id', b.organizationId)
      .send(growingBrand);
    expect(res.status).toBe(403);
  });

  it('requires authentication to read a stored assessment', async () => {
    const res = await request(app).get('/api/pricing/assessments/latest');
    expect(res.status).toBe(401);
  });
});
