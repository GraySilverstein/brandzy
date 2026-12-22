/**
 * Pricing explanation layer.
 *
 * Gemini may only explain a recommendation that the backend already priced.
 * Its output is schema-validated and then checked against the approved amounts:
 * any currency figure the model invents disqualifies the response and the
 * deterministic explanation is used instead. The model never sets a price,
 * changes a plan, or activates anything.
 */

import { AIOrchestratorService } from '../services/ai-orchestrator.service.js';
import type { AIProviderAdapter } from '../adapters/ai/ai-provider.interface.js';
import { formatMinorUnits } from './catalog.js';
import {
  PricingExplanationSchema,
  type PricingExplanation,
  type PricingRecommendation,
} from './types.js';

const SYSTEM_PROMPT =
  'You explain a subscription recommendation that has already been decided by deterministic pricing rules. ' +
  'You must not invent prices, discounts, features, integrations or trial terms. ' +
  'Only state amounts that appear in the supplied recommendation, exactly as written. ' +
  'Write plainly for a small-business owner in at most five short points.';

/** Currency amounts that are allowed to appear in generated copy. */
export function approvedAmounts(recommendation: PricingRecommendation): number[] {
  const amounts: number[] = [];
  const push = (minor: number | null) => {
    if (typeof minor === 'number' && minor > 0) amounts.push(minor / 100);
  };
  push(recommendation.configuration.monthlyPriceMinorUnits);
  for (const line of recommendation.configuration.priceLines) push(line.amountMinorUnits);
  return amounts;
}

/**
 * Rejects copy that states a currency amount Brandzy did not quote. This is the
 * guard against a plausible-sounding but fabricated price.
 */
export function findUnapprovedAmounts(text: string, recommendation: PricingRecommendation): string[] {
  const approved = new Set(approvedAmounts(recommendation).map((a) => Number(a.toFixed(2))));
  const matches = text.matchAll(/(?:₹|\$|INR|USD)\s?([\d,]+(?:\.\d{1,2})?)/gi);
  const offenders: string[] = [];
  for (const match of matches) {
    const numeric = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(numeric)) continue;
    if (!approved.has(Number(numeric.toFixed(2)))) offenders.push(match[0]);
  }
  return offenders;
}

export function validateExplanation(
  explanation: { headline: string; summary: string; whyThisFits: string[] },
  recommendation: PricingRecommendation
): string[] {
  const text = [explanation.headline, explanation.summary, ...explanation.whyThisFits].join('\n');
  const issues: string[] = [];
  const offenders = findUnapprovedAmounts(text, recommendation);
  if (offenders.length > 0) {
    issues.push(`Explanation states unquoted amounts: ${offenders.join(', ')}`);
  }
  if (recommendation.configuration.monthlyPriceMinorUnits === null) {
    if (/(?:₹|\$|INR|USD)\s?[\d,]+/.test(text)) {
      issues.push('Explanation states a price for a recommendation that has no approved price.');
    }
  }
  return issues;
}

export function deterministicExplanation(recommendation: PricingRecommendation): PricingExplanation {
  const { configuration } = recommendation;
  const price =
    configuration.monthlyPriceMinorUnits !== null
      ? `${formatMinorUnits(configuration.monthlyPriceMinorUnits, configuration.currency)} per month`
      : null;

  let headline: string;
  let summary: string;
  switch (configuration.kind) {
    case 'standard_plan':
      headline = `Built for your business: ${configuration.name}.`;
      summary = `${configuration.name} covers the campaign volume, channels and capabilities you described${price ? ` for ${price}` : ''}. Nothing beyond these allowances is charged automatically.`;
      break;
    case 'tailored_configuration':
      headline = 'A tailored configuration sized to your operation.';
      summary = `Your requirements exceed the standard plans, so every component below is listed separately${price ? ` and totals ${price}` : ''}.`;
      break;
    case 'custom_quote':
      headline = 'International pricing is quoted individually.';
      summary =
        'Brandzy does not display an unapproved international price. Your requirements are recorded and the team will send a written quote.';
      break;
    default:
      headline = 'A few details are still missing.';
      summary =
        'Brandzy can price a configuration once it knows your campaign volume and the channels you publish to. No estimate is shown in the meantime.';
  }

  return {
    headline,
    summary,
    whyThisFits:
      recommendation.reasons.length > 0
        ? recommendation.reasons.slice(0, 4).map((reason) => reason.statement)
        : ['No requirements have been confirmed yet, so no configuration is recommended.'],
    source: 'deterministic',
    modelGenerated: false,
  };
}

