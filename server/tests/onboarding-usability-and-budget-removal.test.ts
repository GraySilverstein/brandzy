import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Brandzy Onboarding Usability, Layout Scrolling & Budget Assumption Removal', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('Product Design & Layout Invariants (Frontend Code Inspection)', () => {
    const modalPath = path.resolve(process.cwd(), 'src/components/TalosModal.tsx');
    const cssPath = path.resolve(process.cwd(), 'src/App.css');
    let modalCode = '';
    let cssCode = '';

    beforeAll(() => {
      modalCode = fs.readFileSync(modalPath, 'utf-8');
      cssCode = fs.readFileSync(cssPath, 'utf-8');
    });

    it('has completely removed the Target Monthly Growth & Ad Budget field from onboarding', () => {
      expect(modalCode).not.toContain('Target Monthly Growth & Ad Budget');
      expect(modalCode).not.toContain('Targeted Growth');
      expect(modalCode).not.toContain('$2,500 / month');
      expect(modalCode).not.toContain('ob-monthly-budget');
    });

    it('enforces deliberate 3-tier layout: stable header, scrollable body, stable action footer', () => {
      expect(modalCode).toContain('talos-onboarding-header');
      expect(modalCode).toContain('talos-onboarding-scroll-body');
      expect(modalCode).toContain('talos-onboarding-footer');

      // The footer contains Back and Next buttons pinned outside the scroll area
      expect(modalCode).toContain('talos-onboarding-next-btn');
      expect(modalCode).toContain('Continue to Goals →');
      expect(modalCode).toContain('Continue to Integrations →');
      expect(modalCode).toContain('Enter Brandzy Workspace →');
    });

    it('uses viewport-relative dvh sizing, min-height: 0, and vertical scrolling in App.css', () => {
      expect(cssCode).toContain('.talos-modal-card--onboarding');
      expect(cssCode).toMatch(/min\(92dvh,\s*760px\)/);
      expect(cssCode).toContain('.talos-onboarding-scroll-body');
      expect(cssCode).toContain('overflow-y: auto');
      expect(cssCode).toContain('min-height: 0');
      expect(cssCode).toContain('overscroll-behavior: contain');
      expect(cssCode).toContain('.talos-onboarding-footer');
    });

    it('replaces boxy nested scroll areas with refined quiet luxury goals grid and optional resources', () => {
      // No nested 280px max-height scrollbox for goals
      expect(cssCode).not.toContain('max-height: 280px');
      expect(modalCode).toContain('talos-goals-grid');
      expect(modalCode).toContain('talos-goal-pill');
      expect(modalCode).toContain('talos-resources-section');
      expect(modalCode).toContain('talos-resource-item');
      expect(modalCode).toContain('Optional');
    });

    it('contains mobile responsive styles with 100dvh for short viewports', () => {
      expect(cssCode).toContain('calc(100dvh - 16px)');
    });
  });

  describe('Zero Budget Assumption & Backend Integrity', () => {
    let token = '';
    let orgId = '';

    beforeAll(async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({
          email: `organic_founder_${Date.now()}@cleanbrand.co`,
          password: 'CleanBrandPassword123!',
          fullName: 'Elena Rostova',
          organizationName: 'Clean Botanicals Lab',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      token = reg.body.token;
      orgId = reg.body.organization.id;
    });

    it('completes onboarding without any budget field provided and does NOT invent a synthetic budget', async () => {
      const completeRes = await request(app)
        .post('/api/onboarding/complete')
        .set('Authorization', `Bearer ${token}`)
        .send({
          pathType: 'new_business',
          businessName: 'Clean Botanicals Lab',
          businessType: 'dtc_ecommerce',
          stage: 'launching',
          country: 'Canada',
          currency: 'CAD',
          // Note: monthlyBudget is completely omitted!
          goals: ['acquire_customers', 'create_content'],
          existingResources: [], // Optional resources left unselected!
          triggerInitialAnalysis: true,
        });

      expect(completeRes.status).toBe(200);
      expect(completeRes.body.success).toBe(true);
      expect(completeRes.body.organizationId).toBe(orgId);

      // Verify canonical profile was saved
      const profRes = await request(app)
        .get('/api/bi/profile')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(profRes.status).toBe(200);
      expect(profRes.body.profile.business_name).toBe('Clean Botanicals Lab');
      expect(profRes.body.profile.budget_constraints).toBeNull(); // No invented budget!

      // Verify no constraint fact was registered claiming an invented budget
      const facts = profRes.body.confirmedFacts;
      const budgetFact = facts.find((f: any) => f.category === 'constraint' && f.statement.includes('budget'));
      expect(budgetFact).toBeUndefined(); // Zero synthetic budget facts!
    });

    it('generates baseline marketing strategy grounded in business goals even with zero budget', async () => {
      const stratRes = await request(app)
        .get('/api/strategies')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(stratRes.status).toBe(200);
      expect(Array.isArray(stratRes.body)).toBe(true);
      expect(stratRes.body.length).toBeGreaterThanOrEqual(1);

      const strat = stratRes.body[0];
      expect(strat.status).toBe('active');
      expect(strat.objectives).toBeDefined();
    });

    it('scans and returns baseline opportunities without crashing on missing budget', async () => {
      const oppsRes = await request(app)
        .get('/api/opportunities')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(oppsRes.status).toBe(200);
      expect(Array.isArray(oppsRes.body)).toBe(true);
    });

    it('returns honest status without synthetic budget from GET /api/onboarding/status', async () => {
      const statusRes = await request(app)
        .get('/api/onboarding/status')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Organization-Id', orgId);

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.completed).toBe(true);
      expect(statusRes.body.profile.monthlyBudget).toBeUndefined();
    });
  });
});
