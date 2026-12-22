/**
 * Provisional per-token rates for cost telemetry. These are planning inputs for
 * internal simulation, not vendor invoices. Actual provider contracts govern
 * billing; this table only lets Brandzy estimate consumption until real invoices
 * are reconciled. Never exposed to customers.
 */
export interface ModelRate {
  inputPer1kUsd: number;
  outputPer1kUsd: number;
}

const DEFAULT_RATE: ModelRate = { inputPer1kUsd: 0.002, outputPer1kUsd: 0.006 };

const RATES: Record<string, ModelRate> = {
  'gemini-2.0-flash': { inputPer1kUsd: 0.0007, outputPer1kUsd: 0.0028 },
  'gemini-1.5-flash': { inputPer1kUsd: 0.0005, outputPer1kUsd: 0.0015 },
  'gemini-1.5-pro': { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  'nemotron': { inputPer1kUsd: 0.002, outputPer1kUsd: 0.006 },
  'mock': { inputPer1kUsd: 0, outputPer1kUsd: 0 },
};

export function rateForModel(model?: string | null): ModelRate {
  if (!model) return DEFAULT_RATE;
  const key = model.toLowerCase();
  for (const [name, rate] of Object.entries(RATES)) {
    if (key.includes(name)) return rate;
  }
  return DEFAULT_RATE;
}

export function estimateCostMinorUnits(input: { model?: string | null; inputTokens?: number | null; outputTokens?: number | null; estimatedCostUsd?: number | null }): number {
  if (typeof input.estimatedCostUsd === 'number' && input.estimatedCostUsd >= 0) {
    return Math.round(input.estimatedCostUsd * 100);
  }
  const rate = rateForModel(input.model);
  const inTok = Math.max(0, Math.floor(input.inputTokens ?? 0));
  const outTok = Math.max(0, Math.floor(input.outputTokens ?? 0));
  const usd = (inTok / 1000) * rate.inputPer1kUsd + (outTok / 1000) * rate.outputPer1kUsd;
  return Math.round(usd * 100);
}
