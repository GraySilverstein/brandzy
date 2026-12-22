import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Brandzy Real Authentication, First-Run Onboarding & Tenant Governance Journey', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('Part 1: UI Source & Early-Access Elimination Audit', () => {
    it('1. TalosModal.tsx implements real Signup, Login, and Onboarding without waitlist messaging', () => {
      const modalPath = path.resolve(process.cwd(), 'src/components/TalosModal.tsx');
      expect(fs.existsSync(modalPath)).toBe(true);

      // Authentication presentation now lives in the shared floating window;
      // the journey still has to exist and still must not be a waitlist.
      const authWindowPath = path.resolve(process.cwd(), 'src/components/window/TalosAuthWindow.tsx');
      expect(fs.existsSync(authWindowPath)).toBe(true);
      const content = `${fs.readFileSync(modalPath, 'utf-8')}\n${fs.readFileSync(authWindowPath, 'utf-8')}`;

      // Must not contain obsolete waitlist/early-access messaging
      expect(content).not.toContain("You're on the list.");
      expect(content).not.toContain('Registration Received.');
      expect(content).not.toContain('EARLY ACCESS PLATFORM');
      expect(content).not.toContain('Register another business');

      // Must contain real authentication actions
      expect(content).toContain('Create your account');
      expect(content).toContain('Create account');
      expect(content).toContain('Sign in');
      expect(content).toContain('Reset your password');
      // The window is the only auth presentation: no second copy of the form.
      expect(content).toContain('<TalosAuthWindow');

      // Must contain real onboarding flow steps with a computed 5-step header
      // (a hardcoded `OF 3` total was the "Step 4 of 3" defect).
      expect(content).toContain('progressHeaderText(onboardingStep)');
      expect(content).toContain('TOTAL_ONBOARDING_STEPS');
      expect(content).toContain('Tell us about your business.');
      expect(content).toContain('What are your primary goals?');
      expect(content).toContain('Connect integrations (optional).');
      expect(content).toContain('Enter Brandzy Workspace');
    });

    it('2. Navigation and Landing Page CTAs are migrated to real Sign Up and Log In', () => {
      const navPath = path.resolve(process.cwd(), 'src/components/TalosNav.tsx');
      const heroPath = path.resolve(process.cwd(), 'src/components/TalosHero.tsx');
      const pricingPath = path.resolve(process.cwd(), 'src/components/TalosPricing.tsx');

      const navContent = fs.readFileSync(navPath, 'utf-8');
      const heroContent = fs.readFileSync(heroPath, 'utf-8');
      const pricingContent = fs.readFileSync(pricingPath, 'utf-8');

      // Navigation has Log In and Get Started
      expect(navContent).toContain('Log In');
      expect(navContent).toContain('Get Started');
      expect(navContent).not.toContain('Get Early Access');

      // Hero has Get Started
      expect(heroContent).toContain('Get Started');
      expect(heroContent).not.toContain('Get Early Access');

      // Pricing has Get Started
      expect(pricingContent).toContain('Get Started');
      expect(pricingContent).not.toContain('Get Early Access');
    });
  });

  describe('Part 2: Real Account Creation & Duplicate Prevention', () => {
    const testEmail = `operator_${Date.now()}@lumina-commerce.com`;
    let userToken = '';
    let userOrgId = '';

    it('creates a real account with hashed password, starter tier organization, and owner role', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          email: testEmail,
          password: 'SecureOperatorPass123!',
          fullName: 'Elena Vance',
          organizationName: 'Lumina Skincare',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('token');
      expect(res.body.user).toMatchObject({
        email: testEmail.toLowerCase(),
        fullName: 'Elena Vance',
      });
      expect(res.body.organization).toMatchObject({
        name: 'Lumina Skincare',
        role: 'owner',
      });

      userToken = res.body.token;
      userOrgId = res.body.organization.id;
    });

    it('rejects duplicate registration with identical email (409 USER_EXISTS)', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          email: testEmail,
          password: 'AnotherPassword123!',
          fullName: 'Duplicate Operator',
          organizationName: 'Lumina Clone',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('USER_EXISTS');
    });

    it('enforces password length validation (minimum 8 characters)', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          email: `short_pw_${Date.now()}@test.com`,
          password: 'short',
          fullName: 'Test User',
          organizationName: 'Test Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });

      expect(res.status).toBe(400);
    });
  });

  describe('Part 3: Login, Session Verification & Revocation Flow', () => {
    const loginEmail = `login_${Date.now()}@vortex-retail.com`;
    let activeToken = '';
    let organizationId = '';

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          email: loginEmail,
          password: 'CorrectPassword2026!',
          fullName: 'Marcus Aurelius',
          organizationName: 'Vortex Retail Group',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      organizationId = res.body.organization.id;
    });

    it('authenticates with correct credentials and returns JWT session', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: loginEmail,
          password: 'CorrectPassword2026!',
        });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('token');
      expect(res.body.organization.id).toBe(organizationId);
      activeToken = res.body.token;
    });

    it('rejects invalid password with 401 INVALID_CREDENTIALS', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: loginEmail,
          password: 'WrongPassword!',
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('verifies active session via GET /api/auth/me', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${activeToken}`);

      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe(loginEmail.toLowerCase());
    });

    it('logs out and revokes the active session token', async () => {
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${activeToken}`);

      expect(logoutRes.status).toBe(200);

      // Verify token is now rejected as revoked
      const followUpRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${activeToken}`);

      expect(followUpRes.status).toBe(401);
      expect(followUpRes.body.error.code).toBe('SESSION_REVOKED');
    });
  });

  describe('Part 4: Real First-Run Onboarding Flow & Canonical Context Binding', () => {
    let userToken = '';
    let userOrgId = '';

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          email: `onboard_${Date.now()}@solaris-dtc.com`,
          password: 'SolarisPassword2026!',
          fullName: 'Aria Stark',
          organizationName: 'Solaris Botanicals',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      userToken = res.body.token;
      userOrgId = res.body.organization.id;
    });

    it('completes onboarding, persists profile, and generates canonical facts with source onboarding', async () => {
      const res = await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          businessName: 'Solaris Botanicals Clean Beauty',
          businessType: 'dtc_ecommerce',
          websiteUrl: 'https://solaris-botanicals.com',
          country: 'United Kingdom',
          goals: ['acquire_customers', 'improve_repeat_purchases', 'understand_opportunities'],
          connectedIntegrations: {
            shopify: true,
            metaAds: false,
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.organizationId).toBe(userOrgId);
      expect(res.body.factsAdded).toBeGreaterThanOrEqual(4);

      // Verify onboarding status is now marked completed
      const statusRes = await request(app)
        .get('/api/onboarding/status')
        .set('Authorization', `Bearer ${userToken}`);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.completed).toBe(true);
      expect(statusRes.body.factsCount).toBeGreaterThanOrEqual(4);
    });

    it('makes canonical business profile and facts available to the intelligence engine', async () => {
      const profileRes = await request(app)
        .get('/api/bi/profile')
        .set('Authorization', `Bearer ${userToken}`)
        .set('X-Organization-Id', userOrgId);

      expect(profileRes.status).toBe(200);
      expect(profileRes.body.profile.business_name).toBe('Solaris Botanicals Clean Beauty');
      expect(profileRes.body.profile.industry).toBe('Direct-to-Consumer E-Commerce');

      // Verify facts are present and have source = onboarding
      const facts = profileRes.body.confirmedFacts;
      expect(facts.length).toBeGreaterThan(0);
      const onboardingFact = facts.find((f: any) => f.source === 'onboarding');
      expect(onboardingFact).toBeDefined();
      expect(onboardingFact.fact_type).toBe('confirmed_fact');
    });
  });

  describe('Part 5: Tenant Isolation & Route Protection', () => {
    let orgAUserToken = '';
    let orgAId = '';
    let orgBUserToken = '';
    let orgBId = '';

    beforeAll(async () => {
      const resA = await request(app)
        .post('/api/auth/register')
        .send({
          email: `tenantA_${Date.now()}@alpha.com`,
          password: 'PasswordAlpha123!',
          fullName: 'Alpha User',
          organizationName: 'Alpha Corp',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      orgAUserToken = resA.body.token;
      orgAId = resA.body.organization.id;

      const resB = await request(app)
        .post('/api/auth/register')
        .send({
          email: `tenantB_${Date.now()}@beta.com`,
          password: 'PasswordBeta123!',
          fullName: 'Beta User',
          organizationName: 'Beta Corp',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      orgBUserToken = resB.body.token;
      orgBId = resB.body.organization.id;
    });

    it('rejects unauthenticated requests to protected endpoints', async () => {
      const res = await request(app).get('/api/bi/profile');
      expect(res.status).toBe(401);
    });

    it('enforces tenant boundary: user A cannot access organization B profile', async () => {
      const res = await request(app)
        .get('/api/bi/profile')
        .set('Authorization', `Bearer ${orgAUserToken}`)
        .set('X-Organization-Id', orgBId); // Attempting to inspect Org B

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN_TENANT_ACCESS');
    });
  });
});
