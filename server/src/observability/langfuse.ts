import { NodeSDK } from '@opentelemetry/sdk-node';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { config } from '../config.js';
import { redactForTelemetry } from '../services/error-reporter.service.js';

/**
 * Langfuse tracing bootstrap (official JS/TS SDK v6).
 *
 * The SDK is OpenTelemetry-native: `LangfuseSpanProcessor` receives finished
 * spans from the Node SDK and exports them to Langfuse over OTLP. Starting the
 * SDK once at boot is what makes `startActiveObservation` /
 * `startObservation` (see ai-observability.service.ts) produce traces.
 *
 * Optional and fail-open, exactly like the previous hand-rolled ingestion:
 * without both keys — or under NODE_ENV=test — nothing is registered and the
 * tracing helpers stay no-ops. A misconfigured collector can never take down a
 * generation request because export happens in the background.
 *
 * Privacy: this app never sends prompts, completions, merchant records or
 * customer personal data. As defence in depth, the span processor runs a mask
 * over input/output/metadata that strips credentials and email addresses if a
 * future observation accidentally carries free text.
 */

let processor: LangfuseSpanProcessor | null = null;
let sdk: NodeSDK | null = null;
let started = false;

/** Langfuse Cloud / self-hosted base URL, without a trailing slash. */
export function langfuseBaseUrl(): string | null {
  const raw = config.LANGFUSE_BASE_URL || config.LANGFUSE_HOST;
  if (!raw) return null;
  return raw.replace(/\/+$/, '');
}

export function isLangfuseConfigured(): boolean {
  return Boolean(config.LANGFUSE_PUBLIC_KEY && config.LANGFUSE_SECRET_KEY);
}

/**
 * Tracing is only on when credentials exist and we are not running tests —
 * a test run must never ship fixtures to an external observability project.
 */
export function isTracingEnabled(): boolean {
  return isLangfuseConfigured() && config.NODE_ENV !== 'test';
}

/** Idempotent. Returns whether tracing is active after the call. */
export function initLangfuseTracing(): boolean {
  if (started) return isTracingEnabled();
  if (!isTracingEnabled()) return false;

  const baseUrl = langfuseBaseUrl();
  if (!baseUrl) return false;

  try {
    processor = new LangfuseSpanProcessor({
      publicKey: config.LANGFUSE_PUBLIC_KEY!,
      secretKey: config.LANGFUSE_SECRET_KEY!,
      baseUrl,
      environment: config.NODE_ENV,
      mask: ({ data }) => (typeof data === 'string' ? redactForTelemetry(data, 2000) : data),
    });
    sdk = new NodeSDK({
      spanProcessors: [processor],
      serviceName: 'brandzy-api',
      // Default detectors ship host name, OS and the full process command line
      // to a third party. Brandzy only needs the service name in Langfuse, so the
      // resource is kept to `service.name` alone.
      resourceDetectors: [],
    });
    sdk.start();
    started = true;
    console.log(`[BRANDZY_BOOT] Langfuse tracing enabled → ${baseUrl}`);
    return true;
  } catch (err) {
    // Observability is optional; a bad config must not block application boot.
    console.warn(
      `[BRANDZY_BOOT] Langfuse tracing could not start: ${err instanceof Error ? err.message : String(err)}`
    );
    sdk = null;
    processor = null;
    started = false;
    return false;
  }
}

/** Flush queued spans. Call before a process exits so in-flight traces land. */
export async function flushLangfuseTracing(): Promise<void> {
  try {
    if (processor) await processor.forceFlush();
  } catch {
    /* never surface export failures */
  }
}

export async function shutdownLangfuseTracing(): Promise<void> {
  try {
    if (sdk) await sdk.shutdown();
  } catch {
    /* never surface shutdown failures */
  } finally {
    sdk = null;
    processor = null;
    started = false;
  }
}
