import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '../lib/api';
import { formatMoneyMinor } from '../lib/money';
import { track } from '../lib/analytics';
import './TalosPricingRecommendation.css';

/**
 * Brandzy Dynamic Pricing recommendation experience.
 *
 * Structure (deliberately, in this order):
 *   1. Business profile — the values the assessment actually used.
 *   2. Recommendation — the configuration and its calculated monthly price.
 *   3. Why this fits — requirement-driven reasons, never margin arithmetic.
 *   4. Included capabilities — only what the selected configuration includes.
 *   5. Customer decision — accept, compare, or change the requirements.
 *
 * The price always comes from the server's deterministic pricing engine. This
 * component never calculates, adjusts or formats a price of its own.
 */

type CurrencyCode = 'INR' | 'USD';

export interface AssessmentAnswers {
  currency: CurrencyCode;
  businessStage: string | null;
  campaignsPerMonth: number | null;
  brandCount: number | null;
  channels: string[];
  integrations: string[];
  aiNeeds: string[];
  businessName?: string;
}

interface PriceLineDto {
  id: string;
  label: string;
  amountMinorUnits: number;
}

interface RecommendationDto {
  id: string;
  currency: CurrencyCode;
  configuration: {
    kind: 'standard_plan' | 'tailored_configuration' | 'custom_quote' | 'insufficient_information';
    planId: 'starter' | 'premium' | 'enterprise' | null;
    name: string;
    campaignsIncluded: number | null;
    channelsIncluded: number | null;
    aiActionsIncluded: number | null;
    includedFeatures: string[];
    unsupportedFeatures: string[];
    integrationsSupported: string[];
    monthlyPriceMinorUnits: number | null;
    priceLines: PriceLineDto[];
    additionalUsageNote: string | null;
  };
  reasons: Array<{ requirement: string; statement: string }>;
  assumptions: string[];
  missingInformation: string[];
  nextStep: string;
  evidence: { quality: 'verified' | 'declared' | 'insufficient'; basedOn: Array<{ field: string; source: string }> };
}

interface ExplanationDto {
  headline: string;
  summary: string;
  whyThisFits: string[];
  modelGenerated: boolean;
}

interface CatalogPlan {
  planId: 'starter' | 'premium' | 'enterprise';
  name: string;
  amountMinorUnits: number | null;
  sellable: boolean;
  activeCampaignLimit: number;
  connectedChannelsLimit: number;
}

interface CatalogDto {
  plans: CatalogPlan[];
  features: Array<{ id: string; label: string }>;
}

interface Props {
  /** Pre-filled answers (e.g. from onboarding). */
  initialAnswers?: Partial<AssessmentAnswers>;
  /** Submit immediately with the initial answers instead of showing the form. */
  autoSubmit?: boolean;
  /** Plans that may be accepted in this placement (checkout is INR-only). */
  acceptablePlanIds?: Array<'starter' | 'premium' | 'enterprise'>;
  onAcceptPlan: (planId: 'starter' | 'premium' | 'enterprise') => void;
  onReviewStandardPlans?: () => void;
  /** Shown when the customer wants to revise their answers. */
  onChangeRequirements?: () => void;
  /** Denser spacing for the onboarding step. */
  compact?: boolean;
}

const STAGE_OPTIONS = [
  { value: 'just_starting', label: 'Just starting' },
  { value: 'early_stage', label: 'Early-stage business' },
  { value: 'growing_brand', label: 'Growing brand' },
  { value: 'established', label: 'Established business' },
  { value: 'enterprise', label: 'Enterprise' },
];

const CHANNEL_OPTIONS = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'email', label: 'Email' },
  { value: 'website', label: 'Website / blog' },
];

const INTEGRATION_OPTIONS = [
  { value: 'shopify', label: 'Shopify' },
  { value: 'meta_ads', label: 'Meta Ads' },
  { value: 'google_ads', label: 'Google Ads' },
  { value: 'brevo', label: 'Brevo email' },
  { value: 'website_analytics', label: 'Website analytics' },
];

const AI_NEED_OPTIONS = [
  { value: 'content_generation', label: 'Content generation' },
  { value: 'marketing_strategy', label: 'Marketing strategy' },
  { value: 'campaign_planning', label: 'Campaign planning' },
  { value: 'product_descriptions', label: 'Product descriptions' },
  { value: 'audience_analysis', label: 'Audience analysis' },
  { value: 'performance_analysis', label: 'Performance analysis' },
  { value: 'business_intelligence', label: 'Business intelligence' },
  { value: 'motion_studio', label: 'Motion Studio video' },
];

