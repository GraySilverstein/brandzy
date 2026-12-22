import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';

export interface RecordObservationDTO {
  source: 'shopify' | 'instagram' | 'facebook' | 'google_ads';
  metricName: string;
  value: number;
  unit: string;
  timeWindowStart: string;
  timeWindowEnd: string;
  campaignId?: string;
  assetId?: string;
  productId?: string;
}

export type EvidenceConfidenceLevel = 'high' | 'medium' | 'low' | 'speculative';

export interface PerformanceInsight {
  headline: string;
  summary: string;
  evidenceConfidence: EvidenceConfidenceLevel;
  dataPointsUsed: number;
  facts: string[];
  recommendation: string;
}

export class AnalyticsService {
  /**
   * Ingest raw performance observation
   */
  async recordObservation(
    organizationId: string,
    dto: RecordObservationDTO,
    correlationId?: string
  ) {
    const db = getDatabase();
    const id = `obs_${crypto.randomUUID()}`;

    db.prepare(`
      INSERT INTO analytics_observations (
        id, organization_id, source, metric_name, value, unit,
        time_window_start, time_window_end, campaign_id, asset_id, product_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      organizationId,
      dto.source,
      dto.metricName,
      dto.value,
      dto.unit,
      dto.timeWindowStart,
      dto.timeWindowEnd,
      dto.campaignId || null,
      dto.assetId || null,
      dto.productId || null
    );

    return { id, success: true };
  }

  /**
   * Calculate aggregated performance metrics.
   * Explicitly separates raw telemetry from calculated KPIs.
   */
  async getPerformanceSummary(
    organizationId: string,
    options?: { campaignId?: string; startDate?: string; endDate?: string }
  ) {
    const db = getDatabase();
    let query = `
      SELECT metric_name, SUM(value) as total_value, COUNT(*) as observation_count
      FROM analytics_observations
      WHERE organization_id = ?
    `;
    const params: any[] = [organizationId];

    if (options?.campaignId) {
      query += ` AND campaign_id = ?`;
      params.push(options.campaignId);
    }
    if (options?.startDate && options?.endDate) {
      query += ` AND time_window_start >= ? AND time_window_end <= ?`;
      params.push(options.startDate, options.endDate);
    }

    query += ` GROUP BY metric_name`;

    const rows = db.prepare(query).all(...params) as {
      metric_name: string;
      total_value: number;
      observation_count: number;
    }[];

    const metricMap: Record<string, number> = {};
    for (const r of rows) {
      metricMap[r.metric_name] = r.total_value;
    }

    // Raw platform telemetry
    const impressions = metricMap['impressions'] || 0;
    const clicks = metricMap['clicks'] || 0;
    const conversions = metricMap['conversions'] || 0;
    const spend = metricMap['spend'] || 0.0;
    const revenue = metricMap['revenue'] || 0.0;

    // Derived calculated metrics (protected against divide-by-zero)
    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0.0;
    const cpc = clicks > 0 ? spend / clicks : 0.0;
    const cpa = conversions > 0 ? spend / conversions : 0.0;
    const roas = spend > 0 ? revenue / spend : 0.0;

    // Declared reporting denomination for these aggregates: the org's
    // canonical operating currency (a documented system-level denomination).
    // Observation rows do not carry per-row currencies, so mixed-source
    // aggregates must never be silently relabeled — callers convert from
    // this explicit source or state that conversion is unavailable.
    let reportingCurrency: string | null = null;
    try {
      const row = db
        .prepare(
          `SELECT currency FROM canonical_business_contexts WHERE organization_id = ? ORDER BY version DESC LIMIT 1`
        )
        .get(organizationId) as any;
      if (row?.currency && typeof row.currency === 'string') reportingCurrency = row.currency.toUpperCase();
    } catch {
      reportingCurrency = null;
    }

    return {
      organizationId,
      currency: reportingCurrency,
      currencySource: reportingCurrency ? 'canonical_operating_currency' : null,
      rawTelemetry: {
        impressions,
        clicks,
        conversions,
        spend,
        revenue,
      },
      calculatedKPIs: {
        ctrPercent: Number(ctr.toFixed(2)),
        cpcAmount: Number(cpc.toFixed(2)),
        cpaAmount: Number(cpa.toFixed(2)),
        roasRatio: Number(roas.toFixed(2)),
      },
      observationSampleCount: rows.reduce((acc, r) => acc + r.observation_count, 0),
      isSparseData: impressions < 100 || conversions < 5,
    };
  }

  /**
   * Synthesize grounded AI insights from actual observed metrics.
   * Strictly avoids hallucinating data if sample size is sparse.
   */
  async generateLearningInsights(
    organizationId: string,
    campaignId?: string
  ): Promise<PerformanceInsight[]> {
    const summary = await this.getPerformanceSummary(organizationId, { campaignId });
    const { rawTelemetry, calculatedKPIs, isSparseData, observationSampleCount } = summary;

    if (observationSampleCount === 0) {
      return [
        {
          headline: 'Insufficient Performance Telemetry',
          summary: 'No external campaign performance data has been ingested yet.',
          evidenceConfidence: 'speculative',
          dataPointsUsed: 0,
          facts: ['Total observations recorded: 0'],
          recommendation: 'Connect social accounts or publish scheduled campaigns to begin gathering live performance observations.',
        },
      ];
    }

    if (isSparseData) {
      return [
        {
          headline: 'Early Signal Gathering (Sparse Sample)',
          summary: `Accumulated ${rawTelemetry.impressions} impressions and ${rawTelemetry.conversions} conversions so far. Statistical confidence is currently limited.`,
          evidenceConfidence: 'low',
          dataPointsUsed: observationSampleCount,
          facts: [
            `Observed CTR is ${calculatedKPIs.ctrPercent}% across ${rawTelemetry.clicks} clicks.`,
            `Total spend is $${rawTelemetry.spend.toFixed(2)}.`,
          ],
          recommendation: 'Maintain current campaign flight for an additional 72 hours to reach at least 500 impressions before optimizing messaging.',
        },
      ];
    }

    // High or medium confidence insights grounded in verified facts
    const insights: PerformanceInsight[] = [];

    if (calculatedKPIs.ctrPercent >= 2.5) {
      insights.push({
        headline: 'Strong Creative Engagement Exceeds Benchmark',
        summary: `Click-through rate of ${calculatedKPIs.ctrPercent}% demonstrates superior resonance with the target audience.`,
        evidenceConfidence: rawTelemetry.clicks >= 100 ? 'high' : 'medium',
        dataPointsUsed: observationSampleCount,
        facts: [
          `Achieved ${rawTelemetry.clicks} clicks from ${rawTelemetry.impressions} impressions.`,
          `CPC is currently $${calculatedKPIs.cpcAmount.toFixed(2)}.`,
        ],
        recommendation: 'Scale budget on winning creative variants while keeping messaging angles consistent.',
      });
    }

    if (calculatedKPIs.roasRatio >= 2.0) {
      insights.push({
        headline: 'Profitable Return On Ad Spend Confirmed',
        summary: `Current ROAS of ${calculatedKPIs.roasRatio}x indicates viable direct customer acquisition.`,
        evidenceConfidence: rawTelemetry.conversions >= 30 ? 'high' : 'medium',
        dataPointsUsed: observationSampleCount,
        facts: [
          `Generated $${rawTelemetry.revenue.toFixed(2)} in tracked revenue against $${rawTelemetry.spend.toFixed(2)} total spend.`,
          `Cost per acquisition is $${calculatedKPIs.cpaAmount.toFixed(2)}.`,
        ],
        recommendation: 'Consider allocating incremental budget toward similar product catalogue subsets.',
      });
    } else if (rawTelemetry.spend > 50 && calculatedKPIs.roasRatio < 1.0) {
      insights.push({
        headline: 'Acquisition Funnel Margin Compression',
        summary: `ROAS of ${calculatedKPIs.roasRatio}x indicates customer acquisition cost ($${calculatedKPIs.cpaAmount.toFixed(2)}) is currently outpacing revenue.`,
        evidenceConfidence: 'medium',
        dataPointsUsed: observationSampleCount,
        facts: [
          `Spend: $${rawTelemetry.spend.toFixed(2)}, Revenue: $${rawTelemetry.revenue.toFixed(2)}.`,
          `Conversions: ${rawTelemetry.conversions}.`,
        ],
        recommendation: 'Apply Brandzy Uplift recommendations to landing page before raising advertising spend further.',
      });
    }

    return insights;
  }

  /**
   * Insight persistence: records generated insights as namespaced historical
   * observations in merchant memory so they survive across sessions, keep
   * history via supersede, and are never regenerated as duplicates within the
   * same evidence state. Idempotent: re-running with unchanged evidence
   * refreshes in place instead of writing a duplicate row.
   *
   * Speculative (zero-data) notices are not persisted — there is nothing to
   * remember yet. AI interpretations stay labelled: the stored source is
   * `insight_engine` and confidence mirrors the evidence grade.
   */
  async persistLearningInsights(
    organizationId: string,
    insights: PerformanceInsight[],
    actorUserId?: string
  ): Promise<{ persisted: number; skipped: number }> {
    let persisted = 0;
    let skipped = 0;
    for (const insight of insights) {
      if (insight.evidenceConfidence === 'speculative' || insight.dataPointsUsed === 0) {
        skipped += 1;
        continue;
      }
      const slug = insight.headline
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
      const confidence =
        insight.evidenceConfidence === 'high' ? 0.9 : insight.evidenceConfidence === 'medium' ? 0.75 : 0.6;
      merchantMemoryService.remember({
        organizationId,
        kind: 'historical_observation',
        key: `insight:${slug}`,
        statement: [
          `Insight: ${insight.headline}`,
          insight.summary,
          `Evidence (${insight.dataPointsUsed} data point${insight.dataPointsUsed === 1 ? '' : 's'}, confidence ${insight.evidenceConfidence}):`,
          ...insight.facts.map((f) => `- ${f}`),
          `Recommendation: ${insight.recommendation}`,
          'Interpretations above are labelled explanations, not verified facts; re-measure before acting.',
        ].join('\n'),
        source: 'insight_engine',
        evidenceRefIds: [],
        confidence,
        createdBy: actorUserId || 'insight_engine',
      });
      persisted += 1;
    }
    return { persisted, skipped };
  }
}

export const analyticsService = new AnalyticsService();
