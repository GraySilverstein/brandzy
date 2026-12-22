import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { lockBodyScroll, unlockBodyScroll } from '../lib/body-scroll-lock';
import { useCurrency } from '../lib/currency-context';
import { formatMoneyMinor, type SupportedCurrency } from '../lib/money';
import { TalosPricingRecommendation } from './TalosPricingRecommendation';
import { track } from '../lib/analytics';
import './TalosPricing.css';

interface TalosPricingProps {
  onOpenModal: (mode?: 'signup' | 'login') => void;
}

interface PlanPrice {
  planId: string;
  name: string;
  currency: SupportedCurrency;
  amountMinorUnits: number;
}

// Display-only fallback mirroring server PLAN_DEFINITIONS (amounts must
// match; the live values come from GET /api/monetization/plans when online).
const FALLBACK_PRICES: Record<SupportedCurrency, Record<string, PlanPrice>> = {
  INR: {
    starter: { planId: 'starter', name: 'Starter', currency: 'INR', amountMinorUnits: 89900 },
    premium: { planId: 'premium', name: 'Premium', currency: 'INR', amountMinorUnits: 299900 },
    enterprise: { planId: 'enterprise', name: 'Enterprise', currency: 'INR', amountMinorUnits: 799900 },
  },
  USD: {
    starter: { planId: 'starter', name: 'Starter', currency: 'USD', amountMinorUnits: 19900 },
    premium: { planId: 'premium', name: 'Premium', currency: 'USD', amountMinorUnits: 49900 },
    enterprise: { planId: 'enterprise', name: 'Enterprise', currency: 'USD', amountMinorUnits: 89900 },
  },
};

const EVALUATION_DIMENSIONS = [
  {
    title: 'Business Scale',
    desc: 'Products, orders, brands and operations.',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <path d="M4 19V9m5 10V5m5 14v-6m5 6V8" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    title: 'Marketing Activity',
    desc: 'Campaigns, channels, frequency and publishing requirements.',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <path d="M4 10v4a1 1 0 0 0 1 1h2l4 3V6L7 9H5a1 1 0 0 0-1 1Z" strokeLinejoin="round" />
        <path d="M16 8c1.2 1 1.2 7 0 8M19 5c2.4 2 2.4 12 0 14" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    title: 'AI Requirements',
    desc: 'Content generation, strategy and intelligence usage.',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <rect x="7" y="7" width="10" height="10" rx="2.5" />
        <path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.5 5.5 7 7m10-1.5L15.5 7M5.5 18.5 7 17m10 1.5L15.5 17" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    title: 'Integrations',
    desc: 'Shopify, social platforms, advertising and other connected services.',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <circle cx="7" cy="12" r="3" />
        <circle cx="17" cy="7" r="2.6" />
        <circle cx="17" cy="17" r="2.6" />
        <path d="M9.8 10.7 14.5 8.3M9.8 13.3l4.7 2.4" strokeLinecap="round" />
      </svg>
    ),
  },
];

interface RegionalPlanView {
  planKey: string;
  displayName: string;
  productCategory: 'marketing' | 'business_brain' | 'combined';
  currency: SupportedCurrency;
  monthlyMinorUnits: number | null;
  custom: boolean;
  designedFor: string;
  exclusions: string[];
  upgradePath: string | null;
}

