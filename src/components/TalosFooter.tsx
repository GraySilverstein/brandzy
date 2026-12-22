import React from 'react';

interface TalosFooterProps {
  onOpenModal: () => void;
}

export const TalosFooter: React.FC<TalosFooterProps> = ({ onOpenModal }) => {
  const handleScrollToTop = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleScrollToSection = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <footer className="talos-footer-section">
      <div className="talos-footer-container">
        {/* Top Colophon Line */}
        <div className="talos-footer-top">
          <div className="talos-footer-brand-wrap">
            <a href="#hero" className="talos-logo" onClick={handleScrollToTop} aria-label="Brandzy Home">
              <span className="talos-logo__slash">/</span>
              <span className="talos-logo__text">brandzy</span>
            </a>
            <span className="talos-footer-tagline">Marketing with context.</span>
          </div>

          <p className="talos-footer-brandline">
            You build the business. Brandzy helps it grow.
          </p>
        </div>

        {/* Bottom Colophon Line */}
        <div className="talos-footer-bottom">
          <p className="talos-footer-copy">
            &copy; {new Date().getFullYear()} Brandzy. All rights reserved.
          </p>

          <nav className="talos-footer-nav" aria-label="Footer Navigation">
            <a href="#how-it-works" onClick={(e) => handleScrollToSection(e, 'how-it-works')}>
              How It Works
            </a>
            <a href="#capabilities" onClick={(e) => handleScrollToSection(e, 'capabilities')}>
              Capabilities
            </a>
            <a href="#about" onClick={(e) => handleScrollToSection(e, 'about')}>
              About Brandzy
            </a>
            <a
              href="#contact"
              onClick={(e) => {
                e.preventDefault();
                onOpenModal();
              }}
            >
              Contact
            </a>
            <a
              href="#privacy"
              onClick={(e) => {
                e.preventDefault();
                alert('Brandzy respects your privacy. Business data ingested is used solely for your marketing strategy and never shared.');
              }}
            >
              Privacy Policy
            </a>
            <a
              href="#terms"
              onClick={(e) => {
                e.preventDefault();
                alert('Brandzy Terms of Service: Platform operations subject to customer agreement and governed operator terms.');
              }}
            >
              Terms of Service
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
};
