import React from 'react';

interface TalosProductFeaturesProps {
  onOpenModal: (mode?: 'signup' | 'login') => void;
}

export const TalosProductFeatures: React.FC<TalosProductFeaturesProps> = ({ onOpenModal }) => {
  return (
    <section className="pwb-flex-grid-wrap talos-prod-feat-wrap" id="features-section" aria-labelledby="ispyh-2-2-2-3-2-3">
      {/* Section Header */}
      <div className="pwb-flex-grid-wrap talos-prod-feat-header talos-reveal" id="i1lwz-5-2-3">
        <div className="pwb-flex-grid-wrap talos-prod-feat-header-left" id="i1lwz-2-6-2-3">
          <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-3-2-2-4">
            THE BRANDZY ECOSYSTEM
          </h4>
          <h2 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-section-headline" id="ispyh-2-2-2-3-2-3">
            Four dimensions of connected intelligence.
          </h2>
        </div>
        <div className="pwb-flex-grid-wrap talos-prod-feat-header-right" id="i1lwz-2-4-2-3-3">
          <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-section-subtext" id="ispyh-2-3-5-2-2">
            Brandzy brings together the intelligence needed to understand your business, make informed decisions, execute with purpose and maintain responsible oversight.
          </p>
        </div>
      </div>

      {/* Feature Rows */}
      <div className="pwb-flex-grid-wrap talos-feat-rows-container" id="i1lwz-5-2-3-3">
        {/* Row 1: Feature 1 */}
        <div className="pwb-flex-grid-wrap talos-feat-row talos-reveal" id="i1lwz-2-4-2-2-3-4-3">
          <div className="pw-block-style talos-feat-row-text" id="iktmiu">
            <div className="pw-block-style">
              <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow">
                UNDERSTAND
              </h4>
              <h3 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-feat-row-title">
                Business Intelligence
              </h3>
            </div>
            <div className="pw-block-style">
              <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-row-desc">
                Understand your business context, products, customers and opportunities. Brandzy builds a clearer picture from available business information and connected platforms, turning connected information into insights that guide your next decision.
              </p>
            </div>
            <button
              type="button"
              className="pwb-flex-grid-wrap talos-btn-primary talos-btn-sm"
              onClick={() => onOpenModal('signup')}
            >
              <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">
                Get Started
              </span>
              <img
                className="pw-image-style"
                src="/assets/peach/arow-white.svg"
                alt=""
                aria-hidden="true"
                loading="lazy"
              />
            </button>
          </div>

          <div className="pw-block-style talos-feat-row-media" id="iktmiu-2-3">
            <span className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-step-badge">
              01
            </span>
            <img
              className="pw-image-style talos-feat-row-img"
              src="/assets/peach/frame-1707479969.jpg"
              alt="Business intelligence overview"
              loading="lazy"
            />
          </div>
        </div>

        {/* Row 2: Feature 2 (Reversed Media First) */}
        <div className="pwb-flex-grid-wrap talos-feat-row talos-feat-row--reversed talos-reveal" id="i1lwz-2-4-2-2-3-4-3-2">
          <div className="pw-block-style talos-feat-row-media" id="iktmiu-2-2-3">
            <span className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-step-badge">
              02
            </span>
            <img
              className="pw-image-style talos-feat-row-img"
              src="/assets/peach/frame-1707479970.jpg"
              alt="Marketing intelligence and creative execution"
              loading="lazy"
            />
          </div>

          <div className="pw-block-style talos-feat-row-text" id="iktmiu-3">
            <div className="pw-block-style">
              <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow">
                STRATEGISE · CREATE · EXECUTE
              </h4>
              <h3 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-feat-row-title">
                Marketing Intelligence
              </h3>
            </div>
            <div className="pw-block-style">
              <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-row-desc">
                Move beyond disconnected marketing activities. Translate business insights into practical recommendations and marketing strategies, develop campaign concepts and creative assets, and coordinate execution around your business objectives — while retaining control over what gets published.
              </p>
            </div>
            <button
              type="button"
              className="pwb-flex-grid-wrap talos-btn-primary talos-btn-sm"
              onClick={() => onOpenModal('signup')}
            >
              <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">
                Get Started
              </span>
              <img
                className="pw-image-style"
                src="/assets/peach/arow-white.svg"
                alt=""
                aria-hidden="true"
                loading="lazy"
              />
            </button>
          </div>
        </div>

        {/* Row 3: Feature 3 */}
        <div className="pwb-flex-grid-wrap talos-feat-row talos-reveal" id="i1lwz-2-4-2-2-3-4-3-2-2">
          <div className="pw-block-style talos-feat-row-text" id="iktmiu-3-2">
            <div className="pw-block-style">
              <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow">
                MEASURE · GOVERN
              </h4>
              <h3 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-feat-row-title">
                Performance Intelligence & Governance
              </h3>
            </div>
            <div className="pw-block-style">
              <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-row-desc">
                Understand what is working and why. Analyse campaign outcomes, identify trends and turn performance data into opportunities — while assessing relevant activities against applicable Indian regulations with traceable findings and supporting evidence.
              </p>
            </div>
            <button
              type="button"
              className="pwb-flex-grid-wrap talos-btn-primary talos-btn-sm"
              onClick={() => onOpenModal('signup')}
            >
              <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">
                Get Started
              </span>
              <img
                className="pw-image-style"
                src="/assets/peach/arow-white.svg"
                alt=""
                aria-hidden="true"
                loading="lazy"
              />
            </button>
          </div>

          <div className="pw-block-style talos-feat-row-media" id="iktmiu-2-2-2-3">
            <span className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-step-badge">
              03
            </span>
            <img
              className="pw-image-style talos-feat-row-img"
              src="/assets/peach/frame-1707479971.jpg"
              alt="Performance intelligence and governance"
              loading="lazy"
            />
          </div>
        </div>
      </div>
    </section>
  );
};
