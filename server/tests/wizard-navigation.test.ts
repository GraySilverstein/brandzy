import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  TOTAL_ONBOARDING_STEPS,
  ONBOARDING_STEPS,
  progressHeaderText,
  canAdvanceFromStep,
  nextStep,
  prevStep,
  requiresVerifiedPayment,
  clampRestoredStep,
  serializeProgress,
  parseProgress,
  saveProgress,
  loadProgress,
  type PersistedWizardProgress,
} from '../../src/lib/onboarding-steps.js';
import { lockBodyScroll, unlockBodyScroll, bodyLockCount } from '../../src/lib/body-scroll-lock.js';

/**
 * Onboarding wizard navigation + layout invariants.
 * The wizard is a DOM component; these tests pin its contract: valid step
 * count, consistent progress text, gated navigation, safe persistence, and
 * the CSS scroll-ownership/glass tokens the layout depends on.
 */
describe('Onboarding wizard step machine', () => {
  it('defines exactly 5 ordered steps', () => {
    expect(TOTAL_ONBOARDING_STEPS).toBe(5);
    expect(ONBOARDING_STEPS.map((s) => s.step)).toEqual([1, 2, 3, 4, 5]);
  });

  it('renders a consistent progress header for every step', () => {
    expect(progressHeaderText(1)).toBe('PACKAGE SELECTION & CHECKOUT · STEP 1 OF 5');
    expect(progressHeaderText(3)).toBe('PACKAGE SELECTION & CHECKOUT · STEP 3 OF 5');
    expect(progressHeaderText(4)).toBe('POST-PAYMENT WORKSPACE SETUP · STEP 4 OF 5');
    expect(progressHeaderText(5)).toBe('POST-PAYMENT WORKSPACE SETUP · STEP 5 OF 5');
  });

  it('throws on unknown steps instead of rendering a wrong count', () => {
    expect(() => progressHeaderText(6)).toThrow();
    expect(() => progressHeaderText(0)).toThrow();
  });

  it('blocks step 1 without a business name', () => {
    expect(canAdvanceFromStep(1, { businessName: '  ', paymentVerified: false, goals: [] }).ok).toBe(false);
    expect(canAdvanceFromStep(1, { businessName: 'Acme', paymentVerified: false, goals: [] })).toEqual({ ok: true });
  });

  it('blocks steps 3 and 4 without verification and goals', () => {
    const noPay = canAdvanceFromStep(3, { businessName: 'Acme', paymentVerified: false, goals: ['a'] });
    expect(noPay.ok).toBe(false);
    expect(canAdvanceFromStep(3, { businessName: 'Acme', paymentVerified: true, goals: ['a'] })).toEqual({ ok: true });
    expect(canAdvanceFromStep(4, { businessName: 'Acme', paymentVerified: true, goals: [] }).ok).toBe(false);
    expect(canAdvanceFromStep(4, { businessName: 'Acme', paymentVerified: true, goals: ['acquire_customers'] })).toEqual({ ok: true });
  });

  it('navigates within bounds and never skips', () => {
    expect(prevStep(1)).toBe(1);
    expect(prevStep(4)).toBe(3);
    expect(nextStep(5)).toBe(5);
    expect(nextStep(3)).toBe(4);
  });

  it('marks post-payment steps as verification-gated', () => {
    expect(requiresVerifiedPayment(3)).toBe(false);
    expect(requiresVerifiedPayment(4)).toBe(true);
    expect(requiresVerifiedPayment(5)).toBe(true);
  });

  it('restores only pre-payment steps and never payment verification', () => {
    const base: PersistedWizardProgress = {
      version: 1, step: 2, businessName: 'Acme', pathType: 'new_business',
      businessType: 'dtc_ecommerce', stage: 'early_growth', country: 'India',
      currency: 'INR', expectedScale: 'up_to_3_campaigns', selectedPlanId: 'starter',
      websiteUrl: '', selectedGoals: ['acquire_customers'], existingResources: [],
    };
    // Post-payment steps are clamped by the storage wrapper AND by the
    // parser (defense in depth); the raw serializer stays lossless.
    const fakeStorage = (() => {
      const store = new Map<string, string>();
      return {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      };
    })();
    saveProgress(fakeStorage, { ...base, step: 5 });
    expect(loadProgress(fakeStorage)?.step).toBe(1);
    saveProgress(fakeStorage, { ...base, step: 2 });
    expect(loadProgress(fakeStorage)?.step).toBe(2);
    expect(clampRestoredStep(4)).toBe(1);
    expect(clampRestoredStep(2)).toBe(2);
    const parsed = parseProgress(serializeProgress(base));
    expect(parsed?.step).toBe(2);
    expect(parsed?.businessName).toBe('Acme');
    expect(parseProgress('not-json')).toBeNull();
    expect(parseProgress(null)).toBeNull();
  });

  it('tolerates lock/unlock without a DOM (SSR/test env) and never goes negative', () => {
    // No document here: locks must be safe no-ops, never throw.
    expect(() => { lockBodyScroll(); lockBodyScroll(); unlockBodyScroll(); unlockBodyScroll(); unlockBodyScroll(); }).not.toThrow();
    expect(bodyLockCount()).toBe(0);
  });
});

