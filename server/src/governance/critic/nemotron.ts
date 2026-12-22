import { config } from '../../config.js';
import { OpenAICompatibleAIAdapter } from '../../adapters/ai/openai-compatible.adapter.js';
import type { AIProviderAdapter } from '../../adapters/ai/ai-provider.interface.js';

/**
 * NVIDIA Nemotron through OpenRouter, used strictly as the independent
 * Governance critic.
 *
 * Reuses the existing OpenAI-compatible adapter (transport, retries, error
 * normalisation, token usage) rather than adding a second HTTP client. The
 * critic is disabled — never faked — unless explicitly enabled with
 * credentials, and its credentials are intentionally separate from the
 * product's Gemini/OpenAI keys.
 *
 * Configuration precedence (new names win, legacy names are fallbacks):
 * - Model: OPENROUTER_NEMOTRON_MODEL → NEMOTRON_MODEL (verified default).
 * - Tool iterations: NEMOTRON_MAX_TOOL_ITERATIONS → CRITIC_MAX_TOOL_ITERATIONS.
 */

export const CRITIC_PROVIDER_NAME = 'openrouter-nemotron';

/** Effective model id. Never empty: a blank override falls back to default. */
export function criticModelId(): string {
  const override = config.OPENROUTER_NEMOTRON_MODEL?.trim();
  if (override) return override;
  return config.NEMOTRON_MODEL;
}

/** Effective tool-iteration cap for the critic workflow. */
export function criticMaxToolIterations(): number {
  return config.NEMOTRON_MAX_TOOL_ITERATIONS ?? config.CRITIC_MAX_TOOL_ITERATIONS;
}

/** Credentials present, regardless of the enablement flag. */
export function isCriticConfigured(): boolean {
  return Boolean(config.OPENROUTER_API_KEY);
}

/**
 * Whether the critic may run. Requires explicit opt-in (NEMOTRON_ENABLED),
 * credentials, and tool calling (the eight-tool workflow cannot run without
 * it). Ordinary Gemini traffic is never affected either way.
 */
export function isCriticEnabled(): boolean {
  return Boolean(
    config.NEMOTRON_ENABLED && config.OPENROUTER_API_KEY && config.NEMOTRON_TOOL_CALLING_ENABLED
  );
}

/** Why the critic refuses to run, or null when it may run. Never includes secrets. */
export function criticDisabledReason(): { code: string; message: string } | null {
  if (!config.NEMOTRON_ENABLED) {
    return {
      code: 'critic_disabled',
      message:
        'The Governance critic is disabled on this server (NEMOTRON_ENABLED is not true). Enable it explicitly to run a review; Brandzy will not simulate one.',
    };
  }
  if (!config.OPENROUTER_API_KEY) {
    return {
      code: 'critic_unavailable',
      message:
        'The Governance critic is enabled but OPENROUTER_API_KEY is not set. Set the OpenRouter key (and optionally OPENROUTER_NEMOTRON_MODEL) on the server, then retry; Brandzy will not simulate a review.',
    };
  }
  if (!config.NEMOTRON_TOOL_CALLING_ENABLED) {
    return {
      code: 'critic_tool_calling_disabled',
      message:
        'The Governance critic requires tool calling (NEMOTRON_TOOL_CALLING_ENABLED is false). Re-enable it to run a review; a review without tools would be a degraded pretence, not criticism.',
    };
  }
  return null;
}

/**
 * Boot-time configuration warnings. Returned as strings so the caller can
 * log them; the key itself never appears here.
 */
export function nemotronConfigWarnings(): string[] {
  const warnings: string[] = [];
  if (config.NEMOTRON_ENABLED && !config.OPENROUTER_API_KEY) {
    warnings.push(
      '[BRANDZY_CONFIG] NEMOTRON_ENABLED=true but OPENROUTER_API_KEY is not set: critic endpoints will answer 503 until the key is configured. No review will be simulated.'
    );
  }
  if (config.NEMOTRON_ENABLED && !config.NEMOTRON_TOOL_CALLING_ENABLED) {
    warnings.push(
      '[BRANDZY_CONFIG] NEMOTRON_ENABLED=true but NEMOTRON_TOOL_CALLING_ENABLED=false: critic endpoints will answer 503 because the eight-tool workflow cannot run without tool calling.'
    );
  }
  return warnings;
}

/** Reportable status for the API. Never includes the key. */
export function criticStatus(): {
  configured: boolean;
  enabled: boolean;
  provider: string;
  model: string;
  baseUrl: string;
  requiredEnv: string[];
} {
  return {
    configured: isCriticConfigured(),
    enabled: isCriticEnabled() && config.NODE_ENV !== 'test',
    provider: CRITIC_PROVIDER_NAME,
    model: criticModelId(),
    baseUrl: config.OPENROUTER_BASE_URL,
    requiredEnv: ['NEMOTRON_ENABLED', 'OPENROUTER_API_KEY', 'OPENROUTER_NEMOTRON_MODEL'],
  };
}

/**
 * Build the adapter for one run. Throws when disabled/unconfigured so the
 * caller can answer 503 with setup guidance instead of pretending to have
 * reviewed.
 */
export function buildNemotronAdapter(): AIProviderAdapter {
  const reason = criticDisabledReason();
  if (reason) {
    throw Object.assign(new Error(reason.message), { statusCode: 503, code: reason.code });
  }
  const headers: Record<string, string> = {
    'X-Title': config.OPENROUTER_APP_NAME || 'Brandzy',
  };
  if (config.OPENROUTER_SITE_URL) {
    headers['HTTP-Referer'] = config.OPENROUTER_SITE_URL;
  }
  return new OpenAICompatibleAIAdapter(
    config.OPENROUTER_API_KEY!,
    config.OPENROUTER_BASE_URL,
    criticModelId(),
    config.NEMOTRON_TIMEOUT_MS,
    config.CRITIC_PROVIDER_RETRIES,
    headers
  );
}
