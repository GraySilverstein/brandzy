import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import { campaignService } from '../services/campaign.service.js';
import type { IntelligenceAnalysis } from './gemini-intelligence.service.js';
import type { EvidenceGrade, ValidationFinding } from '../engine/recommendation-validator.js';

/**
 * Recommendation persistence and the approval boundary.
 *
 * Raw model output never reaches these tables: callers pass the *validated*
 * analysis produced by GeminiIntelligenceService, so a schema-invalid or
 * evidence-free response cannot be stored as a recommendation at all
 * ('rejected' rows record that a rejected attempt happened, for audit).
 *
 * Approval is a merchant action. Nothing here publishes, schedules or spends;
 * conversion to a campaign only records the link so outcomes can be attributed
 * later.
 */

export type RecommendationStatus = 'draft' | 'approved' | 'rejected' | 'converted' | 'archived';

export interface StoredRecommendation {
  id: string;
  organizationId: string;
  traceId?: string;
  provider: string;
  model?: string;
  mock: boolean;
  objective: string;
  businessUnderstanding: string;
  opportunities: any[];
  strategies: any[];
  evidenceRefIds: string[];
  evidenceQuality: EvidenceGrade;
  evidenceQualityDetail: any;
  validationStatus: 'valid' | 'partially_valid' | 'rejected';
  validationFindings: ValidationFinding[];
  missingContext: string[];
  status: RecommendationStatus;
  campaignId?: string;
  contextVersion: number;
  createdAt: string;
  updatedAt: string;
}

