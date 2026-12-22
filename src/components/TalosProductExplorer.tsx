import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../lib/auth-context';
import { apiClient } from '../lib/api';
import { useCurrency, type FxRateView } from '../lib/currency-context';
import { convertForDisplay, formatMoney, type SupportedCurrency } from '../lib/money';
import { track as trackAnalytics } from '../lib/analytics';
import { TalosCampaignComposer } from './TalosCampaignComposer';
import { MarketingComposer } from './MarketingComposer';
import { CampaignAnalytics } from './CampaignAnalytics';
import { TalosConversation } from './TalosConversation';
import {
  SAMPLE_PROFILE,
  SAMPLE_STRATEGY,
  SAMPLE_CAMPAIGNS,
  SAMPLE_ASSETS,
  SAMPLE_CALENDAR_EVENTS,
  SAMPLE_PERFORMANCE,
  SampleBusinessProfile,
  SampleStrategy,
  SampleCampaign,
  SampleAsset,
  SampleCalendarEvent,
} from '../data/sampleDemoData';
import { classifyCount, countConnectedWithSync } from '../lib/dashboard-honesty';
import { daypartGreeting, firstActionableStep, nextStepDestination, type SetupNextStepLike } from '../lib/readiness';
import { fetchRevenueSeries } from '../lib/dashboard';
import { TalosSourcesPanel } from './TalosSourcesPanel';
import { TalosSettings } from './TalosSettings';
import { TalosGovernanceView } from './TalosGovernanceView';
import { TalosGrowthBrief } from './TalosGrowthBrief';
import { workspacePath, type ExplorerView, type WorkspaceDestination } from '../lib/workspace-routes';
import { useWorkspaceRoute } from '../lib/useWorkspaceRoute';
import './TalosProductExplorer.css';

// Illustrative sample figures in the logged-out demo are denominated in USD
// at the source. They are converted (never relabeled) into the global
// display currency; see moneyView for the honest no-rate/unknown fallbacks.
const SAMPLE_SOURCE_CURRENCY = 'USD';

