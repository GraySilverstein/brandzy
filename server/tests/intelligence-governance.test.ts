import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { config } from '../src/config.js';
import {
  getLanguagePreferences, languageLabel, SUPPORTED_LANGUAGES,
} from '../src/brain/languages.js';
import { isCriticEnabled, criticDisabledReason } from '../src/governance/critic/nemotron.js';

/**
 * Multilingual honesty (Phase 11) and governance degradation (Phase 10).
 *
 * Brandzy stores every script verbatim (tested in business-memory), defaults to
 * English, labels unverified languages as unverified, and keeps the optional
 * Nemotron critic honestly disabled unless explicitly enabled — deterministic
 * governance continues regardless.
 */
describe('Language honesty and critic degradation', () => {
  beforeAll(() => {
    expect((config.DATABASE_PATH || '').replace(/\\/g, '/')).toContain('talos.test.db');
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('defaults unknown users to English and labels languages honestly', () => {
    const prefs = getLanguagePreferences('user_never_seen');
    expect(prefs.conversationLanguage).toBe('en');
    expect(prefs.reportLanguage).toBe('en');
    expect(languageLabel('hi')).toBe('Hindi');
    expect(languageLabel('xx-unknown')).toBe('xx-unknown');
    // Only verified languages may be claimed as fluent; the rest are stored
    // preferences, never advertised capability.
    const verified = SUPPORTED_LANGUAGES.filter((l) => l.verified);
    expect(verified.map((l) => l.code)).toContain('en');
    for (const l of SUPPORTED_LANGUAGES.filter((l) => l.code !== 'en')) {
      expect(l.verified).toBe(false);
    }
  });

  it('keeps the Nemotron critic honest: disabled state always carries its reason, never a faked review', () => {
    // Env-independent contract: the two functions must agree. When disabled,
    // callers get a machine-readable reason (so the UI can say so) instead
    // of a simulated review; when enabled, no disabled-reason exists.
    const enabled = isCriticEnabled();
    const reason = criticDisabledReason();
    expect(enabled).toBe(reason === null);
    if (!enabled) {
      expect(reason!.code).toMatch(/disabled|unavailable|unconfigured/);
      expect(reason!.message).toMatch(/will not simulate|disabled/i);
    }
  });
});