export class RecommendationService {
  /**
   * Persists a validated analysis. Returns null when the analysis produced no
   * storable recommendation (provider failure, insufficient context) so the
   * caller can report the reason instead of showing an empty card.
   */
  public record(input: {
    organizationId: string;
    analysis: IntelligenceAnalysis;
    objective: string;
    actorUserId?: string;
    traceId?: string;
  }): StoredRecommendation | null {
    const { analysis } = input;
    if (analysis.status !== 'ok' || !analysis.validation) return null;

    const validated = analysis.validation.validatedDraft;
    if (validated.strategies.length === 0 && validated.opportunities.length === 0) return null;

    const db = getDatabase();
    const id = `reco_${crypto.randomUUID()}`;
    const evidenceIds = Array.from(
      new Set([
        ...validated.opportunities.flatMap((o) => o.evidenceRefIds),
        ...validated.strategies.flatMap((s) => s.evidenceRefIds),
      ])
    );

    db.prepare(
      `INSERT INTO intelligence_recommendations (
        id, organization_id, trace_id, provider, model, objective,
        business_understanding, opportunities_json, strategies_json,
        evidence_ref_ids_json, evidence_quality, evidence_quality_json,
        validation_status, validation_findings_json, missing_context_json,
        status, context_version, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
    ).run(
      id,
      input.organizationId,
      input.traceId || null,
      analysis.provider,
      analysis.model,
      input.objective,
      validated.businessUnderstanding,
      JSON.stringify(validated.opportunities),
      JSON.stringify(validated.strategies),
      JSON.stringify(evidenceIds),
      analysis.validation.evidenceQuality.grade,
      JSON.stringify(analysis.validation.evidenceQuality),
      analysis.validation.status,
      JSON.stringify(analysis.validation.findings),
      JSON.stringify(analysis.missingInformation || []),
      analysis.contextVersion,
      input.actorUserId || null
    );

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'intelligence.recommendation_created',
      entityType: 'intelligence_recommendation',
      entityId: id,
      details: {
        provider: analysis.provider,
        model: analysis.model,
        mock: analysis.mock,
        validationStatus: analysis.validation.status,
        evidenceQuality: analysis.validation.evidenceQuality.grade,
        strategies: validated.strategies.length,
      },
    });

    return this.get(input.organizationId, id)!;
  }

  public get(organizationId: string, id: string): StoredRecommendation | null {
    const row = getDatabase()
      .prepare(`SELECT * FROM intelligence_recommendations WHERE id = ? AND organization_id = ?`)
      .get(id, organizationId) as any;
    return row ? mapRecommendation(row) : null;
  }

  public list(organizationId: string, limit = 25): StoredRecommendation[] {
    const rows = getDatabase()
      .prepare(
        `SELECT * FROM intelligence_recommendations
         WHERE organization_id = ? ORDER BY created_at DESC LIMIT ?`
      )
      .all(organizationId, Math.min(Math.max(limit, 1), 100)) as any[];
    return rows.map(mapRecommendation);
  }

  /**
   * Merchant decision. A recommendation whose validation status is 'rejected'
   * cannot be approved: there is no evidence behind it to execute against.
   */
  public decide(input: {
    organizationId: string;
    id: string;
    decision: 'approved' | 'rejected';
    actorUserId: string;
    note?: string;
  }): StoredRecommendation {
    const existing = this.get(input.organizationId, input.id);
    if (!existing) throw new RecommendationError('NOT_FOUND', 'Recommendation not found for this business.');
    if (existing.status === 'converted') {
      throw new RecommendationError('ALREADY_CONVERTED', 'This recommendation has already become a campaign.');
    }
    if (input.decision === 'approved' && existing.validationStatus === 'rejected') {
      throw new RecommendationError(
        'UNSUPPORTED',
        'This recommendation was rejected by evidence validation and cannot be approved. Refresh the data and run the analysis again.'
      );
    }

    getDatabase()
      .prepare(
        `UPDATE intelligence_recommendations SET status = ?, updated_at = datetime('now')
         WHERE id = ? AND organization_id = ?`
      )
      .run(input.decision, existing.id, input.organizationId);

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: `intelligence.recommendation_${input.decision}`,
      entityType: 'intelligence_recommendation',
      entityId: existing.id,
      details: { note: input.note, previousStatus: existing.status },
    });

    return this.get(input.organizationId, existing.id)!;
  }

  /**
   * Deferred: the merchant explicitly postpones a draft with a reason and an
   * optional revisit date. The status row stays `draft` (the CHECK constraint
   * has no deferred state and rebuilding the table is not justified); the
   * decision is recorded in the tenant audit trail and surfaced by lifecycle().
   * A deferred recommendation can still be approved later.
   */
  public defer(input: {
    organizationId: string;
    id: string;
    actorUserId: string;
    reason: string;
    revisitAt?: string;
    note?: string;
  }): StoredRecommendation {
    const existing = this.get(input.organizationId, input.id);
    if (!existing) throw new RecommendationError('NOT_FOUND', 'Recommendation not found for this business.');
    if (existing.status !== 'draft') {
      throw new RecommendationError(
        'NOT_DRAFT',
        `Only a draft can be deferred; this recommendation is '${existing.status}'.`
      );
    }
    if (!input.reason?.trim()) {
      throw new RecommendationError('REASON_REQUIRED', 'Deferring requires a reason.');
    }
    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'intelligence.recommendation_deferred',
      entityType: 'intelligence_recommendation',
      entityId: existing.id,
      details: { reason: input.reason.trim(), revisitAt: input.revisitAt || null, note: input.note || null },
    });
    return this.get(input.organizationId, existing.id)!;
  }

  /**
   * Full lifecycle view without schema changes: stored status, plus the
   * deferred marker from the audit trail, the linked campaign lifecycle, and
   * the measured outcome. Derived states:
   * - deferred (draft + deferral record, not yet approved)
   * - in_progress (converted + campaign still active)
   * - completed (converted + campaign in a terminal state)
   * - outcome_measured (an outcome row beyond `pending` exists)
   */
  public lifecycle(
    organizationId: string,
    id: string
  ): {
    recommendation: StoredRecommendation;
    deferred: { reason: string; revisitAt: string | null; deferredAt: string } | null;
    campaign: { id: string; name: string; status: string } | null;
    outcome: { status: string; summary: string; learnedAt: string } | null;
    derivedState: 'draft' | 'deferred' | 'approved' | 'rejected' | 'in_progress' | 'completed' | 'outcome_measured' | 'archived';
  } {
    const recommendation = this.get(organizationId, id);
    if (!recommendation) throw new RecommendationError('NOT_FOUND', 'Recommendation not found for this business.');
    const db = getDatabase();
    let deferred: { reason: string; revisitAt: string | null; deferredAt: string } | null = null;
    try {
      const row = db
        .prepare(
          `SELECT details_json, created_at FROM audit_logs
           WHERE organization_id = ? AND entity_type = 'intelligence_recommendation'
             AND entity_id = ? AND action = 'intelligence.recommendation_deferred'
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(organizationId, id) as any;
      if (row) {
        const details = JSON.parse(row.details_json || '{}');
        deferred = { reason: String(details.reason || ''), revisitAt: details.revisitAt || null, deferredAt: row.created_at };
      }
    } catch {
      deferred = null;
    }
    let campaign: { id: string; name: string; status: string } | null = null;
    if (recommendation.campaignId) {
      try {
        const row = db
          .prepare(`SELECT id, name, lifecycle_status FROM campaigns WHERE id = ? AND organization_id = ?`)
          .get(recommendation.campaignId, organizationId) as any;
        if (row) campaign = { id: row.id, name: row.name, status: row.lifecycle_status };
      } catch {
        campaign = null;
      }
    }
    let outcome: { status: string; summary: string; learnedAt: string } | null = null;
    try {
      const row = db
        .prepare(
          `SELECT status, summary, learned_at FROM recommendation_outcomes
           WHERE organization_id = ? AND recommendation_id = ?
           ORDER BY learned_at DESC LIMIT 1`
        )
        .get(organizationId, id) as any;
      // 'pending' means awaiting results; 'inconclusive' means grading was
      // attempted but no measurement exists. Only a graded result counts as
      // a measured outcome — an inconclusive row is surfaced, not celebrated.
      if (row && row.status !== 'pending') outcome = { status: row.status, summary: row.summary, learnedAt: row.learned_at };
    } catch {
      outcome = null;
    }
    const ACTIVE = new Set(['draft', 'review', 'approved', 'scheduled', 'publishing']);
    const TERMINAL = new Set(['published', 'rejected', 'cancelled', 'failed']);
    let derivedState: 'draft' | 'deferred' | 'approved' | 'rejected' | 'in_progress' | 'completed' | 'outcome_measured' | 'archived' =
      recommendation.status as any;
    const MEASURED_OUTCOME = new Set(['achieved', 'not_achieved']);
    if (outcome && MEASURED_OUTCOME.has(outcome.status)) derivedState = 'outcome_measured';
    else if (recommendation.status === 'converted' && campaign) {
      derivedState = TERMINAL.has(campaign.status) ? 'completed' : 'in_progress';
      if (!TERMINAL.has(campaign.status) && !ACTIVE.has(campaign.status)) derivedState = 'in_progress';
    } else if (recommendation.status === 'draft' && deferred) derivedState = 'deferred';
    return { recommendation, deferred, campaign, outcome, derivedState };
  }

