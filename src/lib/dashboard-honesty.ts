/**
 * Dashboard honesty helpers — single source of truth for zero-vs-unknown.
 *
 * Verified zero (API succeeded, count is 0) renders as `0`.
 * Unknown (loading / failed / never fetched) renders as `—`, never `0`.
 * An em dash is never a substitute for a verified zero, and zero is never
 * used as a substitute for unknown.
 */

export interface BusinessDataSignals {
  confirmedFacts: number;
  strategies: number;
  campaigns: number;
  assets: number;
  calendarEvents: number;
  opportunities: number;
  telemetryObservations: number;
  insights: number;
  connectedWithSync: number;
}

export interface IntegrationLike {
  status?: string;
  lastSyncAt?: string | null;
  accounts?: Array<{ lastSyncAt?: string | null; status?: string }>;
  isConfigured?: boolean;
}

/** A connected account alone is not data. Sync evidence is required. */
export function countConnectedWithSync(integrations: IntegrationLike[] | null | undefined): number {
  if (!Array.isArray(integrations)) return 0;
  let n = 0;
  for (const item of integrations) {
    if (!item) continue;
    const accounts = Array.isArray(item.accounts) ? item.accounts : [];
    if (accounts.length > 0) {
      if (accounts.some((a) => Boolean(a?.lastSyncAt))) n += 1;
      continue;
    }
    // Legacy /api/integrations/status shape: { status, lastSyncAt, isConfigured }
    if (item.status === 'connected' && Boolean(item.lastSyncAt)) n += 1;
  }
  return n;
}

/**
 * True only when tenant-owned VERIFIED records exist.
 * Explicitly excludes: profile shells, unverified AI assumptions,
 * connected-without-sync accounts, and the local sample baseline.
 */
export function hasVerifiedBusinessData(signals: BusinessDataSignals): boolean {
  return (
    signals.confirmedFacts > 0 ||
    signals.strategies > 0 ||
    signals.campaigns > 0 ||
    signals.assets > 0 ||
    signals.calendarEvents > 0 ||
    signals.opportunities > 0 ||
    signals.telemetryObservations > 0 ||
    signals.insights > 0 ||
    signals.connectedWithSync > 0
  );
}

export type MetricState = 'loading' | 'unknown' | 'verified';

export function classifyCount(args: {
  loaded: boolean;
  failed: boolean;
  isLoading: boolean;
  value: number | null | undefined;
}): { state: MetricState; display: string } {
  if (args.isLoading && !args.loaded) return { state: 'loading', display: '…' };
  if (args.failed || !args.loaded) return { state: 'unknown', display: '—' };
  return { state: 'verified', display: String(args.value ?? 0) };
}
