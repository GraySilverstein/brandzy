import { Link } from 'react-router-dom';

import { CONTACT } from '../../shared/contact-config.mjs';
import { services, site } from '../content';
import { ArrowUpRight } from './Icons';

const footerNav = [
  { label: 'About', to: '/about' },
  { label: 'Our Work', to: '/our-work' },
  { label: 'Ecosystem', to: '/#ecosystem' },
  { label: 'Journal', to: '/#journal' },
  { label: 'Contact', to: '/contact' },
];

/**
 * Compact homepage footer: one ink band with the official colour logo,
 * primary navigation, all 12 services, verified studio contact details,
 * social links and legal links. Replaces the legacy Colophon on "/" only.
 */
export function HomeFooter() {
  const footer = site.footer;
  return (
    <footer className="site-footer site-footer--home hm-footer" aria-label="Brandzy footer">
      <div className="colour-ribbon hm-footer__ribbon" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="hm-footer__inner">
        <div className="hm-footer__top">
          <div className="hm-footer__brand">
            <Link to="/" className="footer__logo-link hm-footer__logo-link" aria-label="Brandzy — home">
              <img
                className="footer__logo hm-footer__logo"
                src="/brand/brandzy-logo-official.png"
                srcSet="/brand/brandzy-logo-official-160.png 160w, /brand/brandzy-logo-official-420.png 420w"
                sizes="(max-width: 700px) 160px, 184px"
                alt="Brandzy — Building Brands"
                width="1552"
                height="1013"
                loading="lazy"
                decoding="async"
              />
            </Link>
            <p className="hm-footer__blurb">{footer.blurb}</p>
            <div className="hm-footer__social" aria-label="Brandzy social links">
              <a
                href={CONTACT.instagram.href}
                aria-label={CONTACT.instagram.ariaLabel}
                data-contact-id="instagram"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>{CONTACT.instagram.label}</span>
                <ArrowUpRight />
              </a>
              <a
                href={CONTACT.whatsapp.href}
                aria-label={CONTACT.whatsapp.ariaLabel}
                data-contact-id="whatsapp"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>{CONTACT.whatsapp.label}</span>
                <ArrowUpRight />
              </a>
            </div>
          </div>

          <nav className="hm-footer__nav" aria-label="Footer navigation">
            <div className="hm-footer__col hm-footer__col--explore">
              <h2 className="hm-footer__heading">Explore</h2>
              <ul>
                {footerNav.map((item) => (
                  <li key={item.to}>
                    <Link to={item.to}>{item.label}</Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="hm-footer__col hm-footer__col--services">
              <h2 className="hm-footer__heading">Services</h2>
              <ul>
                {services.map((service) => (
                  <li key={service.id}>
                    <Link to={service.route}>
                      <span className="hm-footer__num" aria-hidden="true">
                        {service.num}
                      </span>
                      {service.name}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link to="/services" className="hm-footer__all">
                    All services <ArrowUpRight />
                  </Link>
                </li>
              </ul>
            </div>

            <div className="hm-footer__col hm-footer__col--contact">
              <h2 className="hm-footer__heading">Contact</h2>
              <ul>
                <li>
                  <a href={CONTACT.email.href} aria-label={CONTACT.email.ariaLabel} data-contact-id="email">
                    {CONTACT.email.label}
                  </a>
                </li>
                <li>
                  <a href={CONTACT.phone.href} aria-label={CONTACT.phone.ariaLabel} data-contact-id="phone">
                    {CONTACT.phone.label}
                  </a>
                </li>
                <li>
                  <Link to="/contact">
                    Start an enquiry <ArrowUpRight />
                  </Link>
                </li>
              </ul>
            </div>
          </nav>
        </div>

        <div className="hm-footer__bottom">
          <p>{footer.copyright}</p>
          <div className="hm-footer__legal">
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/terms-of-service">Terms of Service</Link>
          </div>
          <p className="hm-footer__tag">Brandzy · Building Brands</p>
        </div>
      </div>
    </footer>
  );
}
