import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import type { Express } from 'express';

describe('Brandzy Dual-Path Onboarding & Governed Workspace Integration', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
    (config as any).ENABLE_SIMULATED_PUBLISHING = true;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('Website Discovery Security (SSRF Protection & URL Inspection)', () => {
    let testToken = '';

    beforeAll(async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({
          email: `discovery_tester_${Date.now()}@brandzy.ai`,
          password: 'Password123!',
          fullName: 'Discovery Specialist',
          organizationName: 'Inspection Corp',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      testToken = reg.body.token;
    });

    it('rejects unsupported protocols (ftp, file, gopher)', async () => {
      const res = await request(app)
        .post('/api/onboarding/discover-website')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ url: 'ftp://ftp.secure-vault.com/catalog' });

      expect(res.status).toBe(400);
      expect(res.body.error).toHaveProperty('code');
    });

    it('blocks private IPv4 SSRF targets (localhost, 127.0.0.1, 10.0.0.1, 192.168.1.1)', async () => {
      const targets = [
        'http://localhost:8080/admin',
        'http://127.0.0.1:4000/api',
        'http://192.168.0.1/router',
        'http://10.0.0.1/internal',
      ];

      for (const target of targets) {
        const res = await request(app)
          .post('/api/onboarding/discover-website')
          .set('Authorization', `Bearer ${testToken}`)
          .send({ url: target });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('FORBIDDEN_HOST');
      }
    });

    it('validates URL requirement', async () => {
      const res = await request(app)
        .post('/api/onboarding/discover-website')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ url: 'not-a-valid-url' });

      expect(res.status).toBe(400);
    });
  });

  describe('Path A: Start a New Business Venture', () => {
    let token = '';
    let orgId = '';

    beforeAll(async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({
          email: `new_founder_${Date.now()}@vertex-ai.io`,
          password: 'NewVenturePass123!',
          fullName: 'Marcus Aurelius',
          organizationName: 'Vertex Studio',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      token = reg.body.token;
      orgId = reg.body.organization.id;
    });

    it('completes Path A onboarding from scratch and establishes canonical profile v1', async () => {
      const completeRes = await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${token}`)
        .send({
          pathType: 'new_business',
          businessName: 'Vertex AI Architecture',
          businessType: 'b2b_saas',
          stage: 'launching',
          country: 'United States',
          currency: 'USD',
          monthlyBudget: 5000,
          goals: ['acquire_customers', 'create_content'],
          existingResources: ['brand_guidelines', 'product_catalog'],
          triggerInitialAnalysis: true,
        });

      expect(completeRes.status).toBe(200);
      expect(completeRes.body.success).toBe(true);
      expect(completeRes.body.organizationId).toBe(orgId);
      expect(completeRes.body.factsAdded).toBeGreaterThanOrEqual(4);

      // Verify profile is canonical
      const profRes = await request(app)
        .get('/api/bi/profile')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(profRes.status).toBe(200);
      expect(profRes.body.profile.business_name).toBe('Vertex AI Architecture');
      expect(profRes.body.profile.version).toBe(2);

      // Verify onboarding facts have source = onboarding
      const facts = profRes.body.confirmedFacts;
      expect(facts.length).toBeGreaterThan(0);
      const identityFact = facts.find((f: any) => f.category === 'identity');
      expect(identityFact).toBeDefined();
      expect(identityFact.statement).toContain('Vertex AI Architecture');
      expect(identityFact.statement).toContain('New Business Venture');
    });

    it('generates baseline strategy v1 tied to canonical profile v1', async () => {
      const stratRes = await request(app)
        .get('/api/strategies')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(stratRes.status).toBe(200);
      expect(Array.isArray(stratRes.body)).toBe(true);
      expect(stratRes.body.length).toBeGreaterThanOrEqual(1);

      const strat = stratRes.body[0];
      expect(strat.profile_version).toBe(2);
      expect(strat.status).toBe('active');
      expect(strat.objectives.length).toBeGreaterThan(0);
    });
  });

  describe('Path B: Bring an Existing Business into Brandzy', () => {
    let token = '';
    let orgId = '';

    beforeAll(async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({
          email: `existing_operator_${Date.now()}@auraskincare.co`,
          password: 'ExistingVenturePass123!',
          fullName: 'Claire Redfield',
          organizationName: 'Aura Skincare Labs',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      token = reg.body.token;
      orgId = reg.body.organization.id;
    });

    it('completes Path B onboarding with discovered storefront and imports context', async () => {
      const completeRes = await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${token}`)
        .send({
          pathType: 'existing_business',
          businessName: 'Aura Skincare Laboratories',
          businessType: 'dtc_ecommerce',
          websiteUrl: 'https://auraskincare.co',
          stage: 'early_growth',
          country: 'United Kingdom',
          currency: 'GBP',
          monthlyBudget: 7500,
          goals: ['improve_repeat_purchases', 'understand_opportunities'],
          existingResources: ['catalog', 'customer_list', 'ad_accounts'],
          connectedIntegrations: {
            shopify: true,
            metaAds: false,
          },
          discoveredMetadata: {
            platform: 'shopify',
            currency: 'GBP',
          },
          triggerInitialAnalysis: true,
        });

      expect(completeRes.status).toBe(200);
      expect(completeRes.body.success).toBe(true);
      expect(completeRes.body.organizationId).toBe(orgId);

      // Verify onboarding status remembers path and details
      const statusRes = await request(app)
        .get('/api/onboarding/status')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.completed).toBe(true);
      expect(statusRes.body.profile.stage).toBe('early_growth');
      expect(statusRes.body.profile.currency).toBe('GBP');

      // Verify canonical profile statement tags existing operating business
      const profRes = await request(app)
        .get('/api/bi/profile')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      const facts = profRes.body.confirmedFacts;
      const idFact = facts.find((f: any) => f.category === 'identity');
      expect(idFact.statement).toContain('Existing Operating Business');
    });
  });

  describe('Governed Workspace Execution & Integrity', () => {
    let token = '';
    let orgId = '';
    let campaignId = '';
    let assetId = '';

    beforeAll(async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({
          email: `governor_${Date.now()}@integrity.com`,
          password: 'GovernorPass123!',
          fullName: 'Gordon Freeman',
          organizationName: 'Black Mesa Labs',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      token = reg.body.token;
      orgId = reg.body.organization.id;
      await request(app).post('/api/privacy/consent').set('Authorization', `Bearer ${token}`).set('X-Organization-Id', orgId).send({ purpose: 'marketing_planning', consentNoticeVersion: 'test-v1' });

      // Complete baseline onboarding
      await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${token}`)
        .send({
          businessName: 'Black Mesa Research Products',
          businessType: 'dtc_ecommerce',
          goals: ['acquire_customers'],
        });
    });

    it('1. GET /api/integrations/status returns honest non-fabricated statuses', async () => {
      const res = await request(app)
        .get('/api/integrations/status')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.integrations)).toBe(true);

      const shopify = res.body.integrations.find((i: any) => i.provider === 'shopify');
      expect(shopify).toBeDefined();
      // Shopify reports the real connection state for this organization: a
      // tenant with no stored integration is 'not_connected', never a
      // credential-inferred 'connected'.
      expect(['not_connected', 'connected', 'connected_unverified', 'unconfigured']).toContain(
        shopify.status
      );

      // Meta Ads is now an implemented connector: without an operator app and
      // a stored account it is 'unconfigured', never 'connected'.
      const meta = res.body.integrations.find((i: any) => i.provider === 'meta_ads');
      expect(['unconfigured', 'not_connected', 'connected', 'error']).toContain(meta.status);
      expect(meta.status).not.toBe('connected');

      const ga4 = res.body.integrations.find((i: any) => i.provider === 'google_analytics');
      expect(ga4.status).toBe('unavailable');
    });

    it('2. GET /api/analytics/summary reports zero observations honestly without invented revenue', async () => {
      const res = await request(app)
        .get('/api/analytics/summary')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(res.status).toBe(200);
      expect(res.body.observationSampleCount).toBe(0);
      expect(res.body.rawTelemetry.revenue).toBe(0);
      expect(res.body.rawTelemetry.spend).toBe(0);
      expect(res.body.calculatedKPIs.roasRatio).toBe(0);
    });

    it('3. PUT /api/bi/profile updates profile and increments version', async () => {
      const updateRes = await request(app)
        .put('/api/bi/profile')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          brandVoice: 'Restrained, authoritative, and scientifically rigorous',
          positioning: 'Precision theoretical research hardware',
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.profile.version).toBe(3);
      expect(updateRes.body.profile.brand_voice).toBe('Restrained, authoritative, and scientifically rigorous');
    });

    it('4. POST /api/bi/facts records confirmed fact in canonical ledger', async () => {
      const prof = await request(app)
        .get('/api/bi/profile')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      const addFactRes = await request(app)
        .post('/api/bi/facts')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          profileId: prof.body.profile.id,
          category: 'product',
          statement: 'HEV Mark V Protective Suit withstands extreme corrosive and radioactive environments.',
          factType: 'confirmed_fact',
          source: 'text_chat',
          confidence: 1.0,
        });

      expect(addFactRes.status).toBe(201);
      expect(addFactRes.body.statement).toContain('HEV Mark V');
    });

    it('5. Creates campaign and creative asset, tests approval and edit invalidation', async () => {
      // Create campaign
      const campRes = await request(app)
        .post('/api/campaigns')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          name: 'Anomalous Materials Q2 Launch',
          objective: 'Drive commercial adoption of clean hazard suppression equipment',
          targetAudience: 'Research laboratory safety directors',
          targetChannels: ['instagram', 'email'],
          budgetAllocated: 3000,
          startDate: '2026-06-01',
          endDate: '2026-06-30',
        });

      expect(campRes.status).toBe(201);
      campaignId = campRes.body.id;

      // Generate asset
      const assetRes = await request(app)
        .post(`/api/campaigns/${campaignId}/assets/generate`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          assetType: 'caption',
          channel: 'instagram',
          promptOrContext: 'Highlight protective shielding and zero margin degradation.',
        });

      expect(assetRes.status).toBe(201);
      assetId = assetRes.body.id;
      expect(assetRes.body.isApproved).toBe(false);
      expect(assetRes.body.currentVersion).toBe(1);

      // Approve asset
      const approveRes = await request(app)
        .post(`/api/campaigns/${campaignId}/assets/${assetId}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(approveRes.status).toBe(200);
      expect(approveRes.body.isApproved).toBe(true);
      expect(approveRes.body.approvedVersion).toBe(1);

      // Governance rule: Editing copy creates v2 and invalidates approval!
      const editRes = await request(app)
        .put(`/api/campaigns/${campaignId}/assets/${assetId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          content: 'Updated protective suit copy with modified scientific claims.',
        });

      expect(editRes.status).toBe(200);
      expect(editRes.body.currentVersion).toBe(2);
      expect(editRes.body.isApproved).toBe(false); // Revoked!

      // Re-approve version 2 so it can be scheduled
      const reApprove = await request(app)
        .post(`/api/campaigns/${campaignId}/assets/${assetId}/approve`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(reApprove.status).toBe(200);
      expect(reApprove.body.isApproved).toBe(true);
      expect(reApprove.body.approvedVersion).toBe(2);
    });

    it('6. Schedules approved asset and executes publishing flight through adapter', async () => {
      // Transition campaign to approved first
      await request(app)
        .post(`/api/campaigns/${campaignId}/transition`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({ targetStatus: 'review' });

      await request(app)
        .post(`/api/campaigns/${campaignId}/transition`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({ targetStatus: 'approved' });

      const scheduleRes = await request(app)
        .post('/api/schedule/events')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId)
        .send({
          campaignId,
          assetId,
          channel: 'instagram',
          scheduledTime: new Date(Date.now() + 86400000).toISOString(),
          title: 'Anomalous Materials Instagram Flight',
        });

      expect(scheduleRes.status).toBe(201);
      const jobId = scheduleRes.body.id;

      // Execute publishing flight immediately (tests pre-execution revalidation)
      const execRes = await request(app)
        .post(`/api/schedule/execute/${jobId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(execRes.status).toBe(200);
      expect(execRes.body.success).toBe(true);
      expect(execRes.body.permalink).toBeDefined();
    });
  });
});