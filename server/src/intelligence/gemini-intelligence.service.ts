import { z } from 'zod';
import { AIOrchestratorService } from '../services/ai-orchestrator.service.js';
import { businessAnomalyService, formatAnomalyBaselineSection, type ActiveAnomaly } from '../services/business-anomaly.service.js';
import { getDatabase } from '../db/connection.js';
import type { CanonicalBusinessContext } from '../engine/types.js';
import type { MemoryDigest } from '../memory/merchant-memory.service.js';
import {
  recommendationValidator,
  describeAvailableChannels,
  type IntelligenceDraft,
  type ValidationResult,
} from '../engine/recommendation-validator.js';

/**
 * Gemini intelligence service.
 *
 * Gemini is the reasoning runtime; this module is the only place that talks to
 * it for business analysis. It is intentionally side-effect free: it reads
 * context/memory/evidence, calls the provider through the metered orchestrator,
 * validates the response, and returns it. Persistence and approval live in
 * recommendation.service.ts so that model output can never mutate the database
 * directly.
 */

export const intelligenceDraftSchema = z.object({
  businessUnderstanding: z
    .string()
    .min(10)
    .max(2500)
    .describe('What this business sells, who buys it, and what it is trying to achieve, grounded only in supplied data.'),
  opportunities: z
    .array(
      z.object({
        title: z.string().min(3).max(140),
        description: z.string().min(10).max(800),
        evidenceRefIds: z.array(z.string().max(120)).max(12),
        confidence: z.enum(['low', 'medium', 'high']),
      })
    )
    .max(8),
  strategies: z
    .array(
      z.object({
        title: z.string().min(3).max(140),
        objective: z.string().min(5).max(400),
        rationale: z.string().min(10).max(1200),
        targetSegment: z.string().min(3).max(300),
        channels: z.array(z.string().max(40)).max(6),
        campaignConcept: z.object({
          concept: z.string().min(5).max(800),
          keyMessage: z.string().min(3).max(400),
          format: z.string().min(2).max(160),
        }),
        evidenceRefIds: z.array(z.string().max(120)).max(12),
        assumptions: z.array(z.string().max(300)).max(8),
        risks: z.array(z.string().max(300)).max(8),
        measurement: z.object({
          primaryMetric: z.string().min(2).max(160),
          successCriteria: z.string().min(3).max(300),
          windowDays: z.number().int().min(1).max(180),
        }),
      })
    )
    .max(6),
  missingInformation: z.array(z.string().max(320)).max(12),
});

export interface EvidenceItem {
  id: string;
  source: string;
  observation: string;
  observedAt: string;
  reliability: string;
}

export interface IntelligenceAnalysis {
  status: 'ok' | 'insufficient_context' | 'provider_error';
  provider: string;
  model: string;
  mock: boolean;
  promptChars: number;
  generatedAt: string;
  contextVersion: number;
  evidenceUsed: EvidenceItem[];
  /** Deterministic anomaly baseline injected into the prompt (Stage 5.1). */
  anomaliesUsed?: Array<{ id: string; category: string; title: string; priorityScore: number }>;
  draft: IntelligenceDraft | null;
  validation: ValidationResult | null;
  /** Human-readable reason when status is not 'ok'. */
  explanation: string;
  /** What the merchant would need to supply before analysis is possible. */
  missingInformation: string[];
  availableChannels: string[];
  unavailableChannels: Array<{ channel: string; reason: string }>;
}

const MAX_EVIDENCE = 40;

