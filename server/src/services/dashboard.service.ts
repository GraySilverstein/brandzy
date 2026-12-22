import { getDatabase } from '../db/connection.js';
import { businessAnomalyService, type ActiveAnomaly } from './business-anomaly.service.js';
import { analyticsService } from './analytics.service.js';
import { campaignService } from './campaign.service.js';
import { shopifyService } from './shopify.service.js';
import { crossInsightService } from '../intelligence/insight.service.js';
import { situationReasoningService } from '../intelligence/reasoning/situation.service.js';
import { merchantMemoryService } from '../memory/merchant-memory.service.js';

/** Central dashboard aggregation (read-only). Reuses analytics/campaign/Shopify. */
export interface DashboardPeriod { startDate?: string; endDate?: string; campaignId?: string }

export class DashboardService {
  public static async getSummary(organizationId: string, period: DashboardPeriod = {}) {
    const perf = await analyticsService.getPerformanceSummary(organizationId, period);
    const campaigns = await campaignService.listCampaigns(organizationId);
    const store = shopifyService.getConnectionState(organizationId);
    const db = getDatabase();
    const pendingAssets = db.prepare(`SELECT ca.id as assetId, ca.campaign_id as campaignId, c.name as campaignName, ca.title, ca.channel, ca.current_version as version, ca.is_approved as isApproved, ca.updated_at as updatedAt FROM creative_assets ca LEFT JOIN campaigns c ON c.id = ca.campaign_id AND c.organization_id = ca.organization_id WHERE ca.organization_id = ? AND ca.is_approved = 0 ORDER BY ca.updated_at DESC LIMIT 10`).all(organizationId) as any[];
    const total = campaigns.length;
    const byStatus = (s: string) => campaigns.filter((c: any) => (c.lifecycleStatus || c.lifecycle_status) === s).length;
    const active = byStatus('scheduled') + byStatus('publishing') + byStatus('published');
    const spend = perf.rawTelemetry.spend;
    const revenue = perf.rawTelemetry.revenue;
    const conversions = perf.rawTelemetry.conversions;
    const roasAvailable = spend > 0 && revenue > 0;
    const cpaAvailable = spend > 0 && conversions > 0;
    const aovAvailable = conversions > 0 && revenue > 0;
    // Business Brain intelligence for the dashboard: active cross-functional
    // insights plus decisions still awaiting a measured outcome. Everything
    // derives from existing tenant-scoped stores; an empty workspace yields
    // empty arrays, never demo content. Insight generation itself stays an
    // explicit action (analytics/insights, intelligence runs), so reads here
    // never invent findings.
    let insights: Array<{ key: string; title: string; statement: string; confidence: number; updatedAt: string }> = [];
    let pendingDecisions: Array<{ id: string; key: string; statement: string; updatedAt: string }> = [];
    // Reasoning output is read back from memory, never generated on a page
    // load: opening the dashboard cannot start a model call or invent a finding.
    let situations: Array<{ key: string; statement: string; confidence: number; updatedAt: string }> = [];
    try {
      insights = crossInsightService.listActive(organizationId, 5);
    } catch {
      insights = [];
    }
    try {
      situations = situationReasoningService.listSituations(organizationId, 3);
    } catch {
      situations = [];
    }
    try {
      pendingDecisions = merchantMemoryService.pendingDecisionFollowUps(organizationId).map((m) => ({
        id: m.id, key: m.key, statement: m.statement, updatedAt: m.updatedAt,
      }));
    } catch {
      pendingDecisions = [];
    }
    // Deterministic business anomalies (Stage 4.2/4.3): rule-detected price,
    // stockout, and stale-inventory findings persisted as opportunities by
    // BusinessAnomalyService after each store sync/webhook. Single definition
    // of the anomaly marker lives in the anomaly service; reads here never
    // invent findings — an unscanned workspace yields an empty array.
    let anomalies: ActiveAnomaly[] = [];
    try {
      anomalies = businessAnomalyService.listActiveAnomalies(organizationId, 5);
    } catch {
      anomalies = [];
    }
    return {
      organizationId,
      period: { startDate: period.startDate || null, endDate: period.endDate || null, campaignId: period.campaignId || null },
      currency: perf.currency,
      intelligence: {
        insights,
        situations,
        pendingDecisions,
        anomalies,
        hasItems: insights.length > 0 || situations.length > 0 || pendingDecisions.length > 0 || anomalies.length > 0,
      },
      currencySource: perf.currencySource,
      marketing: {
        revenue,
        spend,
        roas: roasAvailable ? perf.calculatedKPIs.roasRatio : null,
        roasAvailable,
        conversions,
        clicks: perf.rawTelemetry.clicks,
        impressions: perf.rawTelemetry.impressions,
        ctr: perf.observationSampleCount > 0 ? perf.calculatedKPIs.ctrPercent : null,
        cpa: cpaAvailable ? perf.calculatedKPIs.cpaAmount : null,
        cpaAvailable,
        aov: aovAvailable ? Number((revenue / conversions).toFixed(2)) : null,
        aovAvailable,
        margin: null,
        marginAvailable: false,
        marginReason: 'No reliable product cost data is ingested; margin is unavailable rather than estimated.',
      },
      campaigns: { total, active, scheduled: byStatus('scheduled'), inReview: byStatus('review'), drafts: byStatus('draft'), pendingApprovals: pendingAssets.length },
      approvals: { pending: pendingAssets.map((a) => ({ assetId: a.assetId, campaignId: a.campaignId, campaignName: a.campaignName || 'Campaign', title: a.title, channel: a.channel, version: a.version, updatedAt: a.updatedAt })) },
      store: { state: (store as any).state, detail: (store as any).detail, storeDomain: (store as any).storeDomain || null },
      dataStates: { hasAnalytics: perf.observationSampleCount > 0, isSparse: perf.isSparseData, observationCount: perf.observationSampleCount },
      calculations: { revenueSource: 'analytics_observations metric=revenue (attributed marketing telemetry)', spendSource: 'analytics_observations metric=spend', roasFormula: 'revenue / spend (only when both > 0)', cpaFormula: 'spend / conversions', aovFormula: 'revenue / conversions', note: 'Attributed marketing revenue only; never total store sales. Unavailable metrics are null, never zero-filled.' },
    };
  }