const FEATURE_FALLBACK_LABELS: Record<string, string> = {
  business_context: 'Canonical business profile & memory',
  marketing_strategy: 'Marketing strategy generation',
  campaign_planning: 'Campaign planning',
  content_generation: 'Content generation',
  multi_channel_calendar: 'Multi-channel calendar',
  publishing_schedule: 'Scheduled publishing with owner approval',
  performance_analytics: 'Performance analytics',
  business_intelligence: 'Multi-source business intelligence',
  automated_uplift: 'Automated storefront uplift',
  multi_brand_workspaces: 'Multi-brand workspaces',
  motion_studio: 'Motion Studio video credits',
};

const SOURCE_LABELS: Record<string, string> = {
  merchant_input: 'you told us',
  connected_source: 'connected data',
  unknown: 'not provided',
};

const DEFAULT_ANSWERS: AssessmentAnswers = {
  currency: 'INR',
  businessStage: null,
  campaignsPerMonth: null,
  brandCount: 1,
  channels: [],
  integrations: [],
  aiNeeds: ['content_generation'],
};

let catalogPromise: Promise<CatalogDto | null> | null = null;
function loadCatalog(): Promise<CatalogDto | null> {
  if (!catalogPromise) {
    catalogPromise = apiClient<CatalogDto>('/api/pricing/catalog').catch(() => null);
  }
  return catalogPromise;
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export const TalosPricingRecommendation: React.FC<Props> = ({
  initialAnswers,
  autoSubmit = false,
  acceptablePlanIds = ['starter', 'premium', 'enterprise'],
  onAcceptPlan,
  onReviewStandardPlans,
  onChangeRequirements,
  compact = false,
}) => {
  const mergedInitial = useMemo<AssessmentAnswers>(() => ({ ...DEFAULT_ANSWERS, ...initialAnswers }), [initialAnswers]);
  const [answers, setAnswers] = useState<AssessmentAnswers>(mergedInitial);
  const [showForm, setShowForm] = useState(!autoSubmit);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<RecommendationDto | null>(null);
  const [explanation, setExplanation] = useState<ExplanationDto | null>(null);
  const [catalog, setCatalog] = useState<CatalogDto | null>(null);
  const [decided, setDecided] = useState<'accepted' | null>(null);
  // Anonymous assessments are not stored server-side; only persisted quotes can
  // record a decision, so the request is skipped rather than sent to a 401.
  const [persisted, setPersisted] = useState(false);

  useEffect(() => {
    let alive = true;
    loadCatalog().then((data) => {
      if (alive) setCatalog(data);
    });
    return () => {
      alive = false;
    };
  }, []);

  const featureLabels = useMemo(() => {
    const map = { ...FEATURE_FALLBACK_LABELS };
    for (const feature of catalog?.features ?? []) map[feature.id] = feature.label;
    return map;
  }, [catalog]);

  const submit = useCallback(
    async (payload: AssessmentAnswers) => {
      setLoading(true);
      setError(null);
      try {
        const response = await apiClient<{
          persisted: boolean;
          recommendation: RecommendationDto;
          explanation: ExplanationDto;
        }>('/api/pricing/assess', {
          method: 'POST',
          body: JSON.stringify({
            currency: payload.currency,
            businessStage: payload.businessStage,
            campaignsPerMonth: payload.campaignsPerMonth,
            brandCount: payload.brandCount,
            channels: payload.channels,
            integrations: payload.integrations,
            aiNeeds: payload.aiNeeds,
            businessName: payload.businessName,
            includeExplanation: true,
          }),
        });
        setRecommendation(response.recommendation);
        setExplanation(response.explanation);
        setPersisted(Boolean(response.persisted));
        setShowForm(false);
        track('pricing_assessment_completed', {
          currency: payload.currency,
          configurationKind: response.recommendation.configuration.kind,
          planId: response.recommendation.configuration.planId ?? 'none',
          evidenceQuality: response.recommendation.evidence.quality,
        });
      } catch (err: any) {
        setError(err?.message || 'Could not calculate a recommendation. Please try again.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (autoSubmit) {
      void submit(mergedInitial);
    }
    // Only on mount: the onboarding answers are the ones to assess.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    track('pricing_assessment_started', { currency: answers.currency });
    void submit(answers);
  };

  const handleAccept = async () => {
    const planId = recommendation?.configuration.planId;
    if (!recommendation || !planId) return;
    try {
      if (persisted) {
        await apiClient(`/api/pricing/assessments/${recommendation.id}/decision`, {
          method: 'POST',
          body: JSON.stringify({ decision: 'accepted' }),
        }).catch(() => {
          /* recording the decision is best-effort; acceptance still proceeds */
        });
      }
      setDecided('accepted');
      track('pricing_recommendation_accepted', { planId, currency: recommendation.currency });
      onAcceptPlan(planId);
    } catch (err: any) {
      setError(err?.message || 'Could not record your decision.');
    }
  };

  const renderForm = () => (
    <form className="talos-dp-form" onSubmit={handleFormSubmit}>
      <div className="talos-dp-form-grid">
        <label className="talos-dp-field">
          <span>Business stage</span>
          <select
            value={answers.businessStage ?? ''}
            onChange={(e) => setAnswers({ ...answers, businessStage: e.target.value || null })}
          >
            <option value="">Select your stage</option>
            {STAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="talos-dp-field">
          <span>Campaigns per month</span>
          <input
            type="number"
            min={0}
            max={500}
            inputMode="numeric"
            placeholder="e.g. 12"
            value={answers.campaignsPerMonth ?? ''}
            onChange={(e) =>
              setAnswers({ ...answers, campaignsPerMonth: e.target.value === '' ? null : Number(e.target.value) })
            }
          />
        </label>

        <label className="talos-dp-field">
          <span>Brands to manage</span>
          <input
            type="number"
            min={1}
            max={50}
            inputMode="numeric"
            value={answers.brandCount ?? 1}
            onChange={(e) => setAnswers({ ...answers, brandCount: e.target.value === '' ? 1 : Number(e.target.value) })}
          />
        </label>

        <label className="talos-dp-field">
          <span>Billing region</span>
          <select
            value={answers.currency}
            onChange={(e) => setAnswers({ ...answers, currency: e.target.value as CurrencyCode })}
          >
            <option value="INR">India (INR ₹)</option>
            <option value="USD">International (USD $)</option>
          </select>
        </label>
      </div>

      <fieldset className="talos-dp-chips">
        <legend>Channels you publish to</legend>
        {CHANNEL_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`talos-dp-chip ${answers.channels.includes(option.value) ? 'is-selected' : ''}`}
            aria-pressed={answers.channels.includes(option.value)}
            onClick={() => setAnswers({ ...answers, channels: toggle(answers.channels, option.value) })}
          >
            {option.label}
          </button>
        ))}
      </fieldset>

      <fieldset className="talos-dp-chips">
        <legend>Services you want to connect</legend>
        {INTEGRATION_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`talos-dp-chip ${answers.integrations.includes(option.value) ? 'is-selected' : ''}`}
            aria-pressed={answers.integrations.includes(option.value)}
            onClick={() => setAnswers({ ...answers, integrations: toggle(answers.integrations, option.value) })}
          >
            {option.label}
          </button>
        ))}
      </fieldset>

      <fieldset className="talos-dp-chips">
        <legend>What should Brandzy handle?</legend>
        {AI_NEED_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`talos-dp-chip ${answers.aiNeeds.includes(option.value) ? 'is-selected' : ''}`}
            aria-pressed={answers.aiNeeds.includes(option.value)}
            onClick={() => setAnswers({ ...answers, aiNeeds: toggle(answers.aiNeeds, option.value) })}
          >
            {option.label}
          </button>
        ))}
      </fieldset>

      {error && (
        <p className="talos-dp-error" role="alert">
          {error}
        </p>
      )}

      <div className="talos-dp-actions">
        <button type="submit" className="talos-dp-btn talos-dp-btn--primary" disabled={loading}>
          {loading ? 'Assessing your business…' : 'Get my recommendation'}
        </button>
        <p className="talos-dp-fineprint">
          Brandzy prices only from the answers above and any sources you have connected. Nothing is charged here.
        </p>
      </div>
    </form>
  );

  if (showForm) {
    return <div className={`talos-dp ${compact ? 'talos-dp--compact' : ''}`}>{renderForm()}</div>;
  }

  if (loading && !recommendation) {
    return (
      <div className={`talos-dp ${compact ? 'talos-dp--compact' : ''}`}>
        <p className="talos-dp-loading">Assessing your business requirements…</p>
      </div>
    );
  }

  if (!recommendation) {
    return (
      <div className={`talos-dp ${compact ? 'talos-dp--compact' : ''}`}>
        {error && (
          <p className="talos-dp-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="talos-dp-btn" onClick={() => setShowForm(true)}>
          Start the assessment
        </button>
      </div>
    );
  }

  const { configuration } = recommendation;
  const isPriced = configuration.monthlyPriceMinorUnits !== null;
  const canAccept =
    Boolean(configuration.planId) &&
    acceptablePlanIds.includes(configuration.planId as 'starter' | 'premium' | 'enterprise') &&
    recommendation.currency === 'INR';

  const whyThisFits = explanation?.whyThisFits?.length ? explanation.whyThisFits : recommendation.reasons.map((r) => r.statement);

  const sources = new Map(recommendation.evidence.basedOn.map((entry) => [entry.field, entry.source]));

  return (
    <div className={`talos-dp ${compact ? 'talos-dp--compact' : ''}`}>
      <div className="talos-dp-evidence">
        <span className={`talos-dp-badge talos-dp-badge--${recommendation.evidence.quality}`}>
          {recommendation.evidence.quality === 'verified'
            ? 'Based on connected data'
            : recommendation.evidence.quality === 'declared'
              ? 'Based on your answers'
              : 'More information needed'}
        </span>
      </div>

      {/* 1. Business profile */}
      <section className="talos-dp-section" aria-labelledby="dp-profile">
        <h3 id="dp-profile" className="talos-dp-section-title">
          1. Your business profile
        </h3>
        <dl className="talos-dp-profile">
          <div>
            <dt>Business stage</dt>
            <dd>{STAGE_OPTIONS.find((s) => s.value === answers.businessStage)?.label ?? 'Not provided'}</dd>
          </div>
          <div>
            <dt>Campaign volume</dt>
            <dd>
              {answers.campaignsPerMonth ? `${answers.campaignsPerMonth} per month` : 'Not provided'}
              <span className="talos-dp-source">{SOURCE_LABELS[sources.get('campaignsPerMonth') || 'merchant_input']}</span>
            </dd>
          </div>
          <div>
            <dt>Connected channels</dt>
            <dd>
              {answers.channels.length > 0 ? answers.channels.join(', ') : 'Not provided'}
              <span className="talos-dp-source">{SOURCE_LABELS[sources.get('channelCount') || 'merchant_input']}</span>
            </dd>
          </div>
          <div>
            <dt>Connected services</dt>
            <dd>{answers.integrations.length > 0 ? answers.integrations.join(', ') : 'None selected'}</dd>
          </div>
          <div>
            <dt>Requested capabilities</dt>
            <dd>{answers.aiNeeds.map((need) => AI_NEED_OPTIONS.find((o) => o.value === need)?.label ?? need).join(', ')}</dd>
          </div>
        </dl>
      </section>

      {/* 2. Recommendation */}
      <section className="talos-dp-section talos-dp-hero" aria-labelledby="dp-rec">
        <h3 id="dp-rec" className="talos-dp-eyebrow">
          2. Recommendation
        </h3>
        <p className="talos-dp-headline">{explanation?.headline || configuration.name}</p>
        {isPriced ? (
          <p className="talos-dp-price">
            {formatMoneyMinor(configuration.monthlyPriceMinorUnits!, recommendation.currency)}
            <span className="talos-dp-period">/month</span>
          </p>
        ) : (
          <p className="talos-dp-price talos-dp-price--none">
            {configuration.kind === 'custom_quote' ? 'Quoted individually' : 'Not priced yet'}
          </p>
        )}
        <p className="talos-dp-summary">
          {explanation?.summary ?? configuration.additionalUsageNote ?? recommendation.nextStep}
        </p>
      </section>

      {/* 3. Why this fits */}
      <section className="talos-dp-section" aria-labelledby="dp-why">
        <h3 id="dp-why" className="talos-dp-section-title">
          3. Why this fits
        </h3>
        <ul className="talos-dp-reasons">
          {whyThisFits.map((reason, index) => (
            <li key={index}>{reason}</li>
          ))}
        </ul>
        {recommendation.missingInformation.length > 0 && (
          <p className="talos-dp-missing">
            Still missing: {recommendation.missingInformation.join(', ')}. Brandzy does not estimate these values.
          </p>
        )}
        {recommendation.assumptions.length > 0 && (
          <p className="talos-dp-assumptions">{recommendation.assumptions.join(' ')}</p>
        )}
      </section>

      {/* 4. Included capabilities */}
      <section className="talos-dp-section" aria-labelledby="dp-included">
        <h3 id="dp-included" className="talos-dp-section-title">
          4. What is included
        </h3>
        <div className="talos-dp-included">
          <ul className="talos-dp-features">
            {configuration.includedFeatures.slice(0, 10).map((feature) => (
              <li key={feature}>{featureLabels[feature] ?? feature}</li>
            ))}
          </ul>
          <div className="talos-dp-limits">
            <div>
              <span className="talos-dp-limit-value">{configuration.campaignsIncluded ?? '—'}</span>
              <span className="talos-dp-limit-label">active campaigns</span>
            </div>
            <div>
              <span className="talos-dp-limit-value">{configuration.channelsIncluded ?? '—'}</span>
              <span className="talos-dp-limit-label">connected channels</span>
            </div>
            <div>
              <span className="talos-dp-limit-value">
                {configuration.aiActionsIncluded !== null ? configuration.aiActionsIncluded.toLocaleString('en-IN') : '—'}
              </span>
              <span className="talos-dp-limit-label">AI actions / month</span>
            </div>
          </div>
        </div>
        {configuration.priceLines.length > 1 && (
          <ul className="talos-dp-lines">
            {configuration.priceLines.map((line) => (
              <li key={line.id}>
                <span>{line.label}</span>
                <span>{formatMoneyMinor(line.amountMinorUnits, recommendation.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        {configuration.additionalUsageNote && <p className="talos-dp-note">{configuration.additionalUsageNote}</p>}
        {configuration.unsupportedFeatures.length > 0 && (
          <p className="talos-dp-missing">
            Not included in this configuration: {configuration.unsupportedFeatures.map((f) => featureLabels[f] ?? f).join(', ')}.
          </p>
        )}
      </section>

      {/* 5. Decision */}
      <section className="talos-dp-section" aria-labelledby="dp-decide">
        <h3 id="dp-decide" className="talos-dp-section-title">
          5. Your decision
        </h3>
        <div className="talos-dp-compare">
          {(catalog?.plans ?? []).map((plan) => (
            <div
              key={plan.planId}
              className={`talos-dp-compare-row ${plan.planId === configuration.planId ? 'is-current' : ''}`}
            >
              <span className="talos-dp-compare-name">{plan.name}</span>
              <span className="talos-dp-compare-price">
                {plan.sellable && plan.amountMinorUnits !== null
                  ? `${formatMoneyMinor(plan.amountMinorUnits, 'INR')}/mo`
                  : 'Custom'}
              </span>
              {plan.planId === configuration.planId && <span className="talos-dp-compare-tag">Recommended</span>}
            </div>
          ))}
        </div>

        {error && (
          <p className="talos-dp-error" role="alert">
            {error}
          </p>
        )}

        <div className="talos-dp-actions">
          {canAccept ? (
            <button type="button" className="talos-dp-btn talos-dp-btn--primary" onClick={handleAccept} disabled={decided !== null}>
              {decided ? 'Recommendation accepted' : 'Accept this recommendation'}
            </button>
          ) : (
            <button
              type="button"
              className="talos-dp-btn talos-dp-btn--primary"
              onClick={onReviewStandardPlans ?? (() => setShowForm(true))}
            >
              {configuration.kind === 'custom_quote' ? 'Talk to us about a quote' : 'Review the options'}
            </button>
          )}
          {onReviewStandardPlans && (
            <button type="button" className="talos-dp-btn" onClick={onReviewStandardPlans}>
              Compare standard plans
            </button>
          )}
          <button
            type="button"
            className="talos-dp-btn talos-dp-btn--quiet"
            onClick={() => {
              setShowForm(true);
              onChangeRequirements?.();
            }}
          >
            Change my requirements
          </button>
        </div>
        <p className="talos-dp-fineprint">
          Accepting records your choice. A paid plan is activated only after the payment step completes and is verified
          server-side.
        </p>
      </section>
    </div>
  );
};
