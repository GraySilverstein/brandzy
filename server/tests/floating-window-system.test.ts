import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ScrollLockCounter,
  TalosWindowStack,
  WINDOW_Z_BASE,
  focusableWithin,
  nextFocusIndex,
} from '../../src/components/window/talos-window-stack.js';
import { SUPPORTED_LANGUAGES } from '../src/brain/languages.js';

/**
 * Brandzy Floating Window System.
 *
 * The window's presentation is React, but the behaviour that actually breaks —
 * which window owns Escape, what focus returns to, how scroll locking nests —
 * lives in plain data structures. Those are tested directly here, together with
 * the structural guarantees the product depends on: one window system, no
 * leftover duplicate auth markup, real dialog semantics, and a language list
 * that only claims what it can support.
 */

function readWorkspaceFile(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('Floating Window System', () => {
  describe('stack ordering', () => {
    it('gives Escape to the newest window only', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'auth' });
      stack.open({ id: 'language' });
      expect(stack.top()?.id).toBe('language');
      expect(stack.escapeTarget()).toBe('language');
      expect(stack.isTop('auth')).toBe(false);

      stack.close('language');
      expect(stack.escapeTarget()).toBe('auth');
    });

    it('re-opening a window moves it to the top instead of duplicating it', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'brain' });
      stack.open({ id: 'languages' });
      stack.open({ id: 'brain' });
      expect(stack.ids()).toEqual(['languages', 'brain']);
      expect(stack.depth()).toBe(2);
    });

    it('reports the entry that was closed and where focus should return', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'outer', returnFocusTo: 'brain-launcher' });
      stack.open({ id: 'inner' });
      const result = stack.close('inner');
      expect(result.removed?.id).toBe('inner');
      expect(result.top?.id).toBe('outer');
      expect(result.restoreFocusTo).toBeNull();
      expect(stack.close('outer').restoreFocusTo).toBe('brain-launcher');
    });

    it('closing an unknown window changes nothing', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'auth' });
      const result = stack.close('missing');
      expect(result.removed).toBeNull();
      expect(stack.ids()).toEqual(['auth']);
    });

    it('knows whether a blocking window is still open', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'popover', blocking: false });
      expect(stack.hasBlocking()).toBe(false);
      expect(stack.topBlocking()).toBeNull();
      stack.open({ id: 'auth', blocking: true });
      expect(stack.hasBlocking()).toBe(true);
      expect(stack.topBlocking()?.id).toBe('auth');
    });
  });

  describe('layering', () => {
    it('stacks windows above each other in open order', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'first' });
      stack.open({ id: 'second' });
      expect(stack.zIndexFor('second')).toBeGreaterThan(stack.zIndexFor('first'));
    });

    it('keeps the backdrop below every window, including the first', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'only' });
      expect(stack.backdropZIndex()).toBeLessThan(stack.zIndexFor('only'));
      expect(stack.backdropZIndex()).toBe(WINDOW_Z_BASE - 1);
    });

    it('places a nested popover above the window that owns it', () => {
      const stack = new TalosWindowStack();
      stack.open({ id: 'parent' });
      stack.open({ id: 'confirm', depth: 'popover' });
      expect(stack.zIndexFor('confirm')).toBeGreaterThan(stack.zIndexFor('parent'));
    });
  });

  describe('scroll locking', () => {
    it('only unlocks the page when the last window closes', () => {
      const body = { style: { overflow: 'scroll' } } as unknown as HTMLElement;
      const lock = new ScrollLockCounter();
      lock.lock(body);
      lock.lock(body);
      expect(body.style.overflow).toBe('hidden');
      expect(lock.active()).toBe(2);

      lock.unlock(body);
      expect(body.style.overflow).toBe('hidden');
      lock.unlock(body);
      expect(body.style.overflow).toBe('scroll');
      expect(lock.active()).toBe(0);
    });

    it('ignores unmatched unlocks rather than corrupting the count', () => {
      const body = { style: { overflow: '' } } as unknown as HTMLElement;
      const lock = new ScrollLockCounter();
      lock.unlock(body);
      expect(lock.active()).toBe(0);
      expect(body.style.overflow).toBe('');
    });
  });

  describe('focus traversal', () => {
    it('wraps forward and backward inside the window', () => {
      expect(nextFocusIndex(3, 2, 'forward')).toBe(0);
      expect(nextFocusIndex(3, 0, 'backward')).toBe(2);
      expect(nextFocusIndex(3, 1, 'forward')).toBe(2);
      expect(nextFocusIndex(0, 0, 'forward')).toBe(-1);
    });

    it('pulls focus to the first control when it starts outside the window', () => {
      expect(nextFocusIndex(4, -1, 'forward')).toBe(0);
      expect(nextFocusIndex(4, -1, 'backward')).toBe(3);
    });

    it('treats a missing container as having nothing focusable', () => {
      expect(focusableWithin(null)).toEqual([]);
    });
  });

  describe('product composition', () => {
    const app = readWorkspaceFile('src/App.tsx');
    const modal = readWorkspaceFile('src/components/TalosModal.tsx');
    const windowSource = readWorkspaceFile('src/components/window/TalosWindow.tsx');
    const brainWindow = readWorkspaceFile('src/components/window/TalosBrainWindow.tsx');
    const languageWindow = readWorkspaceFile('src/components/window/TalosLanguageWindow.tsx');
    const windowCss = readWorkspaceFile('src/components/window/TalosWindow.css');

    it('provides exactly one window stack for the application', () => {
      expect(app.match(/<TalosWindowProvider>/g)?.length).toBe(1);
      expect(app.match(/<\/TalosWindowProvider>/g)?.length).toBe(1);
    });

    it('presents signup, sign-in and recovery through the shared window', () => {
      expect(modal).toContain("import { TalosAuthWindow } from './window/TalosAuthWindow'");
      expect(modal).toContain("const isAuthPane = mode === 'signup' || mode === 'login' || mode === 'forgot_password'");
      expect(modal).toContain('<TalosAuthWindow');
      // The duplicated inline auth markup is gone: one presentation, one source of truth.
      expect(modal).not.toContain('talos-signup-grid');
      expect(modal).not.toContain('id="login-email"');
      expect(modal).not.toContain('id="recovery-email"');
    });

    it('does not reveal whether a recovery address has an account', () => {
      expect(modal).toContain('If an account exists for that address');
      expect(modal).toContain('We could not start recovery just now');
      // The neutral notice cannot interpolate the submitted address.
      expect(modal).not.toContain('dispatched to ${cleanEmail}');
    });

    it('declares real dialog semantics and traps Tab', () => {
      expect(windowSource).toContain('role="dialog"');
      expect(windowSource).toContain('aria-modal={blocking ? true : undefined}');
      expect(windowSource).toContain('aria-labelledby={titleId}');
      expect(windowSource).toContain("event.key !== 'Tab'");
      expect(windowSource).toContain('focusableWithin(panelRef.current)');
    });

    it('honours reduced motion and restores focus on close', () => {
      expect(windowSource).toContain('useReducedMotion');
      expect(windowSource).toContain('prefersReducedMotion ? false :');
      expect(windowSource).toContain('returnFocusElement');
      expect(windowSource).toContain('!stackRef.current.hasBlocking()');
    });

    it('hands focus back to the opener when a nested popover closes', () => {
      // Regression: closing the language popover used to leave focus on <body>
      // because the opener sat inside the still-open Brain window.
      expect(windowSource).toContain('parentPanel?.contains(returnTo)');
      expect(windowSource).toContain('parentPanel.focus()');
    });

    it('renders every evidence class in the Brain and never executes an action directly', () => {
      for (const evidenceClass of [
        'business_provided',
        'connected_data',
        'verified_external',
        'ai_hypothesis',
        'unknown',
      ]) {
        expect(brainWindow).toContain(`${evidenceClass}:`);
      }
      expect(brainWindow).toContain('TalosConfirmWindow');
      expect(brainWindow).toContain('requiresConfirmation: true');
      expect(brainWindow).toContain('nothing is written until you confirm');
    });

    it('offers language selection from the same window system', () => {
      expect(languageWindow).toContain('TalosFloatingWindow');
      expect(languageWindow).toContain("size=\"wide\"");
      expect(languageWindow).toContain('voiceLanguage');
      expect(languageWindow).toContain('reportLanguage');
    });

    it('saves only the preference fields the endpoint accepts', () => {
      // The schema is strict and `updatedAt` is server-owned, so echoing the GET
      // payload back would be rejected as invalid request data.
      expect(languageWindow).toContain('languages: preferences.languages');
      expect(languageWindow).toContain('conversationLanguage: preferences.conversationLanguage');
      expect(languageWindow).toContain('mixedLanguageInput: preferences.mixedLanguageInput');
      expect(languageWindow).not.toContain('JSON.stringify(preferences)');
    });

    it('keeps header and primary action pinned while only the content scrolls', () => {
      // Architecture (signup fix): the panel itself never scrolls — a
      // scrolling panel carries the footer (and the primary action) out of
      // view on short viewports while the page underneath is scroll-locked.
      // Instead the panel is a clipped flex column and .talos-window-content
      // is the single scroll container, so header and footer stay pinned and
      // only the fields move. This supersedes the earlier window-scrolls
      // workaround, which kept actions reachable but let the primary button
      // scroll away with the content.
      const panelRule = windowCss.slice(windowCss.indexOf('.talos-window {'), windowCss.indexOf('.talos-window::after'));
      expect(panelRule).toContain('max-height:');
      expect(panelRule).toContain('overflow: hidden');
      expect(panelRule).not.toContain('overflow-y: auto');

      const contentRule = windowCss.slice(windowCss.indexOf('.talos-window-content {'), windowCss.indexOf('.talos-window-content--scroll'));
      expect(contentRule).toContain('overflow-y: auto');
      expect(contentRule).toContain('min-height: 0');
    });
  });

  describe('password reset window', () => {
    const resetWindow = readWorkspaceFile('src/components/window/TalosResetPasswordWindow.tsx');
    const appSource = readWorkspaceFile('src/App.tsx');

    it('is a real route rendered by the shared window system', () => {
      expect(appSource).toContain("'/reset-password'");
      expect(appSource).toContain('TalosResetPasswordWindow');
      expect(resetWindow).toContain('TalosFloatingWindow');
      expect(resetWindow).toContain('compact');
    });

    it('reads the reset token from the URL and keeps it out of storage and logs', () => {
      expect(appSource).toContain("new URLSearchParams(window.location.search).get('token')");
      // The token never reaches localStorage/sessionStorage or analytics: it is
      // held in React state and dropped when the window closes.
      expect(appSource).not.toContain('localStorage.setItem(\'reset');
      expect(resetWindow).not.toContain('console.log');
    });

    it('drops the spent token from the address bar once the password is set', () => {
      expect(resetWindow).toContain("window.history.replaceState({}, '', '/reset-password')");
    });

    it('requires a password confirmation before submitting', () => {
      expect(resetWindow).toContain('confirmPassword');
      expect(resetWindow).toContain('do not match');
    });

    it('opens the sign-in window instead of growing a second auth surface', () => {
      expect(resetWindow).toContain('onGoToSignIn');
      expect(appSource).toContain("setModalMode('login')");
    });
  });

  describe('language registry', () => {
    it('covers every language the product promises, plus Other', () => {
      const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
      for (const code of ['en', 'hi', 'te', 'ta', 'kn', 'ml', 'mr', 'bn', 'gu', 'pa', 'or', 'ur', 'as', 'kok', 'other']) {
        expect(codes).toContain(code);
      }
    });

    it('claims verified copy only where this build actually has it', () => {
      const verified = SUPPORTED_LANGUAGES.filter((l) => l.verified).map((l) => l.code);
      expect(verified).toEqual(['en']);
    });

    it('marks right-to-left scripts so the window can lay them out', () => {
      expect(SUPPORTED_LANGUAGES.find((l) => l.code === 'ur')?.rtl).toBe(true);
      expect(SUPPORTED_LANGUAGES.find((l) => l.code === 'hi')?.rtl).toBe(false);
    });
  });
});
