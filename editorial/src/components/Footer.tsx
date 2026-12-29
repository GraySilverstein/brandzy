import { Link, useLocation } from 'react-router-dom';

import { issue, services, site } from '../content';
import { ContactGrid } from './ContactGrid';

export function Footer() {
  const location = useLocation();
  const isHome = location.pathname === '/';
  const footer = site.footer;
  const serviceLinks = services.slice(0, 5).map((service) => ({ label: service.name, href: service.route }));
  const columns = footer.columns.map((column) =>
    column.title === 'Services'
      ? { ...column, links: [...serviceLinks, { label: 'All services', href: '/services' }] }
      : column,
  );

  return (
    <footer className={`site-footer surface-dark${isHome ? ' site-footer--home' : ''}`}>
      <div className="colour-ribbon" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="container">
        <div className="footer__statement">
          <div>
            <p className="kicker">The Colophon</p>
            <p className="footer__statement-text">End of Issue {issue.number}. The work continues.</p>
          </div>
          <dl className="footer__meta">
            <div>
              <dt>Edition</dt>
              <dd>
                {issue.label} / {issue.year}
              </dd>
            </div>
            <div>
              <dt>Published by</dt>
              <dd>Brandzy Studio</dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd>Manrope</dd>
            </div>
            <div>
              <dt>Correspondence</dt>
              <dd>
                <Link to="/contact">Studio enquiry desk</Link>
              </dd>
            </div>
          </dl>
        </div>

        <section className="footer__contact" aria-label="Brandzy contact details">
          <ContactGrid variant="footer" />
        </section>

        <div className="footer__top">
          <div className="footer__brand">
            <Link to="/" className="footer__logo-link" aria-label="Brandzy — home">
              <img
                className="footer__logo"
                src="/brand/brandzy-logo-official.png"
                srcSet="/brand/brandzy-logo-official-160.png 160w, /brand/brandzy-logo-official-420.png 420w"
                sizes="(max-width: 700px) 200px, 210px"
                alt="Brandzy — Building Brands"
                width="1552"
                height="1013"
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
            {columns.map((column) => (
              <div key={column.title} className="footer__column">
                <h2 className="footer__heading">{column.title}</h2>
                <ul>
                  {column.links.map((link) => (
                    <li key={`${column.title}-${link.href}-${link.label}`}>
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
