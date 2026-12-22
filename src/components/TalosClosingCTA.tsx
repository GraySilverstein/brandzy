import React from 'react';

interface TalosClosingCTAProps {
  onPrimaryAction: () => void;
}

export const TalosClosingCTA: React.FC<TalosClosingCTAProps> = ({ onPrimaryAction }) => {
  return (
    <section id="closing" className="talos-closing-cta-section" aria-labelledby="closing-title">
      <div className="talos-closing-cta-container">
        <p className="talos-eyebrow talos-eyebrow--dark">A MORE PURPOSEFUL WAY TO MARKET</p>

        <h2 id="closing-title" className="talos-closing-cta-headline">
          Build your business.<br />
          Give your marketing direction.
        </h2>

        <p className="talos-closing-cta-body">
          Brandzy is working toward a more connected way to understand a business, plan its marketing, and turn ideas into practical creative work.
        </p>

        <div className="talos-closing-cta-action">
          <button
            type="button"
            className="talos-pill-btn talos-pill-btn--dark talos-pill-btn--hero"
            onClick={onPrimaryAction}
          >
            <span>Get Started</span>
            <span className="talos-pill-btn__arrow" aria-hidden="true">
              <svg width="11" height="11" viewBox="0 0 10 10" fill="none">
                <path d="M3 1.5L6.5 5L3 8.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </span>
          </button>
        </div>

        <p className="talos-closing-cta-support">
          Follow the development of Brandzy and explore whether its approach fits your business.
        </p>
      </div>
    </section>
  );
};
