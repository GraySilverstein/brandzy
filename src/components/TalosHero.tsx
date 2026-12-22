import React from 'react';

interface TalosHeroProps {
  onOpenModal: (mode?: 'signup' | 'login') => void;
}

export const TalosHero: React.FC<TalosHeroProps> = ({ onOpenModal }) => {
  const handleScrollToProduct = (e: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
    e.preventDefault();
    const el = document.getElementById('product-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <>
      <div className="pwb-anchor" id="anchor-hero"></div>
      <section className="pwb-flex-grid-wrap talos-hero-wrap" id="i84ba" aria-labelledby="ispyh-2-2">
        <div className="pwb-flex-grid-wrap talos-hero-inner" id="i1lwz">
          {/* Left Column: Headline */}
          <div className="pwb-flex-grid-wrap talos-hero-left" id="i1lwz-2">
            {/* No hard line break: the column width decides the rag, so the
                headline wraps naturally at desktop and narrow widths instead
                of stranding a single word. */}
            <h1 className="pw-user-text-style-6ae56f11-b178-4dd1-8bf0-1f16cb6f2a2e talos-hero-title talos-reveal" id="ispyh-2-2">
              Intelligence to understand, grow and govern your business.
            </h1>
          </div>

          {/* Right Column: Platform Description and Actions */}
          <div className="pwb-flex-grid-wrap talos-hero-right" id="i1lwz-2-2">
            <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-hero-desc talos-reveal talos-delay-1" id="ispyh-2-3">
              Good decisions need connected context. Brandzy links business intelligence, strategy and marketing execution in one place.
            </p>

            <div className="pw-block-style talos-hero-actions talos-reveal talos-delay-2" id="i81y03">
              <button
                type="button"
                className="pwb-flex-grid-wrap talos-btn-primary"
                id="i1lwz-2-2-2-2-2-2-4"
                onClick={() => onOpenModal('signup')}
              >
                <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-2-2-2-4">
                  Get Started
                </span>
                <img
                  className="pw-image-style"
                  src="/assets/peach/arow-white.svg"
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  id="i9hq34-2-2-3-2-2-2-4"
                />
              </button>

              <button
                type="button"
                className="pwb-flex-grid-wrap talos-btn-secondary"
                id="i1lwz-2-2-2-5"
                onClick={handleScrollToProduct}
              >
                <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-6">
                  Explore Brandzy
                </span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
};
