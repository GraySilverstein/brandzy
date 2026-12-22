import { getDatabase } from '../db/connection.js';
import { listRegionalPlans } from '../pricing/regional-pricebook.service.js';
import type { Region } from '../pricing/regional-catalog.js';

export interface EntitlementCheck {
  allowed: boolean;
  limit: number | null;
  used: number | null;
  upgradePath: string | null;
  reason?: string;
}

/**
 * Backend enforcement for regional plan allowances. Frontend checks are never
 * trusted; every metered operation must call checkUsage. Concurrent callers are
 * bounded by SQLite transactions at the write site; this read helper reports
 * the current position honestly.
 */
export function entitlementForOrganization(organizationId: string): { region: Region; planKey: string; entitlements: Record<string, any>; seatLimit: number | null } | null {
  const db = getDatabase();
  const sub = db.prepare(`SELECT plan_id, currency FROM subscriptions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`).get(organizationId) as any;
  if (!sub) return null;
  const region: Region = sub.currency === 'USD' ? 'INTL' : 'IN';
  // Map legacy plan ids onto the regional book where possible.
  const planKeyMap: Record<string, string> = { starter: 'marketing_starter', premium: 'business_growth', enterprise: 'enterprise', studio: 'talos_intelligence' };
  const planKey = planKeyMap[String(sub.plan_id)] ?? String(sub.plan_id);
  const plans = listRegionalPlans(region);
  const row = plans.find((p) => p.plan_key === planKey) ?? plans.find((p) => p.plan_key === 'business_growth');
  if (!row) return null;
  let entitlements: Record<string, any> = {};
  try {
    entitlements = JSON.parse(row.entitlements_json || '{}');
  } catch {
    entitlements = {};
  }
  return { region, planKey: row.plan_key, entitlements, seatLimit: row.seat_limit };
}

export function checkUsage(organizationId: string, meter: string, used: number): EntitlementCheck {
  const ent = entitlementForOrganization(organizationId);
  if (!ent) {
    return { allowed: false, limit: null, used, upgradePath: 'marketing_starter', reason: 'No subscription found for this organization.' };
  }
  const limitRaw = ent.entitlements[meter];
  if (limitRaw == null || typeof limitRaw === 'boolean') {
    if (limitRaw === false) return { allowed: false, limit: 0, used, upgradePath: ent.planKey, reason: `${meter} is not included in ${ent.planKey}.` };
    return { allowed: true, limit: null, used, upgradePath: null };
  }
  const limit = Number(limitRaw);
  if (used < limit) return { allowed: true, limit, used, upgradePath: null };
  return { allowed: false, limit, used, upgradePath: ent.planKey, reason: `${meter} allowance of ${limit} exhausted on ${ent.planKey}.` };
}