export const TalosPricing: React.FC<TalosPricingProps> = ({ onOpenModal }) => {
  const { displayCurrency, setDisplayCurrency } = useCurrency();
  const [plans, setPlans] = useState<Record<string, Record<string, PlanPrice>> | null>(null);
  const [regional, setRegional] = useState<RegionalPlanView[] | null>(null);
  const [standardOpen, setStandardOpen] = useState(false);
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const cardsRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/monetization/plans')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.plans) setPlans(data.plans);
      })
      .catch(() => {
        /* offline-safe: FALLBACK_PRICES below */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const region = displayCurrency === 'INR' ? 'IN' : 'INTL';
    fetch(`/api/pricing/regional/${region}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.plans)) setRegional(data.plans);
      })
      .catch(() => {
        /* offline-safe: tiers below */
      });
    return () => {
      cancelled = true;
    };
  }, [displayCurrency]);

  // The overlay is portalled to <body>: `main` establishes its own stacking
  // context, so a fixed overlay inside it still painted below the fixed nav.
  useEffect(() => {
    if (!assessmentOpen || typeof document === 'undefined') return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    lockBodyScroll();
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setAssessmentOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = overlayRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      unlockBodyScroll();
      previouslyFocused?.focus?.();
    };
  }, [assessmentOpen]);

  // International pricing is custom and unapproved: USD amounts (live or
  // fallback) are never offered for purchase, so display "Custom" instead.
  const priceFor = (planId: 'starter' | 'premium' | 'enterprise'): string => {
    if (displayCurrency !== 'INR') return 'Custom';
    const live = plans?.[displayCurrency]?.[planId];
    const row = live ?? FALLBACK_PRICES[displayCurrency][planId];
    return formatMoneyMinor(row.amountMinorUnits, row.currency);
  };

  const select = (currency: SupportedCurrency) => {
    setDisplayCurrency(currency).catch(() => {
      /* local state already updated; server sync retries next load */
    });
  };

  const toggleStandard = () => {
    const next = !standardOpen;
    setStandardOpen(next);
    if (next) {
      track('standard_plans_revealed');
      // Wait for the reveal to mount before scrolling to it.
      window.requestAnimationFrame(() => {
        window.setTimeout(() => {
          cardsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      });
    }
  };

  const tiers: Array<{ id: 'starter' | 'premium' | 'enterprise'; name: string; desc: string; cta: string; features: string[] }> = [
    { id: 'starter', name: 'Starter', desc: 'For small businesses building clarity from the beginning.', cta: 'Get Started', features: ['Canonical business profile & context', 'Grounded marketing strategy', 'Up to 3 active campaign flights', 'Owner approval & governance gate'] },
    { id: 'premium', name: 'Premium', desc: 'For expanding brands scaling multi-channel campaigns & commerce.', cta: 'Get Started', features: ['Storefront & catalog sync (Shopify)', 'Unlimited multi-channel campaigns', 'Calendar & publication scheduling', 'Performance telemetry & learning loops'] },
    { id: 'enterprise', name: 'Enterprise', desc: 'For multi-brand operators and high-velocity teams.', cta: 'Contact Sales', features: ['Multi-brand tenant workspaces', 'Custom brand voice guardrails', 'Dedicated strategic cadence', 'Custom integrations & SLA'] },
  ];

  return (
    <section className="pwb-flex-grid-wrap talos-pricing-wrap" id="pricing-section" aria-labelledby="pricing-headline">
      {/* 1. PRICING HERO */}
      <div className="pwb-flex-grid-wrap talos-pricing-header talos-reveal">
        <div className="pwb-flex-grid-wrap talos-pricing-title-box">
          <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow">PRICING THAT ADAPTS</h4>
          <h2 id="pricing-headline" className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-section-headline">
            The right intelligence for your stage of growth.
          </h2>
          <p className="talos-section-subtext talos-pricing-hero-sub">
            No two businesses operate in exactly the same way. Brandzy considers your business scale, marketing activity, intelligence requirements and integrations to recommend a configuration that fits your needs.
          </p>
        </div>

        {/* Currency Region Selector — the global display-currency preference */}
        <div role="group" aria-label="Display currency" className="talos-currency-toggle">
          {(['INR', 'USD'] as const).map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={displayCurrency === code}
              onClick={() => select(code)}
              className={`talos-currency-toggle__btn ${displayCurrency === code ? 'is-selected' : ''}`}
            >
              {code === 'INR' ? 'India (INR ₹)' : 'International (USD $)'}
            </button>
          ))}
        </div>
      </div>

      {/* 2. DYNAMIC PRICING — always before the standard cards */}
      <div className="talos-dyn-pricing">
        <div className="talos-dyn-pricing__intro">
          <h3 className="talos-dyn-pricing__headline">A plan that fits your business, not the other way around.</h3>
          <p className="talos-dyn-pricing__desc">
            Every business has different intelligence needs. Brandzy evaluates your business scale, marketing activity,
            intelligence requirements and connected platforms to recommend a configuration that fits.
          </p>
        </div>

        <div className="talos-dyn-pricing__dimensions">
          {EVALUATION_DIMENSIONS.map((dimension) => (
            <div key={dimension.title} className="talos-dyn-dimension">
              <span className="talos-dyn-dimension__icon">{dimension.icon}</span>
              <h4 className="talos-dyn-dimension__title">{dimension.title}</h4>
              <p className="talos-dyn-dimension__desc">{dimension.desc}</p>
            </div>
          ))}
        </div>

        <div className="talos-dyn-pricing__process" aria-label="How Dynamic Pricing works">
          <span className="talos-dyn-step">Understand</span>
          <span className="talos-dyn-step__arrow" aria-hidden="true">→</span>
          <span className="talos-dyn-step">Configure</span>
          <span className="talos-dyn-step__arrow" aria-hidden="true">→</span>
          <span className="talos-dyn-step">Recommend</span>
        </div>

        <div className="talos-dyn-pricing__cta">
          <button type="button" className="talos-btn-primary talos-dyn-cta" onClick={() => setAssessmentOpen(true)}>
            <span>Get Your Personalised Plan</span>
            <img className="pw-image-style" src="/assets/peach/arow-white.svg" alt="" aria-hidden="true" loading="lazy" />
          </button>
          <p className="talos-dyn-pricing__note">
            Answers are priced by Brandzy&apos;s deterministic pricing rules. Nothing is charged and no plan changes until
            you approve it.
          </p>
        </div>
      </div>

      {/* 3. STANDARD PLAN ALTERNATIVE */}
      <div className="talos-standard-alternative">
        <h3 className="talos-standard-alternative__headline">Prefer a straightforward experience?</h3>          <p className="talos-standard-alternative__desc">
            Know exactly what you need? Explore our standard plans with clearly defined capabilities and transparent pricing.
          </p>
        <button
          type="button"
          className="talos-standard-toggle"
          aria-expanded={standardOpen}
          aria-controls="talos-standard-plans"
          onClick={toggleStandard}
        >
          {standardOpen ? 'Hide Standard Plans ↑' : 'Explore Standard Options ↓'}
        </button>
      </div>

      {/* 4. STANDARD PRICING CARDS — revealed on demand */}
      <div
        id="talos-standard-plans"
        ref={cardsRef}
        className={`talos-standard-reveal ${standardOpen ? 'is-open' : ''}`}
        hidden={!standardOpen}
      >
        {regional && regional.length > 0 ? (
          <div className="pwb-flex-grid-wrap talos-pricing-grid">
            {(['marketing', 'business_brain', 'combined'] as const).map((cat) =>
              regional.filter((p) => p.productCategory === cat).map((plan, i) => (
                <div
                  key={`${cat}-${plan.planKey}`}
                  className={`pwb-flex-grid-wrap talos-price-card ${plan.planKey === 'business_growth' ? 'talos-price-card--dark' : 'talos-price-card--light'} talos-reveal talos-delay-${(i % 3) + 1}`}
                >
                  <div className="pw-block-style talos-price-card-header">
                    <p className="talos-eyebrow">{cat === 'marketing' ? 'MARKETING' : cat === 'business_brain' ? 'BUSINESS BRAIN' : 'COMBINED'}</p>
                    <h3 className="pw-user-text-style-68210bff-519a-4c4d-8aa2-b3b5be3cb987 talos-price-tier-name">{plan.displayName}</h3>
                    <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-price-tier-desc">{plan.designedFor}</p>
                  </div>
                  <div className="pw-block-style talos-price-amount-wrap">
                    <h1 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-price-num">
                      {plan.custom || plan.monthlyMinorUnits == null ? 'Custom' : formatMoneyMinor(plan.monthlyMinorUnits, plan.currency)}
                      {!plan.custom && <span className="talos-price-period">/mo</span>}
                    </h1>
                  </div>
                  <div className="pw-block-style talos-price-features-list">
                    {plan.exclusions.slice(0, 3).map((ex) => (
                      <div key={ex} className="pw-block-style talos-price-feature-item">
                        <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec">Not included: {ex}</p>
                      </div>
                    ))}
                    {plan.upgradePath && (
                      <div className="pw-block-style talos-price-feature-item">
                        <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec">Upgrade path: {plan.upgradePath}</p>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="pwb-flex-grid-wrap talos-btn-primary talos-btn-card"
                    onClick={() => {
                      track('standard_plan_selected', { planId: plan.planKey, currency: displayCurrency });
                      onOpenModal('signup');
                    }}
                  >
                    <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">{plan.custom ? 'Contact Sales' : 'Get Started'}</span>
                  </button>
                </div>
              ))
            )}
          </div>
        ) : (
        <>
        <div className="pwb-flex-grid-wrap talos-pricing-grid">
          {tiers.map((tier, i) => (
            <div
              key={tier.id}
              className={`pwb-flex-grid-wrap talos-price-card ${tier.id === 'premium' ? 'talos-price-card--dark' : 'talos-price-card--light'} talos-reveal talos-delay-${i + 1}`}
              style={{ animationDelay: `${i * 90}ms` }}
            >
              <div className="pw-block-style talos-price-card-header">
                <h3 className="pw-user-text-style-68210bff-519a-4c4d-8aa2-b3b5be3cb987 talos-price-tier-name">{tier.name}</h3>
                <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-price-tier-desc">{tier.desc}</p>
              </div>

              <div className="pw-block-style talos-price-amount-wrap">
                <h1 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-price-num">
                  {priceFor(tier.id)}
                  <span className="talos-price-period">/mo</span>
                </h1>
              </div>

              <div className="pw-block-style talos-price-features-list">
                {tier.features.map((feature) => (
                  <div key={feature} className="pw-block-style talos-price-feature-item">
                    <img className="pw-image-style" src="/assets/peach/volume-base-blk.svg" alt="" aria-hidden="true" loading="lazy" />
                    <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec">{feature}</p>
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="pwb-flex-grid-wrap talos-btn-primary talos-btn-card"
                onClick={() => {
                  track('standard_plan_selected', { planId: tier.id, currency: displayCurrency });
                  onOpenModal('signup');
                }}
              >
                <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">
                  {displayCurrency === 'INR' ? tier.cta : 'Contact Sales'}
                </span>
                <img className="pw-image-style" src="/assets/peach/arow-white.svg" alt="" aria-hidden="true" loading="lazy" />
              </button>
            </div>
          ))}
        </div>
        <p className="talos-pricing-fineprint">
          {displayCurrency === 'INR'
            ? 'Prices shown in INR, inclusive of 18% GST. Billed in the plan currency at checkout; switching display never changes what you are charged.'
            : 'International pricing is custom — contact sales for a quote. No international checkout is available yet.'}
        </p>
        </>
        )}
      </div>

      {/* Recommendation experience (portalled so it sits above the fixed nav) */}
      {assessmentOpen &&
        typeof document !== 'undefined' &&
        createPortal(
        <div className="talos-dp-overlay" role="dialog" aria-modal="true" aria-labelledby="talos-dp-overlay-title" ref={overlayRef}>
          <div className="talos-dp-overlay__panel">
            <div className="talos-dp-overlay__bar">
              <div>
                <p className="talos-dp-overlay__eyebrow">BRANDZY DYNAMIC PRICING</p>
                <h3 id="talos-dp-overlay-title" className="talos-dp-overlay__title">
                  A configuration built around your business.
                </h3>
              </div>
              <button
                ref={closeRef}
                type="button"
                className="talos-dp-overlay__close"
                aria-label="Close pricing recommendation"
                onClick={() => setAssessmentOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="talos-dp-overlay__body">
              <TalosPricingRecommendation
                onAcceptPlan={() => {
                  setAssessmentOpen(false);
                  onOpenModal('signup');
                }}
                onReviewStandardPlans={() => {
                  setAssessmentOpen(false);
                  if (!standardOpen) setStandardOpen(true);
                  window.requestAnimationFrame(() => {
                    window.setTimeout(() => cardsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
                  });
                }}
              />
            </div>
          </div>
        </div>,
        document.body
      )}
    </section>
  );
};
