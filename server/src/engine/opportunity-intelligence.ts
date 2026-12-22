import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import type {
  CanonicalBusinessContext,
  ReconciledPicture,
  UnifiedOpportunity,
} from './types.js';

export class OpportunityIntelligenceService {
  /**
   * Deterministic Priority Calculation
   * Formula: Score = (Impact * Confidence * Urgency) / (CostEffort + RiskFactor) * ReversibilityBonus
   */
  public calculateScore(params: {
    category: UnifiedOpportunity['category'];
    confidence: number;
    urgency: number;
    costEffort: number;
    riskFactor: number;
    reversibility: UnifiedOpportunity['recommendedAction']['reversibility'];
  }): { priorityScore: number; scoreBreakdown: UnifiedOpportunity['scoreBreakdown'] } {
    const baseImpact: Record<UnifiedOpportunity['category'], number> = {
      margin_defense: 9.0,
      inventory_visibility: 8.5,
      conversion_rate_optimization: 7.5,
      creative_coverage: 7.0,
      storefront_readiness: 6.5,
      channel_expansion: 6.0,
    };

    const impactWeight = baseImpact[params.category] || 6.0;
    const confidenceWeight = params.confidence;
    const urgencyWeight = params.urgency;
    const effortPenalty = Math.max(0.5, params.costEffort);
    const riskPenalty = Math.max(0.1, params.riskFactor);

    // Reversibility bonus: Instant rollback actions are safer and get a 10% boost
    const reversibilityMultiplier =
      params.reversibility === 'instant_rollback' ? 1.1 : params.reversibility === 'manual_recovery' ? 1.0 : 0.85;

    const numerator = impactWeight * confidenceWeight * urgencyWeight;
    const denominator = effortPenalty + riskPenalty;
    const calculatedScore = Number(((numerator / denominator) * reversibilityMultiplier).toFixed(2));

    return {
      priorityScore: calculatedScore,
      scoreBreakdown: {
        impactWeight,
        confidenceWeight,
        urgencyWeight,
        effortPenalty,
        riskPenalty,
        calculatedScore,
      },
    };
  }

  /**
   * Converts reconciled specialist findings into prioritized UnifiedOpportunities.
   * Enforces deduplication against existing opportunities in the database.
   */
  public synthesizeOpportunities(
    organizationId: string,
    context: CanonicalBusinessContext,
    reconciled: ReconciledPicture
  ): UnifiedOpportunity[] {
    const db = getDatabase();
    const resultOpps: UnifiedOpportunity[] = [];

    // Synthesize opportunities from deduplicated actions
    for (const act of reconciled.deduplicatedActions) {
      let category: UnifiedOpportunity['category'] = 'inventory_visibility';
      if (act.actionType.includes('campaign') || act.actionType.includes('flight')) {
        category = 'inventory_visibility';
      } else if (act.actionType.includes('creative') || act.actionType.includes('brief')) {
        category = 'creative_coverage';
      } else if (act.actionType.includes('quote') || act.actionType.includes('pricing')) {
        category = 'margin_defense';
      } else if (act.actionType.includes('store') || act.actionType.includes('uplift')) {
        category = 'storefront_readiness';
      }

      const reversibility = (act.reversibility as UnifiedOpportunity['recommendedAction']['reversibility']) || 'instant_rollback';
      const scoring = this.calculateScore({
        category,
        confidence: act.confidence,
        urgency: 1.3,
        costEffort: 1.1,
        riskFactor: 0.15,
        reversibility,
      });

      const title = `${category === 'inventory_visibility' ? 'Scale Inventory Exposure' : category === 'creative_coverage' ? 'Synthesize Creative Flight' : 'Enforce Margin Guardrails'}: ${act.targetResource}`;
      const description = act.description;

      // Deduplication check: check if active opportunity exists for same category and resource
      const existing = db
        .prepare(
          `SELECT id, priority_score FROM opportunities
           WHERE organization_id = ? AND category = ? AND status IN ('discovered', 'prioritized', 'in_progress')
           AND affected_entities_json LIKE ?`
        )
        .get(organizationId, category, `%"id":"${act.targetResource}"%`) as any;

      if (existing) {
        // Update existing record rather than creating a duplicate card
        db.prepare(
          `UPDATE opportunities
           SET priority_score = ?, confidence = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(scoring.priorityScore, act.confidence, existing.id);

        const updated = this.getOpportunityById(organizationId, existing.id);
        if (updated) resultOpps.push(updated);
      } else {
        const id = `opp_${crypto.randomUUID()}`;
        const affectedEntities = [{ type: 'resource', id: act.targetResource, name: act.targetResource }];
        const evidence = {
          observations: reconciled.validatedFindings.slice(0, 3).map((f) => f.statement),
          source: 'reconciliation_engine',
          freshnessScore: 1.0,
        };

        db.prepare(
          `INSERT INTO opportunities (
            id, organization_id, category, title, description,
            affected_entities_json, evidence_json, reasoning, assumptions_json,
            confidence, urgency, cost_effort, risk_factor, priority_score,
            recommended_action_json, required_permissions_json, requires_human_approval, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prioritized')`
        ).run(
          id,
          organizationId,
          category,
          title,
          description,
          JSON.stringify(affectedEntities),
          JSON.stringify(evidence),
          'Empirical synthesis from parallel specialist consensus and inventory observations.',
          JSON.stringify(['Target audience engagement metrics remain stable.']),
          act.confidence,
          1.3,
          1.1,
          0.15,
          scoring.priorityScore,
          JSON.stringify({
            actionType: act.actionType,
            targetResource: act.targetResource,
            previewDescription: act.description,
            payload: act.payload,
            rollbackSupported: reversibility === 'instant_rollback',
            reversibility,
          }),
          JSON.stringify(['owner', 'marketer']),
          1
        );

        const created = this.getOpportunityById(organizationId, id);
        if (created) resultOpps.push(created);
      }
    }

    return resultOpps;
  }

  public getOpportunityById(organizationId: string, id: string): UnifiedOpportunity | null {
    const db = getDatabase();
    const row = db.prepare(`SELECT * FROM opportunities WHERE organization_id = ? AND id = ?`).get(organizationId, id) as any;
    if (!row) return null;

    const scoring = this.calculateScore({
      category: row.category,
      confidence: row.confidence,
      urgency: row.urgency,
      costEffort: row.cost_effort,
      riskFactor: row.risk_factor,
      reversibility: 'instant_rollback',
    });

    return {
      id: row.id,
      organizationId: row.organization_id,
      category: row.category,
      title: row.title,
      description: row.description,
      affectedEntities: JSON.parse(row.affected_entities_json || '[]'),
      evidence: JSON.parse(row.evidence_json || '{}'),
      reasoning: row.reasoning,
      assumptions: JSON.parse(row.assumptions_json || '[]'),
      confidence: row.confidence,
      urgency: row.urgency,
      costEffort: row.cost_effort,
      riskFactor: row.risk_factor,
      priorityScore: row.priority_score,
      scoreBreakdown: scoring.scoreBreakdown,
      recommendedAction: JSON.parse(row.recommended_action_json || '{}'),
      requiredPermissions: JSON.parse(row.required_permissions_json || '[]'),
      requiresHumanApproval: Boolean(row.requires_human_approval),
      status: row.status,
    };
  }
}

export const opportunityIntelligenceService = new OpportunityIntelligenceService();
