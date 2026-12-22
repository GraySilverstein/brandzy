import React from 'react';
import type { LegalModalTab } from './TalosLegalModals';

interface TalosClosingFooterProps {
  onOpenModal: (mode?: 'signup' | 'login') => void;
  onOpenLegalModal?: (tab?: LegalModalTab) => void;
}

export const TalosClosingFooter: React.FC<TalosClosingFooterProps> = ({ onOpenModal, onOpenLegalModal }) => {
  const handleScrollTo = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <section className="pwb-flex-grid-wrap talos-closing-footer-wrap" id="injpw" aria-labelledby="ispyh-2-2-3-2">
      <div className="pwb-flex-grid-wrap talos-closing-footer-inner" id="i1lwz-4">
        {/* Top Spacer */}
        <div className="pwb-flex-grid-wrap" id="i1lwz-2-5"></div>

        {/* Closing Banner */}
        <div className="pwb-flex-grid-wrap talos-closing-cta-block talos-reveal" id="i1lwz-2-5-2">
          <p className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-closing">
            YOUR NEXT MOVE STARTS HERE
          </p>
          <h2 className="pw-user-text-style-6ae56f11-b178-4dd1-8bf0-1f16cb6f2a2e talos-closing-headline" id="ispyh-2-2-3-2">
            Understand more. Decide better. Grow intelligently.
          </h2>
          <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-closing-subtext" id="ispyh-2-3-5-closing">
            Your business is constantly evolving. Your decisions should evolve with it. Bring business understanding, marketing intelligence, performance insights and regulatory oversight together with Brandzy.
          </p>
          <div className="pw-block-style talos-closing-actions" id="i81y03-4-3">
            <button
              type="button"
              className="pwb-flex-grid-wrap talos-btn-primary"
              id="i1lwz-2-2-2-2-2-2-3-2"
              onClick={() => onOpenModal('signup')}
            >
              <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-2-2-2-3-2">
                Get Started
              </span>
              <img
                className="pw-image-style"
                src="/assets/peach/arow-white.svg"
                alt=""
                aria-hidden="true"
                loading="lazy"
                id="i9hq34-2-2-3-2-2-2-3-2"
              />
            </button>
            <button
              type="button"
              className="pwb-flex-grid-wrap talos-btn-secondary"
              id="i1lwz-2-2-2-5-3-3"
              onClick={(e) => {
                e.preventDefault();
                const el = document.getElementById('product-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
            >
              <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-6-3-3">
                Explore the Platform
              </span>
            </button>
          </div>
        </div>

        {/* Footer Block */}
        <footer className="pwb-flex-grid-wrap talos-footer-block talos-reveal talos-delay-1" id="i1lwz-2-5-3">
          {/* Brand & Email */}
          <div className="pw-block-style talos-footer-brand-col" id="igl11n-4">
            <div className="pwb-flex-grid-wrap" id="i1lwz-2-3-2-4">
              <span id="i5gga9-3" className="talos-footer-brand-title">
                Brandzy
              </span>
            </div>
            <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-brand-desc" id="ispyh-2-3-3-4-desc">
              Brandzy is an AI-powered business intelligence and growth platform connecting business understanding, marketing strategy, creative execution, performance analytics and regulatory oversight.
            </p>
            <a
              href="mailto:contact@brandzy.com"
              className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-email"
              id="ispyh-2-3-3-4"
            >
              contact@brandzy.com
            </a>
          </div>

          {/* Nav & Social Columns */}
          <div className="pw-block-style talos-footer-links-group" id="i3n84f-3">
            {/* Product Column */}
            <div className="pw-block-style talos-footer-col" id="igl11n-3-4">
              <div className="pwb-flex-grid-wrap talos-footer-col-header" id="i1lwz-2-3-2-2-4">
                <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-col-title" id="ispyh-2-3-2-3-3-2-2-2-4">
                  Product
                </p>
              </div>
              <a
                href="#features-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-5"
                onClick={(e) => handleScrollTo(e, 'features-section')}
              >
                Business Intelligence
              </a>
              <a
                href="#features-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-5"
                onClick={(e) => handleScrollTo(e, 'features-section')}
              >
                Marketing Intelligence
              </a>
              <a
                href="#features-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-2-5"
                onClick={(e) => handleScrollTo(e, 'features-section')}
              >
                Performance Intelligence
              </a>
              <a
                href="#features-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-2-3-3"
                onClick={(e) => handleScrollTo(e, 'features-section')}
              >
                Governance &amp; Compliance
              </a>
            </div>

            {/* Company Column */}
            <div className="pw-block-style talos-footer-col" id="igl11n-3-company">
              <div className="pwb-flex-grid-wrap talos-footer-col-header" id="i1lwz-2-3-2-2-company">
                <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-col-title" id="ispyh-2-3-2-3-3-2-2-2-4-company">
                  Company
                </p>
              </div>
              <a
                href="#product-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-5-company"
                onClick={(e) => handleScrollTo(e, 'product-section')}
              >
                About Brandzy
              </a>
              <a
                href="mailto:contact@brandzy.com"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-5-company"
              >
                Contact
              </a>
            </div>

            {/* Platform Column */}
            <div className="pw-block-style talos-footer-col" id="igl11n-3-platform">
              <div className="pwb-flex-grid-wrap talos-footer-col-header" id="i1lwz-2-3-2-2-platform">
                <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-col-title" id="ispyh-2-3-2-3-3-2-2-2-4-platform">
                  Platform
                </p>
              </div>
              <a
                href="#features-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-5-platform"
                onClick={(e) => handleScrollTo(e, 'features-section')}
              >
                Features
              </a>
              <a
                href="#solutions-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-5-platform"
                onClick={(e) => handleScrollTo(e, 'solutions-section')}
              >
                Solutions
              </a>
              <a
                href="#pricing-section"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-2-5-platform"
                onClick={(e) => handleScrollTo(e, 'pricing-section')}
              >
                Pricing
              </a>
            </div>

            {/* Legal Column */}
            <div className="pw-block-style talos-footer-col" id="igl11n-3-2-legal">
              <div className="pwb-flex-grid-wrap talos-footer-col-header" id="i1lwz-2-3-2-2-2-legal">
                <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-col-title" id="ispyh-2-3-2-3-3-2-2-2-2-legal">
                  Legal
                </p>
              </div>
              <button
                type="button"
                className="talos-footer-link"
                style={{ background: 'none', border: 'none', textAlign: 'left', padding: '4px 0', cursor: 'pointer' }}
                onClick={() => onOpenLegalModal && onOpenLegalModal('trust_center')}
              >
                Trust &amp; Governance Center
              </button>
              <button
                type="button"
                className="talos-footer-link"
                style={{ background: 'none', border: 'none', textAlign: 'left', padding: '4px 0', cursor: 'pointer' }}
                onClick={() => onOpenLegalModal && onOpenLegalModal('data_handling')}
              >
                How Brandzy Handles Data
              </button>
              <button
                type="button"
                className="talos-footer-link"
                style={{ background: 'none', border: 'none', textAlign: 'left', padding: '4px 0', cursor: 'pointer' }}
                onClick={() => onOpenLegalModal && onOpenLegalModal('privacy_policy')}
              >
                Privacy Policy
              </button>
              <button
                type="button"
                className="talos-footer-link"
                style={{ background: 'none', border: 'none', textAlign: 'left', padding: '4px 0', cursor: 'pointer' }}
                onClick={() => onOpenLegalModal && onOpenLegalModal('terms_of_service')}
              >
                Terms of Service
              </button>
              <button
                type="button"
                className="talos-footer-link"
                style={{ background: 'none', border: 'none', textAlign: 'left', padding: '4px 0', cursor: 'pointer' }}
                onClick={() => onOpenLegalModal && onOpenLegalModal('cookie_policy')}
              >
                Cookie Policy
              </button>
            </div>

            {/* Socials Column */}
            <div className="pw-block-style talos-footer-col" id="igl11n-3-2-3">
              <div className="pwb-flex-grid-wrap talos-footer-col-header" id="i1lwz-2-3-2-2-2-3">
                <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-footer-col-title" id="ispyh-2-3-2-3-3-2-2-2-2-3">
                  Socials
                </p>
              </div>
              <a
                href="https://instagram.com"
                target="_blank"
                rel="noreferrer"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-3-3"
              >
                Instagram
              </a>
              <a
                href="https://linkedin.com"
                target="_blank"
                rel="noreferrer"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-3-3"
              >
                Linkedin
              </a>
              <a
                href="https://x.com"
                target="_blank"
                rel="noreferrer"
                className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-footer-link"
                id="ispyh-2-3-3-2-2-2-2-3"
              >
                X
              </a>
            </div>
          </div>
        </footer>

        {/* Closing statement */}
        <div className="pwb-flex-grid-wrap talos-footer-closing" id="talos-footer-closing">
          <span>Built for businesses that think ahead.</span>
          <span>© Brandzy. All rights reserved.</span>
        </div>
      </div>
    </section>
  );
};
