import { Link } from 'react-router-dom';

import { issue, site } from '../content';

export function Footer() {
  const footer = site.footer;

  return (
    <footer className="site-footer surface-dark">
      <div className="container">
        <div className="footer__statement">
          <p className="kicker kicker--light">From the studio</p>
          <p className="footer__statement-text">
            A marketing studio for brands that want to be found, understood and remembered.
          </p>
        </div>

        <div className="footer__top">
          <div className="footer__brand">
            <Link to="/" className="footer__logo-link" aria-label="Brandzy — home">
              <img
                className="footer__logo"
                src="/brand/brandzy-logo-footer.png"
                alt="Brandzy — Building Brands"
                width="1200"
                height="431"
                loading="lazy"
                decoding="async"
              />
            </Link>
            <p className="footer__blurb">{footer.blurb}</p>
            <p className="footer__colophon">
              {issue.journal} · {issue.label} · {issue.year}
              <br />
              Set in Manrope. Published by Brandzy Studio.
            </p>
          </div>

          <div className="footer__columns">
            {footer.columns.map((column) => (
              <div key={column.title} className="footer__column">
                <h2 className="footer__heading">{column.title}</h2>
                <ul>
                  {column.links.map((link) => (
                    <li key={`${column.title}-${link.href}`}>
                      <Link to={link.href}>{link.label}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="footer__bottom">
          <p>{footer.copyright}</p>
          <div className="footer__legal">
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/terms-of-service">Terms of Service</Link>
          </div>
          <p className="footer__issue">
            {issue.label} <span aria-hidden="true">·</span> Building Brands
          </p>
        </div>
      </div>
    </footer>
  );
}
