import { getDatabase } from '../db/connection.js';
import { evidenceLedgerService } from './evidence-ledger.service.js';
import type { CanonicalBusinessContext, SourceSnapshot } from './types.js';
import type { MemoryDigest } from '../memory/merchant-memory.service.js';

/**
 * Deterministic validation of AI-generated recommendations.
 *
 * Gemini proposes; this module decides what may be shown as supported. Every
 * check is a rule over recorded data, so the outcome is reproducible and the
 * grading methodology is inspectable rather than a model-reported confidence.
 */

export type EvidenceGrade = 'insufficient' | 'weak' | 'moderate' | 'strong';

export interface IntelligenceDraft {
  businessUnderstanding: string;
  opportunities: Array<{
    title: string;
    description: string;
    evidenceRefIds: string[];
    confidence: 'low' | 'medium' | 'high';
  }>;
  strategies: Array<{
    title: string;
    objective: string;
    rationale: string;
    targetSegment: string;
    channels: string[];
    campaignConcept: { concept: string; keyMessage: string; format: string };
    evidenceRefIds: string[];
    assumptions: string[];
    risks: string[];
    measurement: { primaryMetric: string; successCriteria: string; windowDays: number };
  }>;
  missingInformation: string[];
}

export interface ValidationFinding {
  code:
    | 'unknown_evidence'
    | 'stale_evidence'
    | 'no_evidence'
    | 'unsupported_channel'
    | 'channel_source_unavailable'
    | 'unsupported_numeric_claim'
    | 'absolute_claim'
    | 'brand_restriction_violated'
    | 'missing_measurement'
    | 'missing_assumptions'
    | 'data_gap_disclosed';
  severity: 'error' | 'warning' | 'info';
  message: string;
  strategyTitle?: string;
  field?: string;
}

export interface EvidenceQuality {
  grade: EvidenceGrade;
  score: number;
  methodology: {
    description: string;
    weights: Record<string, number>;
    penaltyApplied: string | null;
    thresholds: Record<EvidenceGrade, string>;
  };
  inputs: {
    validEvidenceRefs: number;
    distinctSources: string[];
    freshestObservationAgeHours: number | null;
    dataCompletenessScore: number;
    unresolvedConflicts: number;
  };
  statement: string;
}

export interface ValidationResult {
  status: 'valid' | 'partially_valid' | 'rejected';
  findings: ValidationFinding[];
  validatedDraft: IntelligenceDraft;
  evidenceQuality: EvidenceQuality;
  rejectedStrategyCount: number;
  removedChannels: string[];
}

/** Channels Brandzy can actually plan for, with the source that enables them. */
const CHANNEL_SOURCES: Record<string, { category: string; label: string; requiresSource?: string[] }> = {
  instagram: { category: 'social', label: 'Instagram', requiresSource: ['instagram'] },
  facebook: { category: 'social', label: 'Facebook Page', requiresSource: ['facebook'] },
  tiktok: { category: 'social', label: 'TikTok', requiresSource: ['tiktok'] },
  meta_ads: { category: 'advertising', label: 'Meta Ads', requiresSource: ['meta_ads'] },
  google_ads: { category: 'advertising', label: 'Google Ads', requiresSource: ['google_ads'] },
  email: { category: 'email', label: 'Email (Brevo)', requiresSource: ['brevo'] },
  storefront: { category: 'commerce', label: 'Storefront', requiresSource: ['shopify'] },
  seo: { category: 'organic', label: 'SEO / organic search' },
  content: { category: 'organic', label: 'Organic content' },
  website: { category: 'owned', label: 'Owned website' },
};

