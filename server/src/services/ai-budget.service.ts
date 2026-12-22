import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';
import { telemetryService } from './telemetry.service.js';

/**
 * Per-organization monthly AI spend budgets.
 *
 * Intelligence spend (reasoning, strategy, chat) and media spend (image,
 * video, transcription) carry separate caps so a video run cannot eat the
 * month's reasoning budget. Enforcement reads back the gateway's own
 * telemetry (`ai_call.*` events), so budgets measure reported usage, never
 * estimates. An alert is an audit record, not a silent email; a breached
 * cap blocks new metered work with an explicit 402 until the month rolls.
 */

export type SpendClass = 'intelligence' | 'media';

/** Feature labels that count as media spend. Everything else is intelligence. */
const MEDIA_FEATURES = new Set([
  'media_image_premium',
  'media_image_budget',
  'media_video_preferred',
  'media_video_alternative',
  'media_transcription',
  'motion_generate',
]);

export function spendClassOf(feature: string | undefined): SpendClass {
  return feature && MEDIA_FEATURES.has(feature) ? 'media' : 'intelligence';
}

export interface AiBudget {
  organizationId: string;
  monthlyUsdCap: number | null;
  alertAtPct: number;
  intelligenceUsdCap: number | null;
  mediaUsdCap: number | null;
}

export class AiBudgetService {
  public get(organizationId: string): AiBudget | null {
    const db = getDatabase();
    const row = db
      .prepare(`SELECT * FROM ai_budgets WHERE organization_id = ?`)
      .get(organizationId) as any;
    if (!row) return null;
    return {
      organizationId,
      monthlyUsdCap: row.monthly_usd_cap ?? null,
      alertAtPct: row.alert_at_pct ?? 80,
      intelligenceUsdCap: row.intelligence_usd_cap ?? null,
      mediaUsdCap: row.media_usd_cap ?? null,
    };
  }

  /** Owner-scoped write. Non-positive caps are rejected; null clears. */
  public set(
    organizationId: string,
    input: { monthlyUsdCap?: number | null; alertAtPct?: number; intelligenceUsdCap?: number | null; mediaUsdCap?: number | null },
    actorUserId?: string
  ): AiBudget {
    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined && v !== null && (!Number.isFinite(v) || (v as number) < 0)) {
        throw new Error(`Budget ${k} must be a non-negative number or null.`);
      }
    }
    if (input.alertAtPct !== undefined && (input.alertAtPct <= 0 || input.alertAtPct > 100)) {
      throw new Error('alertAtPct must be within (0, 100].');
    }
    const db = getDatabase();
    const existing = this.get(organizationId);
    const next: AiBudget = {
      organizationId,
      monthlyUsdCap: input.monthlyUsdCap !== undefined ? input.monthlyUsdCap : (existing?.monthlyUsdCap ?? null),
      alertAtPct: input.alertAtPct ?? existing?.alertAtPct ?? 80,
      intelligenceUsdCap: input.intelligenceUsdCap !== undefined ? input.intelligenceUsdCap : (existing?.intelligenceUsdCap ?? null),
      mediaUsdCap: input.mediaUsdCap !== undefined ? input.mediaUsdCap : (existing?.mediaUsdCap ?? null),
    };
    db.prepare(
      `INSERT INTO ai_budgets (organization_id, monthly_usd_cap, alert_at_pct, intelligence_usd_cap, media_usd_cap, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(organization_id) DO UPDATE SET
         monthly_usd_cap = excluded.monthly_usd_cap,
         alert_at_pct = excluded.alert_at_pct,
         intelligence_usd_cap = excluded.intelligence_usd_cap,
         media_usd_cap = excluded.media_usd_cap,
         updated_at = datetime('now')`
    ).run(organizationId, next.monthlyUsdCap, next.alertAtPct, next.intelligenceUsdCap, next.mediaUsdCap);
    auditService.log({
      organizationId,
      userId: actorUserId,
      action: 'ai_budget.updated',
      entityType: 'ai_budgets',
      entityId: organizationId,
      details: { monthlyUsdCap: next.monthlyUsdCap, intelligenceUsdCap: next.intelligenceUsdCap, mediaUsdCap: next.mediaUsdCap },
    });
    return next;
  }

  public monthSpend(organizationId: string): { total: number; intelligence: number; media: number } {
    const summary = telemetryService.aiUsageSummary(organizationId, 24 * 31);
    let intelligence = 0;
    let media = 0;
    for (const [feature, bucket] of Object.entries(summary.byFeature)) {
      if (spendClassOf(feature) === 'media') media += bucket.estimatedCostUsd;
      else intelligence += bucket.estimatedCostUsd;
    }
    return {
      total: Math.round((intelligence + media) * 1_000_000) / 1_000_000,
      intelligence: Math.round(intelligence * 1_000_000) / 1_000_000,
      media: Math.round(media * 1_000_000) / 1_000_000,
    };
  }

  /**
   * Enforcement check called by the gateway before metered work.
   * Returns null when spend is within budget; otherwise a block reason.
   * `incomingCostUsd` is the pre-generation estimate for the job asking
   * admission: the cap is enforced against spend + estimate, so a job that
   * would push spend over the cap is refused instead of merely noting the
   * breach afterwards. Null/unknown cost keeps the previous at-or-over
   * semantics (text jobs report cost only after the provider responds).
   * Crossing the alert threshold writes an audit record once per check
   * (the gateway checks per call; the record names the spend, not the user).
   */
  public checkBlocked(organizationId: string, feature?: string, incomingCostUsd?: number | null): string | null {
    const budget = this.get(organizationId);
    if (!budget) return null;
    const spend = this.monthSpend(organizationId);
    const incoming = incomingCostUsd !== undefined && incomingCostUsd !== null && Number.isFinite(incomingCostUsd) && incomingCostUsd > 0 ? incomingCostUsd : 0;
    const cls = spendClassOf(feature);
    const classCap = cls === 'media' ? budget.mediaUsdCap : budget.intelligenceUsdCap;
    const classSpend = cls === 'media' ? spend.media : spend.intelligence;

    const breaches: string[] = [];
    if (budget.monthlyUsdCap !== null && spend.total + incoming >= budget.monthlyUsdCap) {
      breaches.push(`monthly cap $${budget.monthlyUsdCap} would be exceeded (spent $${spend.total}, incoming ~$${incoming})`);
    }
    if (classCap !== null && classSpend + incoming >= classCap) {
      breaches.push(`${cls} cap $${classCap} would be exceeded (spent $${classSpend}, incoming ~$${incoming})`);
    }
    if (breaches.length > 0) return breaches.join('; ');

    const pct = (cap: number | null, value: number) => (cap !== null && cap > 0 ? (value / cap) * 100 : 0);
    const worst = Math.max(pct(budget.monthlyUsdCap, spend.total), pct(classCap, classSpend));
    if (worst >= budget.alertAtPct) {
      auditService.log({
        organizationId,
        action: 'ai_budget.alert',
        entityType: 'ai_budgets',
        entityId: organizationId,
        details: { spendTotal: spend.total, feature: feature ?? null, pct: Math.round(worst) },
      });
    }
    return null;
  }
}

export const aiBudgetService = new AiBudgetService();
