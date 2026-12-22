import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';
import { ALL_REGIONAL_PLANS, COST_BUDGETS, type Region } from './regional-catalog.js';

export function seedRegionalPriceBooks(): { plans: number; budgets: number } {
  const db = getDatabase();
  let plans = 0;
  let budgets = 0;
  for (const p of ALL_REGIONAL_PLANS) {
    const existing = db
      .prepare(`SELECT id FROM regional_price_books WHERE region = ? AND plan_key = ? AND version = 1`)
      .get(p.region, p.planKey) as any;
    if (existing) continue;
    db.prepare(
      `INSERT INTO regional_price_books (id, region, plan_key, display_name, product_category, currency, monthly_minor_units, annual_minor_units, billing_provider, entitlements_json, seat_limit, version, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`
    ).run(
      `rpb_${crypto.randomUUID()}`,
      p.region,
      p.planKey,
      p.displayName,
      p.productCategory,
      p.currency,
      p.monthlyMinorUnits,
      p.annualMinorUnits,
      p.billingProvider,
      JSON.stringify(p.entitlements),
      p.seatLimit
    );
    plans++;
  }
  for (const b of COST_BUDGETS) {
    const existing = db
      .prepare(`SELECT id FROM plan_cost_budgets WHERE region = ? AND plan_key = ? AND version = 1`)
      .get(b.region, b.planKey) as any;
    if (existing) continue;
    db.prepare(
      `INSERT INTO plan_cost_budgets (id, region, plan_key, currency, ai_budget_minor_units, servicing_budget_minor_units, version, active)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1)`
    ).run(`pcb_${crypto.randomUUID()}`, b.region, b.planKey, b.currency, b.aiBudget, b.servicingBudget);
    budgets++;
  }
  return { plans, budgets };
}

export function listRegionalPlans(region: Region): any[] {
  seedRegionalPriceBooks();
  const db = getDatabase();
  return db
    .prepare(`SELECT * FROM regional_price_books WHERE region = ? AND active = 1 ORDER BY monthly_minor_units ASC`)
    .all(region) as any[];
}

export interface RegionalRequirements {
  campaignsPerMonth: number | null;
  connectedChannels: number | null;
  aiActionsPerMonth: number | null;
  features: string[];
  integrations: string[];
  seats: number | null;
  brands: number | null;
}

/**
 * Deterministic least-cost selection from the regional book. Never converts
 * INR to USD: the region selects its own book. Enterprise (null price) is only
 * recommended when no standard plan covers the requirements.
 */
export function recommendRegionalPlan(
  region: Region,
  requirements: RegionalRequirements
): { kind: string; planKey: string | null; reasons: string[]; cheaperAlternatives: Array<{ planKey: string; gap: string }>; unmet: string[]; fitScore: number; fitBreakdown: Record<string, number> } {
  const plans = listRegionalPlans(region).filter((p) => p.monthly_minor_units != null);
  const cheaperAlternatives: Array<{ planKey: string; gap: string }> = [];
  const unmet: string[] = [];

  const ent = (row: any) => {
    try {
      return JSON.parse(row.entitlements_json || '{}');
    } catch {
      return {};
    }
  };

  const fits = (row: any): { ok: boolean; gaps: string[]; score: number; breakdown: Record<string, number> } => {
    const e = ent(row);
    const gaps: string[] = [];
    let score = 0;
    let total = 0;
    const breakdown: Record<string, number> = {};
    const check = (name: string, need: number | null, have: number | null) => {
      total++;
      if (need == null) {
        score++;
        breakdown[name] = 1;
        return;
      }
      if ((have ?? 0) >= need) {
        score++;
        breakdown[name] = 1;
      } else {
        breakdown[name] = 0;
        gaps.push(`${name}: needs ${need}, ${row.plan_key} allows ${have ?? 0}`);
      }
    };
    check('campaigns', requirements.campaignsPerMonth, Number(e.campaigns ?? e.content_generations ?? 0) > 100 ? Number(e.campaigns ?? 0) : Number(e.campaigns ?? 0));
    check('channels', requirements.connectedChannels, Number(e.social_connections ?? 0));
    check('ai_actions', requirements.aiActionsPerMonth, Number(e.ai_calls ?? 0));
    check('seats', requirements.seats, row.seat_limit ?? Number(e.seats ?? 0));
    check('brands', requirements.brands, Number(e.workspaces ?? 1));
    // Feature coverage: required feature keys must exist as entitlement keys or known includes.
    const missingFeatures = (requirements.features ?? []).filter((f) => !(f in e) && !String(JSON.stringify(e)).includes(f));
    total++;
    if (missingFeatures.length === 0) {
      score++;
      breakdown['features'] = 1;
    } else {
      breakdown['features'] = 0;
      gaps.push(`features: missing ${missingFeatures.slice(0, 3).join(', ')}`);
    }
    return { ok: gaps.length === 0, gaps, score: total === 0 ? 0 : score / total, breakdown };
  };

  let best: any | null = null;
  let bestScore = 0;
  let bestBreakdown: Record<string, number> = {};
  const reasons: string[] = [];

  for (const row of plans) {
    const r = fits(row);
    if (r.ok) {
      best = row;
      bestScore = r.score;
      bestBreakdown = r.breakdown;
      break;
    }
    cheaperAlternatives.push({ planKey: row.plan_key, gap: r.gaps[0] ?? 'does not cover requirements' });
  }

  if (best) {
    reasons.push(`${best.plan_key} is the least expensive ${region} plan covering campaigns, channels, AI usage, seats and required features.`);
    const capped = cheaperAlternatives.slice(0, 3);
    return { kind: 'standard_plan', planKey: best.plan_key, reasons, cheaperAlternatives: capped, unmet: [], fitScore: bestScore, fitBreakdown: bestBreakdown };
  }

  // No standard plan fits: enterprise custom.
  const last = plans[plans.length - 1];
  if (last) {
    const r = fits(last);
    unmet.push(...r.gaps.slice(0, 6));
  }
  return {
    kind: 'custom_quote',
    planKey: 'enterprise',
    reasons: ['Requirements exceed every standard plan, so a written Enterprise quote is required. No price is invented.'],
    cheaperAlternatives: cheaperAlternatives.slice(0, 3),
    unmet,
    fitScore: 0,
    fitBreakdown: bestBreakdown,
  };
}