export function describeAvailableChannels(context: CanonicalBusinessContext): {
  available: string[];
  unavailable: Array<{ channel: string; reason: string }>;
} {
  const sources: SourceSnapshot[] = context.sources || [];
  const connected = new Set(sources.filter((s) => s.status === 'connected').map((s) => s.connectorId));
  const available: string[] = [];
  const unavailable: Array<{ channel: string; reason: string }> = [];

  for (const [channel, spec] of Object.entries(CHANNEL_SOURCES)) {
    if (!spec.requiresSource) {
      available.push(channel);
      continue;
    }
    if (spec.requiresSource.some((source) => connected.has(source))) {
      available.push(channel);
    } else {
      unavailable.push({
        channel,
        reason: `${spec.label} needs the ${spec.requiresSource.join(' or ')} source connected before Brandzy can plan for it.`,
      });
    }
  }

  return { available, unavailable };
}

export class RecommendationValidator {
  public validate(input: {
    organizationId: string;
    context: CanonicalBusinessContext;
    memory: MemoryDigest;
    draft: IntelligenceDraft;
  }): ValidationResult {
    const findings: ValidationFinding[] = [];
    const db = getDatabase();
    const { available, unavailable } = describeAvailableChannels(input.context);
    const removedChannels: string[] = [];

    // ---- 1. Evidence integrity -------------------------------------------
    const allCited = [
      ...input.draft.opportunities.flatMap((o) => o.evidenceRefIds),
      ...input.draft.strategies.flatMap((s) => s.evidenceRefIds),
    ];
    const uniqueCited = Array.from(new Set(allCited.filter(Boolean)));
    const { staleIds, missingIds } = evidenceLedgerService.validateEvidenceRefs(input.organizationId, uniqueCited);

    if (missingIds.length > 0) {
      findings.push({
        code: 'unknown_evidence',
        severity: 'error',
        message: `${missingIds.length} cited evidence id(s) do not exist for this business and were removed: ${missingIds
          .slice(0, 5)
          .join(', ')}`,
        field: 'evidenceRefIds',
      });
    }
    if (staleIds.length > 0) {
      findings.push({
        code: 'stale_evidence',
        severity: 'warning',
        message: `${staleIds.length} cited observation(s) are past their freshness window and were removed.`,
        field: 'evidenceRefIds',
      });
    }

    const invalidRefs = new Set([...missingIds, ...staleIds]);
    const validRefsFor = (ids: string[]) => ids.filter((id) => id && !invalidRefs.has(id));

    // ---- 2. Brand restrictions from memory -------------------------------
    const restrictions = input.memory.preferences
      .filter((p) => /restriction/i.test(p.key) || /must not|cannot|never|avoid/i.test(p.statement))
      .map((p) => p.statement);

    const restrictionHits: string[] = [];
    for (const restriction of restrictions) {
      const forbidden = extractForbiddenTerms(restriction);
      for (const term of forbidden) {
        const haystack = [
          input.draft.businessUnderstanding,
          ...input.draft.opportunities.map((o) => `${o.title} ${o.description}`),
          ...input.draft.strategies.map((s) => `${s.title} ${s.rationale} ${s.campaignConcept.keyMessage}`),
        ]
          .join(' ')
          .toLowerCase();
        if (haystack.includes(term)) restrictionHits.push(term);
      }
    }
    if (restrictionHits.length > 0) {
      findings.push({
        code: 'brand_restriction_violated',
        severity: 'error',
        message: `The draft uses brand-restricted language the merchant recorded: ${Array.from(new Set(restrictionHits))
          .slice(0, 4)
          .join(', ')}`,
        field: 'strategies',
      });
    }

    // ---- 3. Per-strategy validation --------------------------------------
    const knownPrices = new Set(
      input.context.productsSummary.map((p) => Number(p.price).toFixed(2)).filter((v) => v !== '0.00')
    );
    const metricValues = new Set((input.context.metrics || []).map((m) => Math.abs(m.value).toFixed(0)));

    const validatedStrategies: IntelligenceDraft['strategies'] = [];
    let rejectedStrategyCount = 0;

    for (const strategy of input.draft.strategies) {
      const localFindings: ValidationFinding[] = [];
      const refs = validRefsFor(strategy.evidenceRefIds);

      if (refs.length === 0) {
        rejectedStrategyCount += 1;
        localFindings.push({
          code: 'no_evidence',
          severity: 'error',
          message: 'No valid observation supports this strategy, so it is not shown as a recommendation.',
          strategyTitle: strategy.title,
        });
        findings.push(...localFindings);
        continue;
      }

      const channels: string[] = [];
      for (const rawChannel of strategy.channels || []) {
        const channel = String(rawChannel || '').toLowerCase().trim().replace(/\s+/g, '_');
        if (!CHANNEL_SOURCES[channel]) {
          removedChannels.push(String(rawChannel));
          localFindings.push({
            code: 'unsupported_channel',
            severity: 'warning',
            message: `Channel '${rawChannel}' is not a channel Brandzy can execute; it was removed from the plan.`,
            strategyTitle: strategy.title,
            field: 'channels',
          });
          continue;
        }
        if (!available.includes(channel)) {
          const blocked = unavailable.find((u) => u.channel === channel);
          localFindings.push({
            code: 'channel_source_unavailable',
            severity: 'warning',
            message: `Channel '${channel}' is listed but its data source is not connected. ${blocked?.reason || ''}`.trim(),
            strategyTitle: strategy.title,
            field: 'channels',
          });
        }
        channels.push(channel);
      }

      if (channels.length === 0) {
        rejectedStrategyCount += 1;
        localFindings.push({
          code: 'no_evidence',
          severity: 'error',
          message: 'This strategy named no executable channel and was discarded.',
          strategyTitle: strategy.title,
        });
        findings.push(...localFindings);
        continue;
      }

      // Numeric claims must correspond to a known price or a recorded metric.
      const numericClaims = extractNumericClaims(
        [strategy.rationale, strategy.campaignConcept.keyMessage, strategy.measurement.successCriteria].join(' ')
      );
      const unsupported = numericClaims.filter(
        (claim) => !knownPrices.has(claim.toFixed(2)) && !metricValues.has(Math.abs(claim).toFixed(0))
      );
      if (unsupported.length > 0) {
        localFindings.push({
          code: 'unsupported_numeric_claim',
          severity: 'warning',
          message: `Numeric claim(s) ${unsupported
            .slice(0, 3)
            .map((n) => n.toString())
            .join(', ')} do not match any recorded price or measured metric and should be re-checked.`,
          strategyTitle: strategy.title,
          field: 'rationale',
        });
      }

      const absolute = /\b(guaranteed?|risk[- ]free|will (?:increase|double|triple|guarantee)|proven to|100%)\b/i.exec(
        [strategy.rationale, strategy.campaignConcept.keyMessage].join(' ')
      );
      if (absolute) {
        localFindings.push({
          code: 'absolute_claim',
          severity: 'warning',
          message: `The phrasing '${absolute[0]}' promises an outcome Brandzy cannot verify.`,
          strategyTitle: strategy.title,
          field: 'rationale',
        });
      }

      if (!strategy.measurement?.successCriteria || !strategy.measurement?.primaryMetric) {
        localFindings.push({
          code: 'missing_measurement',
          severity: 'warning',
          message: 'No measurable success criterion was stated, so the outcome could not be evaluated later.',
          strategyTitle: strategy.title,
          field: 'measurement',
        });
      }

      if (!strategy.assumptions || strategy.assumptions.length === 0) {
        localFindings.push({
          code: 'missing_assumptions',
          severity: 'info',
          message: 'No assumptions were stated; treat the plan as provisional until the first results land.',
          strategyTitle: strategy.title,
          field: 'assumptions',
        });
      }

      findings.push(...localFindings);
      validatedStrategies.push({ ...strategy, channels, evidenceRefIds: refs });
    }

    // ---- 4. Data gaps -----------------------------------------------------
    const missingSignals = input.context.dataCompleteness?.missingSignals || [];
    for (const signal of missingSignals) {
      findings.push({
        code: 'data_gap_disclosed',
        severity: 'info',
        message: `Required signal '${signal}' is not available, which limits what this analysis can claim.`,
        field: 'dataCompleteness',
      });
    }

    // ---- 5. Evidence quality --------------------------------------------
    const evidenceQuality = this.gradeEvidence({
      organizationId: input.organizationId,
      context: input.context,
      validEvidenceIds: uniqueCited.filter((id) => !invalidRefs.has(id)),
      rejectedStrategyCount,
      errorFindings: findings.filter((f) => f.severity === 'error').length,
      warningFindings: findings.filter((f) => f.severity === 'warning').length,
      db,
    });

    const opportunistic = input.draft.opportunities
      .map((o) => ({ ...o, evidenceRefIds: validRefsFor(o.evidenceRefIds) }))
      .filter((o) => o.evidenceRefIds.length > 0);

    const droppedOpportunities = input.draft.opportunities.length - opportunistic.length;

    const hasErrors = findings.some((f) => f.severity === 'error');
    const status: ValidationResult['status'] =
      validatedStrategies.length === 0
        ? 'rejected'
        : hasErrors || rejectedStrategyCount > 0 || droppedOpportunities > 0
          ? 'partially_valid'
          : 'valid';

    findings.push({
      code: 'data_gap_disclosed',
      severity: 'info',
      message:
        droppedOpportunities > 0
          ? `${droppedOpportunities} opportunity claim(s) without valid evidence were withheld from the result.`
          : 'All stated opportunities were linked to valid evidence.',
    });

    return {
      status,
      findings,
      validatedDraft: {
        businessUnderstanding: input.draft.businessUnderstanding,
        opportunities: opportunistic,
        strategies: validatedStrategies,
        missingInformation: Array.from(
          new Set([...(input.draft.missingInformation || []), ...missingSignals.map((s) => `Missing signal: ${s}`)])
        ),
      },
      evidenceQuality,
      rejectedStrategyCount,
      removedChannels,
    };
  }