function parseSampleAmount(text: string): number {
  const n = parseFloat(String(text ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Display-aware money with explicit source currency. Converts into the
 * display currency when a rate exists; otherwise shows the original with
 * its true currency (or flags an unrecorded source) instead of guessing.
 */
function moneyView(
  amountMajor: number,
  sourceCurrency: string | null | undefined,
  displayCurrency: SupportedCurrency,
  rates: FxRateView[]
): string {
  const amount = Number.isFinite(amountMajor) ? amountMajor : 0;
  if (!sourceCurrency) {
    return `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (source currency unrecorded)`;
  }
  try {
    const v = convertForDisplay(amount, sourceCurrency, displayCurrency, rates);
    return formatMoney(v.amount, v.currency);
  } catch {
    return `${formatMoney(amount, sourceCurrency)} (conversion unavailable)`;
  }
}

interface TalosProductExplorerProps {
  onOpenModal?: (mode?: 'signup' | 'login') => void;
  onExitToLanding?: () => void;
}

const STORAGE_KEY_PREFIX = 'brandzy_workspace_v1_';

/**
 * Phase 1 product shell: eight merchant-oriented destinations. Every legacy
 * view remains reachable — Intelligence nests Context/Strategy, Workspace
 * (settings) nests Sources/Privacy/Governance — so no functionality is lost
 * in the simplification.
 */
const PRIMARY_DESTINATIONS: Array<{ id: WorkspaceDestination; label: string; view: ExplorerView }> = [
  { id: 'home', label: 'Home', view: 'dashboard' },
  { id: 'intelligence', label: 'Intelligence', view: 'intelligence' },
  { id: 'campaigns', label: 'Campaigns', view: 'campaigns' },
  { id: 'creative', label: 'Creative', view: 'assets' },
  { id: 'results', label: 'Results', view: 'performance' },
  { id: 'approvals', label: 'Approvals', view: 'approvals' },
  { id: 'calendar', label: 'Calendar', view: 'calendar' },
  { id: 'settings', label: 'Workspace', view: 'settings' },
];

const SUB_NAVIGATION: Partial<
  Record<WorkspaceDestination, Array<{ label: string; view: ExplorerView }>>
> = {
  intelligence: [
    { label: 'Intelligence', view: 'intelligence' },
    { label: 'Context', view: 'context' },
    { label: 'Strategy', view: 'strategy' },
  ],
  settings: [
    { label: 'Settings', view: 'settings' },
    { label: 'Sources', view: 'sources' },
    { label: 'Privacy & Data', view: 'privacy' },
    { label: 'Governance', view: 'governance' },
  ],
};

/** Keyboard parity for card-style divs that act as buttons. */
const activateOnKey = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  fn();
};

export const TalosProductExplorer: React.FC<TalosProductExplorerProps> = ({
  onOpenModal,
  onExitToLanding,
}) => {
  const { currentUser, activeOrganization, signOut } = useAuth();
  // URL is the source of truth for the destination (Phase 0 routing): the
  // browser back/forward buttons, refresh, bookmarks and deep links all work.
  // `setActiveView` keeps its name/signature so every existing navigation
  // call site now performs a History-API navigation instead of local state.
  const { route: workspaceRoute, navigate: navigateWorkspace } = useWorkspaceRoute();
  const activeView: ExplorerView = workspaceRoute.view;
  const setActiveView = useCallback(
    (view: ExplorerView) => navigateWorkspace(view),
    [navigateWorkspace]
  );
  // Keep the URL canonical: a fallback-resolved view (unknown sub-path)
  // replaces the address bar entry instead of leaving a stale bookmark.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const canonical = workspacePath(activeView);
    const current =
      window.location.pathname.length > 1 && window.location.pathname.endsWith('/')
        ? window.location.pathname.slice(0, -1)
        : window.location.pathname;
    if (current.toLowerCase() !== canonical) {
      window.history.replaceState({}, '', `${canonical}${window.location.search}`);
    }
    // Sync once per route change; navigate() already updates local state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceRoute.path]);

  // The Business Brain can send the merchant straight to Sources — for
  // example after offering a store connection for a missing revenue baseline.
  // The Brain window closes itself; this only switches the workspace view.
  useEffect(() => {
    const openSources = () => setActiveView('sources');
    window.addEventListener('brandzy:open-sources', openSources);
    return () => window.removeEventListener('brandzy:open-sources', openSources);
  }, []);
  
  // Persistent workspace state
  const [profile, setProfile] = useState<SampleBusinessProfile & { version: number }>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}profile`);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // ignore
    }
    return { ...SAMPLE_PROFILE, version: 1 };
  });

  const [strategy, setStrategy] = useState<SampleStrategy>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}strategy`);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // ignore
    }
    return SAMPLE_STRATEGY;
  });

  const [campaigns, setCampaigns] = useState<SampleCampaign[]>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}campaigns`);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // ignore
    }
    return SAMPLE_CAMPAIGNS;
  });

  const [assetsList, setAssetsList] = useState<SampleAsset[]>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}assets`);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // ignore
    }
    return SAMPLE_ASSETS;
  });

  const [calendarEvents, setCalendarEvents] = useState<SampleCalendarEvent[]>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY_PREFIX}calendar`);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // ignore
    }
    return SAMPLE_CALENDAR_EVENTS;
  });

  // Modal inspection states
  const [selectedCampaign, setSelectedCampaign] = useState<SampleCampaign | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<SampleAsset | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<SampleCalendarEvent | null>(null);
  const [channelFilter, setChannelFilter] = useState<'all' | 'instagram' | 'email' | 'meta_ads'>('all');
  const [feedbackMessage, setFeedbackMessage] = useState<{ text: string; type: 'success' | 'warning' } | null>(null);

  // Edit states
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileFormData, setProfileFormData] = useState({
    name: profile.name,
    industry: profile.industry,
    positioning: profile.positioning,
    brandVoice: profile.brandVoice,
    targetAudience: profile.targetAudience,
    monthlyBudget: profile.monthlyBudget,
  });

  const [isAddingFact, setIsAddingFact] = useState(false);
  const [newFactData, setNewFactData] = useState({
    category: 'Product & Clinical',
    statement: '',
    type: 'confirmed_fact' as 'confirmed_fact' | 'working_assumption',
    confidence: 1.0,
  });

  const [isEditingAsset, setIsEditingAsset] = useState(false);
  const [assetEditForm, setAssetEditForm] = useState({
    headline: '',
    content: '',
    callToAction: '',
  });

  const [isAddingCampaign, setIsAddingCampaign] = useState(false);
  const [nlCampaignMode, setNlCampaignMode] = useState(false);
  const [campaignFormData, setCampaignFormData] = useState({
    name: '',
    objective: '',
    budget: '$1,500 allocated',
    dateRange: 'May 10 – June 10, 2026',
    featuredProduct: profile.products[0]?.title || 'Product',
    channels: ['Instagram', 'Klaviyo Email'],
  });

  const [rejectingAssetId, setRejectingAssetId] = useState<string | null>(null);
  const [rejectingCampaignId, setRejectingCampaignId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  // Master Intelligence Engine Interactive States
  // Display currency is global (pricing selector is the single source of
  // truth); the workspace toggle writes the same preference.
  const { displayCurrency, setDisplayCurrency, fxRates } = useCurrency();
  const intelCurrency = displayCurrency;
  // Display-aware money: converts from an explicit source currency, and says
  // so honestly when conversion is impossible (no rate / unknown source).
  const money = (amountMajor: number, sourceCurrency: string | null | undefined): string =>
    moneyView(amountMajor, sourceCurrency, displayCurrency, fxRates);
  const campaignBudgetText = (cmp: { budget: string; budgetAmount?: number | null; budgetCurrency?: string | null }): string => {
    if (cmp.budgetAmount != null && cmp.budgetCurrency) return money(cmp.budgetAmount, cmp.budgetCurrency);
    const raw = cmp.budget || '';
    const parsed = parseSampleAmount(raw);
    if (/\u20B9/.test(raw)) return money(parsed, 'INR');
    if (/\$/.test(raw)) return money(parsed, 'USD');
    return raw;
  };
  const productPriceText = (price: string | number | null | undefined): string => {
    if (typeof price === 'number') return money(price, 'USD');
    const raw = String(price ?? '');
    if (/\u20B9/.test(raw)) return money(parseSampleAmount(raw), 'INR');
    if (/\$/.test(raw)) return money(parseSampleAmount(raw), 'USD');
    return raw;
  };
  const [selectedSpecialistName, setSelectedSpecialistName] = useState<string>('MarketingStrategist');
  const [showOpportunityEvidence, setShowOpportunityEvidence] = useState<boolean>(false);

  // Backend Connection States
  const [activeBackendProfileId, setActiveBackendProfileId] = useState<string | null>(null);
  const [integrationsStatus, setIntegrationsStatus] = useState<any[]>([]);
  const [realOpportunities, setRealOpportunities] = useState<any[]>([]);
  const [realPerformanceSummary, setRealPerformanceSummary] = useState<{
    rawTelemetry: { impressions: number; clicks: number; conversions: number; spend: number; revenue: number };
    calculatedKPIs: { ctrPercent: number; cpcAmount: number; cpaAmount: number; roasRatio: number };
    observationSampleCount: number;
    isSparseData: boolean;
    /** Declared reporting denomination for aggregates (canonical operating currency), or null when unrecorded. */
    currency?: string | null;
  } | null>(null);
  const [realInsights, setRealInsights] = useState<Array<{
    headline: string;
    summary: string;
    evidenceConfidence: string;
    dataPointsUsed: number;
    recommendation: string;
  }>>([]);
  // Real 7-day attributed-revenue points for the activity chart. Null means
  // unknown (not yet loaded or request failed) — never sample bars.
  const [revenueSeries7d, setRevenueSeries7d] = useState<Array<{ date: string; revenue: number }> | null>(null);
  const [isExecutingJobId, setIsExecutingJobId] = useState<string | null>(null);
  const [isLoadingBackendData, setIsLoadingBackendData] = useState<boolean>(false);
  const [backendLoadError, setBackendLoadError] = useState<string | null>(null);
  // Per-section verification: an API that succeeded (even with []) is a
  // verified zero; an API that failed or never returned is unknown (—).
  const [sectionsLoaded, setSectionsLoaded] = useState({
    campaigns: false,
    approvals: false,
    facts: false,
  });
  const [sectionsFailed, setSectionsFailed] = useState({
    campaigns: false,
    approvals: false,
    facts: false,
  });
  // True once ANY tenant-owned business record has been read from the
  // backend (verified facts, strategies, campaigns, assets, calendar,
  // opportunities, telemetry observations, insights, connected accounts).
  // A bare profile shell or the local sample baseline does not count: the
  // dashboard must never present Aura Botanicals figures as the merchant's
  // own business. When false for a signed-in org, the dashboard renders
  // honest empty states with actions instead of sample metrics.
  const [hasLiveBusinessData, setHasLiveBusinessData] = useState(false);

  // Setup-intelligence readiness for progressive onboarding (Phase 2).
  // Read-only: a failed fetch leaves this null and the dashboard falls back
  // to its existing empty states. Never blocks, never gates, never invents.
  const [setupState, setSetupState] = useState<{
    businessName: string;
    hasProfile: boolean;
    statement: string;
    nextSteps: SetupNextStepLike[];
  } | null>(null);
  // Phase 4: Brief snapshot for returning merchants (ready Brief only).
  // Same read-only discipline: null until loaded, null on failure.
  const [briefSnapshot, setBriefSnapshot] = useState<{
    id: string;
    version: number;
    stale: boolean;
    nextAction: string;
  } | null>(null);
  useEffect(() => {
    const orgId = activeOrganization?.id;
    if (!orgId) {
      setSetupState(null);
      return;
    }
    let cancelled = false;
    apiClient<{ setup: {
      businessName: string;
      hasProfile: boolean;
      statement: string;
      nextSteps: SetupNextStepLike[];
    } }>('/api/setup/state')
      .then((res) => {
        if (!cancelled && res?.setup) setSetupState(res.setup);
      })
      .catch(() => {
        if (!cancelled) setSetupState(null);
      });
    apiClient<{ success: boolean; brief: {
      id: string;
      version: number;
      status: string;
      stale: boolean;
      sections: { nextAction?: string };
    } | null }>('/api/brief')
      .then((res) => {
        const b = res?.brief;
        if (!cancelled && b && b.status === 'ready') {
          setBriefSnapshot({
            id: b.id,
            version: b.version,
            stale: b.stale === true,
            nextAction: b.sections?.nextAction ?? '',
          });
        } else if (!cancelled) {
          setBriefSnapshot(null);
        }
      })
      .catch(() => {
        if (!cancelled) setBriefSnapshot(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrganization?.id]);

  // Privacy & Data Center States
  const [activeConsents, setActiveConsents] = useState<any[]>([]);
  const [isExportingData, setIsExportingData] = useState<boolean>(false);
  const [erasureRequested, setErasureRequested] = useState<boolean>(false);
  const [privacyMessage, setPrivacyMessage] = useState<string | null>(null);

  // Escape closes the topmost workspace detail modal, matching the window
  // system used by auth/legal flows. Edit mode exits first so no draft is
  // lost by a single press.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (rejectingAssetId) { setRejectingAssetId(null); return; }
      if (rejectingCampaignId) { setRejectingCampaignId(null); return; }
      if (selectedEvent) { setSelectedEvent(null); return; }
      if (selectedAsset) {
        if (isEditingAsset) setIsEditingAsset(false);
        else setSelectedAsset(null);
        return;
      }
      if (selectedCampaign) { setSelectedCampaign(null); return; }
      if (isAddingCampaign) { setIsAddingCampaign(false); return; }
      if (isAddingFact) { setIsAddingFact(false); return; }
      if (isEditingProfile) { setIsEditingProfile(false); return; }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [rejectingAssetId, rejectingCampaignId, selectedEvent, selectedAsset, isEditingAsset, selectedCampaign, isAddingCampaign, isAddingFact, isEditingProfile]);

  // Synchronize to localStorage (demo offline persistence)
  useEffect(() => {
    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}profile`, JSON.stringify(profile));
    } catch (e) {}
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}strategy`, JSON.stringify(strategy));
    } catch (e) {}
  }, [strategy]);

  useEffect(() => {
    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}campaigns`, JSON.stringify(campaigns));
    } catch (e) {}
  }, [campaigns]);

  useEffect(() => {
    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}assets`, JSON.stringify(assetsList));
    } catch (e) {}
  }, [assetsList]);

  useEffect(() => {
    try {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}calendar`, JSON.stringify(calendarEvents));
    } catch (e) {}
  }, [calendarEvents]);

  const showNotification = (text: string, type: 'success' | 'warning' = 'success') => {
    setFeedbackMessage({ text, type });
    setTimeout(() => setFeedbackMessage(null), 4500);
  };

  // Real Backend Loading Loop
  const loadBackendWorkspace = useCallback(async () => {
    if (!activeOrganization?.id) {
      setIsLoadingBackendData(false);
      return;
    }
    setIsLoadingBackendData(true);
    setBackendLoadError(null);
    // Signed-in workspaces must never render the Aura Botanicals sample
    // baseline as the merchant's own data: clear sample-held collections up
    // front so empty API results honestly render empty states below. The
    // logged-out demo never reaches this loader and keeps its samples.
    setCampaigns([]);
    setAssetsList([]);
    setCalendarEvents([]);
    setRealOpportunities([]);
    setRealPerformanceSummary(null);
    setRealInsights([]);
    setRevenueSeries7d(null);
    let liveDataFound = false;
    const markLive = () => { liveDataFound = true; };

    try {
      // 1. Fetch Canonical Profile & Facts
      const biRes = await apiClient<{
        profile: any;
        factsSummary: any;
        confirmedFacts: any[];
        assumptions: any[];
      }>('/api/bi/profile').catch(() => null);

      // Only VERIFIED facts establish data availability. Unverified AI
      // assumptions, profile shells, and the sample baseline never count.
      if ((biRes?.confirmedFacts?.length ?? 0) > 0) markLive();
      if (biRes) {
        setSectionsLoaded((p) => ({ ...p, facts: true }));
      } else {
        setSectionsFailed((p) => ({ ...p, facts: true }));
      }

      if (biRes?.profile) {
        setActiveBackendProfileId(biRes.profile.id);
        const mappedFacts = [
          ...(biRes.confirmedFacts || []).map((f: any) => ({
            id: f.id,
            category: f.category,
            statement: f.statement,
            type: f.fact_type as 'confirmed_fact' | 'working_assumption',
            confidence: f.confidence ?? 1.0,
          })),
          ...(biRes.assumptions || []).map((f: any) => ({
            id: f.id,
            category: f.category,
            statement: f.statement,
            type: f.fact_type as 'confirmed_fact' | 'working_assumption',
            confidence: f.confidence ?? 0.8,
          })),
        ];

        setProfile((prev) => ({
          ...prev,
          name: biRes.profile.business_name || prev.name,
          industry: biRes.profile.industry || prev.industry,
          positioning: biRes.profile.positioning || prev.positioning,
          brandVoice: biRes.profile.brand_voice || prev.brandVoice,
          targetAudience: biRes.profile.target_audience || prev.targetAudience,
          monthlyBudget: biRes.profile.budget_constraints || 'Flexible / Organic (Unconstrained)',
          version: biRes.profile.version || 1,
          facts: mappedFacts.length > 0 ? mappedFacts : prev.facts,
        }));
      }

      // 2. Fetch Active Strategies
      const stratRes = await apiClient<any[]>('/api/strategies').catch(() => null);
      if (Array.isArray(stratRes) && stratRes.length > 0) {
        markLive();
        const topStrat = stratRes[0];
        setStrategy((prev) => ({
          ...prev,
          title: topStrat.title || prev.title,
          status: topStrat.status || prev.status,
          profileVersion: topStrat.profile_version || topStrat.profileVersion || prev.profileVersion,
          objectives: topStrat.objectives?.length ? topStrat.objectives : prev.objectives,
          targetAudiences: topStrat.target_audiences?.length ? topStrat.target_audiences : prev.targetAudiences,
          messagingPillars: topStrat.messaging_pillars?.length
            ? topStrat.messaging_pillars.map((p: any) =>
                typeof p === 'string'
                  ? { title: p, description: 'Canonical strategic messaging foundation.', sampleAngle: p }
                  : p
              )
            : prev.messagingPillars,
          channelRecommendations: topStrat.channel_recommendations?.length
            ? topStrat.channel_recommendations
            : prev.channelRecommendations,
          successMetrics: topStrat.success_metrics?.length ? topStrat.success_metrics : prev.successMetrics,
        }));
      }

      // 3. Fetch Campaigns & Creative Assets
      const campRes = await apiClient<any[]>('/api/campaigns').catch(() => null);
      if (Array.isArray(campRes)) {
        setSectionsLoaded((p) => ({ ...p, campaigns: true, approvals: true }));
      } else {
        setSectionsFailed((p) => ({ ...p, campaigns: true, approvals: true }));
      }
      if (Array.isArray(campRes) && campRes.length > 0) {
        markLive();
        const mappedCampaigns = campRes.map((c: any) => ({
          id: c.id,
          name: c.name,
          objective: c.objective,
          status: c.lifecycleStatus,
          channels: c.targetChannels || ['instagram'],
          budget: formatMoney(c.budgetAllocated ?? 0, c.currency || 'USD'),
          budgetAmount: c.budgetAllocated ?? 0,
          budgetCurrency: c.currency || 'USD',
          dateRange: `${c.startDate} – ${c.endDate}`,
          assetCount: 0,
          featuredProduct: c.productIds?.[0] || 'Catalog Featured Item',
          description: c.objective,
          sourceRecommendationId: c.sourceRecommendationId ?? null,
          briefVersion: c.briefVersion ?? null,
        }));
        setCampaigns(mappedCampaigns);

        // Fetch assets for active campaigns
        const allAssets: SampleAsset[] = [];
        for (const camp of campRes.slice(0, 5)) {
          const assets = await apiClient<any[]>(`/api/campaigns/${camp.id}/assets`).catch(() => []);
          if (Array.isArray(assets)) {
            for (const a of assets) {
              allAssets.push({
                id: a.id,
                campaignId: a.campaignId,
                campaignName: camp.name,
                title: a.title || `${camp.name} ${a.assetType}`,
                channel: a.channel,
                assetType: a.assetType === 'email_copy' ? 'email_broadcast' : a.assetType,
                version: a.currentVersion,
                isApproved: !!a.isApproved,
                approvedVersion: a.approvedVersion,
                approvedAt: a.approvedAt,
                content: a.currentContent || '',
                headline: a.title,
                callToAction: a.callToAction || 'Discover More',
                notes: a.rejectionReason || '',
              });
            }
          }
        }
        if (allAssets.length > 0) {
          setAssetsList(allAssets);
          markLive();
        }
      }

      // 4. Fetch Calendar Events
      const calRes = await apiClient<any[]>('/api/schedule/calendar').catch(() => null);
      if (Array.isArray(calRes) && calRes.length > 0) {
        markLive();
        const mappedEvents = calRes.map((e: any) => {
          const dateObj = new Date(e.event_time);
          const dateStr = !isNaN(dateObj.getTime())
            ? dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
            : e.event_time;
          const timeStr = !isNaN(dateObj.getTime())
            ? dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
            : '10:00 AM';

          const rawChannel = e.channel === 'email' || e.channel === 'meta_ads' ? e.channel : 'instagram';
          const validStatus: SampleCalendarEvent['status'] =
            e.status === 'published' ? 'published' : e.status === 'scheduled' ? 'scheduled' : 'draft';

          return {
            id: e.id,
            title: e.title || 'Scheduled Flight',
            channel: rawChannel,
            date: dateStr,
            time: timeStr,
            status: validStatus,
            assetId: e.asset_id,
            campaignName: e.campaign_name || 'Campaign',
          };
        });
        setCalendarEvents(mappedEvents);
      }

      // 5. Fetch Opportunities
      const oppRes = await apiClient<any[]>('/api/opportunities').catch(() => null);
      if (Array.isArray(oppRes) && oppRes.length > 0) {
        setRealOpportunities(oppRes);
        markLive();
      }

      // 6. Fetch Performance Summary & Insights
      const perfRes = await apiClient<any>('/api/analytics/summary').catch(() => null);
      if (perfRes) {
        setRealPerformanceSummary(perfRes);
        if ((perfRes.observationSampleCount ?? 0) > 0) markLive();
      }

      const insightsRes = await apiClient<any[]>('/api/analytics/insights').catch(() => null);
      if (Array.isArray(insightsRes)) {
        setRealInsights(insightsRes);
        if (insightsRes.length > 0) markLive();
      }

      // 6b. Real 7-day revenue series for the activity chart. Failures leave
      // the chart unknown (honest empty), never sample bars.
      try {
        const now = new Date();
        const start = new Date(now.getTime() - 6 * 86400000);
        const series = await fetchRevenueSeries({
          startDate: start.toISOString(),
          endDate: now.toISOString(),
          granularity: 'day',
        });
        if (series && series.hasData && Array.isArray(series.points) && series.points.length > 0) {
          setRevenueSeries7d(series.points.slice(-7));
        } else {
          setRevenueSeries7d([]);
        }
      } catch {
        setRevenueSeries7d(null);
      }

      // 7. Fetch Real Integrations — a connection without a successful sync
      // is NOT usable business data and must not clear the empty state.
      const intRes = await apiClient<{ success: boolean; integrations: any[] }>('/api/integrations/status').catch(() => null);
      if (intRes?.integrations) {
        setIntegrationsStatus(intRes.integrations);
        if (countConnectedWithSync(intRes.integrations) > 0) markLive();
      }

      setHasLiveBusinessData(liveDataFound);
      setBackendLoadError(null);
    } catch (err) {
      console.warn('Failed loading backend workspace data:', err);
      setBackendLoadError('Could not load business data. Your records are unchanged — retry below.');
      setSectionsFailed({ campaigns: true, approvals: true, facts: true });
    } finally {
      setIsLoadingBackendData(false);
    }
  }, [activeOrganization?.id]);

  useEffect(() => {
    loadBackendWorkspace();
  }, [loadBackendWorkspace]);

  // Privacy & Consent handlers
  const fetchPrivacyConsents = useCallback(async () => {
    try {
      const res = await apiClient<any[]>('/api/privacy/consent').catch(() => []);
      if (Array.isArray(res)) {
        setActiveConsents(res);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (activeView === 'privacy') {
      fetchPrivacyConsents();
    }
  }, [activeView, fetchPrivacyConsents]);

  const handleToggleConsent = async (purpose: string, isCurrentlyActive: boolean) => {
    try {
      if (isCurrentlyActive) {
        await apiClient('/api/privacy/consent/withdraw', {
          method: 'POST',
          body: JSON.stringify({ purpose }),
        });
        setPrivacyMessage(`Consent withdrawn for ${purpose.replace(/_/g, ' ')}.`);
      } else {
        await apiClient('/api/privacy/consent', {
          method: 'POST',
          body: JSON.stringify({ purpose, consentNoticeVersion: 'v1.2' }),
        });
        setPrivacyMessage(`Consent recorded for ${purpose.replace(/_/g, ' ')}.`);
      }
      await fetchPrivacyConsents();
      setTimeout(() => setPrivacyMessage(null), 3000);
    } catch (err: any) {
      setPrivacyMessage(err?.message || 'Failed to update consent.');
    }
  };

  const handleExportDataDump = async () => {
    setIsExportingData(true);
    try {
      const data = await apiClient<any>('/api/privacy/dsr/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `talos-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setPrivacyMessage('Data portability package downloaded successfully.');
      setTimeout(() => setPrivacyMessage(null), 3000);
    } catch (err: any) {
      setPrivacyMessage(err?.message || 'Failed to generate data export.');
    } finally {
      setIsExportingData(false);
    }
  };

  const handleRequestErasureDSR = async () => {
    if (!window.confirm('Are you sure you want to request data erasure? This queues your profile and evidence records for governed deletion.')) return;
    try {
      await apiClient('/api/privacy/dsr', {
        method: 'POST',
        body: JSON.stringify({ requestType: 'erasure', details: { reason: 'User initiated from Privacy Center' } }),
      });
      setErasureRequested(true);
      setPrivacyMessage('Erasure request logged successfully under DPDP Act DSR protocol.');
    } catch (err: any) {
      setPrivacyMessage(err?.message || 'Failed to submit erasure request.');
    }
  };

  const handleDisconnectIntegration = async (provider: string, storeDomain?: string) => {
    if (!window.confirm(`Disconnect ${provider}? External data sync will halt.`)) return;
    try {
      await apiClient('/api/integrations/disconnect', {
        method: 'POST',
        body: JSON.stringify({ provider, storeDomain }),
      });
      trackAnalytics('integration_disconnected', { integrationType: provider });
      setPrivacyMessage(`Disconnected ${provider}.`);
      const intRes = await apiClient<{ success: boolean; integrations: any[] }>('/api/integrations/status').catch(() => null);
      if (intRes?.integrations) setIntegrationsStatus(intRes.integrations);
      setTimeout(() => setPrivacyMessage(null), 3000);
    } catch (err: any) {
      trackAnalytics('integration_connection_failed', { integrationType: provider, action: 'disconnect' });
      setPrivacyMessage(err?.message || 'Disconnection failed.');
    }
  };

  // Reset entire workspace to Aura Botanicals demo baseline
  const handleResetDemoData = () => {
    if (window.confirm('Reset all interactive workspace edits back to the Aura Botanicals sample baseline?')) {
      const defaultProf = { ...SAMPLE_PROFILE, version: 1 };
      setProfile(defaultProf);
      setStrategy(SAMPLE_STRATEGY);
      setCampaigns(SAMPLE_CAMPAIGNS);
      setAssetsList(SAMPLE_ASSETS);
      setCalendarEvents(SAMPLE_CALENDAR_EVENTS);
      setSelectedCampaign(null);
      setSelectedAsset(null);
      setSelectedEvent(null);
      setIsEditingProfile(false);
      setIsAddingFact(false);
      setIsEditingAsset(false);
      showNotification('Workspace successfully restored to original sample baseline.');
    }
  };

  // Profile Save
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextVersion = (profile.version || 1) + 1;

    if (activeOrganization?.id) {
      try {
        const res = await apiClient<any>('/api/bi/profile', {
          method: 'PUT',
          body: JSON.stringify({
            businessName: profileFormData.name,
            industry: profileFormData.industry,
            positioning: profileFormData.positioning,
            brandVoice: profileFormData.brandVoice,
            targetAudience: profileFormData.targetAudience,
            budgetConstraints: profileFormData.monthlyBudget,
          }),
        });
        if (res) {
          setProfile((prev) => ({
            ...prev,
            ...profileFormData,
            version: res.version || nextVersion,
          }));
          setStrategy((prev) => ({
            ...prev,
            profileVersion: res.version || nextVersion,
          }));
          setIsEditingProfile(false);
          showNotification(`Business Profile updated to Version ${res.version || nextVersion}. Dependent strategy grounded.`);
          return;
        }
      } catch (err: any) {
        console.warn('Backend profile update failed, updating locally:', err);
      }
    }

    setProfile({
      ...profile,
      ...profileFormData,
      version: nextVersion,
    });
    setStrategy((prev) => ({
      ...prev,
      profileVersion: nextVersion,
    }));
    setIsEditingProfile(false);
    showNotification(`Business Profile updated to Version ${nextVersion}. Dependent strategy grounded.`);
  };

  // Add Fact / Assumption
  const handleAddFact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFactData.statement.trim()) return;

    if (activeOrganization?.id && activeBackendProfileId) {
      try {
        const catMap: Record<string, string> = {
          'Product & Clinical': 'product',
          'Market & Positioning': 'positioning',
          'Audience & Persona': 'audience',
          'Channel Strategy': 'channel',
          'Operational Constraints': 'constraint',
        };
        const backendCat = catMap[newFactData.category] || 'product';

        const res = await apiClient<any>('/api/bi/facts', {
          method: 'POST',
          body: JSON.stringify({
            profileId: activeBackendProfileId,
            category: backendCat,
            statement: newFactData.statement.trim(),
            factType: newFactData.type,
            source: 'text_chat',
            confidence: newFactData.type === 'confirmed_fact' ? 1.0 : Number(newFactData.confidence) || 0.8,
          }),
        });

        if (res) {
          const newFact = {
            id: res.id,
            category: newFactData.category,
            statement: res.statement,
            type: res.fact_type || newFactData.type,
            confidence: res.confidence ?? 1.0,
          };
          setProfile((prev) => ({
            ...prev,
            facts: [newFact, ...prev.facts],
          }));
          setNewFactData({
            category: 'Product & Clinical',
            statement: '',
            type: 'confirmed_fact',
            confidence: 1.0,
          });
          setIsAddingFact(false);
          showNotification(
            newFact.type === 'confirmed_fact'
              ? 'Confirmed fact recorded with verified 100% confidence rating.'
              : 'Working hypothesis recorded. Tagged as requiring testing.'
          );
          return;
        }
      } catch (err: any) {
        console.warn('Backend fact creation failed, saving locally:', err);
      }
    }

    const newFact = {
      id: `fact_${Date.now()}`,
      category: newFactData.category,
      statement: newFactData.statement.trim(),
      type: newFactData.type,
      confidence: newFactData.type === 'confirmed_fact' ? 1.0 : Number(newFactData.confidence) || 0.8,
    };

    setProfile((prev) => ({
      ...prev,
      facts: [newFact, ...prev.facts],
    }));

    setNewFactData({
      category: 'Product & Clinical',
      statement: '',
      type: 'confirmed_fact',
      confidence: 1.0,
    });
    setIsAddingFact(false);
    showNotification(
      newFact.type === 'confirmed_fact'
        ? 'Confirmed fact recorded with verified 100% confidence rating.'
        : 'Working hypothesis recorded. Tagged as requiring testing.'
    );
  };

  // Approve Asset
  const handleApproveAsset = async (assetId: string) => {
    const asset = assetsList.find((a) => a.id === assetId);
    if (!asset) return;
    trackAnalytics('campaign_asset_approved', { channel: asset.channel });
    trackAnalytics('campaign_approved', { channel: asset.channel });

    if (activeOrganization?.id && asset.campaignId) {
      try {
        await apiClient(`/api/campaigns/${asset.campaignId}/assets/${assetId}/approve`, {
          method: 'POST',
        });
      } catch (err: any) {
        console.warn('Backend asset approval failed, updating locally:', err);
      }
    }

    setAssetsList((prev) =>
      prev.map((a) => {
        if (a.id === assetId) {
          return {
            ...a,
            isApproved: true,
            approvedVersion: a.version,
            approvedAt: new Date().toISOString(),
          };
        }
        return a;
      })
    );

    // Update calendar event status if matched
    setCalendarEvents((prev) =>
      prev.map((evt) => {
        if (evt.assetId === assetId) {
          return { ...evt, status: 'scheduled' };
        }
        return evt;
      })
    );

    if (selectedAsset && selectedAsset.id === assetId) {
      setSelectedAsset({
        ...selectedAsset,
        isApproved: true,
        approvedVersion: selectedAsset.version,
        approvedAt: new Date().toISOString(),
      });
    }

    showNotification(`Asset approved at Version ${asset.version}. Scheduled calendar flight verified.`);
  };

  // Reject Asset
  const handleRejectAsset = (assetId: string) => {
    setAssetsList((prev) =>
      prev.map((a) => {
        if (a.id === assetId) {
          return {
            ...a,
            isApproved: false,
            approvedVersion: undefined,
            notes: rejectionReason.trim()
              ? `Rejection note: ${rejectionReason.trim()} (Logged ${new Date().toLocaleDateString()})`
              : a.notes,
          };
        }
        return a;
      })
    );

    // Revoke calendar scheduled status
    setCalendarEvents((prev) =>
      prev.map((evt) => {
        if (evt.assetId === assetId) {
          return { ...evt, status: 'draft' };
        }
        return evt;
      })
    );

    if (selectedAsset && selectedAsset.id === assetId) {
      setSelectedAsset({
        ...selectedAsset,
        isApproved: false,
        approvedVersion: undefined,
        notes: rejectionReason.trim() ? `Rejection note: ${rejectionReason.trim()}` : selectedAsset.notes,
      });
    }

    setRejectingAssetId(null);
    setRejectionReason('');
    trackAnalytics('campaign_rejected', { hasNote: Boolean(rejectionReason.trim()) });
    showNotification('Asset rejected and returned to Draft with feedback.', 'warning');
  };

  // Campaign governance gateway (Stage 6): backend-wired Approve / Reject.
  // Only campaigns in 'review' can be decided; the server enforces
  // owner/admin + transition validity and writes the audit record.
  const pendingCampaignApprovals = campaigns.filter((c) => c.status === 'review');

  const handleApproveCampaign = async (campaignId: string) => {
    const cmp = campaigns.find((c) => c.id === campaignId);
    if (!cmp) return;
    trackAnalytics('campaign_approved', { source: 'approvals_queue' });
    if (activeOrganization?.id) {
      try {
        await apiClient(`/api/campaigns/${campaignId}/approve`, { method: 'POST' });
      } catch (err: any) {
        showNotification(`Approval failed: ${err?.message || 'Governance gateway refused the transition.'}`, 'warning');
        return;
      }
    }
    setCampaigns((prev) => prev.map((c) => (c.id === campaignId ? { ...c, status: 'approved' } : c)));
    if (selectedCampaign && selectedCampaign.id === campaignId) {
      setSelectedCampaign({ ...selectedCampaign, status: 'approved' });
    }
    showNotification(`Campaign '${cmp.name}' approved. Scheduling is now unlocked.`);
  };

  const handleRejectCampaign = async (campaignId: string) => {
    const reason = rejectionReason.trim();
    if (!reason) {
      showNotification('A rejection reason is required so the audit trail records why.', 'warning');
      return;
    }
    const cmp = campaigns.find((c) => c.id === campaignId);
    if (activeOrganization?.id) {
      try {
        await apiClient(`/api/campaigns/${campaignId}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
      } catch (err: any) {
        showNotification(`Rejection failed: ${err?.message || 'Governance gateway refused the transition.'}`, 'warning');
        return;
      }
    }
    setCampaigns((prev) => prev.map((c) => (c.id === campaignId ? { ...c, status: 'rejected' } : c)));
    if (selectedCampaign && selectedCampaign.id === campaignId) {
      setSelectedCampaign({ ...selectedCampaign, status: 'rejected' });
    }
    setRejectingCampaignId(null);
    setRejectionReason('');
    trackAnalytics('campaign_rejected', { source: 'approvals_queue' });
    showNotification(`Campaign '${cmp?.name || campaignId}' rejected and returned for revision.`, 'warning');
  };

  // Edit Asset Copy - invalidates approval!
  const handleStartEditAsset = (asset: SampleAsset) => {
    setAssetEditForm({
      headline: asset.headline || '',
      content: asset.content,
      callToAction: asset.callToAction,
    });
    setIsEditingAsset(true);
  };

  const handleSaveAssetEdit = async (assetId: string) => {
    const current = assetsList.find((a) => a.id === assetId);
    if (!current) return;

    const newVersion = current.version + 1;
    const wasApproved = current.isApproved;

    if (activeOrganization?.id && current.campaignId) {
      try {
        await apiClient(`/api/campaigns/${current.campaignId}/assets/${assetId}`, {
          method: 'PUT',
          body: JSON.stringify({
            content: assetEditForm.content,
          }),
        });
      } catch (err: any) {
        console.warn('Backend asset edit failed, updating locally:', err);
      }
    }

    setAssetsList((prev) =>
      prev.map((a) => {
        if (a.id === assetId) {
          return {
            ...a,
            version: newVersion,
            content: assetEditForm.content,
            headline: assetEditForm.headline || a.headline,
            callToAction: assetEditForm.callToAction,
            isApproved: false,
            approvedVersion: undefined,
            approvedAt: undefined,
            notes: wasApproved
              ? `Approval invalidated: copy updated to Version ${newVersion}. Re-approval required.`
              : a.notes,
          };
        }
        return a;
      })
    );

    setCalendarEvents((prev) =>
      prev.map((evt) => {
        if (evt.assetId === assetId) {
          return { ...evt, status: 'draft' };
        }
        return evt;
      })
    );

    if (selectedAsset && selectedAsset.id === assetId) {
      setSelectedAsset({
        ...selectedAsset,
        version: newVersion,
        content: assetEditForm.content,
        headline: assetEditForm.headline || selectedAsset.headline,
        callToAction: assetEditForm.callToAction,
        isApproved: false,
        approvedVersion: undefined,
        approvedAt: undefined,
        notes: wasApproved
          ? `Approval invalidated: copy updated to Version ${newVersion}. Re-approval required.`
          : selectedAsset.notes,
      });
    }

    setIsEditingAsset(false);
    showNotification(
      wasApproved
        ? `Asset updated to Version ${newVersion}. Prior approval invalidated per governance policy.`
        : `Asset updated to Version ${newVersion}. Ready for review.`
    );
  };

  // Immediate Flight Execution
  const handleExecuteJob = async (jobOrEventId: string) => {
    setIsExecutingJobId(jobOrEventId);
    try {
      const res = await apiClient<{ success: boolean; publishedAt?: string }>(
        `/api/schedule/execute/${jobOrEventId}`,
        { method: 'POST' }
      );
      if (res?.success) {
        setCalendarEvents((prev) =>
          prev.map((evt) => (evt.id === jobOrEventId ? { ...evt, status: 'published' } : evt))
        );
        trackAnalytics('campaign_published', { source: 'schedule' });
        showNotification('Pre-execution revalidation succeeded. Asset published through channel adapter.');
      }
    } catch (err: any) {
      showNotification(`Execution failed: ${err?.message || 'Pre-validation error'}`, 'warning');
    } finally {
      setIsExecutingJobId(null);
    }
  };

  // Campaign Lifecycle Transition
  const handleUpdateCampaignStatus = (campaignId: string, targetStatus: SampleCampaign['status']) => {
    // Deterministic check: Cannot set to 'scheduled' or 'published' if there are no approved assets
    if (targetStatus === 'scheduled' || targetStatus === 'published') {
      const linkedAssets = assetsList.filter((a) => a.campaignId === campaignId);
      const hasApprovedAsset = linkedAssets.some((a) => a.isApproved);
      if (!hasApprovedAsset) {
        showNotification(
          `Deterministic Policy Block: Cannot transition to '${targetStatus}'. At least one creative asset must be approved by the owner first.`,
          'warning'
        );
        return;
      }
    }

    setCampaigns((prev) =>
      prev.map((cmp) => {
        if (cmp.id === campaignId) {
          return { ...cmp, status: targetStatus };
        }
        return cmp;
      })
    );

    if (selectedCampaign && selectedCampaign.id === campaignId) {
      setSelectedCampaign({ ...selectedCampaign, status: targetStatus });
    }

    trackAnalytics('campaign_updated', { targetStatus });
    if (targetStatus === 'published') trackAnalytics('campaign_published', { source: 'lifecycle' });
    showNotification(`Campaign '${campaignId}' lifecycle status updated to '${targetStatus}'.`);
  };

  // Add Campaign
  const handleCreateCampaign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!campaignFormData.name.trim()) return;

    const newCmp: SampleCampaign = {
      id: `cmp_${Date.now()}`,
      name: campaignFormData.name.trim(),
      objective: campaignFormData.objective.trim() || 'Drive product sales & brand engagement',
      status: 'draft',
      channels: campaignFormData.channels,
      budget: campaignFormData.budget,
      dateRange: campaignFormData.dateRange,
      assetCount: 0,
      featuredProduct: campaignFormData.featuredProduct,
      description: `Targeted flight for ${campaignFormData.featuredProduct}.`,
    };

    setCampaigns((prev) => [newCmp, ...prev]);
    setIsAddingCampaign(false);
    setCampaignFormData({
      name: '',
      objective: '',
      budget: '$1,500 allocated',
      dateRange: 'May 10 – June 10, 2026',
      featuredProduct: profile.products[0]?.title || 'Product',
      channels: ['Instagram', 'Klaviyo Email'],
    });
    trackAnalytics('campaign_created', {
      channelCount: newCmp.channels.length,
      hasObjective: Boolean(campaignFormData.objective.trim()),
    });
    showNotification(`New draft campaign '${newCmp.name}' created. Connect creative assets to proceed.`);
  };

  // Filtering
  const filteredAssets = assetsList.filter((a) => {
    if (channelFilter === 'all') return true;
    return a.channel === channelFilter;
  });

  const pendingApprovals = assetsList.filter((a) => !a.isApproved);
  const scheduledCampaigns = campaigns.filter((c) => c.status === 'scheduled');
  const nextScheduledEvent = calendarEvents.find((e) => e.status === 'scheduled') || calendarEvents[0];
  // A signed-in org with no tenant-owned records yet sees honest empty states
  // in the dashboard hero — never the Aura Botanicals sample figures. Logged-out
  // visitors keep the labelled demonstration baseline.
  const showEmptyDashboard = Boolean(activeOrganization?.id) && !hasLiveBusinessData;
  const openBrain = () => window.dispatchEvent(new Event('brandzy:welcome-brain'));

  return (
    <div className="talos-explorer-container" role="region" aria-label="Brandzy Interactive Product Explorer">
      {/* 1. Explorer Top Utility Toolbar (Quiet macOS-inspired Chrome) */}
      <div className="talos-explorer-chrome">
        <div className="talos-chrome-left">
          <div className="talos-workspace-identity">
            <span className="talos-brand-icon" aria-hidden="true">✦</span>
            <span className="talos-workspace-name">{showEmptyDashboard && activeOrganization?.name ? activeOrganization.name : profile.name}</span>
            <span className="talos-workspace-divider">/</span>
            <span className="talos-workspace-tag">
              {activeOrganization?.name ? `${activeOrganization.name} (${activeOrganization.role || 'operator'})` : 'Marketing Workspace'}
            </span>
          </div>

          <div className="talos-workspace-context-pills">
            {(() => {
              const shopify = integrationsStatus.find((i) => i.provider === 'shopify');
              const isConnected = shopify?.status === 'connected';
              return (
                <span className="talos-context-pill">
                  <span className={`talos-status-indicator ${isConnected ? 'active' : ''}`} />
                  <span>
                    {isConnected
                      ? `Shopify Connected (${shopify.storeDomain || `${profile.products.length} Products`})`
                      : 'Shopify Not Connected'}
                  </span>
                </span>
              );
            })()}
            <span className="talos-context-pill">
              <span>Context v{profile.version || 1} Active</span>
            </span>
          </div>
        </div>

        <div className="talos-chrome-right">
          {showEmptyDashboard && (
            <div className="brandzy-demo-badge talos-sample-badge" title="You are seeing a sample preview. Your business data will appear here once Brandzy has verified records.">
              <span className="talos-pulse-dot" />
              <span>Sample preview — no business data yet</span>
            </div>
          )}
          {currentUser ? (
            <div className="brandzy-demo-badge" style={{ background: 'rgba(255, 255, 255, 0.05)', borderColor: 'rgba(255, 255, 255, 0.14)' }}>
              <span className="talos-pulse-dot" style={{ background: '#86efac' }} />
              <span>Live: {currentUser.email}</span>
            </div>
          ) : (
            <div className="brandzy-demo-badge">
              <span className="talos-pulse-dot" />
              <span>Demonstration Baseline</span>
            </div>
          )}
          {currentUser ? (
            <button
              type="button"
              className="talos-reset-link"
              onClick={signOut}
              title="Sign out of current workspace"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              className="talos-reset-link"
              onClick={handleResetDemoData}
              title="Reset workspace state back to sample defaults"
            >
              ↻ Reset Baseline
            </button>
          )}
          {onExitToLanding ? (
            <button
              type="button"
              className="talos-chrome-cta-btn"
              onClick={onExitToLanding}
            >
              ← Landing Page
            </button>
          ) : onOpenModal ? (
            <button
              type="button"
              className="talos-chrome-cta-btn"
              onClick={() => onOpenModal('signup')}
            >
              Get Started
            </button>
          ) : null}
        </div>
      </div>

      {/* 2. Top Horizontal Navigation Bar (Reference 2 Spatial Architecture) */}
      <header className="talos-horizontal-nav" role="navigation" aria-label="Brandzy Workspace Navigation">
        <div className="talos-nav-left">
          <button
            type="button"
            className="talos-nav-search-btn"
            title="Quick Command & Search"
            aria-label="Search Workspace"
            onClick={() => setActiveView('intelligence')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
        </div>

        <nav className="talos-nav-pill-track" aria-label="Primary Navigation">
          {PRIMARY_DESTINATIONS.map((dest) => {
            const isActive = workspaceRoute.destination === dest.id;
            return (
              <button
                key={dest.id}
                type="button"
                className={`talos-nav-pill ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setActiveView(dest.view)}
              >
                <span>{dest.label}</span>
                {dest.id === 'campaigns' && (
                  <span className="talos-pill-count">{campaigns.length}</span>
                )}
                {dest.id === 'creative' && (
                  <span className="talos-pill-count">{assetsList.length}</span>
                )}
                {dest.id === 'approvals' && pendingApprovals.length > 0 && (
                  <span className="talos-pill-count talos-pill-count--highlight">{pendingApprovals.length}</span>
                )}
              </button>
            );
          })}
        </nav>
        {SUB_NAVIGATION[workspaceRoute.destination] && (
          <nav
            className="talos-nav-subnav"
            aria-label={`${workspaceRoute.destination} sections`}
          >
            {SUB_NAVIGATION[workspaceRoute.destination]!.map((item) => {
              const isActive = activeView === item.view;
              return (
                <button
                  key={item.view}
                  type="button"
                  className={`talos-nav-pill talos-nav-pill--sub ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveView(item.view)}
                >
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        <div className="talos-nav-right">
          <div className="talos-user-chip" title={`${activeOrganization?.name || profile.name} · Active Workspace`}>
            <span className="talos-user-avatar">
              {(activeOrganization?.name || profile.name || 'T').charAt(0).toUpperCase()}
            </span>
            <span className="talos-user-name">{activeOrganization?.name || profile.name}</span>
          </div>
          {/* Sign-out lives in Settings → Account; the nav keeps only the workspace chip to avoid redundant account controls. */}
        </div>
      </header>

      {/* 3. Main Explorer Stage */}
      <div className="talos-explorer-main">
        {/* Stage Content */}
        <div className="talos-explorer-stage">
          {feedbackMessage && (
            <div
              className="talos-toast-banner"
              role="status"
              style={{
                borderColor: feedbackMessage.type === 'warning' ? 'rgba(234, 179, 8, 0.5)' : undefined,
                color: feedbackMessage.type === 'warning' ? '#facc15' : undefined,
              }}
            >
              <span>{feedbackMessage.text}</span>
            </div>
          )}

          {/* VIEW 1: EXECUTIVE OPERATIONS DASHBOARD (Reference 2 Spatial Grid) */}
          {activeView === 'dashboard' && (
            <div className="talos-stage-view talos-view-dashboard-spatial">
              {activeOrganization?.id && isLoadingBackendData && (
                <div className="talos-disclaimer-banner" role="status" aria-live="polite" style={{ borderLeftColor: 'rgba(237, 229, 216, 0.4)' }}>
                  <strong>Loading business data…</strong>
                  <span>Metric tiles show … until each source responds. Nothing is estimated while loading.</span>
                </div>
              )}
              {activeOrganization?.id && !isLoadingBackendData && backendLoadError && (
                <div className="talos-disclaimer-banner" role="alert" style={{ borderLeftColor: '#f87171', background: 'rgba(248, 113, 113, 0.06)' }}>
                  <strong style={{ color: '#f87171' }}>Business data unavailable:</strong>
                  <span>{backendLoadError} <button type="button" className="talos-focus-evidence-toggle" onClick={() => { setIsLoadingBackendData(true); loadBackendWorkspace(); }}>Retry ↓</button></span>
                </div>
              )}
              {/* Phase 2 first-login greeting: new merchants (no verified
                  records) get a daypart greeting, the server-computed setup
                  statement, and one routed next step — plus the composer-led
                  Intelligence entry. Returning merchants see no change. */}
              {showEmptyDashboard && (() => {
                const primaryStep = firstActionableStep(setupState?.nextSteps);
                const dest = nextStepDestination(primaryStep);
                const goDiscovery = () => window.dispatchEvent(new Event('brandzy:open-discovery'));
                return (
                  <div className="talos-greeting" role="status">
                    <div className="talos-greeting-text">
                      <strong>{daypartGreeting(new Date())}. Let&apos;s find your next growth opportunity.</strong>
                      <span>
                        {setupState?.statement ??
                          'Tell Brandzy about your business and it will build your first briefing from what you actually share — nothing is guessed.'}
                      </span>
                    </div>
                    <div className="talos-greeting-actions">
                      {dest.kind === 'brain' && primaryStep && (
                        <button type="button" className="talos-focus-cta-btn" onClick={openBrain}>
                          {primaryStep.label} →
                        </button>
                      )}
                      {dest.kind === 'view' && primaryStep && (
                        <button type="button" className="talos-focus-cta-btn" onClick={() => setActiveView(dest.view)}>
                          {primaryStep.label} →
                        </button>
                      )}
                      {dest.kind === 'discovery' && primaryStep && (
                        <button type="button" className="talos-focus-cta-btn" onClick={goDiscovery}>
                          {primaryStep.label} →
                        </button>
                      )}
                      <button type="button" className="talos-focus-evidence-toggle" onClick={() => setActiveView('intelligence')}>
                        Ask Brandzy ↓
                      </button>
                    </div>
                  </div>
                );
              })()}
              {/* Phase 4: Brief snapshot for returning merchants (ready Brief
                  only; new merchants get the greeting above instead). One
                  next action, staleness stated, history one click away. */}
              {!showEmptyDashboard && briefSnapshot && (
                <div className="talos-greeting" role="status">
                  <div className="talos-greeting-text">
                    <strong>
                      Your Growth Brief v{briefSnapshot.version}
                      {briefSnapshot.stale ? ' needs a refresh.' : ' is current.'}
                    </strong>
                    <span>
                      {briefSnapshot.stale
                        ? 'Your business context changed since this Brief — the preserved version is below; regenerate for an update.'
                        : (briefSnapshot.nextAction || 'Review the Brief and pick the next move.')}
                    </span>
                  </div>
                  <div className="talos-greeting-actions">
                    <button type="button" className="talos-focus-cta-btn" onClick={() => setActiveView('strategy')}>
                      Review Brief →
                    </button>
                    <button type="button" className="talos-focus-evidence-toggle" onClick={() => setActiveView('intelligence')}>
                      Ask Brandzy ↓
                    </button>
                  </div>
                </div>
              )}
              {/* UPPER SPATIAL GRID: 3 Carefully Proportioned Columns */}
              <div className="talos-spatial-row talos-spatial-row-top">
                
                {/* REGION 1 (Col 1, ~28%): Progress & Operations Health */}
                <div className="talos-spatial-panel talos-progress-panel">
                  <div className="talos-panel-top-row">
                    <span className="talos-panel-label">Progress statistics</span>
                  </div>

                  {(() => {
                    // Verified-record composition from real section counts.
                    // A section that failed or never loaded contributes unknown,
                    // never an invented share.
                    const inReview = sectionsLoaded.approvals && !sectionsFailed.approvals ? pendingApprovals.length : null;
                    const verified = sectionsLoaded.facts && !sectionsFailed.facts ? profile.facts.length : null;
                    const flights = sectionsLoaded.campaigns && !sectionsFailed.campaigns ? scheduledCampaigns.length : null;
                    const known = [inReview, verified, flights].filter((n): n is number => n !== null);
                    const total = known.reduce((a, b) => a + b, 0);
                    const allKnown = known.length === 3;
                    // Logged-out demonstration baseline (and any idle state with
                    // no organization and no fetch in flight) must show the
                    // honest empty state, never a perpetual loading shimmer.
                    const demonstrablyEmpty = !activeOrganization?.id && !isLoadingBackendData;
                    if (showEmptyDashboard || (allKnown && total === 0) || demonstrablyEmpty) {
                      return (
                        <>
                          <div className="talos-progress-hero talos-empty-hero">
                            <div className="talos-progress-number-wrap">
                              <span className="talos-progress-number talos-empty-number">—</span>
                              <span className="talos-progress-unit">No business data yet</span>
                            </div>
                            <p className="talos-empty-caption">Activity appears here once Brandzy holds verified records. Nothing is estimated.</p>
                          </div>
                          <div className="talos-segmented-bar talos-segmented-bar--empty" role="progressbar" aria-valuenow={0} aria-valuemin={0} aria-valuemax={100} aria-label="No activity yet">
                            <div className="talos-segment talos-seg-empty" style={{ width: '100%' }} title="No activity yet" />
                          </div>
                        </>
                      );
                    }
                    const seg = (n: number | null) => (allKnown && total > 0 && n !== null ? Math.max(4, Math.round((n / total) * 100)) : 0);
                    const unknown = !allKnown;
                    return (
                      <>
                        <div className="talos-progress-hero">
                          <div className="talos-progress-number-wrap">
                            <span className="talos-progress-number">{unknown ? '…' : `${total}`}</span>
                            <span className="talos-progress-unit">{unknown ? 'Loading activity…' : 'Verified records'}</span>
                          </div>
                        </div>
                        <div className="talos-segmented-bar" role="progressbar" aria-valuenow={allKnown ? total : 0} aria-valuemin={0} aria-valuemax={Math.max(total, 1)} aria-label="Verified record composition">
                          <div className="talos-segment talos-seg-1" style={{ width: `${seg(inReview)}%` }} title={`${inReview ?? '…'} in review`} />
                          <div className="talos-segment talos-seg-2" style={{ width: `${seg(verified)}%` }} title={`${verified ?? '…'} verified facts`} />
                          <div className="talos-segment talos-seg-3" style={{ width: `${seg(flights)}%` }} title={`${flights ?? '…'} scheduled flights`} />
                        </div>
                        <div className="talos-segment-labels">
                          <span>{inReview ?? '…'}</span>
                          <span>{verified ?? '…'}</span>
                          <span>{flights ?? '…'}</span>
                        </div>
                      </>
                    );
                  })()}

                  {/* 3 Sub-stat Cards */}
                  <div className="talos-stat-boxes-grid">
                    <div
                      className="talos-stat-box"
                      onClick={() => setActiveView('approvals')}
                      onKeyDown={activateOnKey(() => setActiveView('approvals'))}
                      role="button"
                      tabIndex={0}
                      title="Review pending items in approvals queue"
                    >
                      <div className="talos-stat-box-icon talos-icon-review">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="9" x2="15" y2="9"/><line x1="9" y1="13" x2="15" y2="13"/></svg>
                      </div>
                      <span className="talos-stat-box-value">{classifyCount({ loaded: sectionsLoaded.approvals, failed: sectionsFailed.approvals, isLoading: isLoadingBackendData, value: activeOrganization?.id ? pendingApprovals.length : null }).display}</span>
                      <span className="talos-stat-box-desc">In Progress</span>
                    </div>

                    <div
                      className="talos-stat-box"
                      onClick={() => setActiveView('context')}
                      onKeyDown={activateOnKey(() => setActiveView('context'))}
                      role="button"
                      tabIndex={0}
                      title="Inspect verified business facts"
                    >
                      <div className="talos-stat-box-icon talos-icon-verified">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="20 6 9 17 4 12"/></svg>
                      </div>
                      <span className="talos-stat-box-value">{classifyCount({ loaded: sectionsLoaded.facts, failed: sectionsFailed.facts, isLoading: isLoadingBackendData, value: activeOrganization?.id ? profile.facts.length : null }).display}</span>
                      <span className="talos-stat-box-desc">Completed</span>
                    </div>

                    <div
                      className="talos-stat-box"
                      onClick={() => setActiveView('campaigns')}
                      onKeyDown={activateOnKey(() => setActiveView('campaigns'))}
                      role="button"
                      tabIndex={0}
                      title={`View ${sectionsLoaded.campaigns && !sectionsFailed.campaigns ? scheduledCampaigns.length : 'unknown'} scheduled campaign flights`}
                    >
                      <div className="talos-stat-box-icon talos-icon-flights">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                      </div>
                      <span className="talos-stat-box-value">{classifyCount({ loaded: sectionsLoaded.campaigns, failed: sectionsFailed.campaigns, isLoading: isLoadingBackendData, value: activeOrganization?.id ? scheduledCampaigns.length : null }).display}</span>
                      <span className="talos-stat-box-desc">Active Flights</span>
                    </div>
                  </div>
                </div>

                {/* REGION 2 (Col 2, ~44%): Primary Focus Area (Opportunity Hero) */}
                <div className="talos-spatial-panel talos-focus-hero-panel">
                  {showEmptyDashboard ? (
                  <div className="talos-focus-body talos-empty-focus">
                    <div className="talos-focus-tags-row">
                      <span className="talos-badge-pill">Getting started</span>
                    </div>
                    <h4 className="talos-focus-title">Tell Brandzy about your business</h4>
                    <p className="talos-focus-description">
                      This workspace holds no verified business records yet, so there is no priority opportunity to show. Describe your business in one sentence and Brandzy will build your first briefing from what you actually tell it — nothing is guessed.
                    </p>
                    <div className="talos-focus-actions">
                      <button type="button" className="talos-focus-cta-btn" onClick={openBrain}>
                        Open Business Brain →
                      </button>
                      <button type="button" className="talos-focus-evidence-toggle" onClick={() => setActiveView('sources')}>
                        Connect a source ↓
                      </button>
                    </div>
                  </div>
                  ) : (
                  <>
                  <div className="talos-focus-tags-row">
                    <span className="talos-badge-pill">
                      {realOpportunities.length > 0
                        ? realOpportunities[0].category.replace(/_/g, ' ').toUpperCase()
                        : 'No flagged opportunity'}
                    </span>
                    <span className="talos-badge-pill talos-badge-pill--white">
                      {realOpportunities.length > 0 ? 'Top Priority' : 'All clear'}
                    </span>
                  </div>

                  <div className="talos-focus-body">
                    <h4 className="talos-focus-title">
                      {realOpportunities.length > 0
                        ? realOpportunities[0].title
                        : 'No priority opportunity right now'}
                    </h4>
                    <p className="talos-focus-description">
                      {realOpportunities.length > 0 ? (
                        realOpportunities[0].description
                      ) : (
                        <>
                          Nothing in your verified records currently calls for action. Ask Brandzy in Intelligence to scan for opportunities, or connect more sources so findings are grounded in live data — nothing here is guessed.
                        </>
                      )}
                    </p>

                    {realOpportunities.length > 0 ? (
                    <>
                    {/* Signals & Confidence Bar — real opportunity data only */}
                    <div className="talos-focus-meta-row">
                      <div className="talos-meta-item">
                        <span className="talos-meta-label">RECOMMENDED ACTION</span>
                        <div className="talos-inventory-chip">
                          <span className="talos-stock-dot" />
                          <span>{realOpportunities[0].recommendedAction?.previewDescription || 'Authorize governed action'}</span>
                        </div>
                      </div>

                      <div className="talos-meta-item talos-confidence-box">
                        <div className="talos-conf-head">
                          <span className="talos-meta-label">PRIORITY SCORE</span>
                          <span className="talos-conf-percent">{`${realOpportunities[0].priorityScore || 85}/100`}</span>
                        </div>
                        <div className="talos-conf-bar">
                          <div
                            className="talos-conf-fill"
                            style={{
                              width: `${Math.min(100, realOpportunities[0].priorityScore || 85)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Action Button & Progressive Disclosure */}
                    <div className="talos-focus-actions">
                      <button
                        type="button"
                        className="talos-focus-cta-btn"
                        onClick={() => setActiveView('campaigns')}
                      >
                        Review Targeted Campaign →
                      </button>
                      
                      <button
                        type="button"
                        className="talos-focus-evidence-toggle"
                        onClick={() => setShowOpportunityEvidence((prev) => !prev)}
                      >
                        {showOpportunityEvidence ? 'Hide Supporting Evidence ↑' : 'Inspect Supporting Evidence ↓'}
                      </button>
                    </div>
                    </>
                    ) : (
                    <div className="talos-focus-actions">
                      <button type="button" className="talos-focus-cta-btn" onClick={openBrain}>
                        Ask Brandzy for opportunities →
                      </button>
                      <button
                        type="button"
                        className="talos-focus-evidence-toggle"
                        onClick={() => setActiveView('sources')}
                      >
                        Connect a source ↓
                      </button>
                    </div>
                    )}

                    {/* Progressive Disclosure Drawer — real recorded observations only, never illustrative figures */}
                    {realOpportunities.length > 0 && showOpportunityEvidence && (
                      <div className="talos-spatial-evidence-drawer">
                        <div className="talos-spatial-evidence-grid">
                          {realOpportunities[0].evidence?.observations?.length ? (
                            realOpportunities[0].evidence.observations.map((obs: string, idx: number) => (
                              <div key={idx} className="talos-spatial-evi-item">
                                <span className="talos-evi-tag">EMPIRICAL OBSERVATION</span>
                                <p>{obs}</p>
                                <span className="talos-evi-src">
                                  Source: {realOpportunities[0].evidence.source || 'Evidence Ledger'}
                                </span>
                              </div>
                            ))
                          ) : (
                            <div className="talos-spatial-evi-item">
                              <span className="talos-evi-tag">NO RECORDED OBSERVATIONS</span>
                              <p>No supporting observations are recorded for this opportunity yet.</p>
                              <span className="talos-evi-src">Source: Evidence Ledger</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  </>
                  )}
                </div>

                {/* REGION 3 (Col 3, ~28%): Activity Cadence & Telemetry Bar Chart */}
                <div className="talos-spatial-panel talos-activity-panel">
                  <div className="talos-panel-top-row">
                    <span className="talos-panel-label">Activity</span>
                    <div className="talos-pill-dropdown">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                      <span>last 7 days</span>
                    </div>
                  </div>

                  {(() => {
                    const hasTelemetry = realPerformanceSummary != null && (realPerformanceSummary.observationSampleCount ?? 0) > 0;
                    if (showEmptyDashboard || !hasTelemetry) {
                      return (
                        <div className="talos-activity-hero talos-empty-hero">
                          <div className="talos-activity-value-wrap">
                            <span className="talos-activity-value talos-empty-number">—</span>
                            <span className="talos-activity-unit">No marketing telemetry yet</span>
                          </div>
                          <span className="talos-activity-sub">Connect a store to see real order activity. Nothing is estimated.</span>
                        </div>
                      );
                    }
                    const t = realPerformanceSummary.rawTelemetry;
                    const roas = realPerformanceSummary.calculatedKPIs?.roasRatio;
                    const points = (revenueSeries7d ?? []).slice(-7);
                    const max = Math.max(1, ...points.map((p) => p.revenue));
                    const dayLabel = (iso: string) => {
                      const d = new Date(iso);
                      return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { weekday: 'short' });
                    };
                    return (
                      <>
                        <div className="talos-activity-hero">
                          <div className="talos-activity-value-wrap">
                            <span className="talos-activity-value">{t.conversions}</span>
                            <span className="talos-activity-unit">Attributed conversions</span>
                          </div>
                          <span className="talos-activity-sub">
                            {roas != null ? `${roas.toFixed(2)}x ROAS` : 'ROAS unavailable'} · {realPerformanceSummary.observationSampleCount} observations{realPerformanceSummary.isSparseData ? ' · sparse sample' : ''}
                          </span>
                        </div>
                        {points.length > 0 ? (
                          <div className="talos-bar-chart-container">
                            {points.map((p, i) => (
                              <div key={p.date} className={`talos-bar-col${i === points.length - 1 ? ' talos-bar-col--active' : ''}`}>
                                {i === points.length - 1 && roas != null && (
                                  <div className="talos-bar-badge">{roas.toFixed(1)}x ROAS</div>
                                )}
                                <div className="talos-bar-track">
                                  <div
                                    className={`talos-bar-fill${i === points.length - 1 ? ' talos-bar-fill--active' : ''}`}
                                    style={{ height: `${Math.max(4, Math.round((p.revenue / max) * 100))}%` }}
                                  />
                                </div>
                                <span className={`talos-bar-day${i === points.length - 1 ? ' active' : ''}`}>{dayLabel(p.date)}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="talos-activity-sub">Daily breakdown unavailable — aggregates above are real; no daily figures are invented.</span>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* LOWER SPATIAL GRID: 2 Carefully Proportioned Columns */}
              <div className="talos-spatial-row talos-spatial-row-bottom">
                
                {/* REGION 4 (Col 1, ~64%): Upcoming Flights / My Schedule Strip */}
                <div className="talos-spatial-panel talos-schedule-panel">
                  <div className="talos-panel-top-row">
                    <div className="talos-schedule-header-left">
                      <span className="talos-panel-label">My schedule</span>
                      {nextScheduledEvent && (
                        <span className="talos-schedule-next-meta">
                          · Next: {nextScheduledEvent.title} ({nextScheduledEvent.time})
                        </span>
                      )}
                    </div>
                    <div className="talos-schedule-nav-arrows">
                      <button type="button" className="talos-arrow-btn" aria-label="Previous day" title="Previous day">←</button>
                      <span className="talos-schedule-current-tag">Today</span>
                      <button type="button" className="talos-arrow-btn" aria-label="Next day" title="Next day">→</button>
                    </div>
                  </div>

                  <div className="talos-schedule-cards-row">
                    {calendarEvents.length === 0 && activeOrganization?.id && (
                      <div className="talos-flight-card talos-empty-hero">
                        <h5 className="talos-flight-title">No scheduled flights</h5>
                        <div className="talos-flight-footer">
                          <span className="talos-flight-sub">APPROVED WORK APPEARS HERE</span>
                        </div>
                      </div>
                    )}
                    {calendarEvents.slice(0, 3).map((evt, idx) => {
                      const isPending = pendingApprovals.some((a) => a.id === evt.assetId);
                      return (
                        <div
                          key={evt.id}
                          className="talos-flight-card"
                          onClick={() => setSelectedEvent(evt)}
                          onKeyDown={activateOnKey(() => setSelectedEvent(evt))}
                          role="button"
                          tabIndex={0}
                          title={`Inspect flight details for ${evt.title}`}
                        >
                          <div className="talos-flight-time">{evt.time && !/\b[A-Z]{2,5}$/.test(evt.time.trim()) ? `${evt.time} EDT` : (evt.time || '10:00 AM')}</div>
                          <h5 className="talos-flight-title">{evt.title}</h5>
                          <div className="talos-flight-badge-row">
                            <span className={`talos-flight-channel-pill ${evt.channel}`}>
                              {evt.channel === 'instagram' ? 'Instagram' : evt.channel === 'email' ? 'Klaviyo Email' : 'Meta Ads'}
                            </span>
                          </div>
                          <div className="talos-flight-footer">
                            <span className="talos-flight-avatar">
                              {(evt.title || '?').trim().charAt(0).toUpperCase() || '?'}
                            </span>
                            <div className="talos-flight-footer-meta">
                              <span className="talos-flight-actor">
                                {idx === 0 ? 'Approved (v2)' : idx === 1 ? 'Scheduled Flow' : isPending ? 'Approval Gate' : 'Verified Flight'}
                              </span>
                              <span className="talos-flight-sub">{evt.status.toUpperCase()}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* REGION 5 (Col 2, ~36%): By Platform Breakdown */}
                <div className="talos-spatial-panel talos-platform-panel">
                  <div className="talos-panel-top-row">
                    <span className="talos-panel-label">By Platform</span>
                  </div>

                  <div className="talos-platform-list">
                    {(() => {
                      const shopify = integrationsStatus.find((i) => i.provider === 'shopify');
                      const isConnected = shopify?.status === 'connected';
                      return (
                        <div className="talos-platform-item">
                          <div className="talos-platform-item-left">
                            <span className="talos-platform-check" style={{ color: isConnected ? '#86efac' : 'rgba(255, 255, 255, 0.3)' }}>
                              {isConnected ? '✓' : '○'}
                            </span>
                            <div>
                              <div className="talos-platform-name">Shopify Storefront</div>
                              <div className="talos-platform-sub">Catalog &amp; Inventory</div>
                            </div>
                          </div>
                          <span className="talos-platform-metric">
                            {isConnected ? `${profile.products.length || 'Active'} SKUs Synced` : 'Not Connected'}
                          </span>
                        </div>
                      );
                    })()}

                    {(() => {
                      // Meta Ads is a live connector: report its real state
                      // rather than a stale roadmap label.
                      const meta = integrationsStatus.find((i) => i.provider === 'meta_ads');
                      const label =
                        meta?.status === 'connected' || meta?.status === 'active'
                          ? 'Connected'
                          : meta?.status === 'error'
                            ? 'Needs attention'
                            : meta?.status === 'unavailable'
                              ? 'Unavailable'
                              : 'Not Connected';
                      const connected = meta?.status === 'connected' || meta?.status === 'active';
                      return (
                        <div className={`talos-platform-item${connected ? '' : ' talos-platform-item--muted'}`}>
                          <div className="talos-platform-item-left">
                            <span className="talos-platform-check" style={{ color: connected ? '#86efac' : 'rgba(255, 255, 255, 0.3)' }}>
                              {connected ? '✓' : '○'}
                            </span>
                            <div>
                              <div className="talos-platform-name">Meta Ads Manager</div>
                              <div className="talos-platform-sub">Direct Marketing API</div>
                            </div>
                          </div>
                          <span className="talos-platform-metric">{label}</span>
                        </div>
                      );
                    })()}

                    <div className="talos-platform-item talos-platform-item--muted">
                      <div className="talos-platform-item-left">
                        <span className="talos-platform-check" style={{ color: 'rgba(255, 255, 255, 0.3)' }}>○</span>
                        <div>
                          <div className="talos-platform-name">Google Analytics 4</div>
                          <div className="talos-platform-sub">Web Telemetry &amp; Attribution</div>
                        </div>
                      </div>
                      <span className="talos-platform-metric">Pending Setup</span>
                    </div>

                    <div className="talos-platform-item">
                      <div className="talos-platform-item-left">
                        <span className="talos-platform-check" style={{ color: realPerformanceSummary && (realPerformanceSummary.observationSampleCount ?? 0) > 0 ? '#86efac' : 'rgba(255, 255, 255, 0.3)' }}>
                          {realPerformanceSummary && (realPerformanceSummary.observationSampleCount ?? 0) > 0 ? '✓' : '○'}
                        </span>
                        <div>
                          <div className="talos-platform-name">Attribution Telemetry</div>
                          <div className="talos-platform-sub">Deterministic Model</div>
                        </div>
                      </div>
                      <span className="talos-platform-metric">
                        {realPerformanceSummary && (realPerformanceSummary.observationSampleCount ?? 0) > 0
                          ? `${realPerformanceSummary.observationSampleCount} observations${realPerformanceSummary.isSparseData ? ' · sparse' : ''}`
                          : 'No observations'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW: MASTER INTELLIGENCE ENGINE & SYSTEM ARCHITECTURE */}
          {activeView === 'intelligence' && (
            <div className="talos-stage-view talos-view-intelligence">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Master Intelligence Engine</h3>
                  <p className="talos-view-subtitle">
                    Closed-loop operating engine: Understand → Investigate → Discover → Evaluate → Prioritize → Plan → Approve → Execute → Verify → Learn.
                  </p>
                </div>
                <div className="talos-header-actions">
                  <span className="talos-pill-tag">Context v{profile.version || 1}</span>
                  <span className="talos-pill-tag" style={{ borderColor: 'rgba(255, 255, 255, 0.2)', color: '#ffffff' }}>
                    Deep Analysis Active
                  </span>
                  <span className="talos-sample-data-pill">Owner Approval Required</span>
                </div>
              </div>

              {/* Conversational intelligence: talk or type, multilingual, grounded */}
              <TalosConversation />

              {/* 4-Pillar Status Metric Strip (macOS restrained design, no nested box clutter) */}
              <div className="talos-summary-strip" role="group" aria-label="Intelligence Engine Overview">
                <div className="talos-summary-cell">
                  <span className="talos-summary-label">CANONICAL CONTEXT</span>
                  <span className="talos-summary-val">v{profile.version || 1} Grounded</span>
                  <span className="talos-summary-meta">{profile.facts.length} verified facts &amp; constraints</span>
                </div>
                <div className="talos-summary-cell">
                  <span className="talos-summary-label">ANALYSIS COVERAGE</span>
                  <span className="talos-summary-val">Concurrent Evidence Checks</span>
                  <span className="talos-summary-meta">Independent checks run together</span>
                </div>
                <div className="talos-summary-cell">
                  <span className="talos-summary-label">NEEDS-BASED PRICING</span>
                  <span className="talos-summary-val">{formatMoney(intelCurrency === 'INR' ? 899 : 199, intelCurrency)} Starter</span>
                  <span className="talos-summary-meta">Priced to sustain quality support</span>
                </div>
                <div className="talos-summary-cell">
                  <span className="talos-summary-label">GOVERNED EXECUTION</span>
                  <span className="talos-summary-val">Owner Gate Active</span>
                  <span className="talos-summary-meta">Nothing publishes without your approval</span>
                </div>
              </div>

              {/* Operating Loop Sequential Workflow Banner */}
              <div className="talos-operating-loop-strip">
                <span className="talos-loop-label">OPERATING LOOP:</span>
                <div className="talos-loop-steps">
                  <span className="talos-loop-step active">01 Understand</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step active">02 Investigate</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step active">03 Discover</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step active">04 Evaluate</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step active">05 Prioritize</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step active">06 Plan</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step gate">07 Approve</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step">08 Execute</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step">09 Verify</span>
                  <span className="talos-loop-arrow">→</span>
                  <span className="talos-loop-step">10 Learn</span>
                </div>
              </div>

              {/* SECTION A: PARALLEL SPECIALIST DAG & SPECIALIST INSPECTOR */}
              <div className="talos-intel-grid">
                {/* Left: Topological Execution Tiers */}
                <div className="talos-panel-card talos-dag-panel">
                  <div className="talos-panel-header">
                    <div>
                      <span className="talos-panel-title">Topological Execution DAG</span>
                      <span className="talos-panel-caption">Independent specialists run concurrently; dependent specialists wait for verified inputs</span>
                    </div>
                    <span className="talos-status-pill">Parallel Bounded</span>
                  </div>

                  <div className="talos-dag-tiers">
                    {/* Tier 0 */}
                    <div className="talos-dag-tier">
                      <div className="talos-tier-header">
                        <span className="talos-tier-badge">Tier 0 · Parallel Independent</span>
                        <span className="talos-tier-note">Zero prerequisites · Runs immediately in parallel</span>
                      </div>
                      <div className="talos-tier-nodes">
                        {['BusinessAnalyst', 'CustomerAudienceAnalyst', 'CommerceAnalyst', 'RiskPolicyAnalyst'].map((sName) => (
                          <button
                            key={sName}
                            type="button"
                            className={`talos-dag-node ${selectedSpecialistName === sName ? 'is-selected' : ''}`}
                            onClick={() => setSelectedSpecialistName(sName)}
                          >
                            <span className="talos-node-dot" />
                            <span className="talos-node-name">{sName.replace('Analyst', '')}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Tier 1 */}
                    <div className="talos-dag-tier">
                      <div className="talos-tier-header">
                        <span className="talos-tier-badge">Tier 1 · Strategy &amp; Opportunity</span>
                        <span className="talos-tier-note">Depends on Tier 0 verified catalog, audience &amp; constraints</span>
                      </div>
                      <div className="talos-tier-nodes">
                        {['MarketingStrategist', 'OpportunityDetector', 'PricingPackagingAnalyst', 'ResourceBudgetAnalyst'].map((sName) => (
                          <button
                            key={sName}
                            type="button"
                            className={`talos-dag-node ${selectedSpecialistName === sName ? 'is-selected' : ''}`}
                            onClick={() => setSelectedSpecialistName(sName)}
                          >
                            <span className="talos-node-dot" />
                            <span className="talos-node-name">{sName.replace('Analyst', '')}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Tier 2 */}
                    <div className="talos-dag-tier">
                      <div className="talos-tier-header">
                        <span className="talos-tier-badge">Tier 2 · Creative &amp; Telemetry</span>
                        <span className="talos-tier-note">Depends on Tier 1 strategy pillars &amp; channel selection</span>
                      </div>
                      <div className="talos-tier-nodes">
                        {['ContentIntelligence', 'CampaignPerformanceAnalyst', 'MeasurementAnalyst'].map((sName) => (
                          <button
                            key={sName}
                            type="button"
                            className={`talos-dag-node ${selectedSpecialistName === sName ? 'is-selected' : ''}`}
                            onClick={() => setSelectedSpecialistName(sName)}
                          >
                            <span className="talos-node-dot" />
                            <span className="talos-node-name">{sName.replace('Analyst', '')}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Tier 3 */}
                    <div className="talos-dag-tier" style={{ borderBottom: 'none' }}>
                      <div className="talos-tier-header">
                        <span className="talos-tier-badge" style={{ background: 'rgba(255, 255, 255, 0.08)', color: '#ffffff' }}>
                          Tier 3 · Reconciliation &amp; Governance
                        </span>
                        <span className="talos-tier-note">Evidence validation · Deduplication · Owner authorization gate</span>
                      </div>
                      <div className="talos-tier-nodes">
                        <div className="talos-dag-governance-chip">Reconciliation Engine (Validated)</div>
                        <div className="talos-dag-governance-chip">Decision Optimizer (Margin Floor)</div>
                        <div className="talos-dag-governance-chip" style={{ borderColor: 'rgba(255, 255, 255, 0.25)', color: '#ffffff' }}>
                          Governed Execution State Machine
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right: Specialist Inspector Detail */}
                <div className="talos-panel-card talos-specialist-inspector">
                  <div className="talos-panel-header">
                    <div>
                      <span className="talos-panel-title">Specialist Detail: {selectedSpecialistName}</span>
                      <span className="talos-panel-caption">Grounded findings, evidence references, and proposed actions</span>
                    </div>
                    <span className="talos-status-pill" style={{ color: '#ffffff' }}>Completed</span>
                  </div>

                  <div className="talos-inspector-content">
                    {selectedSpecialistName === 'MarketingStrategist' && (
                      <div className="talos-inspector-block">
                        <h4 className="talos-inspector-heading">Disciplined Channel Recommendation</h4>
                        <div className="talos-inspector-channels">
                          <div className="talos-channel-recom-box active">
                            <strong>Instagram (Active Primary)</strong>
                            <p>High visual suitability for craft storytelling and product aesthetic demonstrations.</p>
                          </div>
                          <div className="talos-channel-recom-box active">
                            <strong>Email Marketing (Active Primary)</strong>
                            <p>Highest owned-channel margin with zero incremental ad spend per campaign dispatch.</p>
                          </div>
                          <div className="talos-channel-recom-box deferred">
                            <strong>TikTok (Deferred)</strong>
                            <p>High continuous video production requirement exceeds the current 10-12 hours/week operational staffing capacity.</p>
                          </div>
                          <div className="talos-channel-recom-box deferred">
                            <strong>Meta Ads (Deferred)</strong>
                            <p>Monthly ad budget below the optimal learning phase threshold ($15-$20/day). Defer until organic conversion baseline is established.</p>
                          </div>
                        </div>
                      </div>
                    )}

                    {selectedSpecialistName === 'CommerceAnalyst' && (
                      <div className="talos-inspector-block">
                        <h4 className="talos-inspector-heading">Catalog &amp; Inventory Availability</h4>
                        <div className="talos-inspector-stat-grid">
                          <div className="talos-stat-cell">
                            <span className="talos-stat-cell-label">IN-STOCK SKUS</span>
                            <span className="talos-stat-cell-val">{profile.products.length} Products</span>
                          </div>
                          <div className="talos-stat-cell">
                            <span className="talos-stat-cell-label">HERO INVENTORY</span>
                            <span className="talos-stat-cell-val">45 Units Available</span>
                          </div>
                        </div>
                        <div className="talos-policy-guard-note">
                          <strong style={{ color: '#ffffff' }}>Stockout Protection Rule:</strong> Products with 0 inventory are deterministically blocked from active paid promotion.
                        </div>
                      </div>
                    )}

                    {selectedSpecialistName === 'BusinessAnalyst' && (
                      <div className="talos-inspector-block">
                        <h4 className="talos-inspector-heading">Capacity &amp; Operating Model</h4>
                        <p style={{ fontSize: '13px', color: 'rgba(255, 255, 255, 0.7)', lineHeight: 1.55 }}>
                          Operating within India (INR) with 3 dedicated team members and 10-12 hours/week marketing allotment. Target growth is 25% with minimum 65% gross margin defense.
                        </p>
                      </div>
                    )}

                    {selectedSpecialistName === 'RiskPolicyAnalyst' && (
                      <div className="talos-inspector-block">
                        <h4 className="talos-inspector-heading">Regulatory &amp; Governance Guardrails</h4>
                        <ul className="talos-bullet-list">
                          <li><strong>DPDP Act Compliance:</strong> Active purpose-specific consent ledger &amp; right-to-erasure workflows enabled.</li>
                          <li><strong>Human Approval Gate:</strong> Zero autonomous external publications or charges without owner digital signature.</li>
                        </ul>
                      </div>
                    )}

                    {selectedSpecialistName !== 'MarketingStrategist' &&
                      selectedSpecialistName !== 'CommerceAnalyst' &&
                      selectedSpecialistName !== 'BusinessAnalyst' &&
                      selectedSpecialistName !== 'RiskPolicyAnalyst' && (
                        <div className="talos-inspector-block">
                          <h4 className="talos-inspector-heading">Specialist Findings &amp; Grounding</h4>
                          <p style={{ fontSize: '13px', color: 'rgba(255, 255, 255, 0.7)', lineHeight: 1.55 }}>
                            Analyzed context snapshot with 100% confidence. Evidence references verified against active inventory and verified customer journey telemetry.
                          </p>
                        </div>
                      )}
                  </div>
                </div>
              </div>

              {/* SECTION B: DETERMINISTIC PRICING CALCULATOR & NEEDS-BASED PACKAGING */}
              <div className="talos-panel-card talos-pricing-calc-panel">
                <div className="talos-panel-header">
                  <div>
                    <span className="talos-panel-title">Deterministic Needs-Based Pricing Calculator</span>
                    <span className="talos-panel-caption">
                      Estimates the cost to serve you, applies a sustainability margin, and compares with standard plans
                    </span>
                  </div>
                  {/* Currency Switcher */}
                  <div className="talos-calc-currency-toggle">
                    <button
                      type="button"
                      className={`talos-calc-curr-btn ${intelCurrency === 'INR' ? 'active' : ''}`}
                      onClick={() => setDisplayCurrency('INR').catch(() => {})}
                    >
                      India (INR ₹)
                    </button>
                    <button
                      type="button"
                      className={`talos-calc-curr-btn ${intelCurrency === 'USD' ? 'active' : ''}`}
                      onClick={() => setDisplayCurrency('USD').catch(() => {})}
                    >
                      International (USD $)
                    </button>
                  </div>
                </div>

                <div className="talos-calc-body">
                  <div className="talos-calc-grid">
                    {/* Cost Breakdown */}
                    <div className="talos-calc-subcol">
                      <span className="talos-subcol-title">ESTIMATED COST TO SERVE</span>
                      <div className="talos-calc-line-item">
                        <span>Base Compute &amp; Snapshot Memory</span>
                        <strong>{formatMoney(intelCurrency === 'INR' ? 150 : 35, intelCurrency)}</strong>
                      </div>
                      <div className="talos-calc-line-item">
                        <span>Campaign Synthesis (3 Flights)</span>
                        <strong>{formatMoney(intelCurrency === 'INR' ? 105 : 24, intelCurrency)}</strong>
                      </div>
                      <div className="talos-calc-line-item">
                        <span>Storefront &amp; Channel Sync (2 Channels)</span>
                        <strong>{formatMoney(intelCurrency === 'INR' ? 50 : 10, intelCurrency)}</strong>
                      </div>
                      <div className="talos-calc-line-item total">
                        <span>Total Estimated Cost to Serve</span>
                        <strong>{formatMoney(intelCurrency === 'INR' ? 305 : 69, intelCurrency)} / mo</strong>
                      </div>
                    </div>

                    {/* Margin Floor Rule */}
                    <div className="talos-calc-subcol">
                      <span className="talos-subcol-title">SUSTAINABILITY CONSTRAINT</span>
                      <div className="talos-calc-line-item">
                        <span>Approved Target Gross Margin</span>
                        <strong style={{ color: '#ffffff' }}>65.0%</strong>
                      </div>
                      <div className="talos-calc-line-item">
                        <span>Margin Formula</span>
                        <span style={{ fontSize: '11px', fontFamily: 'monospace' }}>Cost / (1 - 0.65)</span>
                      </div>
                      <div className="talos-calc-line-item total">
                        <span>Minimum Sustainable Price (Floor)</span>
                        <strong style={{ color: '#ffffff' }}>
                          {formatMoney(intelCurrency === 'INR' ? 871 : 197, intelCurrency)} / mo
                        </strong>
                      </div>
                    </div>

                    {/* Plan Comparison */}
                    <div className="talos-calc-subcol">
                      <span className="talos-subcol-title">HONEST PLAN COMPARISON</span>
                      <div className="talos-plan-comp-box recommended">
                        <div className="talos-comp-badge">RECOMMENDED FOR YOUR NEEDS</div>
                        <span className="talos-comp-name">Essential Package</span>
                        <span className="talos-comp-price">{formatMoney(intelCurrency === 'INR' ? 871 : 197, intelCurrency)}<small>/mo</small></span>
                        <p>Essential capabilities: Context v1, 3 campaign flights, owner approval gate, Shopify sync.</p>
                      </div>

                      <div className="talos-plan-comp-box standard">
                        <div className="talos-comp-badge">STANDARD PLAN</div>
                        <span className="talos-comp-name">Brandzy Starter</span>
                        <span className="talos-comp-price">{formatMoney(intelCurrency === 'INR' ? 899 : 199, intelCurrency)}<small>/mo</small></span>
                        <p>Includes complete Starter capacity with pre-provisioned resource buffer.</p>
                      </div>
                    </div>
                  </div>

                  {/* Capability Classification */}
                  <div className="talos-capabilities-breakdown">
                    <div className="talos-cap-pill essential">
                      <span className="dot" />
                      <span>Essential: Business Profile, Strategy, Catalog Sync, Governance Gate</span>
                    </div>
                    <div className="talos-cap-pill optional">
                      <span className="dot" />
                      <span>Optional: Multi-channel Calendar, Performance Telemetry</span>
                    </div>
                    <div className="talos-cap-pill deferred">
                      <span className="dot" />
                      <span>Deferred: Automated Storefront Uplift Mutation (Requires Premium ₹2,999)</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* SECTION C: EVIDENCE PROVENANCE & OUTCOME TELEMETRY */}
              <div className="talos-two-col-grid" style={{ marginTop: '16px' }}>
                {/* Left: 7 Core Evidence Questions */}
                <div className="talos-panel-card">
                  <div className="talos-panel-header">
                    <div>
                      <span className="talos-panel-title">Evidence &amp; Provenance Ledger</span>
                      <span className="talos-panel-caption">Grounded answers to the 7 core evidence criteria</span>
                    </div>
                    <span className="talos-status-pill">High Reliability</span>
                  </div>
                  <div className="talos-evidence-answers-list">
                    <div className="talos-evidence-item">
                      <strong>1. What did Brandzy observe?</strong>
                      <p>Warehouse inventory has 45 units available of Precision Ceramic Brewer with zero scheduled active campaign flights.</p>
                    </div>
                    <div className="talos-evidence-item">
                      <strong>2. Which source supports the observation?</strong>
                      <p>Shopify Authenticated Inventory Sync API (Verified 24-hour freshness window).</p>
                    </div>
                    <div className="talos-evidence-item">
                      <strong>3. What reasoning connects evidence to recommendation?</strong>
                      <p>Unadvertised inventory ties up working capital. A 3-part campaign flight accelerates inventory velocity.</p>
                    </div>
                    <div className="talos-evidence-item">
                      <strong>4. What is uncertain &amp; what assumptions remain?</strong>
                      <p>Attribution uncertainty is estimated at 18% due to organic baseline traffic. Pricing stability assumed.</p>
                    </div>
                  </div>
                </div>

                {/* Right: Outcome Learning & Attribution Discipline */}
                <div className="talos-panel-card">
                  <div className="talos-panel-header">
                    <div>
                      <span className="talos-panel-title">Outcome Measurement &amp; Learning</span>
                      <span className="talos-panel-caption">Strict separation of correlation from causation</span>
                    </div>
                    <span className="talos-status-pill" style={{ color: '#ffffff' }}>Empirical</span>
                  </div>
                  <div className="talos-outcome-box">
                    <div className="talos-outcome-metric-row">
                      <div className="talos-outcome-metric">
                        <span>BASELINE ORDERS</span>
                        <strong>20 Orders</strong>
                      </div>
                      <div className="talos-outcome-metric">
                        <span>OBSERVED POST-FLIGHT</span>
                        <strong style={{ color: '#ffffff' }}>29 Orders (+45%)</strong>
                      </div>
                      <div className="talos-outcome-metric">
                        <span>ATTRIBUTION UNCERTAINTY</span>
                        <strong style={{ color: 'rgba(255, 255, 255, 0.7)' }}>18.0% Discount</strong>
                      </div>
                    </div>
                    <div className="talos-causation-note">
                      <strong>Scientific Discipline Note:</strong> Brandzy discounts raw net lift by 18% to account for baseline seasonal demand. Correlation does not equal exclusive causation. Learnings update contextual opportunity weights for future iterations.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: BUSINESS CONTEXT (Editorial Workspace, No Nested Box Clutter) */}
          {activeView === 'context' && (
            <div className="talos-stage-view talos-view-context">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Canonical Business Profile</h3>
                  <p className="talos-view-subtitle">
                    The persistent truth layer. Strategic planning and creative generation are strictly constrained by these confirmed facts.
                  </p>
                </div>
                <div className="talos-header-actions" style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="talos-btn-primary-sm"
                    onClick={() => {
                      setProfileFormData({
                        name: profile.name,
                        industry: profile.industry,
                        positioning: profile.positioning,
                        brandVoice: profile.brandVoice,
                        targetAudience: profile.targetAudience,
                        monthlyBudget: profile.monthlyBudget,
                      });
                      setIsEditingProfile(true);
                    }}
                  >
                    Edit Profile
                  </button>
                  <button
                    type="button"
                    className="talos-btn-secondary-sm"
                    onClick={() => setIsAddingFact(true)}
                  >
                    + Add Fact / Assumption
                  </button>
                  <span className="talos-pill-tag">Version {profile.version || 1}</span>
                </div>
              </div>

              {/* Profile Readout (Clean Editorial Hierarchy, No Bulky Card Container) */}
              <div className="talos-profile-readout-strip">
                <div className="talos-section-subhead">CANONICAL IDENTITY &amp; GOVERNANCE CONSTRAINTS</div>
                <div className="talos-profile-fields-grid">
                  <div className="talos-field-block">
                    <label>BUSINESS IDENTITY &amp; INDUSTRY</label>
                    <p>{profile.name} — {profile.industry}</p>
                  </div>
                  <div className="talos-field-block">
                    <label>BUDGET CONSTRAINT</label>
                    <p>{profile.monthlyBudget || 'Flexible / Organic (Unconstrained)'}</p>
                  </div>
                  <div className="talos-field-block talos-field-full">
                    <label>BRAND POSITIONING</label>
                    <p>{profile.positioning}</p>
                  </div>
                  <div className="talos-field-block">
                    <label>BRAND VOICE GUIDELINES</label>
                    <p>{profile.brandVoice}</p>
                  </div>
                  <div className="talos-field-block">
                    <label>TARGET AUDIENCE DEMOGRAPHIC</label>
                    <p>{profile.targetAudience}</p>
                  </div>
                </div>
              </div>

              {/* Facts & Catalogue (Streamlined Two-Column Layout, Unnecessary Cards Removed) */}
              <div className="talos-two-col-grid" style={{ marginTop: '8px' }}>
                {/* Left Column: Confirmed Business Facts */}
                <div className="talos-context-column">
                  <div className="talos-column-header">
                    <div>
                      <span className="talos-column-title">Confirmed Business Facts</span>
                      <span className="talos-column-sub">Verified merchant source · 100% confidence rating</span>
                    </div>
                    <span className="talos-pill-tag">
                      {profile.facts.filter((f) => f.type === 'confirmed_fact').length} Verified
                    </span>
                  </div>
                  <div className="talos-facts-list">
                    {profile.facts
                      .filter((f) => f.type === 'confirmed_fact')
                      .map((fact) => (
                        <div key={fact.id} className="talos-fact-item">
                          <span className="talos-fact-cat">{fact.category}</span>
                          <p>{fact.statement}</p>
                          <span className="talos-fact-meta">Verified merchant source · 100% confidence</span>
                        </div>
                      ))}
                  </div>
                </div>

                {/* Right Column: Working Assumptions & Connected Catalogue */}
                <div className="talos-context-column">
                  <div className="talos-column-header">
                    <div>
                      <span className="talos-column-title">Working Assumptions &amp; Hypotheses</span>
                      <span className="talos-column-sub">Inferred angles requiring empirical validation</span>
                    </div>
                    <span className="talos-pill-tag talos-pill-tag--warning">Requires Testing</span>
                  </div>
                  <div className="talos-facts-list">
                    {profile.facts
                      .filter((f) => f.type === 'working_assumption')
                      .map((fact) => (
                        <div key={fact.id} className="talos-fact-item assumption">
                          <span className="talos-fact-cat">{fact.category}</span>
                          <p>{fact.statement}</p>
                          <span className="talos-fact-meta">
                            Inferred hypothesis · {(fact.confidence * 100).toFixed(0)}% confidence
                          </span>
                        </div>
                      ))}
                  </div>

                  <div className="talos-catalog-strip" style={{ marginTop: '16px' }}>
                    <div className="talos-column-header" style={{ paddingBottom: '8px' }}>
                      <span className="talos-column-title" style={{ fontSize: '11px' }}>Shopify Synced Catalogue</span>
                      <span className="talos-pill-tag">Read-Only</span>
                    </div>
                    <div className="talos-product-list-rows">
                      {profile.products.map((p) => (
                        <div key={p.id} className="talos-product-row-item">
                          <span>{p.title}</span>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <strong style={{ color: '#ffffff' }}>{productPriceText(p.price)}</strong>
                            <small style={{ color: 'rgba(255, 255, 255, 0.4)' }}>({p.inventory} in stock)</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Edit Profile Modal */}
              {isEditingProfile && (
                <div className="talos-detail-modal-backdrop" onClick={() => setIsEditingProfile(false)}>
                  <div className="talos-detail-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <h3>Edit Business Profile (v{profile.version || 1})</h3>
                      <button type="button" className="talos-close-btn" onClick={() => setIsEditingProfile(false)}>✕</button>
                    </div>
                    <form onSubmit={handleSaveProfile}>
                      <div className="talos-modal-body">
                        <div className="talos-form-group">
                          <label>Business Name</label>
                          <input
                            type="text"
                            className="talos-input"
                            value={profileFormData.name}
                            onChange={(e) => setProfileFormData({ ...profileFormData, name: e.target.value })}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Industry</label>
                          <input
                            type="text"
                            className="talos-input"
                            value={profileFormData.industry}
                            onChange={(e) => setProfileFormData({ ...profileFormData, industry: e.target.value })}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Brand Positioning</label>
                          <textarea
                            className="talos-textarea"
                            value={profileFormData.positioning}
                            onChange={(e) => setProfileFormData({ ...profileFormData, positioning: e.target.value })}
                            rows={3}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Brand Voice Guidelines</label>
                          <textarea
                            className="talos-textarea"
                            value={profileFormData.brandVoice}
                            onChange={(e) => setProfileFormData({ ...profileFormData, brandVoice: e.target.value })}
                            rows={3}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Target Audience Demographic</label>
                          <textarea
                            className="talos-textarea"
                            value={profileFormData.targetAudience}
                            onChange={(e) => setProfileFormData({ ...profileFormData, targetAudience: e.target.value })}
                            rows={2}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Budget Constraints (Optional)</label>
                          <input
                            type="text"
                            className="talos-input"
                            placeholder="e.g. Flexible / Organic, or $5,000 / month"
                            value={profileFormData.monthlyBudget}
                            onChange={(e) => setProfileFormData({ ...profileFormData, monthlyBudget: e.target.value })}
                          />
                        </div>
                      </div>
                      <div className="talos-modal-footer">
                        <button type="button" className="talos-btn-secondary-sm" onClick={() => setIsEditingProfile(false)}>Cancel</button>
                        <button type="submit" className="talos-btn-primary-sm">Save &amp; Increment Version</button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {/* Add Fact / Assumption Modal */}
              {isAddingFact && (
                <div className="talos-detail-modal-backdrop" onClick={() => setIsAddingFact(false)}>
                  <div className="talos-detail-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <h3>Add Fact or Working Assumption</h3>
                      <button type="button" className="talos-close-btn" onClick={() => setIsAddingFact(false)}>✕</button>
                    </div>
                    <form onSubmit={handleAddFact}>
                      <div className="talos-modal-body">
                        <div className="talos-form-group">
                          <label>Category</label>
                          <select
                            className="talos-select"
                            value={newFactData.category}
                            onChange={(e) => setNewFactData({ ...newFactData, category: e.target.value })}
                          >
                            <option value="Product & Clinical">Product &amp; Clinical</option>
                            <option value="Unit Economics">Unit Economics</option>
                            <option value="Channel Constraint">Channel Constraint</option>
                            <option value="Customer Behavior">Customer Behavior</option>
                            <option value="Audience Insight">Audience Insight</option>
                          </select>
                        </div>
                        <div className="talos-form-group">
                          <label>Statement</label>
                          <textarea
                            className="talos-textarea"
                            value={newFactData.statement}
                            onChange={(e) => setNewFactData({ ...newFactData, statement: e.target.value })}
                            placeholder="e.g. Return on ad spend target must remain above 2.4x to preserve unit economics."
                            rows={3}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Fact Classification</label>
                          <select
                            className="talos-select"
                            value={newFactData.type}
                            onChange={(e) =>
                              setNewFactData({
                                ...newFactData,
                                type: e.target.value as any,
                                confidence: e.target.value === 'confirmed_fact' ? 1.0 : 0.8,
                              })
                            }
                          >
                            <option value="confirmed_fact">Confirmed Fact (100% Verified Merchant Truth)</option>
                            <option value="working_assumption">Working Assumption (Requires Empirical Validation)</option>
                          </select>
                        </div>
                        {newFactData.type === 'working_assumption' && (
                          <div className="talos-form-group">
                            <label>Confidence Score (0.10 to 0.99)</label>
                            <input
                              type="number"
                              step="0.05"
                              min="0.1"
                              max="0.99"
                              className="talos-input"
                              value={newFactData.confidence}
                              onChange={(e) => setNewFactData({ ...newFactData, confidence: parseFloat(e.target.value) })}
                              required
                            />
                          </div>
                        )}
                      </div>
                      <div className="talos-modal-footer">
                        <button type="button" className="talos-btn-secondary-sm" onClick={() => setIsAddingFact(false)}>Cancel</button>
                        <button type="submit" className="talos-btn-primary-sm">Add to Context</button>
                      </div>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SOURCES: connected business data, what Brandzy has learned, and
              evidence-backed recommendations awaiting the owner's decision. */}
          {activeView === 'sources' && (
            <div className="talos-stage-view talos-view-sources">
              <TalosSourcesPanel />
            </div>
          )}

          {/* VIEW 3: STRATEGY (Pillars follow Reference Card Model, Redundant Panels Removed) */}
          {activeView === 'strategy' && (
            <div className="talos-stage-view talos-view-strategy">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">{strategy.title}</h3>
                  <p className="talos-view-subtitle">
                    Grounded in Profile v{strategy.profileVersion}. Actionable objectives, messaging pillars, and channel cadences.
                  </p>
                </div>
                <div className="talos-header-actions" style={{ display: 'flex', gap: '8px' }}>
                  <span className="talos-status-pill">Active Plan</span>
                  <span className="talos-pill-tag">Profile v{strategy.profileVersion} Grounded</span>
                </div>
              </div>

              {/* Growth Brief (Phase 3): persistent, versioned, evidence-backed.
                  The strategy sections below remain the sample baseline; the
                  Brief is the merchant's own intelligence artifact. */}
              <TalosGrowthBrief onDiscuss={() => setActiveView('intelligence')} />

              {/* Strategic Objectives (Flat Editorial Readout, No Boxed Card) */}
              <div className="talos-strategy-section">
                <div className="talos-section-subhead">STRATEGIC OBJECTIVES</div>
                <div className="talos-objectives-list">
                  {strategy.objectives.map((obj, i) => (
                    <div key={i} className="talos-obj-row">
                      <span className="talos-obj-idx">0{i + 1}</span>
                      <p>{obj}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Core Messaging Pillars (Applying the Reference Card Model: Visual Header → Title → Concise Explanation) */}
              <div className="talos-strategy-section" style={{ marginTop: '12px' }}>
                <div className="talos-section-subhead">CORE MESSAGING PILLARS</div>
                <div className="talos-pillars-grid">
                  {strategy.messagingPillars.map((p, i) => (
                    <div key={i} className="talos-pillar-card">
                      {/* Substantial Visual Header Area */}
                      <div className="talos-pillar-visual">
                        <span className="talos-pillar-num">PILLAR 0{i + 1}</span>
                        <span className="talos-pillar-badge">
                          {i === 0 ? 'Clinical Efficacy' : i === 1 ? 'Ingredient Story' : 'Skin Barrier Health'}
                        </span>
                      </div>
                      {/* Prominent Title */}
                      <h4 className="talos-pillar-title">{p.title}</h4>
                      {/* Concise Explanation */}
                      <p className="talos-pillar-desc">{p.description}</p>
                      <div className="talos-pillar-angle-box">
                        <label>Sample Creative Hook:</label>
                        <span>"{p.sampleAngle}"</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Channel Cadence & Success Targets (Clean Two-Column Operational Table) */}
              <div className="talos-two-col-grid" style={{ marginTop: '16px' }}>
                <div className="talos-strategy-column">
                  <div className="talos-section-subhead">CHANNEL CADENCE &amp; FOCUS</div>
                  <div className="talos-channel-recs">
                    {strategy.channelRecommendations.map((cr, i) => (
                      <div key={i} className="talos-channel-rec-item">
                        <div className="talos-channel-rec-top">
                          <strong>{cr.channel}</strong>
                          <span className="talos-pill-tag">{cr.cadence}</span>
                        </div>
                        <p>{cr.focus}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="talos-strategy-column">
                  <div className="talos-section-subhead">SUCCESS TARGETS &amp; EXPLICIT RATIONALE</div>
                  <div className="talos-metrics-list">
                    {strategy.successMetrics.map((sm, i) => (
                      <div key={i} className="talos-metric-item">
                        <div className="talos-metric-item-top">
                          <span>{sm.metric}</span>
                          <strong>{sm.target}</strong>
                        </div>
                        <p>{sm.rationale}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 4: CAMPAIGNS (Clean Operational Ledger, No Nested Box Clutter) */}
          {activeView === 'campaigns' && (
            <div className="talos-stage-view talos-view-campaigns">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Marketing Campaigns</h3>
                  <p className="talos-view-subtitle">
                    Select a campaign to inspect its objectives, budget allocation, and associated creative assets.
                  </p>
                </div>
                <div className="talos-header-actions" style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="talos-btn-primary-sm"
                    onClick={() => setIsAddingCampaign(true)}
                  >
                    + New Campaign Flight
                  </button>
                  <span className="talos-pill-tag">{campaigns.length} Total Campaigns</span>
                </div>
              </div>

              {/* Clean Operational Campaign Ledger (Flat Rows, No Box-in-Box Nesting) */}
              <div className="talos-campaigns-ledger">
                {campaigns.map((cmp) => (
                  <div
                    key={cmp.id}
                    className={`talos-campaign-ledger-row ${selectedCampaign?.id === cmp.id ? 'selected' : ''}`}
                    onClick={() => setSelectedCampaign(cmp)}
                    onKeyDown={activateOnKey(() => setSelectedCampaign(cmp))}
                    role="button"
                    tabIndex={0}
                    title="Click to inspect campaign flight details"
                  >
                    <div className="talos-cmp-primary-col">
                      <div className="talos-cmp-title-line">
                        <h4>{cmp.name}</h4>
                        <span className={`talos-badge-status ${cmp.status}`}>{cmp.status}</span>
                      </div>
                      <p className="talos-cmp-objective">{cmp.objective}</p>
                      <span className="talos-cmp-product-tag">Target: {cmp.featuredProduct}</span>
                    </div>

                    <div className="talos-cmp-data-col">
                      <div className="talos-cmp-data-item">
                        <label>CHANNELS</label>
                        <span>{cmp.channels.join(', ')}</span>
                      </div>
                      <div className="talos-cmp-data-item">
                        <label>BUDGET</label>
                        <span>{campaignBudgetText(cmp)}</span>
                      </div>
                      <div className="talos-cmp-data-item">
                        <label>TIMELINE</label>
                        <span>{cmp.dateRange}</span>
                      </div>
                      <div className="talos-cmp-data-item">
                        <label>CREATIVES</label>
                        <span>{assetsList.filter((a) => a.campaignId === cmp.id).length} Assets</span>
                      </div>
                    </div>

                    <div className="talos-cmp-action-col">
                      <span className="talos-cmp-inspect-link">Details →</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Campaign Detail Modal */}
              {selectedCampaign && (
                <div className="talos-detail-modal-backdrop" onClick={() => setSelectedCampaign(null)}>
                  <div className="talos-detail-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <div>
                        <span className={`talos-badge-status ${selectedCampaign.status}`}>{selectedCampaign.status}</span>
                        <h3>{selectedCampaign.name}</h3>
                      </div>
                      <button
                        type="button"
                        className="talos-close-btn"
                        onClick={() => setSelectedCampaign(null)}
                      >
                        ✕
                      </button>
                    </div>

                    <div className="talos-modal-body">
                      <div className="talos-modal-section">
                        <label>PRIMARY OBJECTIVE</label>
                        <p>{selectedCampaign.objective}</p>
                      </div>

                      {((selectedCampaign as any).sourceRecommendationId || (selectedCampaign as any).briefVersion) && (
                        <div className="talos-modal-section">
                          <label>EXECUTION LINEAGE</label>
                          <p style={{ fontSize: '12.5px', color: 'rgba(255, 255, 255, 0.7)' }}>
                            {(selectedCampaign as any).sourceRecommendationId
                              ? `Drafted from an approved recommendation (${String((selectedCampaign as any).sourceRecommendationId).slice(0, 18)}…).`
                              : 'Created manually.'}
                            {(selectedCampaign as any).briefVersion
                              ? ` Growth Brief v${(selectedCampaign as any).briefVersion} was current at draft time.`
                              : ''}
                            {' '}Status transitions and approvals are tracked in the lifecycle below.
                          </p>
                        </div>
                      )}

                      <div className="talos-modal-section">
                        <label>FEATURED PRODUCT</label>
                        <p>{selectedCampaign.featuredProduct}</p>
                      </div>

                      <div className="talos-two-col-grid" style={{ margin: '12px 0' }}>
                        <div>
                          <label>ALLOCATED BUDGET</label>
                          <p>{campaignBudgetText(selectedCampaign)}</p>
                        </div>
                        <div>
                          <label>EXECUTION TIMELINE</label>
                          <p>{selectedCampaign.dateRange}</p>
                        </div>
                      </div>

                      {/* Campaign Lifecycle Transition Controls */}
                      <div className="talos-modal-section">
                        <label>LIFECYCLE STATUS TRANSITION</label>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
                          {(['draft', 'review', 'scheduled', 'published'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              className={`talos-btn-outline-sm ${selectedCampaign.status === st ? 'active' : ''}`}
                              style={{
                                background: selectedCampaign.status === st ? '#ffffff' : undefined,
                                color: selectedCampaign.status === st ? '#000000' : undefined,
                              }}
                              onClick={() => handleUpdateCampaignStatus(selectedCampaign.id, st)}
                            >
                              Move to {st.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="talos-modal-section">
                        <label>LINKED CREATIVE ASSETS IN THIS FLIGHT</label>
                        <div className="talos-modal-asset-list">
                          {assetsList
                            .filter((a) => a.campaignId === selectedCampaign.id)
                            .map((asset) => (
                              <div
                                key={asset.id}
                                className="talos-linked-asset-pill"
                                onClick={() => {
                                  setSelectedCampaign(null);
                                  setSelectedAsset(asset);
                                  setActiveView('assets');
                                }}
                                onKeyDown={(e) => {
                                  if (e.key !== 'Enter' && e.key !== ' ') return;
                                  e.preventDefault();
                                  setSelectedCampaign(null);
                                  setSelectedAsset(asset);
                                  setActiveView('assets');
                                }}
                                role="button"
                                tabIndex={0}
                                title={`Preview ${asset.title} in assets`}
                              >
                                <span className={`talos-channel-badge ${asset.channel}`}>
                                  {asset.channel.toUpperCase()}
                                </span>
                                <span>{asset.title}</span>
                                <small>({asset.isApproved ? 'Approved v' + asset.version : 'Pending Review v' + asset.version})</small>
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>

                    <div className="talos-modal-footer">
                      <button
                        type="button"
                        className="talos-btn-secondary-sm"
                        onClick={() => setSelectedCampaign(null)}
                      >
                        Close Details
                      </button>
                      <button
                        type="button"
                        className="talos-btn-primary-sm"
                        onClick={() => {
                          setSelectedCampaign(null);
                          setActiveView('assets');
                        }}
                      >
                        Inspect Creative Assets →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Create Campaign Modal */}
              {isAddingCampaign && (
                <div className="talos-detail-modal-backdrop" onClick={() => setIsAddingCampaign(false)}>
                  <div className="talos-detail-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <div>
                        <h3>Create New Campaign Flight</h3>
                        <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                          <button
                            type="button"
                            className={`talos-btn-outline-sm ${!nlCampaignMode ? 'active' : ''}`}
                            onClick={() => setNlCampaignMode(false)}
                          >
                            Fill form
                          </button>
                          <button
                            type="button"
                            className={`talos-btn-outline-sm ${nlCampaignMode ? 'active' : ''}`}
                            onClick={() => setNlCampaignMode(true)}
                          >
                            Describe in words
                          </button>
                        </div>
                      </div>
                      <button type="button" className="talos-close-btn" onClick={() => setIsAddingCampaign(false)}>✕</button>
                    </div>
                    {nlCampaignMode ? (
                      <div className="talos-modal-body">
                        <TalosCampaignComposer
                          onDraftSaved={(draft) => setCampaigns((prev) => [draft as any, ...prev])}
                          onClose={() => setIsAddingCampaign(false)}
                        />
                      </div>
                    ) : (
                    <form onSubmit={handleCreateCampaign}>
                      <div className="talos-modal-body">
                        <div className="talos-form-group">
                          <label>Campaign Name</label>
                          <input
                            type="text"
                            className="talos-input"
                            value={campaignFormData.name}
                            onChange={(e) => setCampaignFormData({ ...campaignFormData, name: e.target.value })}
                            placeholder="e.g. Summer Barrier Hydration Drop"
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Objective</label>
                          <textarea
                            className="talos-textarea"
                            value={campaignFormData.objective}
                            onChange={(e) => setCampaignFormData({ ...campaignFormData, objective: e.target.value })}
                            placeholder="e.g. Educate and drive DTC pre-orders for new summer inventory"
                            rows={2}
                            required
                          />
                        </div>
                        <div className="talos-form-group">
                          <label>Featured Product</label>
                          <select
                            className="talos-select"
                            value={campaignFormData.featuredProduct}
                            onChange={(e) => setCampaignFormData({ ...campaignFormData, featuredProduct: e.target.value })}
                          >
                            {profile.products.map((p) => (
                              <option key={p.id} value={p.title}>
                                {p.title} ({productPriceText(p.price)})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="talos-two-col-grid">
                          <div className="talos-form-group">
                            <label>Allocated Budget</label>
                            <input
                              type="text"
                              className="talos-input"
                              value={campaignFormData.budget}
                              onChange={(e) => setCampaignFormData({ ...campaignFormData, budget: e.target.value })}
                              required
                            />
                          </div>
                          <div className="talos-form-group">
                            <label>Execution Timeline</label>
                            <input
                              type="text"
                              className="talos-input"
                              value={campaignFormData.dateRange}
                              onChange={(e) => setCampaignFormData({ ...campaignFormData, dateRange: e.target.value })}
                              required
                            />
                          </div>
                        </div>
                      </div>
                      <div className="talos-modal-footer">
                        <button type="button" className="talos-btn-secondary-sm" onClick={() => setIsAddingCampaign(false)}>Cancel</button>
                        <button type="submit" className="talos-btn-primary-sm">Create Campaign</button>
                      </div>
                    </form>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW 5: CONTENT AND ASSETS */}
          {activeView === 'assets' && (
            <div className="talos-stage-view talos-view-assets">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Content &amp; Creative Assets</h3>
                  <p className="talos-view-subtitle">
                    Grounded copy and creative variations. Click an asset to open the full content inspector or edit copy.
                  </p>
                </div>

                <div className="talos-filter-tabs">
                  <button
                    type="button"
                    className={`talos-filter-tab ${channelFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setChannelFilter('all')}
                  >
                    All Channels ({assetsList.length})
                  </button>
                  <button
                    type="button"
                    className={`talos-filter-tab ${channelFilter === 'instagram' ? 'active' : ''}`}
                    onClick={() => setChannelFilter('instagram')}
                  >
                    Instagram
                  </button>
                  <button
                    type="button"
                    className={`talos-filter-tab ${channelFilter === 'email' ? 'active' : ''}`}
                    onClick={() => setChannelFilter('email')}
                  >
                    Email
                  </button>
                  <button
                    type="button"
                    className={`talos-filter-tab ${channelFilter === 'meta_ads' ? 'active' : ''}`}
                    onClick={() => setChannelFilter('meta_ads')}
                  >
                    Meta Ads
                  </button>
                </div>
              </div>

              {/* Stage 12: draft → review → Brevo dispatch, mounted on the Creative destination. */}
              <MarketingComposer />

              {/* Stage 14: what Brevo reported back for this workspace. */}
              <CampaignAnalytics />

              <div className="talos-assets-grid">
                {filteredAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className={`talos-asset-card ${selectedAsset?.id === asset.id ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedAsset(asset);
                      setIsEditingAsset(false);
                    }}
                    onKeyDown={activateOnKey(() => {
                      setSelectedAsset(asset);
                      setIsEditingAsset(false);
                    })}
                    role="button"
                    tabIndex={0}
                    title={`Preview ${asset.title}`}
                  >
                    <div className="talos-asset-card-top">
                      <span className={`talos-channel-badge ${asset.channel}`}>
                        {asset.channel.toUpperCase()}
                      </span>
                      <span className={`talos-badge-status ${asset.isApproved ? 'approved' : 'review'}`}>
                        {asset.isApproved ? `Approved v${asset.version}` : `Draft v${asset.version}`}
                      </span>
                    </div>

                    <h4>{asset.title}</h4>
                    {asset.headline && <p className="talos-asset-headline">"{asset.headline}"</p>}

                    <div className="talos-asset-snippet">
                      {asset.content.slice(0, 140)}...
                    </div>

                    <div className="talos-asset-footer">
                      <span className="talos-asset-campaign-name">{asset.campaignName}</span>
                      <span className="talos-view-click-hint">Click to Preview / Edit →</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Full Asset Preview & Edit Modal */}
              {selectedAsset && (
                <div className="talos-detail-modal-backdrop" onClick={() => setSelectedAsset(null)}>
                  <div className="talos-detail-modal talos-asset-preview-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <div>
                        <span className={`talos-channel-badge ${selectedAsset.channel}`}>{selectedAsset.channel.toUpperCase()}</span>
                        <h3>{selectedAsset.title}</h3>
                        <span className="talos-view-subtitle">Version {selectedAsset.version} · {selectedAsset.campaignName}</span>
                      </div>
                      <button
                        type="button"
                        className="talos-close-btn"
                        onClick={() => setSelectedAsset(null)}
                      >
                        ✕
                      </button>
                    </div>

                    <div className="talos-modal-body">
                      {!isEditingAsset ? (
                        <>
                          {selectedAsset.headline && (
                            <div className="talos-modal-section">
                              <label>HOOK / HEADLINE</label>
                              <strong className="talos-headline-preview">{selectedAsset.headline}</strong>
                            </div>
                          )}

                          <div className="talos-modal-section">
                            <label>FULL CREATIVE COPY</label>
                            <div className="talos-copy-preview-box">
                              {selectedAsset.content.split('\n\n').map((para, i) => (
                                <p key={i}>{para}</p>
                              ))}
                            </div>
                          </div>

                          <div className="talos-modal-section">
                            <label>CALL TO ACTION</label>
                            <span className="talos-cta-pill">{selectedAsset.callToAction}</span>
                          </div>

                          {selectedAsset.hashtags && (
                            <div className="talos-modal-section">
                              <label>HASHTAGS</label>
                              <span className="talos-hashtags-preview">{selectedAsset.hashtags.join(' ')}</span>
                            </div>
                          )}

                          <div className="talos-callout-box">
                            <strong>Governance &amp; Approval State:</strong>
                            <p>
                              {selectedAsset.isApproved
                                ? `Approved at Version ${selectedAsset.approvedVersion}. Any modification will revoke approval and create v${selectedAsset.version + 1}.`
                                : `Pending owner review. Unapproved assets cannot be scheduled or delivered to connected channels.`}
                            </p>
                          </div>
                        </>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                          <div className="talos-form-group">
                            <label>Headline / Hook</label>
                            <input
                              type="text"
                              className="talos-input"
                              value={assetEditForm.headline}
                              onChange={(e) => setAssetEditForm({ ...assetEditForm, headline: e.target.value })}
                            />
                          </div>
                          <div className="talos-form-group">
                            <label>Creative Body Copy</label>
                            <textarea
                              className="talos-textarea"
                              value={assetEditForm.content}
                              onChange={(e) => setAssetEditForm({ ...assetEditForm, content: e.target.value })}
                              rows={8}
                              required
                            />
                          </div>
                          <div className="talos-form-group">
                            <label>Call to Action (CTA)</label>
                            <input
                              type="text"
                              className="talos-input"
                              value={assetEditForm.callToAction}
                              onChange={(e) => setAssetEditForm({ ...assetEditForm, callToAction: e.target.value })}
                              required
                            />
                          </div>
                          <div className="talos-callout-box" style={{ borderColor: 'rgba(234, 179, 8, 0.4)' }}>
                            <strong style={{ color: '#facc15' }}>Rule Reminder:</strong>
                            <p>
                              Saving this edit will create Version {selectedAsset.version + 1} and immediately reset its approval status to Pending Review.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="talos-modal-footer">
                      {!isEditingAsset ? (
                        <>
                          <button
                            type="button"
                            className="talos-btn-secondary-sm"
                            onClick={() => handleStartEditAsset(selectedAsset)}
                          >
                            Edit Copy
                          </button>
                          {!selectedAsset.isApproved ? (
                            <button
                              type="button"
                              className="talos-btn-primary-sm"
                              onClick={() => handleApproveAsset(selectedAsset.id)}
                            >
                              Approve Version {selectedAsset.version}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="talos-btn-secondary-sm"
                              style={{ color: '#f87171' }}
                              onClick={() => handleRejectAsset(selectedAsset.id)}
                            >
                              Revoke Approval
                            </button>
                          )}
                          <button
                            type="button"
                            className="talos-btn-secondary-sm"
                            onClick={() => setSelectedAsset(null)}
                          >
                            Close Preview
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="talos-btn-secondary-sm"
                            onClick={() => setIsEditingAsset(false)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="talos-btn-primary-sm"
                            onClick={() => handleSaveAssetEdit(selectedAsset.id)}
                          >
                            Save as Version {selectedAsset.version + 1}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW 6: CALENDAR */}
          {activeView === 'calendar' && (
            <div className="talos-stage-view talos-view-calendar">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Marketing Content Calendar</h3>
                  <p className="talos-view-subtitle">
                    Durable scheduling view across Instagram, Email, and Paid Social. Synchronized with asset approval states.
                  </p>
                </div>
                <div className="talos-header-actions">
                  <span className="talos-pill-tag">April – May 2026</span>
                </div>
              </div>

              <div className="talos-calendar-timeline">
                {calendarEvents.map((evt) => {
                  const linkedAsset = assetsList.find((a) => a.id === evt.assetId);
                  return (
                    <div
                      key={evt.id}
                      className="talos-cal-event-card"
                      onClick={() => setSelectedEvent(evt)}
                      onKeyDown={activateOnKey(() => setSelectedEvent(evt))}
                      role="button"
                      tabIndex={0}
                      title={`Inspect ${evt.title}`}
                    >
                      <div className="talos-cal-time-col">
                        <span className="talos-cal-date">{evt.date}</span>
                        <span className="talos-cal-time">{evt.time}</span>
                      </div>

                      <div className="talos-cal-content-col">
                        <div className="talos-cal-top">
                          <span className={`talos-channel-badge ${evt.channel}`}>
                            {evt.channel.toUpperCase()}
                          </span>
                          <span className={`talos-badge-status ${evt.status}`}>
                            {evt.status}
                          </span>
                          {linkedAsset && (
                            <span style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.45)' }}>
                              v{linkedAsset.version} ({linkedAsset.isApproved ? 'Approved' : 'Unapproved'})
                            </span>
                          )}
                        </div>
                        <h4>{evt.title}</h4>
                        <span className="talos-cal-campaign">{evt.campaignName}</span>
                      </div>

                      <div className="talos-cal-action-col">
                        <button type="button" className="talos-btn-secondary-sm">
                          Inspect →
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Calendar Event Modal */}
              {selectedEvent && (
                <div className="talos-detail-modal-backdrop" onClick={() => setSelectedEvent(null)}>
                  <div className="talos-detail-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <div>
                        <span className={`talos-channel-badge ${selectedEvent.channel}`}>{selectedEvent.channel.toUpperCase()}</span>
                        <h3>{selectedEvent.title}</h3>
                      </div>
                      <button
                        type="button"
                        className="talos-close-btn"
                        onClick={() => setSelectedEvent(null)}
                      >
                        ✕
                      </button>
                    </div>

                    <div className="talos-modal-body">
                      <div className="talos-two-col-grid">
                        <div>
                          <label>SCHEDULED DATE &amp; TIME</label>
                          <p>{selectedEvent.date} at {selectedEvent.time}</p>
                        </div>
                        <div>
                          <label>DELIVERY STATUS</label>
                          <span className={`talos-badge-status ${selectedEvent.status}`}>{selectedEvent.status}</span>
                        </div>
                      </div>

                      <div className="talos-modal-section" style={{ marginTop: '16px' }}>
                        <label>ASSOCIATED CAMPAIGN</label>
                        <p>{selectedEvent.campaignName}</p>
                      </div>

                      <div className="talos-callout-box">
                        <strong>Pre-Execution Verification:</strong>
                        <p>
                          Immediately prior to delivery, Brandzy verifies that the exact asset content matches the owner's signed version. Any intervening edit blocks execution.
                        </p>
                      </div>
                    </div>

                    <div className="talos-modal-footer">
                      <button
                        type="button"
                        className="talos-btn-secondary-sm"
                        onClick={() => setSelectedEvent(null)}
                      >
                        Close
                      </button>
                      {selectedEvent.status === 'scheduled' && (
                        <button
                          type="button"
                          className="talos-btn-primary-sm"
                          disabled={isExecutingJobId === selectedEvent.id}
                          onClick={() => handleExecuteJob(selectedEvent.id)}
                          style={{ background: 'var(--talos-surface-light)', color: '#000000', fontWeight: 600 }}
                        >
                          {isExecutingJobId === selectedEvent.id ? 'Revalidating & Running...' : 'Execute Flight (Revalidate & Run)'}
                        </button>
                      )}
                      {selectedEvent.assetId && (
                        <button
                          type="button"
                          className="talos-btn-secondary-sm"
                          onClick={() => {
                            const ast = assetsList.find((a) => a.id === selectedEvent.assetId);
                            if (ast) {
                              setSelectedEvent(null);
                              setSelectedAsset(ast);
                              setActiveView('assets');
                            }
                          }}
                        >
                          Inspect Linked Asset Copy →
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW 7: PERFORMANCE INTELLIGENCE */}
          {activeView === 'performance' && (
            <div className="talos-stage-view talos-view-performance">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Performance Intelligence &amp; Analytics</h3>
                  <p className="talos-view-subtitle">
                    Separating raw platform telemetry from calculated mathematical KPIs and grounded learning loops.
                  </p>
                </div>
                <div className="talos-header-actions">
                  {activeOrganization?.id ? (
                    realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0 ? (
                      <span className="talos-pill-tag talos-pill-tag--live" style={{ color: '#86efac', borderColor: 'rgba(34, 197, 94, 0.35)' }}>
                        ● Live Telemetry ({realPerformanceSummary.observationSampleCount} Observations)
                      </span>
                    ) : (
                      <span className="talos-pill-tag" style={{ color: 'rgba(255, 255, 255, 0.5)' }}>
                        Telemetry Disconnected
                      </span>
                    )
                  ) : (
                    <span className="talos-sample-data-pill">Sample Illustrative Dataset</span>
                  )}
                </div>
              </div>

              {/* Sample Data vs Honest Telemetry Banner */}
              {activeOrganization?.id && (!realPerformanceSummary || realPerformanceSummary.observationSampleCount === 0) ? (
                <div className="talos-disclaimer-banner" style={{ borderLeftColor: '#f59e0b', background: 'rgba(255, 255, 255, 0.02)' }}>
                  <strong style={{ color: '#f59e0b' }}>Zero Synthetic Data Policy:</strong>
                  <span>
                    No external ad spend or conversions registered in tenant evidence ledger for {profile.name}. Connect Shopify or external ad accounts to ingest impressions, clicks, spend, and verified revenue. Deterministic mathematical KPIs will synthesize automatically upon data ingestion.
                  </span>
                </div>
              ) : !activeOrganization?.id ? (
                <div className="talos-disclaimer-banner">
                  <strong>Demonstration Baseline:</strong>
                  <span>
                    The metrics below represent illustrative sample data for Aura Botanicals. Brandzy never fabricates unverified real-world conversion or ROI figures.
                  </span>
                </div>
              ) : null}

              {/* Raw vs Calculated KPI Matrix */}
              <div className="talos-performance-section">
                <div className="talos-section-subhead">
                  {activeOrganization?.id && realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                    ? `DETERMINISTIC CALCULATIONS VS. RAW TELEMETRY (${realPerformanceSummary.observationSampleCount} OBSERVATIONS)`
                    : activeOrganization?.id
                    ? 'DETERMINISTIC CALCULATIONS VS. RAW TELEMETRY (AWAITING INTEGRATION)'
                    : `DETERMINISTIC CALCULATIONS VS. RAW TELEMETRY (${SAMPLE_PERFORMANCE.period})`}
                </div>
                <div className="talos-kpi-grid">
                  <div className="talos-kpi-card">
                    <span className="talos-kpi-label">CLICK-THROUGH RATE</span>
                    <span className="talos-kpi-value">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? `${realPerformanceSummary.calculatedKPIs.ctrPercent}%`
                          : '0.00%'
                        : SAMPLE_PERFORMANCE.calculatedKPIs.ctr}
                    </span>
                    <span className="talos-kpi-calc">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? `Clicks (${realPerformanceSummary.rawTelemetry.clicks}) ÷ Imp. (${realPerformanceSummary.rawTelemetry.impressions.toLocaleString()})`
                          : 'Requires Ad Connector (Imp. 0 · Clicks 0)'
                        : `Clicks (${SAMPLE_PERFORMANCE.telemetry.clicks}) ÷ Imp. (${SAMPLE_PERFORMANCE.telemetry.impressions.toLocaleString()})`}
                    </span>
                  </div>

                  <div className="talos-kpi-card">
                    <span className="talos-kpi-label">COST PER CLICK (CPC)</span>
                    <span className="talos-kpi-value">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? money(realPerformanceSummary.calculatedKPIs.cpcAmount, realPerformanceSummary.currency)
                          : money(0, realPerformanceSummary?.currency ?? displayCurrency)
                        : money(parseSampleAmount(SAMPLE_PERFORMANCE.calculatedKPIs.cpc), SAMPLE_SOURCE_CURRENCY)}
                    </span>
                    <span className="talos-kpi-calc">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? `Spend (${money(realPerformanceSummary.rawTelemetry.spend, realPerformanceSummary.currency)}) ÷ Clicks (${realPerformanceSummary.rawTelemetry.clicks})`
                          : `Spend (${money(0, realPerformanceSummary?.currency ?? displayCurrency)}) ÷ Clicks 0`
                        : `Spend (${money(SAMPLE_PERFORMANCE.telemetry.spend, SAMPLE_SOURCE_CURRENCY)}) ÷ Clicks (${SAMPLE_PERFORMANCE.telemetry.clicks})`}
                    </span>
                  </div>

                  <div className="talos-kpi-card">
                    <span className="talos-kpi-label">COST PER ACQUISITION (CPA)</span>
                    <span className="talos-kpi-value">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? money(realPerformanceSummary.calculatedKPIs.cpaAmount, realPerformanceSummary.currency)
                          : money(0, realPerformanceSummary?.currency ?? displayCurrency)
                        : money(parseSampleAmount(SAMPLE_PERFORMANCE.calculatedKPIs.cpa), SAMPLE_SOURCE_CURRENCY)}
                    </span>
                    <span className="talos-kpi-calc">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? `Spend (${money(realPerformanceSummary.rawTelemetry.spend, realPerformanceSummary.currency)}) ÷ Orders (${realPerformanceSummary.rawTelemetry.conversions})`
                          : `Spend (${money(0, realPerformanceSummary?.currency ?? displayCurrency)}) ÷ Orders 0`
                        : `Spend (${money(SAMPLE_PERFORMANCE.telemetry.spend, SAMPLE_SOURCE_CURRENCY)}) ÷ Orders (${SAMPLE_PERFORMANCE.telemetry.conversions})`}
                    </span>
                  </div>

                  <div className="talos-kpi-card">
                    <span className="talos-kpi-label">RETURN ON AD SPEND (ROAS)</span>
                    <span className="talos-kpi-value">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? `${realPerformanceSummary.calculatedKPIs.roasRatio}x`
                          : '0.00x'
                        : SAMPLE_PERFORMANCE.calculatedKPIs.roas}
                    </span>
                    <span className="talos-kpi-calc">
                      {activeOrganization?.id
                        ? realPerformanceSummary && realPerformanceSummary.observationSampleCount > 0
                          ? `Revenue (${money(realPerformanceSummary.rawTelemetry.revenue, realPerformanceSummary.currency)}) ÷ Spend (${money(realPerformanceSummary.rawTelemetry.spend, realPerformanceSummary.currency)})`
                          : `Revenue (${money(0, realPerformanceSummary?.currency ?? displayCurrency)}) ÷ Spend (${money(0, realPerformanceSummary?.currency ?? displayCurrency)})`
                        : `Revenue (${money(SAMPLE_PERFORMANCE.telemetry.revenue, SAMPLE_SOURCE_CURRENCY)}) ÷ Spend (${money(SAMPLE_PERFORMANCE.telemetry.spend, SAMPLE_SOURCE_CURRENCY)})`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Grounded Learning Insights */}
              <div className="talos-performance-section" style={{ marginTop: '12px' }}>
                <div className="talos-section-subhead">
                  GROUNDED LEARNING INSIGHTS (DERIVED FROM VERIFIED ORDER TELEMETRY)
                </div>

                <div className="talos-insights-list">
                  {activeOrganization?.id && realInsights.length > 0 ? (
                    realInsights.map((ins, i) => (
                      <div key={i} className="talos-insight-row">
                        <div className="talos-insight-header">
                          <span className={`talos-confidence-badge ${ins.evidenceConfidence}`}>
                            {ins.evidenceConfidence === 'high' ? 'High Confidence' : ins.evidenceConfidence.toUpperCase()}
                          </span>
                          <h4>{ins.headline}</h4>
                        </div>
                        <p className="talos-insight-obs"><strong>Summary:</strong> {ins.summary}</p>
                        <p className="talos-insight-rec"><strong>Recommendation:</strong> {ins.recommendation}</p>
                      </div>
                    ))
                  ) : activeOrganization?.id ? (
                    <div className="talos-insight-row">
                      <div className="talos-insight-header">
                        <span className="talos-confidence-badge early_signal">Awaiting Telemetry</span>
                        <h4>Insufficient Performance Telemetry</h4>
                      </div>
                      <p className="talos-insight-obs"><strong>Observed:</strong> No external campaign performance observations have been ingested for {profile.name}.</p>
                      <p className="talos-insight-rec"><strong>Recommendation:</strong> Connect Shopify or configure external ad connectors to begin capturing verified conversions.</p>
                    </div>
                  ) : (
                    SAMPLE_PERFORMANCE.insights.map((ins, i) => (
                      <div key={i} className="talos-insight-row">
                        <div className="talos-insight-header">
                          <span className={`talos-confidence-badge ${ins.confidence}`}>
                            {ins.confidence === 'high' ? 'High Confidence (N > 50)' : 'Medium Confidence'}
                          </span>
                          <h4>{ins.headline}</h4>
                        </div>
                        <p className="talos-insight-obs"><strong>Observed:</strong> {ins.observation}</p>
                        <p className="talos-insight-rec"><strong>Recommendation:</strong> {ins.recommendation}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* GOVERNANCE & COMPLIANCE: evidence-backed regulatory assessments */}
          {activeView === 'governance' && (
            <TalosGovernanceView
              campaigns={campaigns.map((c) => ({
                id: c.id,
                name: c.name,
                objective: c.objective,
                featuredProduct: c.featuredProduct,
              }))}
            />
          )}

          {/* VIEW 8: APPROVALS QUEUE (Streamlined Governance Queue, Nested Boxes Removed) */}
          {/* PRIVACY & DATA CENTER VIEW */}
          {activeView === 'privacy' && (
            <div className="talos-stage-view talos-view-privacy">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Privacy &amp; Data Center</h3>
                  <p className="talos-view-subtitle">
                    Manage tenant consent boundaries, download your data portability packages, and govern integration access.
                  </p>
                </div>
              </div>

              {privacyMessage && (
                <div
                  style={{
                    padding: '12px 18px',
                    borderRadius: '8px',
                    background: 'rgba(213, 208, 200, 0.1)',
                    border: '1px solid rgba(213, 208, 200, 0.35)',
                    color: '#ede5d8',
                    fontSize: '13px',
                    marginBottom: '20px',
                  }}
                >
                  {privacyMessage}
                </div>
              )}

              {/* 1. Consent Management (DPDP Act Purpose Limitation) */}
              <div className="talos-panel" style={{ marginBottom: '24px' }}>
                <div className="talos-panel-header">
                  <h3 className="talos-panel-title">Active Data Processing Consents</h3>
                  <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.5)' }}>
                    DPDP Act 2023 · Verifiable Purpose Limitation
                  </span>
                </div>
                <div className="talos-panel-body">
                  <p style={{ fontSize: '13px', color: 'rgba(255,255,255,0.7)', marginBottom: '16px' }}>
                    Each processing activity requires explicit, informed authorization. Withdrawing consent suspends corresponding background intelligence operations immediately.
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {[
                      { purpose: 'marketing_planning', label: 'Marketing Planning & Strategy Synthesis', desc: 'Allows analyzing facts to create campaign roadmaps.' },
                      { purpose: 'ai_strategy_generation', label: 'AI Copy & Creative Generation', desc: 'Allows prompt dispatch to enterprise AI providers for creative variants.' },
                      { purpose: 'analytics_tracking', label: 'Telemetry & Outcome Learning', desc: 'Allows evaluating conversion rates against baseline assumptions.' },
                      { purpose: 'commerce_integration', label: 'Storefront & Catalog Sync', desc: 'Allows ingesting product titles, SKUs, and inventory counts from Shopify.' },
                    ].map((item) => {
                      const consentRecord = activeConsents.find((c) => c.purpose === item.purpose);
                      const isGiven = Boolean(consentRecord && consentRecord.is_active);

                      return (
                        <div
                          key={item.purpose}
                          style={{
                            padding: '14px 18px',
                            borderRadius: '10px',
                            background: 'rgba(255,255,255,0.02)',
                            border: '1px solid rgba(255,255,255,0.08)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: '14px', fontWeight: 600, color: '#ffffff' }}>
                              {item.label}
                            </div>
                            <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.5)' }}>
                              {item.desc}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleToggleConsent(item.purpose, isGiven)}
                            aria-pressed={isGiven}
                            title={isGiven ? 'Withdraw this consent' : 'Grant this consent'}
                            style={{
                              padding: '6px 16px',
                              borderRadius: '6px',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: isGiven ? '1px solid rgba(52, 199, 89, 0.4)' : '1px solid rgba(255,255,255,0.2)',
                              background: isGiven ? 'rgba(52, 199, 89, 0.15)' : 'transparent',
                              color: isGiven ? '#34c759' : 'rgba(255,255,255,0.7)',
                            }}
                          >
                            {isGiven ? 'Granted ✓' : 'Allow'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 2. Data Portability & Erasure (DSR Protocol) */}
              <div className="talos-privacy-duo">
                <div className="talos-panel">
                  <div className="talos-panel-header">
                    <h3 className="talos-panel-title">Right to Data Portability</h3>
                  </div>
                  <div className="talos-panel-body">
                    <p style={{ fontSize: '13px', color: 'rgba(255,255,255,0.7)', marginBottom: '16px' }}>
                      Export all canonical facts, profile versions, campaign assets, and execution telemetry associated with your organization as a machine-readable JSON archive.
                    </p>
                    <button
                      type="button"
                      className="talos-btn-primary-sm"
                      onClick={handleExportDataDump}
                      disabled={isExportingData}
                    >
                      {isExportingData ? 'Generating Archive...' : 'Download JSON Data Export'}
                    </button>
                  </div>
                </div>

                <div className="talos-panel">
                  <div className="talos-panel-header">
                    <h3 className="talos-panel-title">Right to Erasure (DSR)</h3>
                  </div>
                  <div className="talos-panel-body">
                    <p style={{ fontSize: '13px', color: 'rgba(255,255,255,0.7)', marginBottom: '16px' }}>
                      Permanently delete your profile facts, marketing strategies, creative drafts, and connected session tokens in accordance with Section 12 of the DPDP Act.
                    </p>
                    {erasureRequested ? (
                      <span style={{ fontSize: '13px', color: '#ffbb33', fontWeight: 600 }}>
                        Erasure Request Queued for Governed Execution
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={handleRequestErasureDSR}
                        style={{
                          padding: '8px 16px',
                          borderRadius: '6px',
                          border: '1px solid rgba(255, 107, 107, 0.4)',
                          background: 'rgba(255, 107, 107, 0.1)',
                          color: '#ff6b6b',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Request Data Erasure
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 3. Connected Integrations Disconnection Controls */}
              <div className="talos-panel">
                <div className="talos-panel-header">
                  <h3 className="talos-panel-title">Integration Disconnection &amp; Scope Revocation</h3>
                </div>
                <div className="talos-panel-body">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {integrationsStatus.map((intg) => (
                      <div
                        key={intg.provider}
                        style={{
                          padding: '14px 18px',
                          borderRadius: '10px',
                          background: 'rgba(255,255,255,0.02)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <div>
                          <span style={{ fontSize: '14px', fontWeight: 600, color: '#ffffff' }}>
                            {intg.name}
                          </span>
                          <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.5)', marginLeft: '8px' }}>
                            ({intg.status})
                          </span>
                          <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.5)', marginTop: '2px' }}>
                            {intg.details}
                          </div>
                        </div>

                        {(intg.status === 'connected' || intg.status === 'active') && (
                          <button
                            type="button"
                            onClick={() => handleDisconnectIntegration(intg.provider, intg.storeDomain)}
                            style={{
                              padding: '6px 14px',
                              borderRadius: '6px',
                              border: '1px solid rgba(255, 107, 107, 0.3)',
                              background: 'transparent',
                              color: '#ff6b6b',
                              fontSize: '12px',
                              cursor: 'pointer',
                            }}
                          >
                            Disconnect
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 8: APPROVALS QUEUE */}
          {activeView === 'approvals' && (
            <div className="talos-stage-view talos-view-approvals">
              <div className="talos-view-header">
                <div>
                  <h3 className="talos-view-title">Owner Approvals &amp; Governance Queue</h3>
                  <p className="talos-view-subtitle">
                    The control gate. Review pending creative revisions before any external publishing or scheduling.
                  </p>
                </div>
                <div className="talos-header-actions" style={{ display: 'flex', gap: '8px' }}>
                  <span className="talos-pill-tag">100% Owner Controlled</span>
                  <span className="talos-pill-tag talos-pill-tag--warning">
                    {pendingApprovals.length} Pending Sign-Off
                  </span>
                </div>
              </div>

              {/* Campaign decisions awaiting owner sign-off (governance gateway) */}
              {pendingCampaignApprovals.length > 0 && (
                <div className="talos-approvals-list" style={{ marginBottom: '16px' }}>
                  {pendingCampaignApprovals.map((cmp) => (
                    <div key={cmp.id} className="talos-approval-row">
                      <div className="talos-approval-row-top">
                        <div className="talos-approval-title-area">
                          <span className="talos-pill-tag talos-pill-tag--warning">CAMPAIGN DECISION</span>
                          <h4>{cmp.name}</h4>
                          <span className="talos-approval-meta">
                            {(cmp.channels || []).join(' · ')} · {campaignBudgetText(cmp)} · {cmp.dateRange}
                          </span>
                        </div>
                        <div className="talos-approval-status-area">
                          <span className="talos-badge-status review">⏳ Awaiting Approval</span>
                        </div>
                      </div>
                      <div className="talos-approval-body-area">
                        <p className="talos-approval-copy">
                          <strong>What happens on approval:</strong> {cmp.objective}
                          {cmp.sourceRecommendationId ? ` (from recommendation ${cmp.sourceRecommendationId})` : ''}
                          {' '}Nothing executes until this decision — scheduling and publishing stay locked.
                        </p>
                      </div>
                      <div className="talos-approval-row-footer">
                        <span className="talos-rule-note">
                          Rule: approval binds the current plan; any later edit revokes it and requires re-approval.
                        </span>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="talos-btn-reject"
                            onClick={() => {
                              setRejectingCampaignId(cmp.id);
                              setRejectionReason('');
                            }}
                          >
                            Reject Campaign
                          </button>
                          <button
                            type="button"
                            className="talos-btn-approve"
                            onClick={() => handleApproveCampaign(cmp.id)}
                          >
                            Approve Campaign
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Flat Governance Queue (No Nested Box Inside Card) */}
              <div className="talos-approvals-list">
                {assetsList.map((asset) => (
                  <div key={asset.id} className="talos-approval-row">
                    <div className="talos-approval-row-top">
                      <div className="talos-approval-title-area">
                        <span className={`talos-channel-badge ${asset.channel}`}>{asset.channel.toUpperCase()}</span>
                        <h4>{asset.title}</h4>
                        <span className="talos-approval-meta">
                          {asset.campaignName} · Revision v{asset.version}
                        </span>
                      </div>

                      <div className="talos-approval-status-area">
                        {asset.isApproved ? (
                          <span className="talos-badge-status approved">
                            ✓ Approved v{asset.approvedVersion}
                          </span>
                        ) : (
                          <span className="talos-badge-status review">
                            ⏳ Pending Owner Review
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="talos-approval-body-area">
                      {asset.headline && <strong className="talos-approval-headline">"{asset.headline}"</strong>}
                      <p className="talos-approval-copy">{asset.content}</p>
                      <div className="talos-approval-cta-row">
                        <label>CTA Button:</label>
                        <span className="talos-cta-pill-sm">{asset.callToAction}</span>
                      </div>
                    </div>

                    <div className="talos-approval-row-footer">
                      <span className="talos-rule-note">
                        Rule: Editing copy creates v{asset.version + 1} and automatically revokes approval state.
                      </span>

                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="talos-btn-secondary-sm"
                          onClick={() => {
                            setSelectedAsset(asset);
                            handleStartEditAsset(asset);
                            setActiveView('assets');
                          }}
                        >
                          Edit Copy
                        </button>

                        {!asset.isApproved ? (
                          <>
                            <button
                              type="button"
                              className="talos-btn-reject"
                              onClick={() => {
                                setRejectingAssetId(asset.id);
                                setRejectionReason('');
                              }}
                            >
                              Reject Revision
                            </button>
                            <button
                              type="button"
                              className="talos-btn-approve"
                              onClick={() => handleApproveAsset(asset.id)}
                            >
                              Approve Version {asset.version}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="talos-btn-approved"
                            onClick={() => handleRejectAsset(asset.id)}
                            title="Click to revoke approval"
                          >
                            ✓ Approved (Click to Revoke)
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Rejection Feedback Dialog */}
              {(rejectingAssetId || rejectingCampaignId) && (
                <div className="talos-detail-modal-backdrop" onClick={() => { setRejectingAssetId(null); setRejectingCampaignId(null); }}>
                  <div className="talos-detail-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="talos-modal-header">
                      <h3>{rejectingCampaignId ? 'Reject Campaign' : 'Reject Creative Revision'}</h3>
                      <button type="button" className="talos-close-btn" onClick={() => { setRejectingAssetId(null); setRejectingCampaignId(null); }}>✕</button>
                    </div>
                    <div className="talos-modal-body">
                      <p style={{ color: 'rgba(255, 255, 255, 0.8)' }}>
                        Provide feedback on why this revision was rejected so subsequent generation respects your guidance:
                      </p>
                      <div className="talos-form-group">
                        <label>Rejection Reason / Guidance</label>
                        <textarea
                          className="talos-textarea"
                          value={rejectionReason}
                          onChange={(e) => setRejectionReason(e.target.value)}
                          placeholder="e.g. Tone too sensational; include the 3:1:1 lipid trial reference in paragraph 2."
                          rows={3}
                          required
                        />
                      </div>
                    </div>
                    <div className="talos-modal-footer">
                      <button type="button" className="talos-btn-secondary-sm" onClick={() => { setRejectingAssetId(null); setRejectingCampaignId(null); }}>Cancel</button>
                      <button
                        type="button"
                        className="talos-btn-reject"
                        onClick={() => (rejectingCampaignId ? handleRejectCampaign(rejectingCampaignId) : rejectingAssetId ? handleRejectAsset(rejectingAssetId) : undefined)}
                      >
                        Confirm Rejection
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeView === 'settings' && (
            <TalosSettings onExitToLanding={onExitToLanding} />
          )}
        </div>
      </div>
    </div>
  );
};
