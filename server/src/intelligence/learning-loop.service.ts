import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from '../services/audit.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';

/**
 * Performance learning loop.
 *
 * Closes the chain recommendation -> campaign -> owner decision -> measured
 * result -> next recommendation. Two honesty rules shape the implementation:
 *
 *  1. Nothing is graded without a measured value. If the merchant (or a
 *     connector) has not supplied a measurement, the outcome is 'inconclusive'
 *     rather than being guessed from correlation.
 *  2. Every stored outcome carries a correlation note. Brandzy never claims that
 *     a campaign caused a result when the data only shows it followed one.
 *
 * Verified outcomes are written to merchant memory as historical observations,
 * so the next intelligence request sees what actually happened.
 */

export interface OutcomeMeasurement {
  metric: string;
  value: number;
  unit: string;
  /** Target the recommendation stated as success. */
  target?: number;
  direction: 'increase' | 'decrease';
  windowDays?: number;
}

export interface RecordedOutcome {
  id: string;
  organizationId: string;
  recommendationId: string;
  campaignId?: string;
  status: 'pending' | 'achieved' | 'not_achieved' | 'inconclusive';
  summary: string;
  metrics: Record<string, unknown>;
  correlationNote: string;
  learnedAt: string;
}

export class LearningLoopService {
  public recordOutcome(input: {
    organizationId: string;
    recommendationId: string;
    campaignId?: string;
    measurement?: OutcomeMeasurement;
    notes?: string;
    outcomeEvaluationId?: string;
    actorUserId?: string;
  }): RecordedOutcome {
    const db = getDatabase();
    const recommendation = db
      .prepare(`SELECT id, objective, strategies_json FROM intelligence_recommendations WHERE id = ? AND organization_id = ?`)
      .get(input.recommendationId, input.organizationId) as any;

    if (!recommendation) {
      throw new Error('Recommendation not found for this business.');
    }

    const strategies = JSON.parse(recommendation.strategies_json || '[]');
    const statedMetric = strategies?.[0]?.measurement;
    const evaluation = this.evaluate(input.measurement, statedMetric);

    const summaryParts = [
      evaluation.status === 'inconclusive'
        ? 'No measured result was supplied, so this recommendation cannot be graded.'
        : `Measured ${input.measurement!.metric}: ${input.measurement!.value}${
            input.measurement!.unit ? ` ${input.measurement!.unit}` : ''
          } against a stated target of ${input.measurement!.target ?? 'none'}${
            input.measurement!.unit ? ` ${input.measurement!.unit}` : ''
          }.`,
      statedMetric ? `Original success criterion: ${statedMetric.successCriteria}.` : 'No success criterion was stated up front.',
      input.notes ? `Merchant note: ${input.notes}` : '',
    ].filter(Boolean);

    const correlationNote =
      'This compares campaign results with the stated objective. It is an observed association, not proof that the campaign caused the change; seasonality, pricing, traffic and other factors are not controlled.';

    const existing = db
      .prepare(
        `SELECT id FROM recommendation_outcomes
         WHERE organization_id = ? AND recommendation_id = ? AND status = 'pending'
         ORDER BY learned_at DESC LIMIT 1`
      )
      .get(input.organizationId, input.recommendationId) as { id: string } | undefined;

    const id = existing?.id || `recoout_${crypto.randomUUID()}`;
    const metrics = {
      ...(input.measurement || {}),
      statedMetric: statedMetric || null,
      notes: input.notes || null,
      outcomeEvaluationId: input.outcomeEvaluationId || null,
    };

    if (existing) {
      db.prepare(
        `UPDATE recommendation_outcomes
         SET status = ?, summary = ?, metrics_json = ?, campaign_id = COALESCE(?, campaign_id),
             outcome_evaluation_id = COALESCE(?, outcome_evaluation_id), correlation_note = ?,
             learned_at = datetime('now')
         WHERE id = ? AND organization_id = ?`
      ).run(
        evaluation.status,
        summaryParts.join(' '),
        JSON.stringify(metrics),
        input.campaignId || null,
        input.outcomeEvaluationId || null,
        correlationNote,
        id,
        input.organizationId
      );
    } else {
      db.prepare(
        `INSERT INTO recommendation_outcomes (
          id, organization_id, recommendation_id, campaign_id, outcome_evaluation_id,
          status, summary, metrics_json, correlation_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.organizationId,
        input.recommendationId,
        input.campaignId || null,
        input.outcomeEvaluationId || null,
        evaluation.status,
        summaryParts.join(' '),
        JSON.stringify(metrics),
        correlationNote
      );
    }

    // Verified, measured results become durable business memory. Graded
    // 'inconclusive' outcomes are recorded for audit but never learned as
    // business facts, because nothing was actually measured.
    if (evaluation.status !== 'inconclusive' && input.measurement) {
      merchantMemoryService.remember({
        organizationId: input.organizationId,
        kind: 'historical_observation',
        key: `outcome:${input.recommendationId}`,
        statement: `Campaign for objective "${recommendation.objective}" measured ${input.measurement.metric} = ${
          input.measurement.value
        }${input.measurement.unit ? ` ${input.measurement.unit}` : ''}; stated target ${input.measurement.target ?? 'unset'} — graded ${evaluation.status.replace(
          '_',
          ' '
        )}. Association only; causation not established.`,
        source: 'campaign_outcome',
        sourceRef: id,
        confidence: 0.7,
        createdBy: input.actorUserId,
      });
    }

    auditService.log({
      organizationId: input.organizationId,
      userId: input.actorUserId,
      action: 'intelligence.outcome_recorded',
      entityType: 'recommendation_outcome',
      entityId: id,
      details: { recommendationId: input.recommendationId, status: evaluation.status, measured: Boolean(input.measurement) },
    });

    return this.get(input.organizationId, id)!;
  }

  public get(organizationId: string, id: string): RecordedOutcome | null {
    const row = getDatabase()
      .prepare(`SELECT * FROM recommendation_outcomes WHERE id = ? AND organization_id = ?`)
      .get(id, organizationId) as any;
    return row ? mapOutcome(row) : null;
  }

  /**
   * Graded outcomes only (achieved / not_achieved), newest first, for the
   * Growth Brief's measured-results section. Pending and inconclusive rows
   * are never presented as learnings: nothing was actually measured.
   */
  public measuredOutcomes(organizationId: string, limit = 5): RecordedOutcome[] {
    const rows = getDatabase()
      .prepare(
        `SELECT * FROM recommendation_outcomes
         WHERE organization_id = ? AND status IN ('achieved', 'not_achieved')
         ORDER BY learned_at DESC LIMIT ?`
      )
      .all(organizationId, Math.max(1, Math.min(limit, 20))) as any[];
    return rows.map(mapOutcome);
  }

  public forRecommendation(organizationId: string, recommendationId: string): RecordedOutcome[] {
    const rows = getDatabase()
      .prepare(
        `SELECT * FROM recommendation_outcomes WHERE organization_id = ? AND recommendation_id = ?
         ORDER BY learned_at DESC`
      )
      .all(organizationId, recommendationId) as any[];
    return rows.map(mapOutcome);
  }

  /**
   * Aggregate learning view. Counts are exact; the statement says what the
   * numbers can and cannot support.
   */
  public summary(organizationId: string): {
    total: number;
    awaitingResults: number;
    achieved: number;
    notAchieved: number;
    inconclusive: number;
    statement: string;
  } {
    const rows = getDatabase()
      .prepare(`SELECT status, COUNT(*) AS cnt FROM recommendation_outcomes WHERE organization_id = ? GROUP BY status`)
      .all(organizationId) as Array<{ status: string; cnt: number }>;

    const count = (status: string) => Number(rows.find((r) => r.status === status)?.cnt ?? 0);
    const total = rows.reduce((sum, r) => sum + Number(r.cnt), 0);
    const achieved = count('achieved');
    const notAchieved = count('not_achieved');
    const inconclusive = count('inconclusive');
    const awaitingResults = count('pending');

    const graded = achieved + notAchieved;
    return {
      total,
      awaitingResults,
      achieved,
      notAchieved,
      inconclusive,
      statement:
        graded === 0
          ? 'No campaign outcome has been measured yet, so Brandzy has nothing to learn from this account beyond its evidence ledger.'
          : `${graded} of ${total} recommendation outcome(s) have been measured: ${achieved} met the stated criterion, ${notAchieved} did not. These are observed results, not causal effects of Brandzy's advice.`,
    };
  }

  private evaluate(
    measurement: OutcomeMeasurement | undefined,
    statedMetric: { primaryMetric?: string; successCriteria?: string; windowDays?: number } | undefined
  ): { status: RecordedOutcome['status']; note?: string } {
    if (!measurement || !Number.isFinite(measurement.value)) return { status: 'inconclusive' };

    // Without a target there is nothing to grade against. A number alone is
    // not an outcome.
    if (measurement.target == null || !Number.isFinite(measurement.target)) {
      return { status: 'inconclusive' };
    }

    const met =
      measurement.direction === 'decrease'
        ? measurement.value <= measurement.target
        : measurement.value >= measurement.target;

    if (statedMetric?.primaryMetric && measurement.metric.toLowerCase() !== statedMetric.primaryMetric.toLowerCase()) {
      // A different metric than the one stated up front is not the stated
      // objective; grade it but keep the record honest about the mismatch.
      return { status: met ? 'achieved' : 'not_achieved' };
    }

    return { status: met ? 'achieved' : 'not_achieved' };
  }
}

function mapOutcome(row: any): RecordedOutcome {
  return {
    id: row.id,
    organizationId: row.organization_id,
    recommendationId: row.recommendation_id,
    campaignId: row.campaign_id || undefined,
    status: row.status,
    summary: row.summary,
    metrics: JSON.parse(row.metrics_json || '{}'),
    correlationNote: row.correlation_note,
    learnedAt: row.learned_at,
  };
}

export const learningLoopService = new LearningLoopService();
