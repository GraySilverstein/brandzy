import crypto from 'node:crypto';
import { getDatabase } from '../db/connection.js';

export interface CostEvent {
  organizationId?: string | null;
  feature: string;
  provider?: string | null;
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  costMinorUnits?: number;
  currency?: string;
  requestId?: string | null;
  subscriptionId?: string | null;
}

/** Records actual measured consumption. Never logs prompts, content or secrets. */
export function recordCost(event: CostEvent): string {
  const db = getDatabase();
  const id = `cost_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO cost_telemetry (id, organization_id, feature, provider, model, input_tokens, output_tokens, cached_tokens, cost_minor_units, currency, request_id, subscription_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    event.organizationId ?? null,
    String(event.feature).slice(0, 120),
    event.provider?.slice(0, 120) ?? null,
    event.model?.slice(0, 120) ?? null,
    Math.max(0, Math.floor(event.inputTokens ?? 0)),
    Math.max(0, Math.floor(event.outputTokens ?? 0)),
    Math.max(0, Math.floor(event.cachedTokens ?? 0)),
    Math.max(0, Math.floor(event.costMinorUnits ?? 0)),
    (event.currency ?? 'USD').slice(0, 8),
    event.requestId?.slice(0, 120) ?? null,
    event.subscriptionId?.slice(0, 120) ?? null
  );
  return id;
}

export function summarizeCosts(region: 'IN' | 'INTL' | 'ALL' = 'ALL', sinceDays = 30): any {
  const db = getDatabase();
  const currency = region === 'IN' ? 'INR' : region === 'INTL' ? 'USD' : null;
  const rows = (
    currency
      ? db.prepare(`SELECT feature, provider, model, SUM(input_tokens) AS inTok, SUM(output_tokens) AS outTok, SUM(cost_minor_units) AS cost, COUNT(*) AS n FROM cost_telemetry WHERE currency = ? AND created_at > datetime('now', ?) GROUP BY feature, provider, model`).all(currency, `-${sinceDays} days`)
      : db.prepare(`SELECT feature, provider, model, currency, SUM(input_tokens) AS inTok, SUM(output_tokens) AS outTok, SUM(cost_minor_units) AS cost, COUNT(*) AS n FROM cost_telemetry WHERE created_at > datetime('now', ?) GROUP BY feature, provider, model, currency`).all(`-${sinceDays} days`)
  ) as any[];
  return { region, sinceDays, rows };
}
