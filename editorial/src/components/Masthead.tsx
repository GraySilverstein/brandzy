import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

import { getServiceMenuColumns, issue, services } from '../content';
import { ArrowUpRight, CloseIcon, MenuIcon } from './Icons';
import { ContactGrid } from './ContactGrid';

const primaryLinks = [
  { label: 'Home', to: '/' },
  { label: 'About', to: '/about' },
  { label: 'Our Work', to: '/our-work' },
  { label: 'Resources', to: '/resources' },
  { label: 'Contact', to: '/contact' },
];

// Two equal columns in canonical order: 01–06 and 07–12.
const dropdownColumns = getServiceMenuColumns();

export function Masthead() {
  const location = useLocation();
  const isHome = location.pathname === '/';
  const [servicesOpen, setServicesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedServiceId, setExpandedServiceId] = useState<string | null>(null);
  const [expandedMobileId, setExpandedMobileId] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);

  const servicesWrapRef = useRef<HTMLDivElement>(null);
  const servicesTriggerRef = useRef<HTMLButtonElement>(null);
  const servicesMenuRef = useRef<HTMLDivElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const servicesActive = location.pathname.startsWith('/services');

  // Home header: compact state + directional hide/reveal. The header keeps its
  // sticky layout box and only slides out of view with a transform; a small
  // scroll threshold stops tiny movements from flickering the bar.
  useEffect(() => {
    if (!isHome) {
      setCompact(false);
      setHeaderHidden(false);
      return undefined;
    }
    let lastY = Math.max(0, window.scrollY);
    let hidden = false;
    const HIDE_THRESHOLD = 8;
    const TOP_ZONE = 96;
    const onScroll = () => {
      const y = Math.max(0, window.scrollY);
      setCompact(y > 48);
      if (menuOpen || servicesOpen || y <= TOP_ZONE) {
        lastY = y;
        if (hidden) {
          hidden = false;
          setHeaderHidden(false);
        }
        return;
      }
      const delta = y - lastY;
      if (Math.abs(delta) < HIDE_THRESHOLD) return;
      lastY = y;
      const nextHidden = delta > 0;
      if (nextHidden !== hidden) {
        hidden = nextHidden;
        setHeaderHidden(nextHidden);
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [isHome, menuOpen, servicesOpen]);

  useEffect(() => {
    setServicesOpen(false);
    setMenuOpen(false);
    setExpandedServiceId(null);
    setExpandedMobileId(null);
  }, [location.pathname, location.search, location.hash]);

  // Desktop services dropdown: outside click, Escape and arrow keys.
  useEffect(() => {
    if (!servicesOpen) return;

    const onPointerDown = (event: PointerEvent) => {
      if (servicesWrapRef.current && !servicesWrapRef.current.contains(event.target as Node)) {
        setServicesOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setServicesOpen(false);
        servicesTriggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [servicesOpen]);

  // Mobile drawer: lock page scroll, trap focus, close on Escape.
  useEffect(() => {
    if (!menuOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const drawer = drawerRef.current;
    const focusable = drawer
      ? Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'))
      : [];
    focusable[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuToggleRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const onServicesMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = servicesMenuRef.current
      ? Array.from(servicesMenuRef.current.querySelectorAll<HTMLAnchorElement>('a[href]'))
      : [];
    if (links.length === 0) return;
    event.preventDefault();
    const currentIndex = links.indexOf(document.activeElement as HTMLAnchorElement);
    const nextIndex =
      event.key === 'ArrowDown'
        ? (currentIndex + 1 + links.length) % links.length
        : (currentIndex - 1 + links.length) % links.length;
    links[nextIndex].focus();
  };

  const closeMenu = () => {
    setMenuOpen(false);
    window.requestAnimationFrame(() => menuToggleRef.current?.focus());
  };

  const toggleServices = () => {
    setServicesOpen((value) => {
      if (value) setExpandedServiceId(null);
      return !value;
    });
  };

  const toggleMenu = () => {
    setExpandedMobileId(null);
    setMenuOpen(true);
  };

  const logo = (
    <Link to="/" className="masthead__logo" aria-label="Brandzy — home">
      <img
        src="/brand/brandzy-logo-official.png"
        srcSet="/brand/brandzy-logo-official-160.png 160w, /brand/brandzy-logo-official-420.png 420w"
        sizes="(max-width: 920px) 50px, 44px"
        alt="Brandzy — Building Brands"
        width="1552"
        height="1013"
        decoding="async"
      />
    </Link>
  );

  const servicesMenu = (
    <div className="nav-services" ref={servicesWrapRef}>
      <button
        ref={servicesTriggerRef}
        type="button"
        className={`nav-link nav-services__trigger${servicesActive ? ' is-active' : ''}`}
        aria-expanded={servicesOpen}
        aria-controls="services-dropdown"
        aria-current={servicesActive ? 'page' : undefined}
        onClick={toggleServices}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setServicesOpen(true);
            window.requestAnimationFrame(() => {
              servicesMenuRef.current?.querySelector<HTMLAnchorElement>('a[href]')?.focus();
            });
          }
        }}
      >
        Services
        <span className="nav-services__chevron" aria-hidden="true">
          +
        </span>
      </button>

      {servicesOpen && (
        <div
          id="services-dropdown"
          ref={servicesMenuRef}
          className="services-dropdown"
          onKeyDown={onServicesMenuKeyDown}
        >
          <div className="services-dropdown__groups">
            {dropdownColumns.map((column) => (
              <div key={column.label} className="services-dropdown__group">
                <p className="services-dropdown__label">{column.label}</p>
                <ul className="services-mega__list">
                  {column.items.map((service) => {
                    const expanded = expandedServiceId === service.id;
                    return (
                      <li
                        key={service.id}
                        className={`services-mega__item${expanded ? ' is-expanded' : ''}`}
                        data-accent={service.accent}
                      >
                        <div className="services-mega__row">
                          <Link to={service.route} className="services-mega__link">
                            <span className="services-dropdown__num">{service.num}</span>
                            <span className="services-dropdown__name">{service.name}</span>
                            <span className="services-dropdown__status">{service.statusLabel}</span>
                          </Link>
                          <button
                            type="button"
                            className="services-mega__toggle"
                            aria-expanded={expanded}
                            aria-controls={`mega-types-${service.id}`}
                            aria-label={`${expanded ? 'Hide' : 'Show'} ${service.typeCount} ${service.name} types`}
                            onClick={() => setExpandedServiceId(expanded ? null : service.id)}
                          >
                            <span className="services-mega__count">{service.typeCount}</span>
                            <span className="services-mega__chevron" aria-hidden="true">
                              {expanded ? '−' : '+'}
                            </span>
                          </button>
                        </div>
                        {expanded && (
                          <div id={`mega-types-${service.id}`} className="services-mega__types">
                            {service.taxonomy.categories.map((group) => (
                              <div key={group.id} className="services-mega__category">
                                <p className="services-mega__category-name">{group.name}</p>
                                <div className="services-mega__type-links">
                                  {group.types.map((item) => (
                                    <Link key={item.id} to={`${service.route}/${item.id}`}>
                                      {item.name}
                                    </Link>
                                  ))}
                                </div>
                              </div>
                            ))}
                            <Link to={service.route} className="services-mega__all">
                              Explore {service.name} <ArrowUpRight />
                            </Link>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          <div className="services-dropdown__footer">
            <Link to="/services">
              View all 12 services <ArrowUpRight />
            </Link>
            <span className="services-dropdown__hint">Use + to reveal service types</span>
          </div>
        </div>
      )}
    </div>
  );

  const menuToggle = (
    <button
      ref={menuToggleRef}
      type="button"
      className="menu-toggle"
      aria-expanded={menuOpen}
      aria-controls="mobile-menu"
      onClick={toggleMenu}
    >
      <MenuIcon />
      <span>Menu</span>
    </button>
  );

  return (
    <header
      className={`site-header${isHome ? ` site-header--home${compact ? ' is-compact' : ''}${headerHidden && !menuOpen && !servicesOpen ? ' is-header-hidden' : ''}` : ''}`}
    >
      {isHome ? (
        <div className="home-pill">
          {logo}
          <nav className="nav-desktop" aria-label="Primary">
            {servicesMenu}
            <NavLink to="/our-work" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
              Work
            </NavLink>
            <Link to="/#ecosystem" className="nav-link">
              Ecosystem
            </Link>
            <NavLink to="/resources" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
              Journal
            </NavLink>
            <NavLink to="/about" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
              About
            </NavLink>
            <NavLink to="/contact" className="nav-link nav-cta">
              Let&apos;s Talk
            </NavLink>
          </nav>
          <div className="nav-bar__actions">{menuToggle}</div>
        </div>
      ) : (
        <>
          <div className="issue-bar">
            <div className="container issue-bar__inner">
              <span className="issue-bar__issue">
                {issue.label} <span className="issue-bar__muted">· {issue.year}</span>
              </span>
              <span className="issue-bar__title">{issue.title}</span>
              <span className="issue-bar__muted issue-bar__descriptor">{issue.descriptor}</span>
            </div>
          </div>

          <div className="masthead surface-dark">
            <div className="container masthead__inner">
              {logo}
              <div className="masthead__title">
                <span className="masthead__journal">{issue.journal}</span>
                <span className="masthead__strap">An editorial view of strategy, craft and digital growth.</span>
              </div>
              <div className="masthead__edition">
                <span className="masthead__edition-label">Issue</span>
                <span className="masthead__edition-number">{issue.number}</span>
              </div>
            </div>
          </div>

          <div className="nav-bar">
            <div className="container nav-bar__inner">
              <Link to="/" className="nav-bar__mark">
                <span className="nav-bar__mark-dot" aria-hidden="true" />
                <span>
                  {issue.journal} <span className="nav-bar__mark-muted">/ {issue.number}</span>
                </span>
              </Link>

              <nav className="nav-desktop" aria-label="Primary">
                <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
                  Home
                </NavLink>
                <NavLink to="/about" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
                  About
                </NavLink>
                {servicesMenu}
                <NavLink to="/our-work" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
                  Our Work
                </NavLink>
                <NavLink to="/resources" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
                  Resources
                </NavLink>
                <NavLink to="/contact" className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
                  Contact
                </NavLink>
              </nav>

              <div className="nav-bar__actions">
                <Link to="/contact" className="btn btn--small btn--blue nav-cta">
                  Let&apos;s Talk
                </Link>
                {menuToggle}
              </div>
            </div>
          </div>
        </>
      )}

      {menuOpen && (
        <div
          id="mobile-menu"
          className="mobile-drawer surface-dark"
          ref={drawerRef}
          role="dialog"
          aria-modal="true"
          aria-label="Site menu"
        >
          <div className="mobile-drawer__top">
            <span className="kicker kicker--light">
              {issue.label} · {issue.year}
            </span>
            <button type="button" className="mobile-drawer__close" onClick={closeMenu}>
              <span>Close</span>
              <CloseIcon />
            </button>
          </div>
          <nav className="mobile-drawer__nav" aria-label="Mobile primary">
            {primaryLinks.slice(0, 3).map((link) => (
              <NavLink key={link.to} to={link.to} end={link.to === '/'} className="mobile-drawer__link">
                {link.label}
              </NavLink>
            ))}
            <div className="mobile-drawer__services">
              <p className="kicker kicker--light">Services</p>
              <div className="mobile-drawer__service-list">
                {services.map((service) => {
                  const expanded = expandedMobileId === service.id;
                  return (
                    <div
                      key={service.id}
                      className={`mobile-drawer__service-item${expanded ? ' is-expanded' : ''}`}
                      data-accent={service.accent}
                    >
                      <div className="mobile-drawer__service-row">
                        <Link to={service.route} className="mobile-drawer__service">
                          <span>{service.num}</span>
                          {service.name}
                        </Link>
                        <button
                          type="button"
                          className="mobile-drawer__service-toggle"
                          aria-expanded={expanded}
                          aria-controls={`mobile-types-${service.id}`}
                          aria-label={`${expanded ? 'Hide' : 'Show'} ${service.typeCount} ${service.name} types`}
                          onClick={() => setExpandedMobileId(expanded ? null : service.id)}
                        >
                          <span>{service.typeCount}</span>
                          <span aria-hidden="true">{expanded ? '−' : '+'}</span>
                        </button>
                      </div>
                      {expanded && (
                        <div id={`mobile-types-${service.id}`} className="mobile-drawer__types">
                          <p className="mobile-drawer__types-status">{service.statusLabel} · {service.typeCount} types</p>
                          {service.taxonomy.categories.map((group) => (
                            <div key={group.id} className="mobile-drawer__type-group">
                              <p className="mobile-drawer__type-category">{group.name}</p>
                              <div className="mobile-drawer__type-links">
                                {group.types.map((item) => (
                                  <Link key={item.id} to={`${service.route}/${item.id}`}>
                                    {item.name}
                                  </Link>
                                ))}
                              </div>
                            </div>
                          ))}
                          <Link to={service.route} className="mobile-drawer__type-all">
                            Explore {service.name} <ArrowUpRight />
                          </Link>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <Link to="/services" className="mobile-drawer__all">
                View all services <ArrowUpRight />
              </Link>
            </div>
            {primaryLinks.slice(3).map((link) => (
              <NavLink key={link.to} to={link.to} className="mobile-drawer__link">
                {link.label}
              </NavLink>
            ))}
          </nav>
          <section className="mobile-drawer__contact" aria-label="Brandzy contact details">
            <p className="kicker kicker--light">Contact</p>
            <ContactGrid variant="mobile" />
          </section>
          <Link to="/contact" className="btn btn--blue mobile-drawer__cta">
            Let&apos;s Talk <ArrowUpRight />
          </Link>
        </div>
      )}
    </header>
  );
}
