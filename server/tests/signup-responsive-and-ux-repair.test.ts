import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Brandzy Signup Repair, Responsive Layout & Design System Invariants', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('1. Root Cause & Style Isolation Diagnostics', () => {
    it('ensures TalosProductExplorer.css does not leak unscoped .talos-modal-header or .talos-modal-body', () => {
      const peCssPath = path.resolve(process.cwd(), 'src/components/TalosProductExplorer.css');
      const css = fs.readFileSync(peCssPath, 'utf-8');

      // The unscoped global definitions must not exist
      expect(css).not.toMatch(/^\.talos-modal-header\s*\{/m);
      expect(css).not.toMatch(/^\.talos-modal-body\s*\{/m);
      expect(css).not.toMatch(/^\.talos-modal-footer\s*\{/m);

      // Must be scoped under .talos-detail-modal
      expect(css).toContain('.talos-detail-modal .talos-modal-header');
      expect(css).toContain('.talos-detail-modal .talos-modal-body');
      expect(css).toContain('.talos-detail-modal .talos-modal-footer');
    });

    it('ensures inputs have width: 100% and box-sizing: border-box in App.css', () => {
      const appCssPath = path.resolve(process.cwd(), 'src/App.css');
      const css = fs.readFileSync(appCssPath, 'utf-8');

      expect(css).toContain('.talos-modal-input');
      expect(css).toContain('width: 100% !important');
      expect(css).toContain('box-sizing: border-box !important');
      expect(css).toContain('.talos-modal-input-wrap');
      expect(css).toContain('.talos-modal-pw-toggle');
    });

    it('ensures modal overlay has overflow-y: auto and card has margin: auto to prevent viewport clipping', () => {
      const appCssPath = path.resolve(process.cwd(), 'src/App.css');
      const css = fs.readFileSync(appCssPath, 'utf-8');

      expect(css).toContain('.talos-modal-overlay');
      expect(css).toContain('overflow-y: auto');
      expect(css).toContain('margin: auto');
    });
  });

  describe('2. Balanced Signup Presentation', () => {
    it('presents signup through the shared floating window with every field and legal link', () => {
      const modalPath = path.resolve(process.cwd(), 'src/components/TalosModal.tsx');
      const windowPath = path.resolve(process.cwd(), 'src/components/window/TalosAuthWindow.tsx');
      const modal = fs.readFileSync(modalPath, 'utf-8');
      const content = fs.readFileSync(windowPath, 'utf-8');

      // One auth presentation, hosted by the Floating Window System.
      expect(modal).toContain('<TalosAuthWindow');
      expect(content).toContain('<TalosFloatingWindow');
      expect(content).toContain('TalosWindowContent');
      expect(content).toContain('TalosWindowFooter');

      // Form controls
      expect(content).toContain('id="reg-fullname"');
      expect(content).toContain('reg-email');
      expect(content).toContain('reg-password');
      expect(content).toContain('id="reg-confirm-password"');
      expect(content).toContain('id="reg-terms"');

      // Consent with clickable legal modal links
      expect(content).toContain('Terms of Service');
      expect(content).toContain('Privacy Policy');
      expect(content).toContain('onOpenLegalModal');

      // Mode toggling stays owned by the modal's handlers.
      expect(content).toContain("onSwitchMode('login')");
      expect(content).toContain("onSwitchMode('signup')");
      expect(modal).toContain('handleSwitchAuthMode');
    });

    it('handles independent password visibility toggles without shrinking input controls', () => {
      const windowPath = path.resolve(process.cwd(), 'src/components/window/TalosAuthWindow.tsx');
      const cssPath = path.resolve(process.cwd(), 'src/components/window/TalosWindow.css');
      const content = fs.readFileSync(windowPath, 'utf-8');
      const css = fs.readFileSync(cssPath, 'utf-8');

      // Visibility is local to each password field, so the two toggles never
      // share state.
      expect(content).toContain('const [visible, setVisible] = useState(false)');
      expect(content).toContain('aria-pressed={visible}');
      expect(content).toContain('talos-window-input--password');
      expect(content).toContain('talos-window-pw-toggle');

      // The toggle is positioned over reserved padding, not by squeezing the
      // input, so revealing text never resizes the control.
      expect(css).toMatch(/\.talos-window-input\s*{[^}]*width: 100%/);
      expect(css).toMatch(/\.talos-window-input--password\s*{[^}]*padding-right: 76px/);
      expect(css).toMatch(/\.talos-window-pw-toggle\s*{[^}]*position: absolute/);
    });
  });

  describe('3. Responsive Breakpoints & Viewport Invariants', () => {
    it('defines responsive adaptations for desktop, laptop, tablet, and mobile viewports', () => {
      const appCssPath = path.resolve(process.cwd(), 'src/App.css');
      const css = fs.readFileSync(appCssPath, 'utf-8');

      // Desktop & 2-column styles. The card was resized to 1040px in the
      // signup redesign (balanced brand/form columns), so assert the intended
      // width rather than the superseded 960px value.
      expect(css).toContain('.talos-modal-card--signup');
      expect(css).toContain('max-width: 1040px !important');

      // The decorative corner glow was removed outright: no radial wash and no
      // glow filter may be applied to the signup card or its columns.
      expect(css).not.toMatch(/\.talos-modal-card--signup[^}]*radial-gradient/);
      expect(css).not.toMatch(/\.talos-signup-(brand|form)-col[^}]*radial-gradient/);

      // Tablet / Mobile collapse
      expect(css).toContain('@media (max-width: 768px)');
      expect(css).toContain('.talos-signup-grid');
      expect(css).toContain('grid-template-columns: 1fr !important');

      // Narrow mobile safe areas
      expect(css).toContain('@media (max-width: 480px)');
      expect(css).toContain('safe-area-inset-bottom');
    });

    it('ensures legal windows maintain sharp document text without blurring foreground text', () => {
      const appCssPath = path.resolve(process.cwd(), 'src/App.css');
      const css = fs.readFileSync(appCssPath, 'utf-8');

      // Backdrop has the blur
      expect(css).toContain('.talos-legal-backdrop');
      expect(css).toContain('backdrop-filter: blur(12px)');

      // The window is a translucent glass slab: backdrop-filter blurs what is
      // BEHIND the surface, never the document text itself.
      expect(css).toMatch(/\.talos-legal-window[\s\S]*?backdrop-filter/);
      expect(css).toMatch(/\.talos-legal-window[\s\S]*?rgba\(/);
      expect(css).not.toMatch(/\.talos-win-(main-content|section-prose|heading|section-heading)[^}]*filter:\s*blur/);
    });
  });

  describe('4. Routing & Real Authentication Verification', () => {
    it('supports direct /signup and /login deep-linking in App.tsx', () => {
      const appPath = path.resolve(process.cwd(), 'src/App.tsx');
      const content = fs.readFileSync(appPath, 'utf-8');

      expect(content).toContain("'/signup'");
      expect(content).toContain("'/login'");
      expect(content).toContain("path === '/signup'");
      expect(content).toContain("path === '/login'");
    });

    it('verifies real registration endpoint succeeds with valid input and rejects missing fields', async () => {
      const uniqueEmail = `responsive_operator_${Date.now()}@testbrand.co`;

      // Missing password rejection
      const invalidRes = await request(app)
        .post('/api/auth/register')
        .send({
          email: uniqueEmail,
          fullName: 'Test Operator',
        });
      expect(invalidRes.status).toBe(400);

      // Successful registration
      const validRes = await request(app)
        .post('/api/auth/register')
        .send({
          email: uniqueEmail,
          password: 'SecureOperatorPassword123!',
          fullName: 'Test Operator',
          organizationName: 'Responsive Brand Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      expect(validRes.status).toBe(201);
      expect(validRes.body.token).toBeDefined();
      expect(validRes.body.user.email).toBe(uniqueEmail);
      expect(validRes.body.organization.role).toBe('owner');

      // Duplicate registration prevention
      const dupRes = await request(app)
        .post('/api/auth/register')
        .send({
          email: uniqueEmail,
          password: 'SecureOperatorPassword123!',
          fullName: 'Test Operator Duplicate',
          organizationName: 'Duplicate Brand Co',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
        });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error.code).toBe('USER_EXISTS');
    });
  });
});
