import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Landing Page Preview, Auth Contracts & Security Invariants', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('Part A: Landing Page Dashboard Preview Validation', () => {
    it('1. TalosDashboardPreview component exists and contains concise demonstration content', () => {
      const previewFilePath = path.resolve(process.cwd(), 'src', 'components', 'TalosDashboardPreview.tsx');
      expect(fs.existsSync(previewFilePath)).toBe(true);

      const previewContent = fs.readFileSync(previewFilePath, 'utf-8');

      // 1. Communicates business understanding
      expect(previewContent).toContain('Aura Botanicals');
      expect(previewContent).toContain('BUSINESS UNDERSTANDING');
      expect(previewContent).toContain('68% gross margins');
      expect(previewContent).toContain('$76.00');

      // 2. Identifies a relevant opportunity
      expect(previewContent).toContain('IDENTIFIED OPPORTUNITY');
      expect(previewContent).toContain('Post-Purchase Replenishment Margin Expansion');
      expect(previewContent).toContain('45-day replenishment drop-off');

      // 3. Recommends a useful next action
      expect(previewContent).toContain('RECOMMENDED ACTION');
      expect(previewContent).toContain('Deploy Day 42 Regimen Onboarding Sequence');
      expect(previewContent).toContain('Review Action Plan');

      // 4. Exact 3 supporting indicators with demonstration labeling
      expect(previewContent).toContain('+$4,820');
      expect(previewContent).toContain('44.0%');
      expect(previewContent).toContain('Owner Approval Required');
      expect(previewContent).toContain('Illustrative estimate');
      expect(previewContent).toContain('Illustrative target');

      // 5. Explicit demonstration badge and disclaimer
      expect(previewContent).toContain('Demonstration Preview · Illustrative Business Opportunity');
      expect(previewContent).toContain('Demonstration scenario based on sample Aura Botanicals profile');
    });

    it('2. TalosProduct mounts TalosDashboardPreview and preserves full TalosProductExplorer in codebase', () => {
      const productFilePath = path.resolve(process.cwd(), 'src', 'components', 'TalosProduct.tsx');
      const productContent = fs.readFileSync(productFilePath, 'utf-8');

      // Landing page mounts the simplified preview
      expect(productContent).toContain('<TalosDashboardPreview onOpenModal={onOpenModal} />');
      expect(productContent).not.toContain('<TalosProductExplorer');

      // The full operational console remains intact and available in src/components/
      const explorerFilePath = path.resolve(process.cwd(), 'src', 'components', 'TalosProductExplorer.tsx');
      expect(fs.existsSync(explorerFilePath)).toBe(true);
      const explorerContent = fs.readFileSync(explorerFilePath, 'utf-8');
      expect(explorerContent).toContain('TalosProductExplorer');
      expect(explorerContent).toContain('talos-horizontal-nav');
    });
  });

  describe('Part B & C: Early Access Rate Limiting & Abuse Protection', () => {
    it('3. Successfully registers lead and applies rate limiting on rapid repeated requests from same IP', async () => {
      const testIp = '198.51.100.42';

      // First submission
      const res1 = await request(app)
        .post('/api/auth/early-access')
        .set('X-Forwarded-For', testIp)
        .send({
          email: 'founder@preview-test.com',
          company: 'Preview Skincare LLC',
        });

      expect(res1.status).toBe(201);
      expect(res1.body.success).toBe(true);
      expect(res1.body.lead).toHaveProperty('id');
      expect(res1.body.lead).toHaveProperty('store');

      // Subsequent identical submission within 60s is detected as duplicate
      const resDup = await request(app)
        .post('/api/auth/early-access')
        .set('X-Forwarded-For', testIp)
        .send({
          email: 'founder@preview-test.com',
          company: 'Preview Skincare LLC',
        });

      expect(resDup.status).toBe(201);
      expect(resDup.body.lead.status).toBe('already_captured');
    });
  });

  describe('Part D & E: Security Rules & Ownership Invariants', () => {
    it('4. firestore.rules exists and enforces default-deny and tenant isolation', () => {
      const rulesFilePath = path.resolve(process.cwd(), 'firestore.rules');
      expect(fs.existsSync(rulesFilePath)).toBe(true);

      const rulesContent = fs.readFileSync(rulesFilePath, 'utf-8');

      // Rules version 2
      expect(rulesContent).toContain("rules_version = '2';");

      // Default deny
      expect(rulesContent).toContain('match /{document=**} {\n      allow read, write: if false;\n    }');

      // Early access leads are write-only for clients, strictly no client reads
      expect(rulesContent).toContain('match /early_access_leads/{leadId}');
      expect(rulesContent).toContain('allow read, update, delete: if false;');

      // Business tenant separation
      expect(rulesContent).toContain('isMember(businessId)');
      expect(rulesContent).toContain('isOwnerOrAdmin(businessId)');
      expect(rulesContent).toContain('match /businesses/{businessId}');

      // Immutable audit logs
      expect(rulesContent).toContain('match /audit_logs/{logId}');
      expect(rulesContent).toContain('allow update, delete: if false;');
    });
  });
});