  public static async getRevenueSeries(organizationId: string, opts: { startDate?: string; endDate?: string; granularity?: 'day' | 'week' | 'month' } = {}) {
    const db = getDatabase();
    const granularity = opts.granularity === 'week' || opts.granularity === 'month' ? opts.granularity : 'day';
    // Genuine bucketing at the SQL layer: day, week starting Monday, or calendar month.
    // No synthetic points: empty buckets are absent, never zero-filled.
    const bucketExpr = granularity === 'month'
      ? `substr(time_window_start, 1, 7)`
      : granularity === 'week'
        ? `date(time_window_start, 'weekday 0', '-6 days')`
        : `date(time_window_start)`;
    const hasWindow = Boolean(opts.startDate && opts.endDate);
    const runBuckets = (start?: string, end?: string) => {
      let query = `SELECT ${bucketExpr} as b, SUM(value) as v FROM analytics_observations WHERE organization_id = ? AND metric_name = 'revenue'`;
      const params: any[] = [organizationId];
      if (start && end) { query += ` AND time_window_start >= ? AND time_window_end <= ?`; params.push(start, end); }
      query += ` GROUP BY b ORDER BY b ASC LIMIT 365`;
      return db.prepare(query).all(...params) as { b: string; v: number }[];
    };
    const rows = runBuckets(hasWindow ? opts.startDate : undefined, hasWindow ? opts.endDate : undefined);
    // Previous-period comparison: equal-length window immediately before startDate.
    // Exclusive date bound: a boundary-day row belongs to the current window only,
    // so the two periods never double-count. Only set when the previous window
    // has real rows — otherwise prevAvailable stays false and nothing is shown.
    let prevPoints: Array<{ date: string; revenue: number }> | null = null;
    let prevAvailable = false;
    let prevTotal: number | null = null;
    if (hasWindow) {
      const startMs = Date.parse(opts.startDate as string);
      const endMs = Date.parse(opts.endDate as string);
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        const prevStart = new Date(startMs - (endMs - startMs)).toISOString();
        const prevRows = db.prepare(
          `SELECT ${bucketExpr} as b, SUM(value) as v FROM analytics_observations WHERE organization_id = ? AND metric_name = 'revenue' AND date(time_window_start) >= date(?) AND date(time_window_start) < date(?) GROUP BY b ORDER BY b ASC LIMIT 365`
        ).all(organizationId, prevStart, opts.startDate as string) as { b: string; v: number }[];
        if (prevRows.length > 0) {
          prevAvailable = true;
          prevPoints = prevRows.map((r) => ({ date: r.b, revenue: r.v }));
          prevTotal = prevRows.reduce((a, r) => a + r.v, 0);
        }
      }
    }
    const total = rows.reduce((a, r) => a + r.v, 0);
    return { organizationId, granularity, points: rows.map((r) => ({ date: r.b, revenue: r.v })), total, hasData: rows.length > 0, emptyReason: rows.length === 0 ? 'No revenue observations ingested for this period. Connect telemetry or publish campaigns; nothing is fabricated.' : null, prevAvailable, prevPoints, prevTotal };
  }
}

export const dashboardService = DashboardService;