export class GeminiIntelligenceService {
  /** Reads bounded, fresh evidence for this tenant only. */
  public loadEvidence(organizationId: string, limit = MAX_EVIDENCE): EvidenceItem[] {
    const rows = getDatabase()
      .prepare(
        `SELECT id, source, observation_text, observed_at, reliability
         FROM evidence_records
         WHERE organization_id = ?
           AND (freshness_expiry IS NULL OR freshness_expiry > datetime('now'))
         ORDER BY observed_at DESC
         LIMIT ?`
      )
      .all(organizationId, limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      source: r.source,
      observation: r.observation_text,
      observedAt: r.observed_at,
      reliability: r.reliability,
    }));
  }

  public async analyze(input: {
    organizationId: string;
    context: CanonicalBusinessContext;
    memory: MemoryDigest;
    objective?: string;
    correlationId?: string;
  }): Promise<IntelligenceAnalysis> {
    const providerStatus = AIOrchestratorService.getProviderStatus();
    const { available, unavailable } = describeAvailableChannels(input.context);
    const evidence = this.loadEvidence(input.organizationId);
    // Deterministic anomaly baseline (Stage 5.1): verified scanner findings
    // are fetched on every analysis so the model reasons from real business
    // events. Read-only; an unscanned workspace yields an empty baseline.
    const anomalies = businessAnomalyService.listActiveAnomalies(input.organizationId, 8);
    const objective =
      input.objective?.trim() ||
      input.context.facts.find((f) => f.category === 'identity')?.statement ||
      'Grow revenue from existing products without degrading margin.';

    const base = {
      provider: providerStatus.provider,
      model: providerStatus.model,
      mock: providerStatus.mock,
      generatedAt: new Date().toISOString(),
      contextVersion: input.context.version,
      evidenceUsed: evidence,
      anomaliesUsed: anomalies.map((a) => ({ id: a.id, category: a.category, title: a.title, priorityScore: a.priorityScore })),
      availableChannels: available,
      unavailableChannels: unavailable,
    };

    if (evidence.length === 0) {
      return {
        ...base,
        status: 'insufficient_context',
        promptChars: 0,
        draft: null,
        validation: null,
        explanation:
          'Brandzy has no recorded observations for this business yet. Recommendations would be guesses, so none are produced. Connect a data source or add business facts first.',
        missingInformation: [
          'At least one recorded observation (catalogue sync, order event, ad metric or owner-confirmed fact).',
          ...(input.context.dataCompleteness?.missingSignals || []).map((s) => `Missing signal: ${s}`),
        ],
      };
    }

    const prompt = this.buildPrompt({ ...input, objective, evidence, anomalies, available, unavailable });

    try {
      const draft = await AIOrchestratorService.meteredCall<IntelligenceDraft>({
        organizationId: input.organizationId,
        kind: 'generateStructured',
        promptChars: prompt.length,
        correlationId: input.correlationId,
        runWith: (adapter) =>
          adapter.generateStructured(prompt, intelligenceDraftSchema as any, {
            temperature: 0.4,
            maxTokens: 4096,
            correlationId: input.correlationId,
            systemPrompt:
              'You are Brandzy, a grounded business analyst for small merchants. You reason only from supplied data, cite observation ids for every claim, and say plainly when data is missing. You never invent metrics, prices, audience sizes or platform capabilities. Deterministic anomalies are supplied as fact: cite their anomaly ids when an opportunity or strategy responds to one, describe only the anomalies listed, and never invent business events, price changes, stockouts, or sales figures beyond the supplied context, evidence, and anomaly baseline.'
          }) as Promise<IntelligenceDraft>,
      });

      const validation = recommendationValidator.validate({
        organizationId: input.organizationId,
        context: input.context,
        memory: input.memory,
        draft,
      });

      return {
        ...base,
        status: 'ok',
        promptChars: prompt.length,
        draft,
        validation,
        explanation:
          validation.status === 'valid'
            ? validation.evidenceQuality.statement
            : `${validation.evidenceQuality.statement} ${validation.findings
                .filter((f) => f.severity === 'error')
                .map((f) => f.message)
                .slice(0, 3)
                .join(' ')}`.trim(),
        missingInformation: Array.from(
          new Set([...(validation.validatedDraft.missingInformation || []), ...(input.context.dataCompleteness?.missingSignals || [])])
        ),
      };
    } catch (err: any) {
      return {
        ...base,
        status: 'provider_error',
        promptChars: prompt.length,
        draft: null,
        validation: null,
        explanation: `The analysis provider could not produce a valid, schema-conforming response: ${String(
          err?.message || err
        ).slice(0, 300)}`,
        missingInformation: input.context.dataCompleteness?.missingSignals || [],
      };
    }
  }

  /**
   * Builds the prompt. Customer-identifying fields are never included: the
   * context exposes only aggregates and product-level facts.
   */
  private buildPrompt(input: {
    context: CanonicalBusinessContext;
    memory: MemoryDigest;
    objective: string;
    evidence: EvidenceItem[];
    anomalies: ActiveAnomaly[];
    available: string[];
    unavailable: Array<{ channel: string; reason: string }>;
  }): string {
    const products = input.context.productsSummary.slice(0, 40).map((p) => ({
      id: p.id,
      title: p.title,
      price: p.price,
      currency: p.currency,
      inventory: p.inventory,
      marginPct: p.marginPct ?? null,
      unitsSold: p.unitsSold ?? null,
      revenue: p.revenue ?? null,
      performanceSource: p.performanceSource ?? null,
    }));

    const facts = input.context.facts.slice(0, 30).map((f) => ({
      category: f.category,
      statement: f.statement,
      factType: f.factType,
      confidence: f.confidence,
    }));

    const payload = {
      business: {
        name: input.context.businessName,
        industry: input.context.industry,
        model: input.context.businessModel,
        region: input.context.operatingRegion,
        currency: input.context.currency,
        maturity: input.context.maturityStage,
        objectives: input.context.revenueObjectives,
        constraints: input.context.operatingConstraints,
      },
      sources: (input.context.sources || []).map((s) => ({
        connector: s.connectorId,
        category: s.category,
        status: s.status,
        lastSyncAt: s.lastSyncAt ?? null,
        completeness: s.completeness,
      })),
      metrics: (input.context.metrics || []).slice(0, 40),
      products,
      audience: (input.context.audienceSegments || []).slice(0, 10),
      marketing: input.context.marketingSummary ?? null,
      dataCompleteness: input.context.dataCompleteness ?? null,
      activeConflicts: input.context.activeConflicts.slice(0, 10),
      memory: {
        verifiedFacts: input.memory.verifiedFacts.map((m) => m.statement).slice(0, 12),
        preferences: input.memory.preferences.map((m) => m.statement).slice(0, 12),
        historicalObservations: input.memory.observations.map((m) => m.statement).slice(0, 12),
        hypotheses: input.memory.hypotheses.map((m) => m.statement).slice(0, 8),
        note: 'Hypotheses are unverified. Never restate one as a fact.',
      },
    };

    return [
      'BUSINESS CONTEXT (JSON)',
      JSON.stringify(payload),
      '',
      'REQUESTED OBJECTIVE',
      input.objective,
      '',
      'RECORDED EVIDENCE — cite ids in evidenceRefIds; cite nothing that is not listed here',
      JSON.stringify(input.evidence.map((e) => ({ id: e.id, source: e.source, at: e.observedAt, reliability: e.reliability, observation: e.observation }))),
      '',
      formatAnomalyBaselineSection(input.anomalies),
      '',
      'AVAILABLE CHANNELS',
      input.available.join(', ') || 'none',
      '',
      'UNAVAILABLE CHANNELS (do not plan for these)',
      input.unavailable.map((u) => `${u.channel}: ${u.reason}`).join('\n') || 'none',
      '',
      'RULES',
      '1. Every opportunity and strategy must cite at least one evidence id from RECORDED EVIDENCE.',
      '2. Never invent prices, revenue, conversion rates, audience sizes or platform metrics. If a number is not in the context or evidence, do not state it.',
      '3. Only use channels from AVAILABLE CHANNELS.',
      '4. Never promise guaranteed outcomes, percentages of uplift, or "proven" results.',
      '5. State assumptions and risks explicitly, and name the primary metric plus success criteria so the outcome can be evaluated later.',
      '6. If the data cannot support a recommendation, return fewer strategies and list exactly what is missing in missingInformation.',
      '7. Respect merchant restrictions in memory.preferences; they are binding.',
      '8. Cite the anomaly id (e.g. opp_...) in evidenceRefIds whenever an opportunity or strategy responds to a listed deterministic anomaly.',
      '9. Do not describe any price change, stockout, or sales event that is not listed under DETERMINISTIC ANOMALIES or RECORDED EVIDENCE.'
    ].join('\n');
  }
}

export const geminiIntelligenceService = new GeminiIntelligenceService();
