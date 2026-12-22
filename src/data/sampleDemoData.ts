/**
 * Minimal neutral typed fallback for the missing upstream `src/data/sampleDemoData`
 * module (which was accidentally excluded in Talos by an unanchored `data/` rule
 * in `.gitignore` and is absent from `GraySilverstein/talos` history).
 *
 * Intentionally contains NO fabricated business, revenue, or customer metrics.
 */

export interface SampleFact {
  id: string;
  type: 'confirmed_fact' | 'working_assumption';
  category: string;
  statement: string;
  confidence: number;
}

export interface SampleProduct {
  id: string;
  title: string;
  price: number;
  inventory: number;
}

export interface SampleBusinessProfile {
  id?: string;
  name: string;
  business_name?: string;
  industry: string;
  positioning: string;
  targetAudience: string;
  target_audience?: string;
  brandVoice: string;
  brand_voice?: string;
  monthlyBudget: string;
  budget_constraints?: string;
  facts: SampleFact[];
  products: SampleProduct[];
}

export interface SampleChannelRecommendation {
  channel: string;
  cadence: string;
  focus: string;
}

export interface SampleSuccessMetric {
  metric: string;
  target: string;
  rationale: string;
}

export interface SampleMessagingPillar {
  title: string;
  description: string;
  sampleAngle: string;
}

export interface SampleStrategy {
  profileVersion: number;
  title: string;
  status?: string;
  targetAudiences?: string[];
  objectives: string[];
  messagingPillars: SampleMessagingPillar[];
  channelRecommendations: SampleChannelRecommendation[];
  successMetrics: SampleSuccessMetric[];
}

export interface SampleCampaign {
  id: string;
  name: string;
  objective: string;
  status: 'draft' | 'review' | 'approved' | 'rejected' | 'scheduled' | 'published';
  channels: string[];
  budget: string;
  dateRange: string;
  assetCount: number;
  featuredProduct?: string;
  description?: string;
  sourceRecommendationId?: string | null;
}

export interface SampleAsset {
  id: string;
  campaignId: string;
  campaignName: string;
  title: string;
  channel: string;
  assetType: string;
  version: number;
  isApproved: boolean;
  approvedVersion?: number;
  approvedAt?: string;
  content: string;
  headline?: string;
  hashtags?: string[];
  callToAction: string;
  notes?: string;
}

export interface SampleCalendarEvent {
  id: string;
  title: string;
  channel: string;
  date: string;
  time: string;
  status: 'draft' | 'scheduled' | 'published';
  assetId?: string;
  campaignName?: string;
}

export interface SamplePerformanceInsight {
  confidence: 'high' | 'medium' | 'low';
  headline: string;
  observation: string;
  recommendation: string;
}

export interface SamplePerformance {
  period: string;
  telemetry: {
    impressions: number;
    clicks: number;
    conversions: number;
    spend: number;
    revenue: number;
  };
  calculatedKPIs: {
    ctr: string;
    cpc: string;
    cpa: string;
    roas: string;
  };
  insights: SamplePerformanceInsight[];
}

export const SAMPLE_PROFILE: SampleBusinessProfile = {
  name: '',
  industry: '',
  positioning: '',
  targetAudience: '',
  brandVoice: '',
  monthlyBudget: '',
  facts: [],
  products: [],
};

export const SAMPLE_STRATEGY: SampleStrategy = {
  profileVersion: 1,
  title: 'No demo strategy loaded',
  objectives: [],
  messagingPillars: [],
  channelRecommendations: [],
  successMetrics: [],
};

export const SAMPLE_CAMPAIGNS: SampleCampaign[] = [];
export const SAMPLE_ASSETS: SampleAsset[] = [];
export const SAMPLE_CALENDAR_EVENTS: SampleCalendarEvent[] = [];

export const SAMPLE_PERFORMANCE: SamplePerformance = {
  period: 'No sample data available',
  telemetry: {
    impressions: 0,
    clicks: 0,
    conversions: 0,
    spend: 0,
    revenue: 0,
  },
  calculatedKPIs: {
    ctr: '0%',
    cpc: '$0.00',
    cpa: '$0.00',
    roas: '0.00x',
  },
  insights: [],
};
