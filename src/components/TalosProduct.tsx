import React from 'react';
import { TalosDashboardPreview } from './TalosDashboardPreview';

interface TalosProductProps {
  onOpenModal: (mode?: 'signup' | 'login') => void;
}

export const TalosProduct: React.FC<TalosProductProps> = ({ onOpenModal }) => {
  return (
    <section className="pwb-flex-grid-wrap talos-product-wrap" id="product-section" aria-labelledby="ispyh-2-2-2">
      <div className="pwb-flex-grid-wrap talos-product-inner" id="i1lwz-2-4">
        <div className="pw-block-style talos-product-content" id="ipgqtg">
          {/* Top Row: Headers and Text */}
          <div className="pw-block-style talos-product-header-row talos-reveal" id="iklwi7">
            <div className="pw-block-style talos-product-title-block" id="iyg80u">
              <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-3">
                INTRODUCING BRANDZY
              </h4>
              <h2 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-product-heading" id="ispyh-2-2-2">
                Your business has a bigger picture. See it clearly.
              </h2>
              <div className="pw-block-style talos-product-actions" id="i81y03-3">
                <button
                  type="button"
                  className="pwb-flex-grid-wrap talos-btn-primary"
                  id="i1lwz-2-2-2-6"
                  onClick={() => onOpenModal('signup')}
                >
                  <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-7">
                    Get Started
                  </span>
                  <img
                    className="pw-image-style"
                    src="/assets/peach/arrow-r.svg"
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    id="i9hq34-3"
                  />
                </button>
                <button
                  type="button"
                  className="pwb-flex-grid-wrap talos-btn-secondary"
                  id="i1lwz-2-2-2-5-2"
                  onClick={() => onOpenModal('login')}
                >
                  <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-6-2">
                    Log In
                  </span>
                </button>
              </div>
            </div>

            <div className="pw-block-style talos-product-desc-block" id="iyg80u-2">
              <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-product-desc" id="ispyh-2-3-5">
                Business decisions rarely exist in isolation. Understanding your customers influences your strategy. Your strategy shapes your marketing. Your performance reveals what needs to change. Brandzy brings these moving parts together, helping businesses move from fragmented information to connected intelligence. One platform. Connected intelligence. Better-informed decisions.
              </p>
            </div>
          </div>

          {/* Bottom Row: Focused Dashboard Demonstration Preview */}
          <div className="pw-block-style talos-dashboard-visual-wrap talos-reveal-scale talos-delay-1" id="ijuu9f">
            <TalosDashboardPreview onOpenModal={onOpenModal} />
          </div>
        </div>
      </div>
    </section>
  );
};
