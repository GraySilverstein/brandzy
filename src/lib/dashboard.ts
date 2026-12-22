import { apiClient } from './api';

export interface DashboardAnomaly {
  id: string;
  category: string;
  title: string;
  description: string;
  priorityScore: number;
  confidence: number;
  urgency: number;
  observations: string[];
  entities: Array<{ type: string; name?: string }>;
  updatedAt: string;
}

export interface DashboardSummary {
  success: boolean;
  organizationId: string;
  period: { startDate: string | null; endDate: string | null; campaignId: string | null };
  currency: string | null;
  currencySource: string | null;
  intelligence?: { anomalies: DashboardAnomaly[] };
  marketing: { revenue: number; spend: number; roas: number | null; roasAvailable: boolean; conversions: number; clicks: number; impressions: number; ctr: number | null; cpa: number | null; cpaAvailable: boolean; aov: number | null; aovAvailable: boolean; margin: null; marginAvailable: boolean; marginReason: string };
  campaigns: { total: number; active: number; scheduled: number; inReview: number; drafts: number; pendingApprovals: number };
  approvals: { pending: Array<{ assetId: string; campaignId: string | null; campaignName: string; title: string; channel: string; version: number; updatedAt: string }> };
  store: { state: string; detail: string; storeDomain: string | null };
  dataStates: { hasAnalytics: boolean; isSparse: boolean; observationCount: number };
}

export interface RevenueSeries { success: boolean; points: Array<{ date: string; revenue: number }>; total: number; hasData: boolean; emptyReason: string | null; granularity: string; prevAvailable: boolean; prevPoints: Array<{ date: string; revenue: number }> | null; prevTotal: number | null }

export async function fetchDashboardSummary(params?: { startDate?: string; endDate?: string; campaignId?: string }): Promise<DashboardSummary> {
  const q = new URLSearchParams();
  if (params?.startDate) q.set('startDate', params.startDate);
  if (params?.endDate) q.set('endDate', params.endDate);
  if (params?.campaignId) q.set('campaignId', params.campaignId);
  const suffix = q.toString() ? `?${q.toString()}` : '';
  return apiClient<DashboardSummary>(`/api/dashboard/summary${suffix}`);
}

export async function fetchRevenueSeries(params?: { startDate?: string; endDate?: string; granularity?: 'day' | 'week' | 'month' }): Promise<RevenueSeries> {
  const q = new URLSearchParams();
  if (params?.startDate) q.set('startDate', params.startDate);
  if (params?.endDate) q.set('endDate', params.endDate);
  if (params?.granularity) q.set('granularity', params.granularity);
  const suffix = q.toString() ? `?${q.toString()}` : '';
  return apiClient<RevenueSeries>(`/api/dashboard/revenue-series${suffix}`);
}

export function formatDashboardMoney(amount: number | null, currency: string | null): string {
  if (amount == null || !currency) return 'Unavailable';
  try { return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency }).format(amount); }
  catch { return `${currency} ${amount.toFixed(2)}`; }
}