  /**
   * Creates a DRAFT campaign from an approved recommendation and links it in
   * one merchant action (Phase 5: recommendation → execution lineage).
   *
   * The approval gate is identical to linkCampaign: drafts, rejected and
   * archived recommendations are refused. The created campaign is always a
   * draft — scheduling, publishing and spending still require the normal
   * approval pipeline. Lineage (recommendation, opportunity, Brief version)
   * is recorded on the campaign row. Replaying a converted recommendation
   * returns the existing link instead of duplicating the campaign.
   */
  public async createDraftCampaign(input: {
    organizationId: string;
    id: string;
    actorUserId: string;
    briefVersion?: number;
  }): Promise<{
    recommendation: StoredRecommendation;
    campaign: { id: string; name: string; status: string };
    outcomeId: string;
    duplicate: boolean;
  }> {
    const existing = this.get(input.organizationId, input.id);
    if (!existing) throw new RecommendationError('NOT_FOUND', 'Recommendation not found for this business.');
    if (existing.status === 'converted' && existing.campaignId) {
      try {
        const campaign = await campaignService.getCampaignById(input.organizationId, existing.campaignId);
        if (campaign) {
          return {
            recommendation: existing,
            campaign: { id: campaign.id, name: campaign.name, status: campaign.lifecycleStatus ?? 'draft' },
            outcomeId: '',
            duplicate: true,
          };
        }
      } catch {
        // Linked campaign vanished: fall through and draft afresh.
      }
    }
    if (existing.status !== 'approved') {
      throw new RecommendationError(
        'NOT_APPROVED',
        'Only an approved recommendation can become a campaign. The merchant must approve it first.'
      );
    }

    const firstStrategy = (existing.strategies ?? [])[0] ?? {};
    const channels = Array.isArray(firstStrategy.channels) && firstStrategy.channels.length > 0
      ? firstStrategy.channels.map((c: unknown) => String(c)).slice(0, 4)
      : ['general'];
    const start = new Date();
    const end = new Date(start.getTime() + 14 * 24 * 3600 * 1000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const firstOpportunity = (existing.opportunities ?? [])[0] ?? {};

    const campaign = await campaignService.createCampaign(
      input.organizationId,
      input.actorUserId,
      {
        name: String(firstStrategy.title ?? existing.objective).slice(0, 120),
        objective: existing.objective,
        targetAudience: 'To be refined from business context',
        targetChannels: channels,
        productIds: [],
        budgetAllocated: 0,
        currency: 'USD',
        startDate: iso(start),
        endDate: iso(end),
        sourceRecommendationId: existing.id,
        sourceOpportunityId: typeof firstOpportunity.id === 'string' ? firstOpportunity.id : undefined,
        briefVersion: typeof input.briefVersion === 'number' ? input.briefVersion : undefined,
      }
    );

    if (!campaign) {
      throw new RecommendationError(
        'DRAFT_FAILED',
        'The campaign draft could not be created. Please try again.'
      );
    }

    const linked = this.linkCampaign({
      organizationId: input.organizationId,
      id: existing.id,
      campaignId: campaign.id,
      actorUserId: input.actorUserId,
    });
    return {
      recommendation: linked.recommendation,
      campaign: { id: campaign.id, name: campaign.name, status: 'draft' },
      outcomeId: linked.outcomeId,
      duplicate: false,
    };
  }

  /**
   * Links an approved recommendation to the campaign the merchant created from
   * it, and opens the outcome record that closes the learning loop.
   */
  public linkCampaign(input: {
    organizationId: string;
    id: string;
    campaignId: string;
    actorUserId: string;
  }): { recommendation: StoredRecommendation; outcomeId: string } {
    const existing = this.get(input.organizationId, input.id);
    if (!existing) throw new RecommendationError('NOT_FOUND', 'Recommendation not found for this business.');
    if (existing.status === 'rejected') {
      throw new RecommendationError('REJECTED', 'A rejected recommendation cannot be executed.');
    }
    if (existing.status !== 'approved' && existing.status !== 'converted') {
      throw new RecommendationError(
        'NOT_APPROVED',
        'Only an approved recommendation can become a campaign. The merchant must approve it first.'
      );
    }

    const db = getDatabase();
    db.prepare(
      `UPDATE intelligence_recommendations
       SET status = 'converted', campaign_id = ?, updated_at = datetime('now')
       WHERE id = ? AND organization_id = ?`
    ).run(input.campaignId, existing.id, input.organizationId);

    const outcomeId = `recoout_${crypto.randomUUID()}`;
    const primary = existing.strategies[0]?.measurement;
    db.prepare(
      `INSERT INTO recommendation_outcomes (
        id, organization_id, recommendation_id, campaign_id, status, summary,
        metrics_json, correlation_note
      ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`
    ).run(
      outcomeId,
      input.organizationId,
      existing.id,
      input.campaignId,
      primary
        ? `Awaiting results for '${primary.primaryMetric}' (success: ${primary.successCriteria}, window ${primary.windowDays}d).`
        : 'Awaiting results. No measurable success criterion was stated for this recommendation.',
      JSON.stringify(primary || {}),
      'Campaign performance will be compared with the stated objective. Any effect is reported as observed association, not proven causation.'
    );

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'intelligence.recommendation_converted',
      entityType: 'intelligence_recommendation',
      entityId: existing.id,
      details: { campaignId: input.campaignId },
    });

    return { recommendation: this.get(input.organizationId, existing.id)!, outcomeId };
  }
}

export class RecommendationError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'RecommendationError';
  }
}

function mapRecommendation(row: any): StoredRecommendation {
  return {
    id: row.id,
    organizationId: row.organization_id,
    traceId: row.trace_id || undefined,
    provider: row.provider,
    model: row.model || undefined,
    mock: row.provider === 'deterministic-mock',
    objective: row.objective,
    businessUnderstanding: row.business_understanding,
    opportunities: JSON.parse(row.opportunities_json || '[]'),
    strategies: JSON.parse(row.strategies_json || '[]'),
    evidenceRefIds: JSON.parse(row.evidence_ref_ids_json || '[]'),
    evidenceQuality: row.evidence_quality,
    evidenceQualityDetail: JSON.parse(row.evidence_quality_json || '{}'),
    validationStatus: row.validation_status,
    validationFindings: JSON.parse(row.validation_findings_json || '[]'),
    missingContext: JSON.parse(row.missing_context_json || '[]'),
    status: row.status,
    campaignId: row.campaign_id || undefined,
    contextVersion: Number(row.context_version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const recommendationService = new RecommendationService();
