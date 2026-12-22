import { describe, it, expect } from 'vitest';
import { aiObservabilityService } from '../src/services/ai-observability.service.js';
import { errorReporterService, redactForTelemetry } from '../src/services/error-reporter.service.js';
import { config } from '../src/config.js';

/**
 * Telemetry must be optional, fail-open and free of merchant data.
 * These tests run with no Langfuse/Sentry credentials configured, which is the
 * default posture for a fresh checkout.
 */
describe('AI observability (Langfuse)', () => {
  it('reports itself as unconfigured when no keys are set', () => {
    // Guards against the test environment accidentally configuring keys.
    expect(config.LANGFUSE_PUBLIC_KEY ?? '').toBe('');
    expect(config.LANGFUSE_SECRET_KEY ?? '').toBe('');
    const status = aiObservabilityService.getStatus();
    expect(status.langfuse.configured).toBe(false);
    expect(status.langfuse.host).toBeNull();
  });

  it('never starts the Langfuse SDK during tests', () => {
    expect(aiObservabilityService.isTracing()).toBe(false);
  });

  it('runs the traced task unchanged when tracing is disabled', async () => {
    const result = await aiObservabilityService.traceAiCall(
      { organizationId: 'org_test', kind: 'generateStructured', promptChars: 120 },
      async (scope) => {
        // The generation scope must be a pass-through, not a swallow.
        const inner = await scope.generation(async () => 'value', () => ({ model: 'gemini-2.5-flash' }));
        scope.succeed({ status: 'ok' });
        return inner;
      }
    );
    expect(result).toBe('value');
  });

  it('rethrows provider errors untouched so callers keep their fallback logic', async () => {
    const failure = new Error('Provider returned 429');
    await expect(
      aiObservabilityService.traceAiCall(
        { organizationId: 'org_test', kind: 'generateText', promptChars: 10 },
        async (scope) => scope.generation(async () => {
          throw failure;
        })
      )
    ).rejects.toBe(failure);
  });
});

describe('Error reporting (Sentry)', () => {
  it('is disabled without SENTRY_DSN', () => {
    expect(config.SENTRY_DSN ?? '').toBe('');
    expect(errorReporterService.isConfigured()).toBe(false);
    expect(() => errorReporterService.captureException(new Error('boom'), { route: '/api/test' })).not.toThrow();
  });

  it('redacts credentials and email addresses from exception text', () => {
    const redacted = redactForTelemetry(
      'Failed for owner@example.com with Bearer abc.def.ghi and key AIzaSyA1234567890abcdefghijklmnop and sk_live_abcd1234'
    );
    expect(redacted).not.toContain('owner@example.com');
    expect(redacted).not.toContain('Bearer abc.def.ghi');
    expect(redacted).not.toContain('AIzaSyA1234567890abcdefghijklmnop');
    expect(redacted).not.toContain('sk_live_abcd1234');
    expect(redacted).toContain('[redacted-email]');
    expect(redacted).toContain('[redacted-key]');
  });

  it('caps redacted messages so a stack-heavy error cannot flood telemetry', () => {
    const long = 'x'.repeat(2000);
    expect(redactForTelemetry(long, 100).length).toBeLessThanOrEqual(101);
  });
});
