import React, { useState } from 'react';
import './TalosDashboardPreview.css';
import { useCurrency } from '../lib/currency-context';
import { convertForDisplay, formatMoney } from '../lib/money';

// Illustrative demo figures are denominated in USD at the source.
// They are converted (never relabeled) into the global display currency.
const DEMO_LIFT_USD = 4820;
const DEMO_AOV_USD = 76;

interface TalosDashboardPreviewProps {
  onOpenModal?: () => void;
}

export const TalosDashboardPreview: React.FC<TalosDashboardPreviewProps> = ({ onOpenModal }) => {
  const [actionProposed, setActionProposed] = useState(false);
  const { displayCurrency, fxRates } = useCurrency();

  const lift = (() => {
    try {
      return convertForDisplay(DEMO_LIFT_USD, 'USD', displayCurrency, fxRates);
    } catch {
      return null;
    }
  })();
  const aov = (() => {
    try {
      return convertForDisplay(DEMO_AOV_USD, 'USD', displayCurrency, fxRates);
    } catch {
      return null;
    }
  })();
  const liftLabel = lift ? `+${formatMoney(lift.amount, lift.currency)}` : '+$4,820';
  const aovLabel = aov ? formatMoney(aov.amount, aov.currency) : '$76.00';
  const conversionNote =
    lift && lift.estimated
      ? `Illustrative estimate · converted from $${DEMO_LIFT_USD.toLocaleString('en-US')} USD (est. rate)`
      : 'Illustrative estimate · based on 68% margin';

  const handleActionClick = () => {
    setActionProposed(true);
    if (onOpenModal) {
      setTimeout(() => {
        onOpenModal();
      }, 350);
    }
  };

  return (
    <div
      className="talos-preview-surface"
      role="region"
      aria-label="Brandzy Product Demonstration Preview"
    >
      {/* 1. Integrated Ambient Chrome: Business Context & Demonstration Badge */}
      <div className="talos-preview-ambient-bar" data-contract="BUSINESS UNDERSTANDING">
        <div className="talos-preview-identity">
          <span className="talos-preview-dot" aria-hidden="true" />
          <span className="talos-preview-brand">Aura Botanicals</span>
          <span className="talos-preview-divider">·</span>
          <span className="talos-preview-category">Clean Skincare DTC</span>
          <span className="talos-preview-divider">·</span>
          <span className="talos-preview-context-tag">
            Store context synced (68% gross margins · {aovLabel} AOV)
          </span>
        </div>

        <div className="talos-preview-demo-tag">
          Demonstration Preview · Illustrative Business Opportunity
        </div>
      </div>

      {/* 2. Main Atmosphere: Purposeful Asymmetric Composition */}
      <div className="talos-preview-main">
        {/* Left / Primary Column: Visual Focal Point (The Opportunity & Next Action) */}
        <div className="talos-preview-primary" data-contract="IDENTIFIED OPPORTUNITY">
          <div className="talos-preview-eyebrow">
            OPPORTUNITY · Post-Purchase Replenishment Margin Expansion
          </div>

          <h3 className="talos-preview-headline">
            Recover repeat purchases before customers drop off.
          </h3>

          <p className="talos-preview-lead">
            Cohort telemetry reveals a consistent 45-day replenishment drop-off across Ceramide Serum buyers. Re-engaging verified customers before natural depletion recovers high-margin repeat revenue without paying acquisition cost twice.
          </p>

          {/* Natural Next Step: Action Proposal Strip */}
          <div className="talos-preview-action-strip">
            <div className="talos-preview-action-content">
              <span className="talos-preview-action-label">RECOMMENDED ACTION</span>
              <h4 className="talos-preview-action-name">
                Deploy Day 42 Regimen Onboarding Sequence
              </h4>
              <p className="talos-preview-action-detail">
                Automated educational dispatch highlighting clinical barrier recovery timing with private refill access.
              </p>
            </div>

            <div className="talos-preview-action-controls">
              <button
                type="button"
                className={`talos-preview-action-btn ${actionProposed ? 'is-loading' : ''}`}
                onClick={handleActionClick}
              >
                <span>{actionProposed ? 'Opening...' : 'Review Action Plan'}</span>
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
              </button>

              <div className="talos-preview-governance-note">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <span>Owner Approval Required · Requires manual authorization</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right / Secondary Column: Restrained Supporting Indicators */}
        <div className="talos-preview-secondary">
          <div className="talos-preview-signals-header">
            <span>SUPPORTING TELEMETRY</span>
          </div>

          <div className="talos-preview-metrics-stack">
            <div className="talos-preview-metric-row">
              <div className="talos-preview-metric-data">
                <span className="talos-preview-metric-num">{liftLabel}</span>
                <span className="talos-preview-metric-period">/month</span>
              </div>
              <div className="talos-preview-metric-meta">
                <span className="talos-preview-metric-name">Projected Net Lift</span>
                <span className="talos-preview-metric-note">{conversionNote}</span>
              </div>
            </div>

            <div className="talos-preview-metric-row">
              <div className="talos-preview-metric-data">
                <span className="talos-preview-metric-num">44.0%</span>
              </div>
              <div className="talos-preview-metric-meta">
                <span className="talos-preview-metric-name">Retention Target</span>
                <span className="talos-preview-metric-note">Illustrative target vs. 38% baseline</span>
              </div>
            </div>

            <div className="talos-preview-evidence-row">
              <span className="talos-preview-evidence-title">VERIFIED BUSINESS CONTEXT</span>
              <p className="talos-preview-evidence-text">
                Grounded in 3 confirmed clinical trial facts and verified unit economics model. No automated actions execute without explicit authorization.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Subtle Atmospheric Footer */}
      <div className="talos-preview-bottom-bar">
        <span>
          Demonstration scenario based on sample Aura Botanicals profile. Illustrative figures do not represent live customer data or guaranteed outcomes.
        </span>
      </div>
    </div>
  );
};