describe('Wizard and glass layout invariants (source)', () => {
  const modalSrc = fs.readFileSync(path.resolve(__dirname, '../../src/components/TalosModal.tsx'), 'utf8');
  const appCss = fs.readFileSync(path.resolve(__dirname, '../../src/App.css'), 'utf8');
  const indexCss = fs.readFileSync(path.resolve(__dirname, '../../src/index.css'), 'utf8');

  it('never hardcodes a wrong step total in the progress header', () => {
    expect(modalSrc).not.toMatch(/STEP \{[^}]*\} OF 3/);
    expect(modalSrc).toContain('progressHeaderText(onboardingStep)');
  });

  it('shows Back on every step after the first', () => {
    expect(modalSrc).not.toContain('onboardingStep !== 4');
    expect(modalSrc).toMatch(/onboardingStep > 1 \? \(/);
  });

  it('scrolls the wizard body to top on step change', () => {
    expect(modalSrc).toContain('onboardingScrollRef');
    expect(modalSrc).toContain('scrollTo({ top: 0 })');
  });

  it('gives the scroll body a single scroll owner with bounded height', () => {
    expect(appCss).toMatch(/\.talos-modal-card--onboarding[\s\S]*?overflow: hidden/);
    expect(appCss).toMatch(/\.talos-onboarding-scroll-body[\s\S]*?overflow-y: auto/);
    expect(appCss).toMatch(/\.talos-onboarding-scroll-body[\s\S]*?min-height: 0/);
    expect(appCss).toMatch(/\.talos-onboarding-footer[\s\S]*?flex-shrink: 0/);
  });

  it('keeps legal windows scrollable in their own region', () => {
    expect(appCss).toMatch(/\.talos-win-interior[\s\S]*?overflow: hidden/);
    expect(appCss).toMatch(/\.talos-win-main-content[\s\S]*?overflow-y: auto/);
  });

  it('defines shared glass tokens once', () => {
    for (const token of ['--glass-bg', '--glass-blur', '--glass-border', '--glass-focus-ring']) {
      expect(indexCss).toContain(token);
    }
  });

  it('defines the coordinated obsidian surface hierarchy once', () => {
    for (const token of ['--obsidian-window', '--obsidian-nav', '--obsidian-panel', '--obsidian-inset']) {
      expect(indexCss).toContain(token);
    }
    // The workspace window must consume the shared tokens, not redefine its own
    // opaque slabs (regression guard for per-window one-off backgrounds).
    const explorerCss = fs.readFileSync(path.resolve(__dirname, '../../src/components/TalosProductExplorer.css'), 'utf8');
    expect(explorerCss).toContain('var(--obsidian-window)');
    expect(explorerCss).toContain('var(--obsidian-panel)');
    expect(explorerCss).toMatch(/\.talos-explorer-container[\s\S]*?backdrop-filter/);
  });

  it('renders the ambient light field behind content with no pointer interactions', () => {
    const appSrc = fs.readFileSync(path.resolve(__dirname, '../../src/App.tsx'), 'utf8');
    expect(appSrc).toContain('<AmbientLightField />');
    const ambientCss = fs.readFileSync(path.resolve(__dirname, '../../src/index.css'), 'utf8');
    expect(ambientCss).toMatch(/\.talos-ambient\s*\{[\s\S]*?pointer-events: none/);
    expect(ambientCss).toMatch(/\.talos-ambient\s*\{[\s\S]*?z-index: 0/);
    // Reduced motion must leave the static atmosphere in place (no fade-out).
    expect(ambientCss).toMatch(/prefers-reduced-motion[\s\S]*?\.talos-ambient__field[\s\S]*?animation: none/);
  });

  it('keeps four distinct drifting ambient fields for an organic composite', () => {
    const ambientComponent = fs.readFileSync(path.resolve(__dirname, '../../src/components/AmbientLightField.tsx'), 'utf8');
    const fields = new Set(ambientComponent.match(/talos-ambient__field--([a-z])/g)?.map((m) => m.slice(-1)) ?? []);
    // Four large, softly-blended light fields drift at distinct 95–180s periods;
    // a smaller count reads as a single moving blob, more would compete with UI.
    expect(Array.from(fields).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('respects reduced motion', () => {
    expect(indexCss).toContain('prefers-reduced-motion');
  });
});