  /**
   * Evidence-quality grading.
   *
   * Deliberately a fixed, published formula rather than a model-supplied
   * confidence number:
   *
   *   coverage   = distinct valid evidence refs / max(1, strategies)
   *   diversity  = distinct evidence sources / 4 (capped at 1)
   *   freshness  = 1 - min(1, newestAgeHours / 168)
   *   completeness = context.dataCompleteness.score
   *
   *   base = 0.40*coverage + 0.25*diversity + 0.20*freshness + 0.15*completeness
   *   penalty = errors ? *0.6 : warnings ? *0.85 : 1
   */
  private gradeEvidence(input: {
    organizationId: string;
    context: CanonicalBusinessContext;
    validEvidenceIds: string[];
    rejectedStrategyCount: number;
    errorFindings: number;
    warningFindings: number;
    db: ReturnType<typeof getDatabase>;
  }): EvidenceQuality {
    const rows = input.validEvidenceIds.length
      ? (input.db
          .prepare(
            `SELECT id, source, observed_at FROM evidence_records
             WHERE organization_id = ? AND id IN (${input.validEvidenceIds.map(() => '?').join(',')})
             ORDER BY observed_at DESC`
          )
          .all(input.organizationId, ...input.validEvidenceIds) as Array<{
          id: string;
          source: string;
          observed_at: string;
        }>)
      : [];

    const sources = Array.from(new Set(rows.map((r) => r.source)));
    const newest = rows[0]?.observed_at;
    const ageHours = newest
      ? Math.max(0, (Date.now() - Date.parse(newest.includes('T') ? newest : `${newest.replace(' ', 'T')}Z`)) / 3600000)
      : null;

    const strategyCount = Math.max(1, input.context.dataCompleteness?.observedSignals.length ?? 1);
    const coverage = clamp01(rows.length / strategyCount);
    const diversity = clamp01(sources.length / 4);
    const freshness = ageHours == null ? 0 : clamp01(1 - Math.min(1, ageHours / 168));
    const completeness = clamp01(input.context.dataCompleteness?.score ?? 0);
    const conflicts = input.context.activeConflicts?.length ?? 0;

    const base = 0.4 * coverage + 0.25 * diversity + 0.2 * freshness + 0.15 * completeness;
    const penalty = input.errorFindings > 0 ? 0.6 : input.warningFindings > 0 ? 0.85 : 1;
    const conflictPenalty = conflicts > 0 ? 0.9 : 1;
    const score = Number((base * penalty * conflictPenalty).toFixed(3));

    let grade: EvidenceGrade;
    if (rows.length === 0) grade = 'insufficient';
    else if (score < 0.35) grade = 'insufficient';
    else if (score < 0.55) grade = 'weak';
    else if (score < 0.75) grade = 'moderate';
    else grade = 'strong';

    const statement =
      rows.length === 0
        ? 'No valid evidence supports this analysis. Brandzy is withholding recommendations until observations exist.'
        : `${rows.length} valid observation(s) from ${sources.length} source(s). Evidence quality is '${grade}' (score ${score}).${
            conflicts > 0 ? ` ${conflicts} unresolved context conflict(s) reduce confidence.` : ''
          }`;

    return {
      grade,
      score,
      methodology: {
        description:
          'Fixed formula over recorded evidence: 0.40 coverage + 0.25 source diversity + 0.20 freshness + 0.15 context completeness, multiplied by validation-error and conflict penalties. The model does not supply this number.',
        weights: { coverage: 0.4, diversity: 0.25, freshness: 0.2, completeness: 0.15 },
        penaltyApplied:
          input.errorFindings > 0
            ? '×0.6 (validation errors present)'
            : input.warningFindings > 0
              ? '×0.85 (validation warnings present)'
              : conflicts > 0
                ? '×0.9 (unresolved context conflicts)'
                : null,
        thresholds: {
          insufficient: 'no valid evidence, or score < 0.35',
          weak: '0.35 ≤ score < 0.55',
          moderate: '0.55 ≤ score < 0.75',
          strong: 'score ≥ 0.75',
        },
      },
      inputs: {
        validEvidenceRefs: rows.length,
        distinctSources: sources,
        freshestObservationAgeHours: ageHours == null ? null : Number(ageHours.toFixed(1)),
        dataCompletenessScore: completeness,
        unresolvedConflicts: conflicts,
      },
      statement,
    };
  }
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

/** Extracts concrete forbidden words from a merchant restriction sentence. */
function extractForbiddenTerms(statement: string): string[] {
  const quoted = statement.match(/["'“”‘’]([^"'“”‘’]{3,40})["'“”‘’]/g);
  if (quoted) {
    return quoted.map((q) => q.replace(/["'“”‘’]/g, '').toLowerCase()).filter(Boolean);
  }
  const after = /(?:avoid|cannot use|must not use|never use|no)\s+([a-z0-9 ,'-]{3,40})/i.exec(statement);
  if (after) {
    return after[1]
      .split(/,| and /i)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 3);
  }
  return [];
}

/** Currency/percent claims, excluding plain ordinals and list numbers. */
function extractNumericClaims(text: string): number[] {
  const matches = text.match(/(?:₹|rs\.?|inr|\$|usd)\s?[\d,]+(?:\.\d+)?(?:k)?|\b\d{1,3}(?:\.\d+)?\s?%/gi);
  if (!matches) return [];
  const values: number[] = [];
  for (const raw of matches) {
    const isPercent = raw.includes('%');
    const cleaned = raw.replace(/[₹$%,\s]/gi, '').replace(/rs\.?|inr|usd/gi, '');
    const multiplier = /k$/i.test(cleaned) ? 1000 : 1;
    const parsed = Number.parseFloat(cleaned.replace(/k$/i, '')) * multiplier;
    if (!Number.isFinite(parsed)) continue;
    // Percent claims are not product prices; they are checked against metrics.
    values.push(isPercent ? parsed : parsed);
  }
  return values;
}

export const recommendationValidator = new RecommendationValidator();
