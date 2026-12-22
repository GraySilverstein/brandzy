import { AIOrchestratorService, resolveEffectiveProvider } from '../services/ai-orchestrator.service.js';
import { config } from '../config.js';
import {
  NarrativeEnrichmentSchema,
  type DiscoveryReport,
  type NarrativeEnrichment,
} from './types.js';

/**
 * Optional narrative enrichment for Business Discovery.
 *
 * This is the *only* place an AI provider touches a discovery report, and its
 * authority is deliberately narrow:
 *
 *  - It can rewrite prose that Brandzy already produced (headline, summary,
 *    section narrative) and suggest up to five experiments.
 *  - It cannot change the score, dimensions, evidence labels, roadmap or facts.
 *  - Its output is schema-validated. Any field containing a numeric claim
 *    (percentage, currency, market size) is discarded, because the assessment
 *    has no data source for those and must not appear to have researched them.
 *  - It runs through the existing Brandzy provider registry, so provider
 *    selection, timeouts and retries stay in one place. No second orchestrator.
 *  - Failure is silent to the user and visible to operators: the deterministic
 *    report is returned unchanged.
 */

const NUMERIC_CLAIM =
  /(\d[\d.,]*\s*(%|percent|k\b|m\b|bn\b|crore|lakh|million|billion)|\$|₹|€|£|\bUSD\b|\bINR\b)/i;

export interface EnrichmentOutcome {
  report: DiscoveryReport;
  applied: boolean;
  provider: string;
  model: string | null;
  reason?: string;
}

function providerLabel(): string {
  return resolveEffectiveProvider() === 'mock' ? 'none' : resolveEffectiveProvider();
}

function safeText(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (NUMERIC_CLAIM.test(trimmed)) return null;
  return trimmed;
}

function applyEnrichment(report: DiscoveryReport, enrichment: NarrativeEnrichment): DiscoveryReport {
  const next: DiscoveryReport = {
    ...report,
    sections: report.sections.map((section) => ({ ...section, evidence: [...section.evidence] })),
    validationExperiments: [...report.validationExperiments],
  };

  const headline = safeText(enrichment.headline);
  if (headline) next.headline = headline;

  const summary = safeText(enrichment.summary);
  if (summary) next.summary = summary;

  for (const patch of enrichment.sections ?? []) {
    const narrative = safeText(patch.narrative);
    if (!narrative) continue;
    const target = next.sections.find((s) => s.id === patch.id);
    if (target) target.narrative = narrative;
  }

  const experiments = (enrichment.experiments ?? []).map((e) => safeText(e)).filter((e): e is string => Boolean(e));
  if (experiments.length > 0) {
    next.validationExperiments = [...experiments, ...next.validationExperiments].slice(0, 8);
  }

  return next;
}

/**
 * Enrich a report's narrative. Returns the original report on any failure, so a
 * provider outage can never block a free assessment.
 */
export async function enrichReportNarrative(
  report: DiscoveryReport,
  options: { allowAi: boolean; correlationId?: string }
): Promise<EnrichmentOutcome> {
  const deterministic: EnrichmentOutcome = {
    report,
    applied: false,
    provider: 'deterministic-engine',
    model: null,
  };

  if (!options.allowAi) return { ...deterministic, reason: 'ai_disabled_for_this_request' };
  if (!config.DISCOVERY_AI_ENABLED) return { ...deterministic, reason: 'ai_disabled_by_configuration' };

  const effective = resolveEffectiveProvider();
  if (effective === 'mock') {
    // The deterministic engine is the honest source here. Presenting mock text
    // as AI analysis would misrepresent what the user received.
    return { ...deterministic, reason: 'no_real_provider_configured' };
  }

  const prompt = [
    'You are assisting a business assessment that Brandzy has already scored deterministically.',
    'Rewrite ONLY the narrative fields requested, in plain, specific, calm language.',
    'Rules:',
    '- Never invent numbers, percentages, currency amounts, market sizes, competitor names or financial projections.',
    '- Never promise success or guarantee an outcome.',
    '- Do not change the meaning of the evidence. If evidence is unknown, keep it unknown.',
    '- Maximum 120 words per field.',
    '',
    `Assessment type: ${report.type}`,
    `Headline: ${report.headline}`,
    `Summary: ${report.summary}`,
    `Selected goals: ${report.desiredState.goals.join('; ') || 'none stated'}`,
    `Known gaps: ${report.currentState.gaps.join(' | ')}`,
    '',
    'Sections you may rewrite (use the exact id):',
    ...report.sections.map((s) => `- id=${s.id} :: ${s.narrative}`),
    '',
    'Return JSON with optional fields: headline, summary, sections [{id, narrative}], experiments [string].',
  ].join('\n');

  try {
    const adapter = AIOrchestratorService.getAdapter();
    const enrichment = await adapter.generateStructured(prompt, NarrativeEnrichmentSchema, {
      temperature: 0.3,
      maxTokens: 1200,
      systemPrompt:
        'You enrich an existing business assessment. You never introduce statistics, projections or guarantees. Return only the requested JSON.',
      correlationId: options.correlationId,
    });

    return {
      report: applyEnrichment(report, enrichment),
      applied: true,
      provider: adapter.providerName,
      model: (adapter as any).modelName ?? null,
    };
  } catch (err) {
    // Never log the prompt (it contains business data), only the failure kind.
    console.warn('[DISCOVERY_AI_ENRICHMENT_SKIPPED]', {
      provider: providerLabel(),
      reason: err instanceof Error ? err.message.slice(0, 200) : 'unknown_error',
    });
    return { ...deterministic, reason: 'provider_failure' };
  }
}