export class PricingExplanationService {
  /**
   * Explain a stored recommendation. Falls back to deterministic copy whenever
   * the provider is unavailable, the merchant has no organization context to
   * meter against, or the model's answer fails validation.
   */
  public async explain(
    organizationId: string | null | undefined,
    recommendation: PricingRecommendation,
    correlationId?: string
  ): Promise<PricingExplanation> {
    if (!organizationId) return deterministicExplanation(recommendation);

    const status = AIOrchestratorService.getProviderStatus();
    // A deterministic mock must never be presented as reasoning.
    if (status.mock) return deterministicExplanation(recommendation);

    const prompt = this.buildPrompt(recommendation);

    try {
      const generated = await AIOrchestratorService.meteredCall({
        organizationId,
        kind: 'generateStructured',
        promptChars: prompt.length,
        correlationId,
        runWith: (adapter: AIProviderAdapter) =>
          adapter.generateStructured(prompt, PricingExplanationSchema, {
            systemPrompt: SYSTEM_PROMPT,
            maxTokens: 700,
            temperature: 0.2,
            correlationId,
          }),
      });

      const parsed = PricingExplanationSchema.safeParse(generated);
      if (!parsed.success) return deterministicExplanation(recommendation);

      const issues = validateExplanation(parsed.data, recommendation);
      if (issues.length > 0) return deterministicExplanation(recommendation);

      return {
        headline: parsed.data.headline,
        summary: parsed.data.summary,
        whyThisFits: parsed.data.whyThisFits,
        source: 'gemini',
        modelGenerated: true,
      };
    } catch {
      return deterministicExplanation(recommendation);
    }
  }

  private buildPrompt(recommendation: PricingRecommendation): string {
    const { configuration } = recommendation;
    const price =
      configuration.monthlyPriceMinorUnits === null
        ? 'no price is shown'
        : `${formatMinorUnits(configuration.monthlyPriceMinorUnits, configuration.currency)} per month (${configuration.currency})`;

    return [
      'Recommendation decided by the Brandzy pricing engine:',
      `- Configuration: ${configuration.name} (${configuration.kind})`,
      `- Monthly price: ${price}`,
      `- Included allowances: ${configuration.campaignsIncluded ?? 'n/a'} campaigns, ${configuration.channelsIncluded ?? 'n/a'} channels, ${configuration.aiActionsIncluded ?? 'n/a'} AI actions`,
      `- Included capabilities: ${configuration.includedFeatures.join(', ')}`,
      `- Not included: ${configuration.unsupportedFeatures.length ? configuration.unsupportedFeatures.join(', ') : 'none'}`,
      `- Priced lines: ${
        configuration.priceLines.length
          ? configuration.priceLines
              .map((line) => `${line.label} = ${formatMinorUnits(line.amountMinorUnits, configuration.currency)}`)
              .join('; ')
          : 'none'
      }`,
      '- Requirement-driven reasons:',
      ...recommendation.reasons.map((reason) => `  * ${reason.statement}`),
      '',
      'Write a short, concrete explanation for the merchant: one headline, a two-sentence summary and up to four points explaining why this fits.',
      'Do not add amounts that are not listed above. Do not promise capabilities that are not included.',
    ].join('\n');
  }
}

export const pricingExplanationService = new PricingExplanationService();
